import { PassThrough } from "node:stream";
import { describe, expect, test, vi } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { choiceDetail } from "../src/setup/choice-details.js";
import { requiredChoices } from "../src/setup/dependencies.js";
import { createPlan } from "../src/setup/plan.js";
import { createEngine } from "../src/setup/engine.js";
import { fetchExtension } from "../src/setup/extension.js";
import { chooseSetup } from "../src/setup/stages/session.js";
import {
  hasManagedFiles,
  managedFiles,
  reentryChoices,
  resolveInitialSelection,
  selectionTree,
  toggleSelection,
} from "../src/setup/stages/options/selection.js";
import { visibleScreen } from "./helpers.js";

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

function ghosttyCatalog() {
  const shipped = loadCatalog({ platform: "darwin" });
  return {
    ...shipped,
    entries: shipped.entries.filter(({ group }) => group === "ghostty"),
    groups: shipped.groups.filter(({ id }) => id === "ghostty"),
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
      "pnpm", "vim-config", "commitizen", "git-cz", "vscode-code",
    ]);
    const plan = await createPlan(catalog, selectedIds);
    expect(plan.canApply).toBe(true);
    expect(plan.rows.filter(({ implied }) => implied).map(({ id }) => id)).toEqual(["vim-preset"]);
  });

  test("automatically selects and reclaims transitive prerequisites, preserving shared and manual checks", () => {
    const tree = selectionTree(loadCatalog({ platform: "darwin" }));
    const selected = toggleSelection(tree, ["bat"], "fzf");
    expect(new Set(selected.selectedIds)).toEqual(new Set(["fzf", "fd", "bat", "eza", "homebrew"]));
    expect(new Set(selected.autoSelectedIds)).toEqual(new Set(["fd", "eza", "homebrew"]));
    const shared = toggleSelection(tree, selected.selectedIds, "jq", selected.autoSelectedIds);
    const removed = toggleSelection(tree, shared.selectedIds, "fzf", shared.autoSelectedIds);
    expect(new Set(removed.selectedIds)).toEqual(new Set(["bat", "jq", "homebrew"]));
    const final = toggleSelection(tree, removed.selectedIds, "jq", removed.autoSelectedIds);
    expect(final.selectedIds).toEqual(["bat"]);
    expect(final.autoSelectedIds).toBeUndefined();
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

  test("P10k automatically selects Zinit and locks it while selected", () => {
    const tree = selectionTree(loadCatalog({ platform: "darwin" }));
    expect(toggleSelection(tree, ["zsh-config"], "p10k")).toMatchObject({
      selectedIds: ["zsh-config", "p10k", "zinit"],
      autoSelectedIds: ["zinit"],
    });
    expect(toggleSelection(tree, ["zsh-config", "zinit", "p10k"], "zinit")).toEqual({
      selectedIds: ["zsh-config", "zinit", "p10k"],
      notice: "Required by Powerlevel10k. Uncheck it first.",
    });
  });

  test("keeps Fonts and Agents in their own ordered groups and nests visible plugins", () => {
    const { entries } = selectionTree(loadCatalog({ platform: "darwin" }));
    const choicesIn = (group) => entries.filter(({ entry }) => entry.group === group)
      .map(({ entry }) => entry.id);
    expect(choicesIn("fonts")).toEqual(["font-maple-mono-nf-cn", "font-monaspace", "font-space-mono"]);
    expect(choicesIn("agents")).toEqual(["opencode-tui", "codex"]);
    const zinit = entries.findIndex(({ entry }) => entry.id === "zinit");
    expect(entries.slice(zinit, zinit + 4).map(({ entry, depth }) => [entry.id, depth])).toEqual([
      ["zinit", 1],
      ["p10k", 2],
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

describe("focused choice details", () => {
  test("keeps list rows to names and requirements and puts behavior and references in the panel", async () => {
    const catalog = ghosttyCatalog();
    const { stdin, stdout } = ttyStreams(100, 30);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 100, 30);
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame().join("\n")).toContain("□ Ghostty App"));
      await press(stdin, "\u001b[B");
      let lines;
      await vi.waitFor(() => {
        lines = frame();
        const screen = lines.join("\n");
        expect(screen).toContain("□ Ghostty configuration");
        expect(screen).toContain("Writes Suitup-owned Ghostty config layers");
      });
      const panelX = lines.find((line) => line.includes("╭"))?.indexOf("╭");
      expect(panelX).toBeGreaterThan(0);
      const list = lines.map((line) => line.slice(0, panelX)).join("\n");
      const panel = lines.map((line) => line.slice(panelX)).join("\n");
      expect(list).toContain("□ Ghostty configuration");
      expect(list).toContain("Requires: Ghostty App");
      expect(list).not.toContain("Window and keybinding defaults");
      expect(panel).toContain("Window and keybinding defaults");
      expect(panel).toContain("Writes Suitup-owned Ghostty config layers");
      expect(panel).toContain("Home: https://ghostty.org/");
      expect(panel).toContain("Docs: https://ghostty.org/docs/config/reference");
      expect(lines.join("\n")).not.toContain("…");
    } finally {
      stdin.write("\u0003");
      await pending;
    }
  });

  test("stacks readable long details below the list at 40x12", async () => {
    const catalog = ghosttyCatalog();
    const { stdin, stdout } = ttyStreams(40, 12);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 40, 12);
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame().join("\n")).toContain("□ Ghostty App"));
      await press(stdin, "\u001b[B");
      await press(stdin, "\u001b[B");
      let lines;
      await vi.waitFor(() => {
        lines = frame();
        const screen = lines.join("\n");
        expect(screen).toContain("□ Ghostty theme");
        expect(screen).toContain("Palette only");
      });
      const detailsAt = lines.findIndex((line) => line.trim().startsWith("Details"));
      expect(detailsAt).toBeGreaterThan(0);
      expect(lines.slice(0, detailsAt).join("\n")).not.toContain("Palette only");
      let seen = frame().join("\n");
      for (let page = 0; page < 10; page += 1) {
        await press(stdin, "\u001b[C");
        seen += `\n${frame().join("\n")}`;
      }
      expect(seen).toContain("Writes only the palette file");
      expect(seen).toContain("add theme = suitup yourself.");
      const flat = seen.replace(/[│\s]/g, "");
      expect(flat).toContain("Home:https://ghostty.org/");
      expect(flat).toContain("Docs:https://ghostty.org/docs/config/reference");
    } finally {
      stdin.write("\u0003");
      await pending;
    }
  });

  test("pages long focused details with left and right arrows", async () => {
    const catalog = ghosttyCatalog();
    const { stdin, stdout } = ttyStreams(100, 12);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 100, 12).join("\n");
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("□ Ghostty App"));
      await press(stdin, "\u001b[B");
      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(frame()).toMatch(/╭─ Ghostty theme · 1\/\d/));
      await press(stdin, "\u001b[C");
      await vi.waitFor(() => expect(frame()).toMatch(/╭─ Ghostty theme · 2\/\d/));
      await press(stdin, "\u001b[D");
      await vi.waitFor(() => expect(frame()).toMatch(/╭─ Ghostty theme · 1\/\d/));
    } finally {
      stdin.write("\u0003");
      await pending;
    }
  });

  test("gives every built-in selectable choice specific details and https links", () => {
    const catalog = loadCatalog({ platform: "darwin" });
    const selectable = catalog.entries.filter((entry) => entry.selectable !== false);
    expect(selectable.length).toBeGreaterThan(0);
    for (const entry of selectable) {
      const detail = choiceDetail(entry);
      expect(detail, entry.id).not.toBeNull();
      expect(detail.paragraphs.join(" ").length, entry.id).toBeGreaterThan(40);
      for (const link of [detail.home, detail.docs].filter(Boolean)) {
        expect(link, entry.id).toMatch(/^https:\/\//);
      }
    }
    expect(choiceDetail({ id: "extension-choice" })).toBeNull();
  });
});

