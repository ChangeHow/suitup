import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { createRebuildPlan } from "../src/setup/rebuild.js";
import { reviewPlan } from "../src/setup/stages/session.js";
import { ReviewView } from "../src/setup/stages/review/review-view.js";
import { theme } from "../src/setup/shared/theme.js";
import { wrapLine } from "../src/setup/shared/text.js";
import { visibleScreen } from "./helpers.js";
import {
  DETAIL_PAGE_SIZE,
  paginateLines,
  reviewGroups,
  reviewRows,
  rowDetail,
  rowsWithDepth,
  targetLines,
  visibleRows,
} from "../src/setup/stages/review/plan-view.js";

function ttyStreams(columns = 80, rows = 24) {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return { stdin, stdout };
}

function sendAfter(stdin, input, delay = 80) {
  setTimeout(() => stdin.write(input), delay);
}

function plain(value) {
  return String(value).replace(/\u001b\[[0-9;]*m/g, "");
}

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (predicate(node)) return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findElement(child, predicate);
    if (found) return found;
  }
  return null;
}

function findElements(node, predicate, found = []) {
  if (!node || typeof node !== "object") return found;
  if (predicate(node)) found.push(node);
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    findElements(child, predicate, found);
  }
  return found;
}

const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });

async function planFor(ids, inspect = async () => ({}), options = {}) {
  return createPlan(catalog, ids, { inspect, ...options });
}

function mixedPlan() {
  return {
    selectedIds: ["zsh-config", "aliases", "zinit", "homebrew", "postman"],
    rows: [
      {
        id: "zsh-config",
        title: "Zsh configuration",
        dependencies: [],
        implied: false,
        installer: "zsh-config",
        kind: "config",
        decision: {
          action: "configure",
          reason: "not-configured",
          targets: ["~/.zshrc", "~/.zprofile", "~/.config/zsh/core/env.zsh"],
        },
      },
      {
        id: "aliases",
        title: "Shell aliases",
        dependencies: ["zsh-config"],
        implied: true,
        installer: "aliases",
        kind: "config",
        decision: {
          action: "configure",
          reason: "not-configured",
          targets: ["~/.config/zsh/shared/aliases.zsh"],
        },
      },
      {
        id: "zinit",
        title: "Zinit",
        dependencies: ["zsh-config"],
        implied: false,
        installer: "zinit",
        kind: "software",
        decision: {
          action: "install",
          reason: "not-installed",
          targets: ["~/.config/zsh/shared/plugins.zsh"],
        },
      },
      {
        id: "homebrew",
        title: "Homebrew",
        dependencies: [],
        implied: false,
        installer: "homebrew",
        kind: "software",
        decision: { action: "reuse", reason: "already-installed", targets: [] },
      },
      {
        id: "postman",
        title: "Postman",
        dependencies: [],
        implied: false,
        installer: "manual",
        kind: "software",
        decision: {
          action: "skip",
          reason: "manual-install",
          targets: ["/Applications/Postman.app"],
        },
      },
    ],
    blockers: [],
    canApply: true,
  };
}

function nestedPlan(nodeAction = "reuse") {
  const catalog = loadCatalog({ platform: "darwin" });
  return createPlan(catalog, ["zsh-config", "zinit", "fnm-node", "commitizen", "git-cz", "codex"], {
    inspect: async (entry) => ({ installed: nodeAction === "reuse" && entry.id === "fnm-node" }),
  });
}

