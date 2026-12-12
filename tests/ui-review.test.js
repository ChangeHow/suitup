import { PassThrough } from "node:stream";
import { render, renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { createRebuildPlan } from "../src/setup/rebuild.js";
import { reviewPlan } from "../src/setup/stages/session.js";
import { ReviewApp } from "../src/setup/stages/review/review-view.js";
import { visibleScreen } from "./helpers.js";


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

/** Join only the details-panel column so wrapped copy can be asserted. */
function panelText(value) {
  return plain(value).split("\n").map((line) => {
    const start = line.indexOf("│");
    const end = line.lastIndexOf("│");
    return start >= 0 && end > start ? line.slice(start + 1, end) : "";
  }).join(" ").replace(/\s+/g, " ").trim();
}


async function reviewFrames(plan, { columns = 80, rows = 24, focus = 0, pages = 1, dryRun = false } = {}) {
  const { stdin, stdout } = ttyStreams(columns, rows);
  const chunks = []; stdout.on("data", (chunk) => chunks.push(chunk));
  const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), columns, rows).join("\n");
  const app = render(createElement(ReviewApp, { plan, dryRun, columns, rows, onDone() {} }),
    { stdin, stdout, interactive: true, exitOnCtrlC: false, patchConsole: false });
  const press = async (key) => { stdin.write(key); await new Promise((resolve) => setTimeout(resolve, 80)); };
  try {
    await vi.waitFor(() => expect(frame()).toContain(dryRun ? "enter confirm preview" : (plan.canApply ? "enter apply" : "esc exit")));
    for (let i = 0; i < focus; i += 1) await press("\u001b[B");
    const frames = [frame()];
    for (let i = 1; i < pages; i += 1) { await press("\u001b[C"); frames.push(frame()); }
    return frames.join("\n");
  } finally { app.unmount(); }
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