describe("selection screen", () => {
  test.each(["fresh", "Previous selections"])("%s shows every visible prerequisite before its dependent", async (route) => {
    const catalog = loadCatalog({ platform: "darwin" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));
    const visible = catalog.entries.filter((entry) => entry.selectable);
    const { stdin, stdout } = ttyStreams(100, 200);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 100, 200);
    const saved = route === "Previous selections";
    const pending = chooseSetup({
      catalog, stdin, stdout, previous: saved ? { selectedIds: ["fzf"] } : null, hasManagedFiles: saved,
    });
    try {
      if (saved) {
        await vi.waitFor(() => expect(screen().join("\n")).toContain("Previous selections"));
        await press(stdin, "\r");
      }
      await vi.waitFor(() => expect(screen().join("\n")).toContain(`${saved ? "■" : "□"} fzf`));
      const labels = screen().flatMap((line) =>
        (line.split("│")[0].trim().match(/^[□■] (.+)$/)?.slice(1) ?? [])
      );
      expect([...labels].sort()).toEqual(visible.map((entry) => entry.label).sort());
      for (const entry of visible) {
        for (const id of requiredChoices(byId, entry.id)) {
          const prerequisite = byId.get(id).label;
          expect(labels.indexOf(prerequisite), `${prerequisite} before ${entry.label}`)
            .toBeLessThan(labels.indexOf(entry.label));
        }
      }
    } finally {
      stdin.write("\u0003");
      await pending;
    }
  });

  test.each([80, 100])("shows a long CJK extension description at %i columns", async (columns) => {
    const description = "這是企業延伸設定說明".repeat(16);
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      version: 1, id: "example", label: "Example", entries: [{ id: "prefs", label: "Workspace preferences",
        description, files: [{ path: "settings.json", content: "{}\n" }] }],
    })));
    let extension;
    try { extension = await fetchExtension(new URL("https://fixture.invalid/extension.json")); }
    finally { request.mockRestore(); }
    const shipped = loadCatalog({ platform: "darwin", extension });
    const catalog = { ...shipped, entries: shipped.entries.filter((entry) => entry.label === "Workspace preferences") };
    const { stdin, stdout } = ttyStreams(columns, 24);
    let text = ""; stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, columns, 24).join("\n");
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("Workspace preferences"));
      const detail = frame().split("\n").filter((line) => line.includes("│"))
        .map((line) => line.replace(/^[^│]*│|│[^│]*$/g, "").trim()).join("");
      expect(detail).toContain(description);
      expect(frame()).not.toContain("…");
      stdin.write("\r");
      await pending;
    } finally { stdin.write("\u0003"); }
  });

  test("ctrl+n and ctrl+p move the picker focus like down and up", async () => {
    const catalog = ghosttyCatalog();
    const { stdin, stdout } = ttyStreams(100, 30);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 100, 30).join("\n");
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(frame()).toContain("╭─ Ghostty App"));
      await press(stdin, "\u000e");
      await vi.waitFor(() => expect(frame()).toContain("╭─ Ghostty configuration"));
      await press(stdin, "\u0010");
      await vi.waitFor(() => expect(frame()).toContain("╭─ Ghostty App"));
    } finally {
      stdin.write("\u0003");
      await pending;
    }
  });

  test("keys automatically select and reclaim a Ghostty prerequisite", async () => {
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
      await vi.waitFor(() => expect(screen()).toContain("2 selected"));
      expect(screen()).toMatch(/^ {3}■ Ghostty App · auto\b/m);
      expect(screen()).toMatch(/^ {5}■ Ghostty configuration\b/m);
      expect(screen()).toMatch(/^ {5}□ Ghostty theme\b/m);

      await press(stdin, "\u001b[A");
      await vi.waitFor(() => expect(screen()).toContain("Auto-selected for: Ghostty configuration"));
      await press(stdin, " ");
      expect(screen()).toContain("Required by Ghostty configuration");
      expect(screen()).toContain("2 selected");

      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(screen()).not.toContain("Required by Ghostty configuration"));
      stdin.write(" ");
      await vi.waitFor(() => expect(screen()).toContain("Nothing selected"));
      stdin.write("\r");
      await expect(pending).resolves.toEqual({ selectedIds: [], clean: false });
    } finally {
      stdin.write("\u0003");
    }
  });

  test("a saved P10k selection without Zinit can be repaired in the picker", async () => {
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
    const previous = { selectedIds: ["zsh-config", "p10k"] };
    const pending = chooseSetup({ catalog, previous, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen()).toContain("■ Powerlevel10k"));
      expect(screen()).not.toContain("Oh My Zsh");
      const index = selectionTree(catalog).entries.findIndex(({ entry }) => entry.id === "zinit");
      for (let step = 0; step < index; step += 1) await press(stdin, "\u001b[B");
      stdin.write(" ");
      await vi.waitFor(() => expect(screen()).toContain("■ Zinit"));
      expect(screen()).toContain("■ Powerlevel10k");
      expect(screen()).toContain("□ zsh-autosuggestions");
      stdin.write("\r");
      await expect(pending).resolves.toEqual({ selectedIds: ["zsh-config", "p10k", "zinit"], clean: false });
    } finally {
      stdin.write("\u0003");
    }
  });

  test("c clears all checks, including an auto-selected locked prerequisite, and allows reselecting", async () => {
    const catalog = fixtureCatalog();
    const { stdin, stdout } = ttyStreams(80, 24);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 80, 24).join("\n");
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen()).toContain("Nothing selected"));
      await press(stdin, "\u001b[B");
      await press(stdin, " ");
      await vi.waitFor(() => expect(screen()).toContain("2 selected"));
      await press(stdin, "\u001b[A");
      await press(stdin, " ");
      await vi.waitFor(() => expect(screen()).toContain("Required by Ghostty configuration"));

      await press(stdin, "c");
      await vi.waitFor(() => expect(screen()).toContain("Nothing selected"));
      expect(screen()).toContain("Cleared all selections.");
      expect(screen()).not.toContain("Auto-selected:");
      expect(screen()).toMatch(/□ Ghostty App\b/);
      expect(screen()).toMatch(/□ Ghostty configuration\b/);

      await press(stdin, "\u001b[B");
      await press(stdin, " ");
      await vi.waitFor(() => expect(screen()).toContain("2 selected"));
      stdin.write("\r");
      const result = await pending;
      expect(new Set(result.selectedIds)).toEqual(new Set(["ghostty-app", "ghostty-config"]));
      expect(result.autoSelectedIds).toEqual(["ghostty-app"]);
    } finally {
      stdin.write("\u0003");
    }
  });

  test("keeps the list, footer, and right details panel anchored while focus moves", async () => {
    const make = (id, extra = {}) => ({
      id, label: id, description: "", group: "ghostty", defaultOnFresh: false,
      available: true, dependsOn: [], targets: [], resources: [], installer: null,
      kind: "software", order: 0, ...extra,
    });
    const catalog = {
      entries: [
        make("one", { label: "One", description: "One has a short note." }),
        make("two", { label: "Two" }),
        make("three", { label: "Three", description: "Three has a much longer note. ".repeat(12) }),
      ],
      groups: [{ id: "ghostty", label: "Ghostty", selectable: false, order: 0 }],
    };
    const { stdin, stdout } = ttyStreams(100, 30);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 100, 30);
    const find = (needle) => screen().findIndex((line) => line.includes(needle));
    const pending = chooseSetup({ catalog, previous: { selectedIds: [] }, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen().join("\n")).toContain("One has a short note."));
      const panelTop = find("╭─ One");
      const listRow = find("□ One");
      const footer = find("space toggle");
      expect(screen()[panelTop].indexOf("╭")).toBe(38);
      expect(screen()[panelTop].lastIndexOf("╮")).toBe(97);

      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(screen().join("\n")).toContain("╭─ Two"));
      expect(find("╭─ Two")).toBe(panelTop);
      expect(find("□ One")).toBe(listRow);
      expect(find("space toggle")).toBe(footer);

      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(screen().join("\n")).toContain("╭─ Three"));
      expect(find("╭─ Three")).toBe(panelTop);
      expect(find("□ One")).toBe(listRow);
      expect(find("space toggle")).toBe(footer);

      stdin.write("\u0003");
      await expect(pending).resolves.toBeNull();
    } finally {
      stdin.write("\u0003");
    }
  });

  test("repairs a saved fzf-only selection without silently adding Homebrew or its tools", async () => {
    const shipped = loadCatalog({ platform: "darwin" });
    const ids = ["homebrew", "bat", "eza", "fd", "fzf"];
    const catalog = { ...shipped, entries: shipped.entries.filter(({ id }) => ids.includes(id)) };
    const previous = { selectedIds: ["fzf"] };
    const blocked = await createPlan(catalog, previous.selectedIds);
    expect(blocked.canApply).toBe(false);
    expect(blocked.rows.map(({ id }) => id)).toEqual(["fzf"]);

    const { stdin, stdout } = ttyStreams(100, 32);
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const screen = () => visibleScreen(text, 100, 32).join("\n");
    const pending = chooseSetup({ catalog, previous, hasManagedFiles: true, stdin, stdout });
    try {
      await vi.waitFor(() => expect(screen()).toContain("Previous selections"));
      await press(stdin, "\r");
      await vi.waitFor(() => expect(screen()).toContain("■ fzf"));
      for (const label of ["Homebrew", "bat", "eza", "fd"]) expect(screen()).toContain(`□ ${label}`);
      await press(stdin, "\r");
      expect(screen()).toContain("fzf: select fd, bat, eza, Homebrew first");
      const tree = selectionTree(catalog);
      for (const { entry } of tree.entries) {
        if (entry.id !== "fzf") await press(stdin, " ");
        if (entry.id !== tree.entries.at(-1).entry.id) await press(stdin, "\u001b[B");
      }
      expect(screen()).toContain("5 selected");
      stdin.write("\r");
      const { selectedIds } = await pending;
      for (const id of ids.filter((id) => id !== "fzf")) {
        expect(toggleSelection(tree, selectedIds, id).selectedIds).toEqual(selectedIds);
      }
      const applied = [];
      const adapters = Object.fromEntries(ids.map((id) => [id, {
        inspect: () => ({ installed: id === "bat" }),
        apply: () => { applied.push(id); },
      }]));
      const engine = createEngine({ adapters });
      const plan = await createPlan(catalog, selectedIds, { inspect: engine.inspect });
      expect(plan.canApply).toBe(true);
      expect(plan.rows.every(({ implied }) => !implied)).toBe(true);
      expect(plan.rows.at(-1)).toMatchObject({ id: "fzf", requiredDependencies: ["fd", "bat", "eza"] });
      expect(plan.rows.find(({ id }) => id === "bat").decision.action).toBe("reuse");
      const result = await engine.run(plan);
      expect(result.rows.every(({ status }) => status === "succeeded")).toBe(true);
      expect(applied).toHaveLength(4);
      expect(applied.indexOf("homebrew")).toBeLessThan(applied.indexOf("eza"));
      expect(applied.at(-1)).toBe("fzf");
      expect(applied).not.toContain("bat");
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
