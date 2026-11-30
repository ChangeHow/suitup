import { describe, expect, test, vi } from "vitest";
import { createPlan } from "../src/setup/plan.js";
import { loadCatalog } from "../src/setup/catalog.js";
import { createRebuildPlan } from "../src/setup/rebuild.js";
import { LOG_STREAM, TASK_STATUS, createLogEvent, createStatusEvent } from "../src/setup/events.js";

function makeCatalog(entries) {
  return {
    version: 1,
    platform: "darwin",
    arch: "arm64",
    groups: [],
    entries: entries.map((entry, order) => ({
      id: entry.id,
      label: entry.label ?? entry.id,
      description: "",
      group: entry.group ?? "test",
      source: "test",
      installer: entry.installer ?? entry.id,
      kind: entry.kind ?? "software",
      dependsOn: [],
      conflicts: [],
      platforms: [],
      available: true,
      defaultOnFresh: false,
      targets: [],
      resources: [],
      order,
      ...entry,
    })),
  };
}

describe("installation plan", () => {
  test("an empty selection is a valid, empty plan", async () => {
    const plan = await createPlan(makeCatalog([{ id: "a" }]), []);

    expect(plan.selectedIds).toEqual([]);
    expect(plan.rows).toEqual([]);
    expect(plan.blockers).toEqual([]);
    expect(plan.canApply).toBe(true);
  });

  test("a saved empty selection does not reapply first-run prechecks", async () => {
    const plan = await createPlan(loadCatalog({ platform: "darwin", arch: "arm64" }), []);

    expect(plan.selectedIds).toEqual([]);
    expect(plan.rows).toEqual([]);
    expect(plan.canApply).toBe(true);
  });

  test("keeps explicit selections exact and shows hidden dependencies in execution order", async () => {
    const catalog = makeCatalog([
      { id: "aliases", dependsOn: ["zsh-config"] },
      { id: "zsh-config", kind: "config", selectable: false },
    ]);
    const plan = await createPlan(catalog, ["aliases"]);

    expect(plan.selectedIds).toEqual(["aliases"]);
    expect(plan.rows.map((row) => row.id)).toEqual(["zsh-config", "aliases"]);
    expect(plan.rows[0]).toMatchObject({
      selected: false,
      implied: true,
      dependencies: [],
      decision: { action: "configure", reason: "not-configured" },
    });
    expect(plan.rows[1]).toMatchObject({
      selected: true,
      implied: false,
      dependencies: ["zsh-config"],
    });
  });

  test("blocks an unchecked visible prerequisite reached through a hidden bundle", async () => {
    const inspect = vi.fn(async () => ({ installed: true }));
    const catalog = makeCatalog([
      { id: "option", dependsOn: ["bundle"], after: ["extra"] },
      { id: "bundle", selectable: false, dependsOn: ["base"] },
      { id: "base", label: "Base app" },
      { id: "extra" },
    ]);

    const blocked = await createPlan(catalog, ["option"], { inspect });
    expect(blocked.blockers).toEqual([{
      kind: "unselected-dependency",
      ids: ["option", "base"],
      message: "option: select Base app first.",
    }]);
    expect(blocked.canApply).toBe(false);
    expect(blocked.selectedIds).toEqual(["option"]);
    expect(blocked.rows.map(({ id, decision }) => [id, decision.reason])).toEqual([
      ["bundle", "missing-dependency"],
      ["option", "dependency-blocked"],
    ]);
    expect(inspect).not.toHaveBeenCalled();

    const ready = await createPlan(catalog, ["option", "base"], { inspect });
    expect(ready.canApply).toBe(true);
    expect(ready.selectedIds).toEqual(["option", "base"]);
    expect(ready.rows.map(({ id, implied }) => [id, implied])).toEqual([
      ["base", false], ["bundle", true], ["option", false],
    ]);
    expect(ready.rows.at(-1).dependencies).toEqual(["bundle"]);
  });

  test("bundles the AltTab app before its preferences from one visible choice", async () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const plan = await createPlan(catalog, ["alttab"], {
      inspect: async (entry) => ({
        installed: entry.id === "alttab-app" ? false : undefined,
        configured: entry.id === "alttab" ? false : undefined,
      }),
    });

    expect(plan.selectedIds).toEqual(["alttab"]);
    expect(plan.rows.map((row) => row.id)).toEqual(["alttab-app", "alttab"]);
    expect(plan.rows[0]).toMatchObject({
      title: "AltTab",
      selected: false,
      implied: true,
      dependencies: [],
      decision: { action: "install", reason: "not-installed" },
    });
    expect(plan.rows[1]).toMatchObject({
      title: "AltTab",
      selected: true,
      implied: false,
      dependencies: ["alttab-app"],
      decision: {
        action: "configure",
        reason: "not-configured",
        targets: ["~/Library/Preferences/com.lwouis.alt-tab-macos.plist"],
      },
    });
  });

  test("writes AltTab preferences when the app exists without them, and reuses an existing file", async () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });

    const missingPreferences = await createPlan(catalog, ["alttab"], {
      inspect: async (entry) => ({
        installed: entry.id === "alttab-app" ? true : undefined,
        configured: entry.id === "alttab" ? false : undefined,
      }),
    });
    expect(missingPreferences.rows.map((row) => [row.id, row.decision.action])).toEqual([
      ["alttab-app", "reuse"],
      ["alttab", "configure"],
    ]);

    const existingPreferences = await createPlan(catalog, ["alttab"], {
      inspect: async (entry) => ({
        installed: entry.id === "alttab-app" ? true : undefined,
        configured: entry.id === "alttab" ? true : undefined,
      }),
    });
    expect(existingPreferences.rows.map((row) => [row.id, row.decision.action])).toEqual([
      ["alttab-app", "reuse"],
      ["alttab", "reuse"],
    ]);
  });

  test("resolves Review app targets to the explicit applications directory", async () => {
    const catalog = makeCatalog([
      { id: "app", targets: ["~/Applications/App.app"] },
      { id: "shuttle", targets: ["~/Applications/Loomhand/Shuttle.app"] },
      { id: "cli", targets: ["~/.local/bin/thing"] },
      { id: "manual", installer: "manual", targets: ["/Applications/Manual.app"] },
    ]);

    const overridden = await createPlan(catalog, ["app", "shuttle", "cli", "manual"], {
      applicationsDir: "/sandbox/user-apps",
    });
    const targets = new Map(
      overridden.rows.map((row) => [row.id, row.decision.targets])
    );
    expect(targets.get("app")).toEqual(["/sandbox/user-apps/App.app"]);
    expect(targets.get("shuttle")).toEqual(["~/Applications/Loomhand/Shuttle.app"]);
    expect(targets.get("cli")).toEqual(["~/.local/bin/thing"]);
    expect(targets.get("manual")).toEqual(["/Applications/Manual.app"]);

    const defaults = await createPlan(catalog, ["app"]);
    expect(defaults.rows[0].decision.targets).toEqual(["~/Applications/App.app"]);
  });

  test("reports conflicts without authorizing either side", async () => {
    const inspect = vi.fn(async () => ({}));
    const catalog = makeCatalog([
      { id: "a", conflicts: ["b"] },
      { id: "b", conflicts: ["a"] },
    ]);
    const plan = await createPlan(catalog, ["a", "b"], { inspect });

    expect(plan.canApply).toBe(false);
    expect(plan.blockers).toEqual([
      expect.objectContaining({ kind: "conflict", ids: ["a", "b"] }),
    ]);
    expect(plan.rows.map((row) => row.decision)).toEqual([
      { action: "skip", reason: "conflict", targets: [] },
      { action: "skip", reason: "conflict", targets: [] },
    ]);
    expect(inspect).not.toHaveBeenCalled();
  });

  test("does not invent Zinit or a conflict when reopening an incomplete saved selection", async () => {
    const catalog = loadCatalog({ platform: "darwin" });
    const plan = await createPlan(catalog, ["zsh-config", "oh-my-zsh", "zsh-autosuggestions"]);

    expect(plan.canApply).toBe(false);
    expect(plan.selectedIds).toEqual(["zsh-config", "oh-my-zsh", "zsh-autosuggestions"]);
    expect(plan.blockers).toEqual([
      expect.objectContaining({ kind: "unselected-dependency", ids: ["zsh-autosuggestions", "zinit"] }),
    ]);
    expect(plan.rows.some(({ id }) => id === "zinit")).toBe(false);
    expect(plan.rows.find(({ id }) => id === "zsh-autosuggestions")).toMatchObject({
      displayParentId: "zinit",
      decision: { action: "skip", reason: "missing-dependency" },
    });
  });

  test("uses the first visible same-group requirement for display and keeps every edge", async () => {
    const catalog = makeCatalog([
      { id: "child", dependsOn: ["hidden", "other-group", "parent", "parent", "second"], after: ["second"] },
      { id: "hidden", selectable: false },
      { id: "other-group", group: "apps" },
      { id: "second" },
      { id: "parent" },
    ]);
    const selected = ["child", "child", "other-group", "parent", "second"];
    const plan = await createPlan(catalog, selected);
    expect(plan.selectedIds).toEqual(selected);
    expect(plan.rows.map(({ id }) => id)).toEqual(["hidden", "other-group", "second", "parent", "child"]);
    expect(plan.rows.at(-1)).toMatchObject({
      displayParentId: "parent",
      dependencies: ["hidden", "other-group", "parent", "second"],
      requiredDependencies: ["hidden", "other-group", "parent", "second"],
    });
  });

  test("reports dependency cycles instead of recursing forever", async () => {
    const catalog = makeCatalog([
      { id: "a", dependsOn: ["b"] },
      { id: "b", dependsOn: ["a"] },
      { id: "c", dependsOn: ["a"] },
    ]);
    const plan = await createPlan(catalog, ["c", "a", "b"]);

    expect(plan.canApply).toBe(false);
    expect(plan.blockers.map((item) => item.kind)).toEqual(["cycle"]);
    expect([...plan.blockers[0].ids].sort()).toEqual(["a", "b"]);
    expect(plan.rows.map((row) => [row.id, row.decision.action, row.decision.reason])).toEqual([
      ["a", "skip", "cycle"],
      ["b", "skip", "cycle"],
      ["c", "skip", "dependency-blocked"],
    ]);
  });

  test("reports missing selections and missing dependencies as blockers", async () => {
    const catalog = makeCatalog([{ id: "a", dependsOn: ["missing"] }]);

    const unknown = await createPlan(catalog, ["nope"]);
    expect(unknown.rows).toEqual([]);
    expect(unknown.blockers).toEqual([
      expect.objectContaining({ kind: "missing", ids: ["nope"] }),
    ]);

    const missingDependency = await createPlan(catalog, ["a"]);
    expect(missingDependency.blockers).toEqual([
      expect.objectContaining({ kind: "missing", ids: ["a", "missing"] }),
    ]);
    expect(missingDependency.rows[0]).toMatchObject({
      dependencies: ["missing"],
      decision: { action: "skip", reason: "missing-dependency" },
    });
  });

  test("turns inspection into install, configure, or reuse decisions", async () => {
    const catalog = makeCatalog([
      { id: "app-new", targets: ["/Applications/New.app"] },
      { id: "app-old" },
      { id: "config-new", kind: "config", targets: ["~/.config/new"] },
      { id: "config-old", kind: "config" },
    ]);
    const plan = await createPlan(catalog, ["app-new", "app-old", "config-new", "config-old"], {
      inspect: async (entry) => ({
        installed: entry.id === "app-old",
        configured: entry.id === "config-old",
      }),
    });

    expect(plan.rows.map((row) => [row.id, row.decision.action, row.decision.reason])).toEqual([
      ["app-new", "install", "not-installed"],
      ["app-old", "reuse", "already-installed"],
      ["config-new", "configure", "not-configured"],
      ["config-old", "reuse", "already-configured"],
    ]);
    expect(plan.rows[0].decision.targets).toEqual(["/Applications/New.app"]);
  });

  test("skips a software row whose inspection reports a compatibility block", async () => {
    const plan = await createPlan(makeCatalog([{ id: "raycast" }]), ["raycast"], {
      inspect: async () => ({
        installed: false,
        blocked: true,
        blockReason: "Raycast requires macOS 13 or later",
      }),
    });

    expect(plan.canApply).toBe(true);
    expect(plan.rows[0].decision).toEqual({
      action: "skip",
      reason: "Raycast requires macOS 13 or later",
      targets: [],
    });
  });

  test("skips entries that do not support the requested platform", async () => {
    const plan = await createPlan(makeCatalog([{ id: "a", available: false }]), ["a"]);

    expect(plan.blockers).toEqual([
      expect.objectContaining({ kind: "unsupported-platform", ids: ["a"] }),
    ]);
    expect(plan.rows[0].decision).toEqual({
      action: "skip",
      reason: "unsupported-platform",
      targets: [],
    });
  });

  test("rewrites rows whose files a Clean & Install removes before the plan runs", async () => {
    const inspect = vi.fn(async () => ({ installed: true, configured: true }));
    const catalog = makeCatalog([
      { id: "shell-config", kind: "config", targets: ["~/.zshrc", "~/.config/zsh/local/machine.zsh"] },
      { id: "plugin-manager", targets: ["~/.config/zsh/shared/plugins.zsh"] },
      { id: "app", targets: ["/Applications/App.app"] },
      { id: "unrelated-config", kind: "config", targets: ["~/.czrc"] },
    ]);
    const options = {
      inspect,
      rebuild: { home: "/sandbox/home", targets: ["/sandbox/home/.zshrc", "/sandbox/home/.config/zsh/shared/plugins.zsh"] },
    };

    const plan = await createPlan(
      catalog,
      ["shell-config", "plugin-manager", "app", "unrelated-config"],
      options
    );

    expect(plan.rows.map((row) => [row.id, row.decision.action, row.decision.reason])).toEqual([
      ["shell-config", "configure", "rebuild"],
      ["plugin-manager", "install", "rebuild"],
      ["app", "reuse", "already-installed"],
      ["unrelated-config", "reuse", "already-configured"],
    ]);
    // The current state of a removed file is irrelevant and is not inspected.
    expect(inspect.mock.calls.map(([entry]) => entry.id)).toEqual(["app", "unrelated-config"]);
  });

  test("reports manual-only entries as skipped without blocking unrelated rows", async () => {
    const inspect = vi.fn(async () => ({}));
    const catalog = makeCatalog([
      { id: "manual-tool", installer: "manual", source: "manual" },
      { id: "dependent", dependsOn: ["manual-tool"] },
      { id: "independent" },
    ]);

    const plan = await createPlan(
      catalog,
      ["manual-tool", "dependent", "independent"],
      { inspect }
    );

    expect(plan.canApply).toBe(true);
    expect(plan.blockers).toEqual([]);
    expect(plan.rows.map((row) => [row.id, row.decision.action, row.decision.reason])).toEqual([
      ["manual-tool", "skip", "manual-install"],
      ["dependent", "skip", "dependency-blocked"],
      ["independent", "install", "not-installed"],
    ]);
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "independent" }),
      expect.any(Object)
    );

  });

  test("does not mutate or expose mutable selections", async () => {
    const selected = Object.freeze(["a"]);
    const catalog = makeCatalog([{ id: "a", dependsOn: [] }]);
    const plan = await createPlan(catalog, selected);

    expect(plan.selectedIds).toEqual(["a"]);
    expect(plan.selectedIds).not.toBe(selected);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.selectedIds)).toBe(true);
    expect(Object.isFrozen(plan.rows[0])).toBe(true);
    expect(() => plan.selectedIds.push("b")).toThrow();
    expect(selected).toEqual(["a"]);
  });
});