describe("review screen", () => {
  test.each([[80, 24], [40, 12]])("focus changes the automatic detail pane at %ix%i", async (columns, rows) => {
    const { stdin, stdout } = ttyStreams(columns, rows);
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), columns, rows).join("\n");
    const plan = {
      selectedIds: ["alpha", "beta"],
      rows: [
        { id: "alpha", title: "Alpha", description: "First detail", dependencies: [], decision: { action: "install", targets: ["~/alpha"] } },
        { id: "beta", title: "Beta", description: "Second detail", dependencies: [], decision: { action: "reuse", targets: ["~/beta"] } },
      ],
      blockers: [], canApply: true,
    };
    const pending = reviewPlan({ plan, stdin, stdout });
    try {
      let firstFrame;
      await vi.waitFor(() => {
        firstFrame = frame();
        expect(firstFrame).toContain("~/alpha");
      });
      expect(firstFrame).not.toContain("Peer install");
      expect(firstFrame).not.toMatch(/d (expand|collapse)/);
      const lines = firstFrame.split("\n");
      const panelX = lines.find((line) => line.includes("╭"))?.indexOf("╭");
      if (panelX != null) {
        expect(panelX).toBeGreaterThan(0);
        expect(lines.map((line) => line.slice(0, panelX)).join("\n")).not.toContain("First detail");
        expect(lines.map((line) => line.slice(panelX)).join("\n")).toContain("First detail");
      }
      stdin.write("\u001b[B");
      await vi.waitFor(() => expect(frame()).toContain("~/beta"));
      expect(frame()).not.toContain("~/alpha");
      expect(frame().split("\n").length).toBeLessThanOrEqual(rows);
      stdin.write("\u001b");
      await expect(pending).resolves.toBe("cancel");
    } finally {
      stdin.write("\u0003");
    }
  });

  test("keeps manual and skipped selections in their original groups without action prefixes", async () => {
    const plan = { selectedIds: ["app", "manual", "skipped", "tool"], rows: [
      { id: "app", title: "App", group: "apps", dependencies: [], decision: { action: "install", targets: [] } },
      { id: "manual", title: "Manual app", group: "apps", dependencies: [], decision: { action: "skip", reason: "manual-install", targets: [] } },
      { id: "skipped", title: "Unavailable app", group: "apps", dependencies: [], decision: { action: "skip", reason: "No compatible installer", targets: [] } },
      { id: "tool", title: "Tool", group: "tools", dependencies: [], decision: { action: "reuse", targets: [] } },
    ], blockers: [], canApply: true };
    const output = await reviewFrames(plan, { columns: 100, rows: 32 });
    expect(output).toMatch(/apps[\s\S]*App[\s\S]*Manual app[\s\S]*Unavailable app[\s\S]*tools[\s\S]*Tool/);
    expect(output).not.toMatch(/^\s*Skip \(\d+\)/m);
    expect(output).not.toMatch(/^\s*(?:Install|Configure|Reuse|Skip|Optional account) · /m);
    expect(await reviewFrames(plan, { focus: 1, columns: 100, rows: 32 })).toContain("manual install required");
    expect(await reviewFrames(plan, { focus: 2, columns: 100, rows: 32 })).toContain("No compatible installer");
  });

  test("shows hidden bundle side effects and order-only relationships in focused details", async () => {
    const plan = await planFor([
      "alttab", "alfred-app", "ghostty-app", "ghostty-theme", "ghostty-config",
      "font-monaspace-argon", "font-maple-mono-nf-cn",
    ],
      async (entry) => entry.id === "alttab-app" ? { installed: true } : {});
    const allDetails = (focus) => reviewFrames(plan, { focus, pages: 12, columns: 100, rows: 32 });
    const first = await reviewFrames(plan, { columns: 100, rows: 32 });
    expect(first).toContain(`${plan.selectedIds.length} selected · ${plan.rows.length} tasks`);
    expect(first).not.toMatch(/^\s*(?:Install|Configure|Reuse|Skip) · /m);
    const all = (await Promise.all(plan.rows.map((_, index) => allDetails(index)))).join("\n");
    expect(all).toMatch(/Bundled: AltTab[\s\S]*Action: Reuse/);
    expect(all).toContain("~/Applications/AltTab.app");
    expect(all).toMatch(/Requires: Ghostty App/i);
    expect(all).toMatch(/After:.*Ghostty theme/i);
    expect(first).not.toMatch(/^\s*Spotlight shortcut\s*$/m);
    expect(all).toMatch(/Spotlight/i);
  });

  test("shows a hidden Spotlight task's skip reason without a separate choice", async () => {
    const plan = await planFor(["alfred-app"], async (entry) => entry.id === "spotlight-shortcut"
      ? { blocked: true, blockReason: "Shortcut is managed by policy" } : {});
    expect(plan.rows.find(({ id }) => id === "spotlight-shortcut")?.decision.action).toBe("skip");
    const output = await reviewFrames(plan, { pages: 8, columns: 100, rows: 32 });
    expect(output).not.toMatch(/^\s*Spotlight shortcut\s*$/m);
    expect(output).toContain("Shortcut is managed by policy");
  });

  test("shows an unavailable hidden bundle in its dependent's details", async () => {
    const plan = await planFor(["alttab"], async (entry) => entry.id === "alttab-app"
      ? { blocked: true, blockReason: "AltTab is unavailable on this macOS version" } : {});
    const output = await reviewFrames(plan, { pages: 8 });
    expect(output).toMatch(/Bundled: AltTab[\s\S]*Action: Skip/);
    expect(output).toContain("AltTab is unavailable on this macOS version");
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
        createElement(ReviewApp, {
          plan,
          columns: 80,
          rows: 24,
        }),
        { columns: 80 }
      )
    );
    expect(panelText(output)).toContain('font-family = "Maple Mono NF CN"');
    expect(panelText(output)).toContain("Font activation");
    expect(panelText(output)).toContain("The font installer alone does not edit Ghostty settings.");
  });

  test("shows extension details for the focused row without exposing kept file content", async () => {
    const source = { namespace: "example", host: "packages.example.invalid", sha256: "a".repeat(64) };
    const settings = { id: "settings", title: "Team settings", dependencies: [],
      decision: { action: "configure", targets: [] }, extension: { source, account: null, files: [
        { operation: "create", target: "~/settings.json", content: '{\n\t"enabled": true\n}' },
        { operation: "keep", target: "~/existing.json", content: "do not show this content" },
      ] } };
    const account = { id: "account", title: "Team sign-in", dependencies: [],
      decision: { action: "account", targets: [] }, extension: { source, files: [],
        account: { requires: ["example-cli"], script: "exec example-cli sign-in" } } };
    const plan = { selectedIds: ["settings", "account"], rows: [settings, account], blockers: [], canApply: true };
    const details = (focus) => reviewFrames(plan, { focus, pages: 8, dryRun: true, columns: 100, rows: 32 });
    const files = await details(0);
    expect(panelText(files)).toContain("Extension: example from packages.example.invalid");
    expect(panelText(files).replace(/\s+/g, "")).toContain(`SHA-256:${source.sha256}`);
    expect(panelText(files)).toContain("Create: ~/settings.json");
    expect(panelText(files)).toContain('"enabled": true');
    expect(panelText(files)).toContain("Keep existing: ~/existing.json");
    expect(panelText(files)).not.toContain("do not show this content");
    expect(panelText(await details(1))).toContain("Requires: example-cli");
    expect(panelText(await details(1))).toContain("exec example-cli sign-in");
    expect(files).toContain("enter confirm preview");
  });

  test("keeps long choice labels within the viewport", () => {
    const plan = { selectedIds: ["long", "next"], rows: [
      { id: "long", title: `Long choice ${"設定".repeat(40)}`, description: "First detail", dependencies: [], decision: { action: "configure", targets: [] } },
      { id: "next", title: "Next choice", dependencies: [], decision: { action: "reuse", targets: [] } },
    ], blockers: [], canApply: true };
    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = plain(renderToString(createElement(ReviewApp, { plan, columns, rows }), { columns }));
      expect(output).toMatch(/Long choice .*…/);
      expect(output).toContain("Next choice");
      expect(output.split("\n").length).toBeLessThanOrEqual(rows);
    }
  });



  test("arrows reach skipped choices in their group and show their reason", async () => {
    const { stdin, stdout } = ttyStreams();
    const chunks = []; stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["bitwarden-app", "ghostty-app"], async (entry) =>
      entry.id === "ghostty-app" ? { blocked: true, blockReason: "No compatible installer" } : {});
    const pending = reviewPlan({ plan, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("enter apply"));
      stdin.write("\u001b[B");
      await vi.waitFor(() => expect(frame()).toContain("No compatible installer"));
      stdin.write("\u001b");
      await expect(pending).resolves.toBe("cancel");
    } finally { stdin.write("\u0003"); }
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
        createElement(ReviewApp, {
          plan,
          rebuild,
          columns: 80,
          rows: 24,
        }),
        { columns: 80 }
      )
    );

    expect(output).toContain("Clean & Install");
    expect(output).toContain("Backup: ~/.local/state/suitup/backups/run-1");
    expect(output).toContain("Restore: ~/.local/state/suitup/backups/run-1");
    expect(output).toContain("/sandbox/home/.zshrc");
    expect(output).toContain("Zsh configuration");
    expect(output).not.toContain("Write configuration");
    expect(panelText(output)).toContain("Clean & Install removes these files before this task runs");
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
          createElement(ReviewApp, { plan: densest, rebuild, columns, rows }),
          { columns }
        )
      );

      expect(output.split("\n").length).toBeLessThanOrEqual(rows);
      expect(output.toLowerCase()).toContain("blocked");
      expect(output).toContain("Conflicting selections");
      expect(output).toContain("Clean & Install");
      expect(output).toContain("Backup:");
      expect(output).toContain("esc exit");
      expect(output).not.toContain("0 blockers");
    }
  });

  test("right and left page long focused details", async () => {
    const { stdin, stdout } = ttyStreams(80, 24);
    const chunks = []; stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["zsh-config"], async () => ({ configured: false }));
    const pending = reviewPlan({ plan, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("~/.zshrc"));
      expect(frame()).toContain("←/→ details");
      stdin.write("\u001b[C");
      await vi.waitFor(() => expect(frame()).not.toContain("1. ~/.zshrc"));
      stdin.write("\u001b[D");
      await vi.waitFor(() => expect(frame()).toContain("1. ~/.zshrc"));
      stdin.write("\u001b");
      await expect(pending).resolves.toBe("cancel");
    } finally { stdin.write("\u0003"); }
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
        createElement(ReviewApp, { plan, columns: 80, rows: 24 }),
        { columns: 80 }
      )
    );
    expect(output.toLowerCase()).toContain("blocked");
    expect(output).toContain("Conflicting selections");
    expect(output).toContain("esc exit");
    expect(output).not.toContain("esc back");
    expect(output).not.toContain("0 blockers");

    const result = await reviewPlan({ plan, stdin, stdout });

    expect(result).toBe("cancel");
  });

  test("titles the side details panel with the focused choice, even without details", () => {
    const plan = { selectedIds: Array.from({ length: 14 }, (_, i) => `choice-${i}`),
      rows: Array.from({ length: 14 }, (_, i) => ({ id: `choice-${i}`, title: `Choice ${i}`,
        dependencies: [], decision: { action: "reuse", targets: [] } })), blockers: [], canApply: true };
    const output = plain(renderToString(createElement(ReviewApp, { plan, columns: 80, rows: 24 }), { columns: 80 }));
    expect(output).toContain("Choice 13");
    expect(output).toMatch(/╭─ Choice 0/);
    expect(output).toContain("No additional details.");
    expect(output.split("\n").length).toBeLessThanOrEqual(24);
  });

  test("manual-only selections stay visible and can be confirmed", async () => {
    const { stdin, stdout } = ttyStreams();
    const chunks = []; stdout.on("data", (chunk) => chunks.push(chunk));
    const frame = () => visibleScreen(Buffer.concat(chunks).toString("utf8"), 80, 24).join("\n");
    const plan = await planFor(["manual-app", "manual-tool"]);
    const pending = reviewPlan({ plan, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("manual-app"));
      expect(frame()).toContain("manual-tool");
      stdin.write("\r");
      await expect(pending).resolves.toBe("apply");
    } finally { stdin.write("\u0003"); }
  });

});
