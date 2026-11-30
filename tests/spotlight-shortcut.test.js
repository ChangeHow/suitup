import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { createEngine } from "../src/setup/engine.js";
import { createPlan } from "../src/setup/plan.js";
import { createSpotlightShortcutAdapter } from "../src/setup/spotlight-shortcut.js";
import { theme } from "../src/setup/shared/theme.js";
import { selectionTree } from "../src/setup/stages/options/selection.js";
import { SelectionApp } from "../src/setup/stages/options/selection-view.js";
import { ReviewApp } from "../src/setup/stages/review/review-view.js";

const inkRequire = createRequire(createRequire(import.meta.url).resolve("ink"));
const { default: chalk } = await import(pathToFileURL(inkRequire.resolve("chalk")).href);

const context = { home: "/fake/home", platform: "darwin", arch: "arm64" };
const catalog = loadCatalog(context);
const id = "spotlight-shortcut";
const original = {
  64: { enabled: true, value: { parameters: [65535, 9, 786432], type: "standard" }, custom: "keep" },
  65: { enabled: true, value: { parameters: [32, 49, 1572864], type: "standard" } },
  123: { enabled: 0, value: { parameters: [3], type: "standard" } },
};

function native(value) {
  if (value && value.constructor === Object) {
    return {
      value,
      type: "dictionary",
      objectForKey: (key) => native(value[key]),
      get mutableCopy() { return native({ ...value }); },
      setObjectForKey: (entry, key) => { value[key] = entry.value; },
    };
  }
  if (value == null) return null;
  return { value, type: typeof value, doubleValue: Number(value) };
}

function fakePreferences(shortcuts = structuredClone(original), options = {}) {
  const domain = "com.apple.symbolichotkeys";
  const key = "AppleSymbolicHotKeys";
  const scope = [domain, "currentUser", "anyHost"];
  const write = vi.fn((updates, removals, ...actualScope) => {
    expect(actualScope).toEqual(scope);
    expect(removals).toEqual([]);
    expect(Object.keys(updates.value)).toEqual([key]);
    shortcuts = updates.value[key];
  });
  const run = vi.fn(async (program, args) => {
    expect(program).toBe("/usr/bin/osascript");
    expect([...args.slice(0, 3), args[4]]).toEqual(["-l", "JavaScript", "-e", "--"]);
    if (options.inaccessible) throw new Error("permission denied");
    const framework = Object.assign((string) => string, {
      kCFPreferencesCurrentUser: "currentUser",
      kCFPreferencesAnyHost: "anyHost",
      CFPreferencesAppValueIsForced: () => options.managed ?? false,
      CFPreferencesCopyMultiple: (...args) => {
        expect(args).toEqual([[key], ...scope]);
        return native(shortcuts === undefined ? {} : { [key]: shortcuts });
      },
      CFGetTypeID: (object) => object.type,
      CFDictionaryGetTypeID: () => "dictionary",
      CFBooleanGetTypeID: () => "boolean",
      CFNumberGetTypeID: () => "number",
      NSNumber: { numberWithBool: native, numberWithInt: native },
      NSDictionary: { dictionaryWithObjectForKey: (object, key) => native({ [key]: object.value }) },
      CFPreferencesSetMultiple: write,
      CFPreferencesSynchronize: (...args) => {
        expect(args).toEqual(scope);
        return !options.saveFails;
      },
    });
    const stdout = runInNewContext(`${args[3]}\nrun([operation]);`, {
      $: framework,
      ObjC: { import() {}, unwrap: (object) => object?.value },
      operation: args[5],
    });
    return { stdout };
  });
  return {
    run,
    write,
    shortcuts: () => shortcuts,
    adapter: createSpotlightShortcutAdapter({
      run,
      currentUser: () => ({ homedir: context.home, uid: 501 }),
    }),
  };
}

function harness(prefs = fakePreferences(), raycast = {}) {
  const log = [];
  const engine = createEngine({
    context,
    adapters: {
      [id]: prefs.adapter,
      "alfred-app": { inspect: async () => ({ installed: true }) },
      "raycast-app": {
        async apply() {
          expect(prefs.write).not.toHaveBeenCalled();
          log.push("raycast installed");
        },
        ...raycast,
      },
    },
  });
  return {
    engine, log, prefs,
    plan: (selectedIds) => createPlan(catalog, selectedIds, { inspect: engine.inspect }),
  };
}