describe("clean install rebuild", () => {
  test("keeps explicit rebuild files separate from install choices", () => {
    const plan = createRebuildPlan({
      files: [
        {
          source: "/repo/setup/dotfiles/zsh/core/perf.zsh",
          target: "~/.config/zsh/core/perf.zsh",
        },
        {
          source: "/repo/setup/dotfiles/zsh/shared/aliases.zsh",
          target: "~/.config/zsh/shared/aliases.zsh",
          mode: "merge",
        },
      ],
      backupDirectory: "~/.config/zsh/backups/clean-install-2026-01-01T00-00-00Z",
    });

    expect(plan).toMatchObject({
      kind: "clean-install",
      backup: {
        directory: "~/.config/zsh/backups/clean-install-2026-01-01T00-00-00Z",
        files: ["~/.config/zsh/core/perf.zsh", "~/.config/zsh/shared/aliases.zsh"],
      },
      restore: {
        directory: "~/.config/zsh/backups/clean-install-2026-01-01T00-00-00Z",
        files: ["~/.config/zsh/core/perf.zsh", "~/.config/zsh/shared/aliases.zsh"],
      },
    });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(() => createRebuildPlan({ files: [], backupDirectory: "x" })).toThrow();
  });
});

describe("task events", () => {
  test("emit the documented immutable status and log records", () => {
    const status = createStatusEvent({
      taskId: "zsh-config",
      status: TASK_STATUS.running,
      message: "writing files",
    });
    expect(status).toEqual({
      type: "status",
      taskId: "zsh-config",
      status: "running",
      message: "writing files",
    });
    expect(Object.isFrozen(status)).toBe(true);

    const log = createLogEvent({
      taskId: "zsh-config",
      stream: LOG_STREAM.stderr,
      text: "backup failed",
    });
    expect(log).toEqual({
      type: "log",
      taskId: "zsh-config",
      stream: "stderr",
      text: "backup failed",
    });
    expect(Object.isFrozen(log)).toBe(true);

    expect(() => createStatusEvent({ taskId: "x", status: "unknown" })).toThrow();
  });
});
