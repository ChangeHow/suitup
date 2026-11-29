import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { chooseSetup } from "../src/setup/stages/session.js";
import {
  hasManagedFiles,
  managedFiles,
  reentryChoices,
  resolveInitialSelection,
  toggleSelection,
  visibleSelection,
} from "../src/setup/stages/options/selection.js";
import { SelectionView } from "../src/setup/stages/options/selection-view.js";
import { theme } from "../src/setup/shared/theme.js";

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
      entry("ghostty-config", { label: "Ghostty configuration", kind: "config" }),
      entry("ghostty-theme", { label: "Ghostty theme", kind: "config" }),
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
    let selected = ["ghostty-app"];
    selected = toggleSelection(selected, "ghostty-config");
    selected = toggleSelection(selected, "ghostty-app");
    expect(selected).toEqual(["ghostty-config"]);
    expect(toggleSelection(selected, "ghostty-config")).toEqual([]);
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

  test("the Ghostty group heading is not focusable and its three choices stay siblings", () => {
    const catalog = fixtureCatalog();
    const focus = catalog.entries.findIndex((entry) => entry.id === "ghostty-app");
    const { items } = visibleSelection(catalog, focus, 20);

    expect(items[0]).toMatchObject({ type: "group", label: "Ghostty" });
    expect(items.slice(1).map((item) => [item.type, item.entry.id])).toEqual([
      ["entry", "ghostty-app"],
      ["entry", "ghostty-config"],
      ["entry", "ghostty-theme"],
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
    expect(lines).toContain("   \u25a1 Ghostty configuration");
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