describe("Spotlight shortcut with Alfred or Raycast", () => {
  test("one reviewed row follows only the selected launchers; review never writes", async () => {
    const { plan, prefs } = harness();
    for (const selectedIds of [["alfred-app"], ["raycast"], ["alfred-app", "raycast"]]) {
      const preview = await plan(selectedIds);
      expect(preview.selectedIds).toEqual(selectedIds);
      expect(preview.rows.filter((row) => row.id === id)).toMatchObject([{
        implied: true,
        dependencies: selectedIds,
        decision: { action: "configure" },
      }]);
      expect(preview.rows.at(-1).id).toBe(id);
    }
    expect(prefs.run.mock.calls.map(([, args]) => args.at(-1))).toEqual(["inspect", "inspect", "inspect"]);
    expect(prefs.write).not.toHaveBeenCalled();
  });

  test("no launcher means no preference read or write, even for a stale automatic ID", async () => {
    const { engine, plan, prefs } = harness();
    const preview = await plan([id]);
    expect(preview).toMatchObject({ selectedIds: [], rows: [] });
    await engine.run(preview);
    expect(prefs.run).not.toHaveBeenCalled();
  });

  test("both launcher results precede the exact preference edit; a second run reuses it", async () => {
    const { engine, log, plan, prefs } = harness();
    const events = [];
    const result = await engine.run(await plan(["alfred-app", "raycast"]), {
      onEvent: (event) => { events.push(event); },
    });
    expect(result.rows).toMatchObject([
      { id: "alfred-app", status: "succeeded", reused: true },
      { id: "raycast", status: "succeeded" },
      { id, status: "succeeded" },
    ]);
    expect(log).toEqual(["raycast installed"]);
    expect(events.some(({ text }) => text?.includes("Sign out and back in"))).toBe(true);
    expect(prefs.shortcuts()).toEqual({ ...original, 64: { ...original[64], enabled: false } });
    const preview = await plan(["alfred-app", "raycast"]);
    expect(preview.rows.at(-1)).toMatchObject({ preview: "Already disabled", decision: { action: "reuse" } });
    await engine.run(preview);
    expect(prefs.write).toHaveBeenCalledTimes(1);
  });

  test("if either selected launcher fails, do not apply the shortcut change", async () => {
    const { engine, plan, prefs } = harness(fakePreferences(), {
      async apply() { throw new Error("launcher failed"); },
    });
    const result = await engine.run(await plan(["alfred-app", "raycast"]));
    expect(result.rows.at(-1)).toMatchObject({ id, status: "skipped", reason: "dependency-failed" });
    expect(prefs.run.mock.calls.map(([, args]) => args.at(-1))).toEqual(["inspect"]);
    expect(prefs.write).not.toHaveBeenCalled();
  });

  test("a known launcher skip prevents planning or attempting the preference change", async () => {
    const { engine, plan, prefs } = harness(fakePreferences(), {
      async inspect() { return { blocked: true, blockReason: "Launcher unsupported" }; },
    });
    const preview = await plan(["raycast"]);
    expect(preview.rows.at(-1)).toMatchObject({ id, decision: { action: "skip", reason: "dependency-blocked" } });
    await engine.run(preview);
    expect(prefs.run).not.toHaveBeenCalled();
  });

  test.each([
    [{ 65: original[65] }, {}, "No saved Spotlight shortcut found"],
    [original, { inaccessible: true }, "Could not read Spotlight preferences"],
    [original, { managed: true }, "Managed by macOS policy"],
    [{ ...original, 64: { enabled: "yes" } }, {}, "Unexpected Spotlight preference format"],
  ])("cannot promise a change to unconfirmed Spotlight preferences", async (shortcuts, options, reason) => {
    const prefs = fakePreferences(shortcuts, options);
    const { engine, plan } = harness(prefs);
    const preview = await plan(["alfred-app"]);
    expect(preview.rows.at(-1)).toMatchObject({ decision: { action: "skip", reason } });
    expect(renderToString(createElement(ReviewApp, { plan: preview, columns: 80, rows: 24 }))).not.toContain("after launcher setup");
    await engine.run(preview);
    expect(prefs.write).not.toHaveBeenCalled();
  });

  test("a failed synchronization is reported without claiming the shortcut was saved", async () => {
    const { engine, plan } = harness(fakePreferences(structuredClone(original), { saveFails: true }));
    const result = await engine.run(await plan(["alfred-app"]));
    expect(result.rows.at(-1)).toMatchObject({ id, status: "skipped", reason: "Manual setup required" });
    expect(result.rows.at(-1).error).toContain("Could not save the Spotlight Search shortcut");
  });

  test("a sandbox HOME cannot use the native preference writer", async () => {
    const { adapter, run } = fakePreferences();
    const sandbox = { ...context, home: "/isolated/home" };
    expect(await adapter.inspect({}, sandbox)).toMatchObject({ blocked: true });
    await expect(adapter.apply({}, sandbox)).rejects.toThrow("current macOS user");
    expect(run).not.toHaveBeenCalled();
  });

  test("warn in the picker and review, without another checkbox or extra screen rows", async () => {
    const tree = selectionTree(catalog);
    const selectedIds = ["alfred-app", "raycast"];
    const picker = { catalog, rows: 24, columns: 80, initialSelectedIds: selectedIds };
    const pickWarning = "Alfred + Raycast: plan to disable the Spotlight Search shortcut.";
    expect(tree.entries.some(({ entry }) => entry.id === id)).toBe(false);
    const renderPage = (View, props) => renderToString(createElement(View, props), { columns: 80 });
    const level = chalk.level;
    try {
      chalk.level = 3;
      expect(renderPage(SelectionApp, picker)).toContain(chalk.hex(theme.yellow)(pickWarning));
      const reviewPlan = await harness().plan(selectedIds);
      expect(renderPage(ReviewApp, { plan: reviewPlan, rows: 24, columns: 80, dryRun: true }))
        .toContain(chalk.hex(theme.yellow)("Preview: disable the Spotlight Search shortcut after launcher setup."));
    } finally {
      chalk.level = level;
    }
    expect(renderPage(SelectionApp, picker)).toContain(pickWarning);
    expect(renderPage(SelectionApp, { ...picker, initialSelectedIds: [] })).not.toContain(pickWarning);

    const { plan } = harness();
    const review = { plan: await plan(selectedIds), rows: 24, columns: 80, dryRun: true };
    expect(renderPage(ReviewApp, review)).toContain("Preview: disable the Spotlight Search shortcut after launcher setup.");
    for (const [View, props] of [[SelectionApp, picker], [ReviewApp, review]]) {
      const lines = renderPage(View, props).split("\n");
      expect(lines.length).toBeLessThanOrEqual(24);
      expect(lines.every((line) => line.length <= 80)).toBe(true);
    }
  });
});
