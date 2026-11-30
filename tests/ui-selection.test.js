import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { fetchExtension } from "../src/setup/extension.js";
import { chooseSetup } from "../src/setup/stages/session.js";
import {
  hasManagedFiles,
  managedFiles,
  reentryChoices,
  resolveInitialSelection,
  selectionTree,
  toggleSelection,
  visibleSelection,
} from "../src/setup/stages/options/selection.js";
import { SelectionView } from "../src/setup/stages/options/selection-view.js";
import { theme } from "../src/setup/shared/theme.js";
import { visibleScreen } from "./helpers.js";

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

function fixtureCatalog() {
  const entry = (id, extra = {}) => ({
    id,
    label: id,
    description: `${id} description`,
    group: "ghostty",
    defaultOnFresh: false,
    available: true,
    dependsOn: [],
    targets: [],
    resources: [],
    installer: null,
    kind: "software",
    order: 0,
    ...extra,
  });
  return {
    entries: [
      entry("ghostty-app", { label: "Ghostty App", defaultOnFresh: true }),
      entry("ghostty-config", { label: "Ghostty configuration", kind: "config", dependsOn: ["ghostty-app"] }),
      entry("ghostty-theme", { label: "Ghostty theme", kind: "config", dependsOn: ["ghostty-app"] }),
    ],
    groups: [{ id: "ghostty", label: "Ghostty", selectable: false, order: 0 }],
  };
}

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