describe("review model", () => {
  test("keeps dependency depth and exposes files for the focused row", () => {
    const rows = rowsWithDepth([
      { id: "a", dependencies: [] },
      { id: "b", dependencies: ["a"] },
      { id: "c", dependencies: ["b"] },
    ]);

    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2]);
    expect(
      rowDetail({
        dependencies: ["a"],
        decision: { targets: ["~/.zshrc", "~/.zshenv", "~/.zprofile", "~/.config/zsh"] },
      })
    ).toEqual([
      "depends on a",
      "files (4): ~/.zshrc, ~/.zshenv, ~/.zprofile and 1 more",
    ]);
    expect(visibleRows(rows, 2, 2).map((row) => row.id)).toEqual(["b", "c"]);
  });

  test("keeps dependency provenance and install channel in focused details", () => {
    expect(
      rowDetail({
        implied: true,
        dependencies: ["zsh-config"],
        installer: "zinit",
        decision: { action: "install", reason: "not-installed", targets: ["~/.config/zsh"] },
      })
    ).toEqual([
      "included as a dependency",
      "depends on zsh-config",
      "installer: zinit",
      "file (1): ~/.config/zsh",
    ]);
  });

  test("shows the exact font-family recipe for font presets", () => {
    const maple = {
      dependencies: [],
      decision: {
        action: "install",
        reason: "not-installed",
        targets: ["~/Library/Fonts/MapleMono-NF-CN-Regular.ttf"],
      },
      fontFamily: "Maple Mono NF CN",
    };
    expect(rowDetail(maple)).toEqual([
      "file (1): ~/Library/Fonts/MapleMono-NF-CN-Regular.ttf",
      'font-family = "Maple Mono NF CN"',
      "Suitup does not edit your Ghostty config or font size.",
    ]);

    const monaspace = {
      ...maple,
      fontFamily: null,
      fontFamilies: ["Monaspace Neon", "Monaspace Argon"],
    };
    expect(rowDetail(monaspace)).toEqual([
      "file (1): ~/Library/Fonts/MapleMono-NF-CN-Regular.ttf",
      'font-family = "Monaspace Neon"',
      'font-family = "Monaspace Argon"',
      "Suitup does not edit your Ghostty config or font size.",
    ]);
    expect(targetLines(monaspace, 72)).toContain('font-family = "Monaspace Neon"');
  });

  test("groups the same rows by actual action without empty groups", () => {
    const groups = reviewGroups(mixedPlan().rows);
    expect(groups.map((group) => group.label)).toEqual([
      "Configuration",
      "Install",
      "Reuse",
      "Skipped",
    ]);
    expect(groups.find((group) => group.label === "Install").rows.map((row) => row.id)).toEqual([
      "zinit",
    ]);
    expect(reviewGroups(mixedPlan().rows.filter((row) => row.id === "zsh-config")).map((group) => group.label)).toEqual([
      "Configuration",
    ]);
  });

  test("keeps each row once and nests cross-action children after their display parent", async () => {
    const plan = await nestedPlan();
    const snapshot = JSON.stringify(plan);
    const groups = reviewGroups(plan.rows);
    const ordered = reviewRows(plan.rows);
    const titles = new Map(plan.rows.map((row) => [row.id, row.title]));

    expect(groups.map((group) => group.label)).toEqual(["Configuration", "Install", "Reuse"]);
    expect(groups.map((group) => group.rows.map((row) => row.id))).toEqual([
      ["zsh-config", "zinit"],
      ["codex"],
      ["fnm-node", "commitizen", "git-cz"],
    ]);
    expect(ordered.map((row) => row.id)).toEqual([
      "zsh-config",
      "zinit",
      "codex",
      "fnm-node",
      "commitizen",
      "git-cz",
    ]);
    expect(new Set(ordered.map((row) => row.id)).size).toBe(plan.rows.length);
    expect(ordered.find((row) => row.id === "git-cz").depth).toBe(2);
    expect(JSON.stringify(plan)).toBe(snapshot);
    expect(rowDetail(plan.rows.find((row) => row.id === "git-cz"), 76, titles)).toEqual([
      "requires Commitizen",
      "file (1): ~/.czrc",
    ]);
    expect(rowDetail(plan.rows.find((row) => row.id === "codex"), 76, titles)).toEqual([
      "requires fnm and Node.js",
      "installer: codex",
      "file (1): ~/.local/bin/codex",
    ]);
  });

  test("pages every full target path for a focused row", () => {
    const targets = Array.from(
      { length: 19 },
      (_, index) => `~/.config/zsh/shared/tools/f${index}.zsh`
    );
    const lines = targetLines({ decision: { targets } }, 72);
    const pages = Math.ceil(lines.length / DETAIL_PAGE_SIZE);
    const all = Array.from({ length: pages }, (_, page) => paginateLines(lines, page).lines).flat();

    expect(all).toEqual(lines);
    expect(lines.join("\n")).toContain(targets[0]);
    expect(lines.join("\n")).toContain(targets[18]);
    expect(paginateLines(lines, 0).lines.join("\n")).not.toContain(targets[18]);
    expect(paginateLines(lines, pages - 1).lines.join("\n")).toContain(targets[18]);
  });

  test("wraps a no-space target without losing the path", () => {
    const target = `~/.config/${"nospace".repeat(20)}/com.example.preferences.plist`;
    const lines = targetLines({ decision: { targets: [target] } }, 72);
    const reconstructed = lines
      .map((line, index) =>
        index === 0 ? line.replace(/^1\. /, "") : line.replace(/^ {3}/, "")
      )
      .join("");

    expect(lines.length).toBeGreaterThan(1);
    expect(reconstructed).toBe(target);
  });
});

