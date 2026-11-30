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
import { visibleScreen } from "./helpers.js";
import {
  DETAIL_PAGE_SIZE,
  paginateLines,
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
const manualCatalog = {
  ...catalog,
  entries: [
    ...catalog.entries,
    ...["manual-app", "manual-tool"].map((id) => ({
      id, label: id, available: true, group: "developer-tools",
      installer: "manual", source: "manual", kind: "software", dependsOn: [], targets: [],
    })),
  ],
};

async function planFor(ids, inspect = async () => ({}), options = {}) {
  return createPlan(manualCatalog, ids, { inspect, ...options });
}

function planWithConflict(ids) {
  const entries = catalog.entries.map((entry) =>
    entry.id === "zinit" ? { ...entry, conflicts: ["bun"] } : entry
  );
  return createPlan({ ...catalog, entries }, ids);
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
  test("summarizes manual guides and groups other skipped rows at the bottom", async () => {
    const plan = await planFor(
      ["zsh-config", "zinit", "homebrew", "itsycal", "manual-app", "manual-tool", "bitwarden-app", "ghostty-app"],
      async (entry) => entry.id === "ghostty-app"
        ? { blocked: true, blockReason: "Ghostty is unavailable on this macOS version" }
        : { installed: entry.id === "homebrew" }
    );
    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = plain(renderToString(createElement(ReviewView, { plan, columns, rows }), { columns }));
      const titles = output.split("\n")
        .filter((line) => /^  ([+ ] (Configure|Install|Reuse|Skip) · |Skip \(\d+\))/.test(line))
        .map((line) => line.replace(/ ─+$/, ""));
      expect(titles).toEqual([
        "    Reuse · Homebrew",
        "  + Configure · Zsh configuration",
        "  + Install · Peer install · Zinit",
        "  + Install · Peer install · Itsycal",
        "  + Install · Bitwarden",
        "  Skip (1)",
        "  + Skip · Ghostty App",
      ]);
      expect(output).toMatch(/8 selected · 8 tasks\n {2}Manual setup guides after setup: 2/);
      expect(output).toMatch(/Zinit\n {6}Plugin manager for the shared Zsh configuration\./);
      expect(output).not.toMatch(/manual-app|manual-tool|manual install required/);
      expect(output).toMatch(/Ghostty App\n {6}Ghostty is unavailable on this macOS version/);
      expect(output).not.toMatch(/requires |~\/\.zshrc|Lines \d/);
      expect(output).toContain("enter apply");
      expect(output.split("\n").length).toBeLessThanOrEqual(rows);
    }
  });

  test("shows hidden bundles and order-only relationships only in details", async () => {
    const plan = await planFor(
      ["alttab", "alfred-app", "ghostty-app", "ghostty-theme", "ghostty-config"],
      async (entry) => entry.id === "alttab-app" ? { installed: true } : {}
    );
    const render = (expanded) => plain(renderToString(createElement(ReviewView, {
      plan, expanded, columns: 100, rows: 32,
    }), { columns: 100 }));
    const collapsed = render(new Set());
    expect(collapsed).toContain("5 selected · 7 tasks");
    expect(collapsed).toContain("Configure · Peer install · AltTab");
    expect(collapsed).not.toContain("Reuse · AltTab");
    expect(collapsed).toContain("Configure · Spotlight shortcut");
    expect(collapsed).not.toContain("Peer install · Spotlight shortcut");
    expect(collapsed).not.toMatch(/requires |after Alfred|after Ghostty theme|AltTab\.app/);

    const expanded = render(new Set(["alttab", "ghostty-config", "spotlight-shortcut"]));
    expect(expanded).toContain("Bundled: Reuse · AltTab");
    expect(expanded).toContain("1. ~/Applications/AltTab.app");
    expect(expanded).toContain("requires Ghostty App");
    expect(expanded).toContain("after Ghostty theme");
    expect(expanded).toContain("after Alfred");
  });

  test("does not create a Skip section when only an implied bundle is skipped", async () => {
    const plan = await planFor(["alttab"], async (entry) => entry.id === "alttab-app"
      ? { blocked: true, blockReason: "AltTab is unavailable on this macOS version" }
      : {}
    );
    const output = plain(renderToString(createElement(ReviewView, {
      plan, expanded: new Set(["alttab"]),
    }), { columns: 80 }));
    expect(output).toContain("Configure · Peer install · AltTab");
    expect(output).toContain("Bundled: Skip · AltTab");
    expect(output).toContain("AltTab is unavailable on this macOS version");
    expect(output).not.toMatch(/^  Skip /m);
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

    expect(output).toContain("Optional account · Team sign-in");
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

  test("truncates long collapsed labels and descriptions to one visual line each", () => {
    const plan = {
      selectedIds: ["long"],
      rows: [
        {
          id: "long",
          title: `Long choice ${"設定".repeat(40)}`,
          description: `Short explanation\n${"日本語".repeat(40)}`,
          dependencies: [],
          decision: { action: "configure", targets: [] },
        },
        { id: "next", title: "Next choice", decision: { action: "reuse", targets: [] } },
      ],
      blockers: [],
      canApply: true,
    };

    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = plain(
        renderToString(createElement(ReviewView, { plan, columns, rows }), { columns })
      );
      const lines = output.split("\n");
      const start = lines.findIndex((line) => line.includes("Configure · Long choice"));
      expect(lines[start]).toMatch(/…$/);
      expect(lines[start + 1]).toMatch(/^ {6}Short explanation 日本語.*…$/);
      expect(lines[start + 2]).toBe("    Reuse · Next choice");
      expect(output).toContain("enter apply");
      expect(output).toContain("esc cancel");
      expect(lines.length).toBeLessThanOrEqual(rows);
    }

  });

  test("keeps green Install, yellow Peer install and a bright label when focused or expanded", async () => {
    const plan = await planFor(
      ["homebrew", "itsycal"],
      async (entry) => ({ installed: entry.id === "homebrew" })
    );
    const collapsed = ReviewView({ plan, columns: 80, rows: 24 });
    const expanded = ReviewView({ plan, columns: 80, rows: 24, focusIndex: 1, expanded: new Set(["itsycal"]) });
    for (const [tree, background] of [[collapsed, undefined], [expanded, theme.focus]]) {
      const [title, description] = findElements(tree, (element) => element.key?.endsWith(":itsycal"));
      const colors = findElements(title, (element) => Boolean(element.props?.color))
        .map((element) => element.props.color);
      expect(colors).toEqual([theme.text, theme.green, theme.yellow]);
      expect(title.props.backgroundColor).toBe(background);
      expect(description.props.backgroundColor).toBe(background);
      expect(description.props.children.props.color).toBe(theme.focusMuted);
    }
  });

  test("arrows cross the Skip heading and d expands the focused skip reason inline", async () => {
    const { stdin, stdout } = ttyStreams();
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["manual-app", "bitwarden-app", "ghostty-app"], async (entry) =>
      entry.id === "ghostty-app" ? { blocked: true, blockReason: "No compatible installer" } : {}
    );
    const pending = reviewPlan({ plan, stdin, stdout });
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    expect(frame()).toMatch(/Skip \(1\)[^\n]*\n  \+ Skip · Ghostty App\n {6}No compatible installer/);

    stdin.write("\u001b[B");
    await new Promise((resolve) => setTimeout(resolve, 40));
    stdin.write("d");
    await vi.waitFor(() => expect(frame()).toContain("1. ~/Applications/Ghostty.app"));
    expect(frame()).toContain("No compatible installer");
    expect(frame()).toContain("- Skip · Ghostty App");
    expect(frame()).toContain("d collapse");

    stdin.write("d");
    await vi.waitFor(() => expect(frame()).not.toContain("1. ~/Applications/Ghostty.app"));
    expect(frame()).toMatch(/Skip \(1\)[^\n]*\n  \+ Skip · Ghostty App/);
    stdin.write("\u001b");
    await expect(pending).resolves.toBe("cancel");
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
    expect(output).toContain("Configure · Zsh configuration");
    expect(output).not.toContain("Write configuration");
    expect(output).toContain("Clean & Install removes these files before this row runs");
    expect(output).toContain("enter apply");
  });

  test("keeps blocked and clean controls visible at 80x24 and 100x32", async () => {
    const densest = await planWithConflict(
      ["zsh-config", "aliases", "zinit", "ghostty-app", "ghostty-theme", "bun", "pnpm"]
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
    expect(frame()).toContain("Configure · Zsh configuration");
    expect(frame()).toContain("d expand");
    expect(frame()).not.toContain("~/.zshrc");

    await press("d");
    await vi.waitFor(() => expect(frame()).toContain("Files"));
    expect(frame()).toContain("1. ~/.zshrc");
    expect(frame()).toContain("enter apply");
    expect(frame()).toContain("esc cancel");
    expect(frame()).toContain("d collapse");

    await press("\t");
    await vi.waitFor(() => expect(frame()).toContain("~/.config/zsh/shared/prompt.zsh"));
    expect(frame()).toMatch(/Lines \d+–\d+ of \d+/);
    expect(frame()).toContain("enter apply");

    await press("d");
    await vi.waitFor(() => expect(frame()).not.toContain("Files"));
    expect(frame()).toContain("Configure · Zsh configuration");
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

    const plan = await planWithConflict(["zsh-config", "zinit", "bun"]);
    const output = plain(
      renderToString(
        createElement(ReviewView, { plan, columns: 80, rows: 24 }),
        { columns: 80 }
      )
    );
    expect(output).toContain("Blocked");
    expect(output).toMatch(/Skip \(2\)[\s\S]*Skip · Peer install · Zinit[\s\S]*Skip · Bun[\s\S]*\n  Blocked\n/);
    expect(output).toContain("esc exit");
    expect(output).not.toContain("esc back");
    expect(output).not.toContain("0 blockers");

    const result = await reviewPlan({ plan, stdin, stdout });

    expect(result).toBe("cancel");
  });

  test("d leaves the indicator blank when Review has no additional details", async () => {
    const { stdin, stdout } = ttyStreams();
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["homebrew"], async () => ({ blocked: true, blockReason: "No compatible installer" }));
    const pending = reviewPlan({ plan, stdin, stdout });
    await vi.waitFor(() => expect(frame()).toContain("esc cancel"));
    expect(frame()).not.toContain("esc back");
    expect(frame()).toMatch(/\n {4}Skip · Homebrew\n {6}No compatible installer/);
    expect(frame()).not.toMatch(/d (expand|collapse)/);
    const collapsed = frame();
    stdin.write("d");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(frame()).toBe(collapsed);
    stdin.write("\u001b");
    await expect(pending).resolves.toBe("cancel");
  });

  test("a manual-only selection has just the guide count and can be confirmed", async () => {
    const { stdin, stdout } = ttyStreams();
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["manual-app", "manual-tool"]);
    const pending = reviewPlan({ plan, stdin, stdout });
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    expect(frame()).toContain("2 selected · 2 tasks");
    expect(frame()).toContain("Manual setup guides after setup: 2");
    expect(frame()).not.toMatch(/Skip|Blocked|No components selected|manual-app|manual-tool|d expand|tab page/);
    stdin.write("\r");
    await expect(pending).resolves.toBe("apply");
  });
});