async function press(stdin, key) {
  stdin.write(key);
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe("selection state", () => {
  test("fresh prechecks apply only with no saved history", () => {
    const catalog = fixtureCatalog();

    expect(resolveInitialSelection({ catalog })).toEqual({
      selectedIds: ["ghostty-app"],
      clean: false,
    });
    expect(resolveInitialSelection({ catalog, previous: { selectedIds: [] } })).toEqual({
      selectedIds: [],
      clean: false,
    });
    expect(
      resolveInitialSelection({ catalog, previous: { selectedIds: ["ghostty-theme"] } })
    ).toEqual({ selectedIds: ["ghostty-theme"], clean: false });
  });

  test("toggling keeps independent choices and supports an empty result", () => {
    const tree = selectionTree(fixtureCatalog());
    const { selectedIds } = toggleSelection(tree, ["ghostty-app"], "ghostty-config");
    expect(selectedIds).toEqual(["ghostty-app", "ghostty-config"]);
    expect(toggleSelection(tree, selectedIds, "ghostty-app")).toEqual({
      selectedIds,
      notice: "Required by Ghostty configuration. Uncheck it first.",
    });
    const withoutChild = toggleSelection(tree, selectedIds, "ghostty-config").selectedIds;
    expect(withoutChild).toEqual(["ghostty-app"]);
    expect(toggleSelection(tree, withoutChild, "ghostty-app").selectedIds).toEqual([]);
  });

  test("the shipped macOS defaults stay complete with Homebrew and Itsycal unchecked", async () => {
    const catalog = loadCatalog({ platform: "darwin" });
    const { selectedIds } = resolveInitialSelection({ catalog });
    expect(selectedIds).toEqual([
      "zsh-config", "aliases", "p10k", "zinit", "zsh-autosuggestions", "zsh-syntax-highlighting",
      "ghostty-app", "openchamber-desktop", "vscode-app", "chrome-app", "fnm-node", "bun",
      "pnpm", "commitizen", "git-cz", "vscode-code",
    ]);
    const plan = await createPlan(catalog, selectedIds);
    expect(plan.canApply).toBe(true);
    expect(plan.rows.every(({ implied }) => !implied)).toBe(true);
  });

  test("names every transitive prerequisite and locks an indirect prerequisite", () => {
    const tree = selectionTree(loadCatalog({ platform: "darwin" }));
    expect(toggleSelection(tree, [], "git-cz")).toEqual({
      selectedIds: [],
      notice: "Select Commitizen, fnm and Node.js first.",
    });
    const selectedIds = ["fnm-node", "commitizen", "git-cz"];
    expect(toggleSelection(tree, selectedIds, "fnm-node")).toMatchObject({ selectedIds });
    expect(toggleSelection(tree, ["fnm-node", "git-cz"], "fnm-node").notice)
      .toBe("Required by git-cz. Uncheck it first.");
    expect(toggleSelection(tree, ["git-cz"], "git-cz").selectedIds).toEqual([]);
    expect(toggleSelection(tree, [], "alttab").selectedIds).toEqual(["alttab"]);
  });

  test("reentry choices appear only with managed files, and Previous only with history", () => {
    expect(reentryChoices({ previous: { selectedIds: [] } })).toEqual([]);
    expect(
      reentryChoices({ hasManagedFiles: true }).map((choice) => choice.id)
    ).toEqual(["reselect", "clean"]);
    expect(
      reentryChoices({
        previous: { selectedIds: ["ghostty-app"] },
        hasManagedFiles: true,
      }).map((choice) => choice.id)
    ).toEqual(["previous", "reselect", "clean"]);
  });

  test("recognized managed files can be a list or a {files} proposal", () => {
    expect(managedFiles(["~/.zshrc", { target: "~/.config/zsh/core/env.zsh" }])).toEqual([
      "~/.zshrc",
      "~/.config/zsh/core/env.zsh",
    ]);
    expect(managedFiles({ files: ["~/.zshrc"] })).toEqual(["~/.zshrc"]);
    expect(hasManagedFiles(false)).toBe(false);
    expect(hasManagedFiles([])).toBe(false);
    expect(hasManagedFiles({ files: [] })).toBe(false);
    expect(hasManagedFiles({ files: ["~/.zshrc"] })).toBe(true);
  });

  test("hidden bundle dependencies never appear as checkboxes or fresh defaults", () => {
    const catalog = fixtureCatalog();
    catalog.entries.push({
      ...catalog.entries[0],
      id: "alttab-app",
      label: "alttab-app",
      selectable: false,
      defaultOnFresh: true,
    });

    const { items } = visibleSelection(catalog, 0, 20);
    const choices = items
      .filter((item) => item.type === "entry")
      .map((item) => item.entry.id);

    expect(choices).not.toContain("alttab-app");
    expect(resolveInitialSelection({ catalog }).selectedIds).not.toContain("alttab-app");
  });

  test("the Ghostty heading is not focusable and setup options nest under its app", () => {
    const catalog = fixtureCatalog();
    const focus = catalog.entries.findIndex((entry) => entry.id === "ghostty-app");
    const { items } = visibleSelection(catalog, focus, 20);

    expect(items[0]).toMatchObject({ type: "group", label: "Ghostty" });
    expect(items.slice(1).map((item) => [item.type, item.entry.id, item.depth])).toEqual([
      ["entry", "ghostty-app", 0],
      ["entry", "ghostty-config", 1],
      ["entry", "ghostty-theme", 1],
    ]);
  });

  test("refuses new effective manager conflicts and lets a saved conflict be cleared", () => {
    const tree = selectionTree(loadCatalog({ platform: "darwin" }));
    const alternate = ["zsh-config", "oh-my-zsh"];
    expect(toggleSelection(tree, alternate, "zinit")).toEqual({
      selectedIds: alternate,
      notice: "Zinit conflicts with Oh My Zsh. Uncheck one choice.",
    });
    expect(
      toggleSelection(tree, ["zsh-config", "zinit", "oh-my-zsh"], "oh-my-zsh").selectedIds
    ).toEqual(["zsh-config", "zinit"]);
  });

  test("keeps Fonts and Agents in their own ordered groups and nests visible plugins", () => {
    const { entries } = selectionTree(loadCatalog({ platform: "darwin" }));
    const choicesIn = (group) => entries.filter(({ entry }) => entry.group === group)
      .map(({ entry }) => entry.id);
    expect(choicesIn("fonts")).toEqual(["font-maple-mono-nf-cn", "font-monaspace", "font-space-mono"]);
    expect(choicesIn("agents")).toEqual(["opencode-tui", "codex"]);
    const zinit = entries.findIndex(({ entry }) => entry.id === "zinit");
    expect(entries.slice(zinit, zinit + 3).map(({ entry, depth }) => [entry.id, depth])).toEqual([
      ["zinit", 1],
      ["zsh-autosuggestions", 2],
      ["zsh-syntax-highlighting", 2],
    ]);
    expect(entries.filter(({ entry }) => ["fnm-node", "commitizen", "git-cz"].includes(entry.id))
      .map(({ entry, depth }) => [entry.id, depth])).toEqual([
      ["fnm-node", 0],
      ["commitizen", 1],
      ["git-cz", 2],
    ]);
  });
});

describe("selection screen", () => {
  test("renders no focus arrow, one-column child indent, and always-visible descriptions", () => {
    const catalog = fixtureCatalog();
    const focusIndex = catalog.entries.findIndex((entry) => entry.id === "ghostty-app");
    const output = renderToString(
      createElement(SelectionView, {
        catalog,
        selectedIds: ["ghostty-app"],
        focusIndex,
        columns: 80,
        rows: 24,
      }),
      { columns: 80 }
    );
    const lines = output.split("\n");

    expect(output).not.toContain("\u276f");
    expect(lines).toContain("  Ghostty");
    expect(lines).toContain("   \u25a0 Ghostty App");
    expect(lines).toContain("     \u25a1 Ghostty configuration");
    expect(lines).toContain("     ghostty-app description");
    expect(output).toContain("1 selected");
  });

  test("focused row uses the stronger whole-row background and readable text", () => {
    const tree = SelectionView({
      catalog: fixtureCatalog(),
      selectedIds: ["ghostty-app"],
      focusIndex: 0,
      columns: 80,
      rows: 24,
    });
    const row = findElement(tree, (element) => element.key === "ghostty-app");
    const [primary, secondary] = row.props.children;

    expect(row.props.backgroundColor).toBe(theme.focus);
    expect(primary.props.color).toBe(theme.focusText);
    expect(secondary.props.color).toBe(theme.focusMuted);
  });

  test.each([[80, 24], [100, 32]])("shows every stock description in full at %ix%i", (columns, rows) => {
    const catalog = loadCatalog({ platform: "darwin" });
    const tree = selectionTree(catalog);
    for (const { entry, index, depth } of tree.entries) {
      const lines = renderToString(createElement(SelectionView, {
        catalog, tree, selectedIds: [], focusIndex: index, columns, rows: rows - 2,
      }), { columns }).split("\n");
      const at = lines.findIndex((line) => line.trim() === `□ ${entry.label}`);
      const indent = " ".repeat(5 + 2 * depth);
      const description = [];
      for (const line of lines.slice(at + 1, at + 4)) {
        if (!line.startsWith(indent) || /^\s*[■□] /.test(line)) break;
        description.push(line.trim());
      }

      expect(at, entry.id).toBeGreaterThan(0);
      expect(description.length, entry.id).toBeLessThanOrEqual(2);
      expect(description.join(" "), entry.id).toBe(entry.description);
      expect(entry.description).not.toContain("…");
      expect([...entry.description].length).toBeLessThanOrEqual(200);
      expect(lines.length).toBeLessThanOrEqual(rows - 2);
      expect(lines.findLast((line) => line.trim())).toContain("space toggle");
    }
  });

  test("a supported long CJK extension description uses two complete terminal rows without an ellipsis", async () => {
    const description = "這是企業延伸設定說明".repeat(16);
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      version: 1,
      id: "example",
      label: "Example",
      entries: [{
        id: "prefs",
        label: "Workspace preferences",
        description,
        files: [{ path: "settings.json", content: "{}\n" }],
      }],
    })));
    let extension;
    try {
      extension = await fetchExtension(new URL("https://fixture.invalid/extension.json"));
    } finally {
      request.mockRestore();
    }
    const catalog = loadCatalog({ platform: "darwin", extension });
    const tree = selectionTree(catalog);
    for (const columns of [80, 100]) {
      const lines = renderToString(createElement(SelectionView, {
        catalog, tree, selectedIds: [], focusIndex: tree.entries.length - 1, columns, rows: 22,
      }), { columns }).split("\n");
      const start = lines.findIndex((line) => line.includes("□ Workspace preferences")) + 1;
      const visible = lines.slice(start, start + 2).map((line) => line.trim());
      expect(lines).toContain("  Extension: Example");
      const charsPerLine = Math.floor((columns - 7) / 2);
      expect(visible).toEqual([
        description.slice(0, charsPerLine),
        description.slice(charsPerLine, charsPerLine * 2),
      ]);
      expect(lines[start + 2]).toBe("");
      expect(lines.findLast((line) => line.trim())).toContain("space toggle");
    }
  });

  test("keys require an explicitly checked Ghostty App before adding its configuration", async () => {
    const catalog = fixtureCatalog();
    const { stdin, stdout } = ttyStreams();
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 80, 24).join("\n");
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen()).toContain("Nothing selected"));
      await press(stdin, "\u001b[B");
      await press(stdin, " ");
      expect(screen()).toContain("Select Ghostty App first.");
      expect(screen()).toContain("   □ Ghostty App\n");
      expect(screen()).toContain("     □ Ghostty configuration\n");
      await press(stdin, "\u001b[A");
      await press(stdin, " ");
      await press(stdin, "\u001b[B");
      await press(stdin, " ");
      await vi.waitFor(() => expect(screen()).toContain("2 selected"));
      expect(screen()).toContain("   ■ Ghostty App\n");
      expect(screen()).toContain("     ■ Ghostty configuration\n");
      expect(screen()).toContain("     □ Ghostty theme\n");

      await press(stdin, "\u001b[A");
      await vi.waitFor(() => expect(screen()).toContain("Required by Ghostty configuration"));
      await press(stdin, " ");
      expect(screen()).toContain("2 selected");

      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(screen()).not.toContain("Required by Ghostty configuration"));
      stdin.write(" ");
      await vi.waitFor(() => expect(screen()).toContain("1 selected"));
      expect(screen()).toContain("   ■ Ghostty App\n");

      stdin.write(" ");
      await vi.waitFor(() => expect(screen()).toContain("2 selected"));
      stdin.write("\r");
      await expect(pending).resolves.toEqual({ selectedIds: ["ghostty-app", "ghostty-config"], clean: false });
    } finally {
      stdin.write("\u0003");
    }
  });

  test("keys reject a new Oh My Zsh conflict without unchecking the saved manager", async () => {
    const shipped = loadCatalog({ platform: "darwin" });
    const catalog = {
      ...shipped,
      entries: shipped.entries.filter(({ group }) => group === "shell"),
      groups: shipped.groups.filter(({ id }) => id === "shell"),
    };
    const { stdin, stdout } = ttyStreams(100, 32);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 100, 32).join("\n");
    const previous = { selectedIds: ["zsh-config", "oh-my-zsh"] };
    const pending = chooseSetup({ catalog, previous, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen()).toContain("■ Oh My Zsh"));
      const index = selectionTree(catalog).entries.findIndex(({ entry }) => entry.id === "zinit");
      for (let step = 0; step < index; step += 1) await press(stdin, "\u001b[B");
      stdin.write(" ");
      await vi.waitFor(() => expect(screen()).toContain("Zinit conflicts with Oh My Zsh"));
      expect(screen()).toContain("■ Oh My Zsh");
      expect(screen()).toContain("□ Zinit");
      expect(screen()).toContain("□ zsh-autosuggestions");
      stdin.write("\r");
      await expect(pending).resolves.toEqual({ selectedIds: previous.selectedIds, clean: false });
    } finally {
      stdin.write("\u0003");
    }
  });

  test("a saved empty selection does not reapply fresh prechecks", async () => {
    const { stdin, stdout } = ttyStreams();
    sendAfter(stdin, "\r");

    const result = await chooseSetup({
      catalog: fixtureCatalog(),
      previous: { selectedIds: [] },
      stdin,
      stdout,
    });

    expect(result).toEqual({ selectedIds: [], clean: false });
  });
});