describe("review screen", () => {
  test("groups Configuration then Install, keeps Zinit unindented, and shows real config paths", () => {
    for (const columns of [80, 100]) {
      const output = plain(
        renderToString(
          createElement(ReviewView, { plan: mixedPlan(), columns, rows: columns === 80 ? 24 : 32 }),
          { columns }
        )
      );
      const lines = output.split("\n");
      const configHeading = lines.findIndex((line) => line.trim() === "Configuration");
      const installHeading = lines.findIndex((line) => line.trim() === "Install");
      const zinit = lines.findIndex((line) => line.includes("Zinit"));
      const aliases = lines.find((line) => line.includes("Shell aliases"));
      const zsh = lines.find((line) => line.includes("Zsh configuration"));

      expect(configHeading).toBeLessThan(installHeading);
      expect(installHeading).toBeLessThan(zinit);
      expect(lines[zinit].startsWith("  Zinit")).toBe(true);
      expect(zinit).not.toBe(configHeading);
      const expectedPathColumn = 4 + Math.round((columns - 6) * 0.4);
      expect(zsh.indexOf("~/.zshrc and 2 more")).toBe(expectedPathColumn);
      expect(aliases.indexOf("~/.config/zsh/shared/aliases.zsh")).toBe(expectedPathColumn);
      expect(output).toContain("Reuse");
      expect(output).toContain("Skipped");
      expect(output).toMatch(/Postman\s+manual install required/);
      expect(output).not.toContain("Write configuration");
      expect(output).not.toContain("0 blockers");
      expect(output).toContain("enter apply");
      expect(output).toContain("d expand");
      expect(output.split("\n").length).toBeLessThanOrEqual(columns === 80 ? 24 : 32);
    }
  });

  test("nests cross-action children once with action cues at both review sizes", async () => {
    for (const parentAction of ["install", "reuse"]) {
      const plan = await nestedPlan(parentAction);
      for (const [columns, rows] of [[80, 24], [100, 32]]) {
        const output = plain(
          renderToString(
            createElement(ReviewView, { plan, columns, rows }),
            { columns }
          )
        );
        const lines = output.split("\n");
        const configHeading = lines.findIndex((line) => line.trim() === "Configuration");
        const parentHeading = lines.findIndex(
          (line) => line.trim() === (parentAction === "install" ? "Install" : "Reuse")
        );
        const fnm = lines.findIndex((line) => line.trim() === "fnm and Node.js");
        const commitizen = lines.findIndex((line) => line.includes("Commitizen"));
        const gitCz = lines.findIndex((line) => line.includes("git-cz"));
        const zinit = lines.findIndex((line) => line.includes("Zinit"));

        expect(configHeading).toBeLessThan(parentHeading);
        expect(parentHeading).toBeLessThan(fnm);
        expect(fnm + 1).toBe(commitizen);
        expect(commitizen + 1).toBe(gitCz);
        expect(lines[gitCz].startsWith("      + git-cz")).toBe(true);
        expect(lines[gitCz]).toContain("configure \u00b7 ~/.czrc");
        expect(lines[zinit].startsWith("    Zinit")).toBe(true);
        expect(lines[zinit]).toContain("install");
        expect(output.match(/git-cz/g)).toHaveLength(1);
        expect(output).toContain("enter apply");
        expect(lines.length).toBeLessThanOrEqual(rows);
      }
    }
  });

  test("expanded nested rows show required dependency titles and files", async () => {
    const output = plain(
      renderToString(
        createElement(ReviewView, {
          plan: await nestedPlan(),
          columns: 100,
          rows: 32,
          expanded: new Set(["git-cz"]),
        }),
        { columns: 100 }
      )
    );

    expect(output).toContain("requires Commitizen");
    expect(output).not.toContain("requires commitizen");
    expect(output).toContain("1. ~/.czrc");
    expect(output.split("\n").length).toBeLessThanOrEqual(32);
  });

  test("shows the exact font-family recipe in the font row and focused details", () => {
    const plan = {
      selectedIds: ["font"],
      rows: [
        {
          id: "font",
          title: "Maple Mono NF CN",
          dependencies: [],
          implied: false,
          installer: "font-maple-mono-nf-cn",
          kind: "software",
          fontFamily: "Maple Mono NF CN",
          fontFamilies: [],
          decision: {
            action: "install",
            reason: "not-installed",
            targets: ["~/Library/Fonts/MapleMono-NF-CN-Regular.ttf"],
          },
        },
      ],
      blockers: [],
      canApply: true,
    };

    const output = plain(
      renderToString(
        createElement(ReviewView, {
          plan,
          columns: 80,
          rows: 24,
          expanded: new Set(["font"]),
        }),
        { columns: 80 }
      )
    );
    expect(output).toContain('font-family = "Maple Mono NF CN"');
    expect(output).toContain("Font activation");
    expect(output).toContain("Suitup does not edit your Ghostty config or font size.");
  });

  test("expands extension file and account details inline during dry-run", () => {
    const source = { namespace: "example", host: "packages.example.invalid", sha256: "a".repeat(64) };
    const settings = {
      id: "extension:example:settings",
      title: "Team settings",
      kind: "config",
      dependencies: [],
      decision: { action: "configure", targets: ["~/settings.json", "~/existing.json"] },
      extension: {
        source,
        account: null,
        files: [
          { operation: "create", target: "~/settings.json", content: '{\n\t"enabled": true\n}' },
          { operation: "keep", target: "~/existing.json", content: "do not show this content" },
        ],
      },
    };
    const account = {
      id: "extension:example:account",
      title: "Team sign-in",
      kind: "account",
      dependencies: [],
      decision: { action: "account", targets: [] },
      extension: {
        source,
        files: [],
        account: { requires: ["example-cli"], script: "exec example-cli sign-in" },
      },
    };
    const selectedIds = [settings.id, account.id];
    const output = plain(renderToString(createElement(ReviewView, {
      plan: { selectedIds, rows: [settings, account], blockers: [], canApply: true },
      dryRun: true,
      columns: 100,
      rows: 32,
      expanded: new Set(selectedIds),
      focusIndex: 1,
    }), { columns: 100 }));

    expect(output).toContain("Optional account actions");
    expect(output).toContain("- Team sign-in");
    expect(output).toContain("Extension: example from packages.example.invalid");
    expect(output).toContain(`SHA-256: ${source.sha256}`);
    expect(output).toContain("Create: ~/settings.json");
    expect(output).toContain('"enabled": true');
    expect(output).toContain("Keep existing: ~/existing.json");
    expect(output).not.toContain("do not show this content");
    expect(output).toContain("Requires: example-cli");
    expect(output).toContain("exec example-cli sign-in");
    expect(output).toContain("d collapse");
    expect(output).toContain("enter confirm preview");
    expect(output).not.toContain("enter apply");
  });

  test("wraps long labels and descriptions in 40:60 columns at both sizes", () => {
    const longPath = `~/.config/${"nospace".repeat(12)}/com.example.preferences.plist`;
    const plan = {
      selectedIds: ["long"],
      rows: [
        {
          id: "long",
          title: "An unusually long configuration choice label that should wrap",
          dependencies: [],
          implied: false,
          installer: "long",
          kind: "config",
          decision: {
            action: "configure",
            reason: "not-configured",
            targets: [longPath, "~/.config/zsh/shared/aliases.zsh"],
          },
        },
      ],
      blockers: [],
      canApply: true,
    };

    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = plain(
        renderToString(createElement(ReviewView, { plan, columns, rows }), { columns })
      );
      const lines = output.split("\n");
      const available = columns - 6;
      const labelWidth = Math.max(10, Math.round(available * 0.4));
      const descWidth = Math.max(10, available - labelWidth);
      const labelLines = wrapLine(plan.rows[0].title, labelWidth - 2).map(
        (line, index) => `${index === 0 ? "+ " : "  "}${line}`
      );
      const descLines = wrapLine(
        `${longPath} and 1 more`,
        descWidth
      );
      const start = lines.findIndex((line) => line.includes(labelLines[0]));

      expect(labelLines.length).toBeGreaterThan(1);
      expect(descLines.length).toBeGreaterThan(1);
      for (let index = 0; index < Math.max(labelLines.length, descLines.length); index += 1) {
        expect(lines[start + index]).toContain(labelLines[index] ?? "");
        if (descLines[index]) expect(lines[start + index]).toContain(descLines[index]);
      }
      expect(output).toContain("enter apply");
      expect(output).toContain("esc cancel");
      expect(lines.length).toBeLessThanOrEqual(rows);
    }

    const tree = ReviewView({ plan, columns: 80, rows: 24 });
    const focusedLines = findElements(
      tree,
      (element) => typeof element.key === "string" && element.key.startsWith("row:long:")
    );
    expect(focusedLines.length).toBeGreaterThan(1);
    for (const line of focusedLines) {
      expect(line.props.backgroundColor).toBe(theme.focus);
      if (line.props.children[1]) {
        expect(line.props.children[1].props.color).toBe(theme.focusMuted);
      }
    }
  });

  test("uses the stronger whole-row focus background with readable text", () => {
    const tree = ReviewView({ plan: mixedPlan(), columns: 80, rows: 24 });
    const focused = findElement(
      tree,
      (element) => typeof element.key === "string" && element.key.startsWith("row:zsh-config:")
    );
    const other = findElement(
      tree,
      (element) => typeof element.key === "string" && element.key.startsWith("row:zinit:")
    );

    expect(focused.props.backgroundColor).toBe(theme.focus);
    expect(focused.props.children[0].props.color).toBe(theme.focusText);
    expect(focused.props.children[1].props.color).toBe(theme.focusMuted);
    expect(other.props.backgroundColor).toBeUndefined();
  });

  test("shows the manual-install reason in the Skipped row and detail", async () => {
    const plan = await planFor(["postman"]);
    const output = plain(
      renderToString(
        createElement(ReviewView, {
          plan,
          columns: 80,
          rows: 24,
          expanded: new Set(["postman"]),
        }),
        { columns: 80 }
      )
    );

    expect(output).toContain("Skipped");
    expect(output).toMatch(/Postman\s+manual install required/);
    expect(output).toContain("manual install required \u2014 Suitup does not install this");
    expect(output).toContain("1. /Applications/Postman.app");
  });

  test("shows the clean rebuild warning without repeating per-row actions", async () => {
    const plan = await planFor(["zsh-config"], async () => ({ configured: true }), {
      rebuild: { home: "/sandbox/home", targets: ["/sandbox/home/.zshrc"] },
    });
    const rebuild = createRebuildPlan({
      files: [{ source: "/repo/zshrc.template", target: "/sandbox/home/.zshrc" }],
      backupDirectory: "~/.local/state/suitup/backups/run-1",
    });
    const output = plain(
      renderToString(
        createElement(ReviewView, {
          plan,
          rebuild,
          columns: 80,
          rows: 24,
          expanded: new Set(["zsh-config"]),
        }),
        { columns: 80 }
      )
    );

    expect(output).toContain("Clean & Install");
    expect(output).toContain("Backup: ~/.local/state/suitup/backups/run-1");
    expect(output).toContain("Restore: ~/.local/state/suitup/backups/run-1");
    expect(output).toContain("/sandbox/home/.zshrc");
    expect(output).toContain("Configuration");
    expect(output).toMatch(/Zsh configuration\s+~\/\.zshrc and \d+ more/);
    expect(output).not.toContain("Write configuration");
    expect(output).toContain("Clean & Install removes these files before this row runs");
    expect(output).toContain("enter apply");
  });

  test("keeps blocked and clean controls visible at 80x24 and 100x32", async () => {
    const densest = await planFor(
      ["zsh-config", "aliases", "p10k", "zinit", "oh-my-zsh", "ghostty-app", "ghostty-theme", "bun", "pnpm"],
      async () => ({})
    );
    const rebuild = createRebuildPlan({
      files: Array.from({ length: 17 }, (_, index) => ({
        source: `/repo/${index}`,
        target: `~/.config/zsh/shared/tools/f${index}.zsh`,
      })),
      backupDirectory: "~/.local/state/suitup/backups/run-1",
    });

    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = plain(
        renderToString(
          createElement(ReviewView, { plan: densest, rebuild, columns, rows }),
          { columns }
        )
      );

      expect(output.split("\n").length).toBeLessThanOrEqual(rows);
      expect(output).toContain("Blocked");
      expect(output).toContain("Conflicting selections");
      expect(output).toContain("Clean & Install");
      expect(output).toContain("Backup:");
      expect(output).toMatch(/and \d+ more file lines/);
      expect(output).toContain("esc exit");
      expect(output).not.toContain("0 blockers");
    }
  });

  test("d expands inline, Tab scrolls the shared viewport, and d collapses", async () => {
    const { stdin, stdout } = ttyStreams(80, 24);
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const press = async (input) => {
      stdin.write(input);
      await new Promise((resolve) => setTimeout(resolve, 40));
    };
    const plan = await planFor(["zsh-config"], async () => ({ configured: false }));
    const pending = reviewPlan({ plan, stdin, stdout });

    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    expect(frame()).toContain("+ Zsh configuration");
    expect(frame()).toContain("d expand");

    await press("d");
    await vi.waitFor(() => expect(frame()).toContain("Files"));
    expect(frame()).toContain("1. ~/.zshrc");
    expect(frame()).toContain("enter apply");
    expect(frame()).toContain("esc cancel");
    expect(frame()).toContain("d collapse");

    await press("\t");
    await vi.waitFor(() => expect(frame()).toContain("~/.config/zsh/shared/prompt.zsh"));
    expect(frame()).toContain("enter apply");

    await press("d");
    await vi.waitFor(() => expect(frame()).not.toContain("Files"));
    expect(frame()).toContain("+ Zsh configuration");
    expect(frame()).toContain("d expand");

    await press("\u001b");
    await expect(pending).resolves.toBe("cancel");
  });

  test("Enter applies an unblocked plan", async () => {
    const { stdin, stdout } = ttyStreams();
    sendAfter(stdin, "\r");

    const result = await reviewPlan({
      plan: await planFor(["zsh-config"], async () => ({ configured: false })),
      stdin,
      stdout,
    });

    expect(result).toBe("apply");
  });

  test("Enter cannot confirm a blocked plan; Esc cancels with an explicit exit hint", async () => {
    const { stdin, stdout } = ttyStreams();
    sendAfter(stdin, "\r");
    sendAfter(stdin, "\u001b", 160);

    const plan = await planFor(["zsh-config", "zinit", "oh-my-zsh"], async () => ({}));
    const output = plain(
      renderToString(
        createElement(ReviewView, { plan, columns: 80, rows: 24 }),
        { columns: 80 }
      )
    );
    expect(output).toContain("Blocked");
    expect(output).toContain("esc exit");
    expect(output).not.toContain("esc back");
    expect(output).not.toContain("0 blockers");

    const result = await reviewPlan({ plan, stdin, stdout });

    expect(result).toBe("cancel");
  });

  test("unblocked review says Escape cancels instead of going back", async () => {
    const plan = await planFor(["zsh-config"], async () => ({ configured: false }));
    const output = plain(
      renderToString(
        createElement(ReviewView, { plan, columns: 80, rows: 24 }),
        { columns: 80 }
      )
    );

    expect(output).toContain("esc cancel");
    expect(output).not.toContain("esc back");
  });
});
