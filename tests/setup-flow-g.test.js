import childProcess, { execFileSync } from "node:child_process";
import fs, { existsSync, readFileSync, statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ZSH_DOTFILES_DIR } from "../src/constants.js";
import { managedZshFiles, restoreZshStartup, zshAdapters } from "../setup/dotfiles/zsh/init.js";
import { loadCatalog } from "../src/setup/catalog.js";
import { createEngine } from "../src/setup/engine.js";
import { createPlan } from "../src/setup/plan.js";
import { statePath, writeState } from "../src/setup/state.js";
import { runSetupFlow } from "../src/setup-flow.js";
import { exitCodeForResult } from "../src/cli.js";
import { brandArtLines } from "../src/setup/shared/brand-art.js";
import * as realUi from "../src/setup/stages/session.js";
import { resolveInitialSelection } from "../src/setup/stages/options/selection.js";
import { createSoftwareAdapters } from "../src/steps/software/index.js";
import { makeAppBundle, readFixturePlist, visibleScreen } from "./helpers.js";

const sandboxes = [];
const [firstArtLine] = brandArtLines();
const manualFixture = {
  id: "manual-fixture",
  label: "Manual fixture",
  description: "Fixture for an entry with no installer.",
  group: "developer-tools",
  available: true,
  source: "manual",
  installer: "manual",
  kind: "software",
  dependsOn: [],
  targets: [],
};

/**
 * Emulate the UI seam: accept one selection, resolve the plan the flow would
 * review, persist only after apply, then run that exact plan.
 */
function makeUi({
  selection = null,
  action = "apply",
  summary = null,
  accounts = null,
  confirm = false,
} = {}) {
  const ui = {
    runSetupSession: vi.fn(async (options) => {
      if (selection === null) {
        return { status: "cancelled", reason: "selection" };
      }

      const resolved = await options.resolvePlan(selection);
      ui.lastResolved = resolved;
      if (action === "cancel") {
        return { status: "cancelled", reason: "review" };
      }
      if (!resolved.plan.canApply) {
        return {
          status: "blocked",
          plan: resolved.plan,
          rebuild: resolved.rebuild,
          selectedIds: selection.selectedIds,
        };
      }
      if (options.dryRun) return { status: "previewed", ...resolved };

      await options.persistSelection({
        selectedIds: selection.selectedIds,
        plan: resolved.plan,
        rebuild: resolved.rebuild,
      });
      const actual = summary ?? (await options.run({ onEvent: () => {} }));
      const cancelled = actual?.cancelled === true || actual?.status === "cancelled";
      return {
        status: cancelled ? "cancelled" : "install",
        reason: cancelled ? "install" : undefined,
        plan: resolved.plan,
        rebuild: resolved.rebuild,
        selectedIds: selection.selectedIds,
        summary: actual,
        ...(accounts ? { accounts } : {}),
      };
    }),
    confirmAction: vi.fn(async () => confirm),
  };
  return ui;
}

async function fixture(overrides = {}) {
  const home = await mkdtemp(join(tmpdir(), "suitup-flow-"));
  sandboxes.push(home);
  const context = {
    home,
    env: { XDG_STATE_HOME: join(home, "state"), PATH: process.env.PATH },
    platform: "darwin",
    arch: "arm64",
  };
  const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
  const engine = {
    inspect: vi.fn(async () => ({})),
    run: vi.fn(async (plan) => ({
      ok: true,
      results: plan.rows.map((row) => ({ id: row.id, status: "succeeded" })),
    })),
  };
  const stdout = { text: "", write(chunk) { this.text += chunk; } };

  return {
    home,
    context,
    catalog,
    engine,
    ui: makeUi(),
    stdout,
    stdin: {},
    managedZshFiles: vi.fn(async () => []),
    ...overrides,
  };
}

async function run(fixture, overrides = {}) {
  return runSetupFlow({
    context: fixture.context,
    catalog: fixture.catalog,
    engine: fixture.engine,
    ui: fixture.ui,
    managedZshFiles: fixture.managedZshFiles,
    restoreZshStartup,
    stdin: fixture.stdin,
    stdout: fixture.stdout,
    ...overrides,
  });
}

afterEach(async () => {
  await Promise.all(sandboxes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("setup flow", () => {
  test("Linux fresh defaults from the shipped catalog produce an applicable plan", async () => {
    const f = await fixture();
    f.context.platform = "linux";
    f.catalog = loadCatalog({ platform: "linux", arch: f.context.arch });
    let selection;
    const ui = makeUi();
    ui.runSetupSession = vi.fn(async (options) => {
      selection = resolveInitialSelection(options);
      const resolved = await options.resolvePlan(selection);
      return { status: resolved.plan.canApply ? "previewed" : "blocked", ...resolved };
    });

    const result = await run(f, { ui, dryRun: true });
    const selected = new Set(selection.selectedIds);
    expect(f.catalog.entries.filter((entry) => selected.has(entry.id)).every((entry) => entry.available)).toBe(true);
    expect(result.status).toBe("previewed");
    expect(result.plan.blockers).toEqual([]);
    expect(f.engine.run).not.toHaveBeenCalled();
    expect(existsSync(statePath(f.context))).toBe(false);
  });

  test("cross-platform saved choices remain dormant on Linux and return on macOS without adding prerequisites", async () => {
    const f = await fixture();
    const saved = ["ghostty-theme", "zsh-config"];
    await writeState(saved, f.context);
    f.context.platform = "linux";
    f.catalog = loadCatalog({ platform: "linux", arch: f.context.arch });
    const originalState = await readFile(statePath(f.context), "utf8");
    const cancelled = makeUi({ selection: { selectedIds: ["zsh-config"], clean: false }, action: "cancel" });
    expect((await run(f, { ui: cancelled })).status).toBe("cancelled");
    expect(await readFile(statePath(f.context), "utf8")).toBe(originalState);
    expect(f.engine.run).not.toHaveBeenCalled();

    let previous;
    const ui = makeUi({ selection: { selectedIds: ["zsh-config"], clean: false } });
    const session = ui.runSetupSession;
    ui.runSetupSession = vi.fn(async (options) => {
      previous = options.previous;
      return session(options);
    });

    expect((await run(f, { ui })).status).toBe("applied");
    expect(previous.selectedIds).toEqual(["zsh-config"]);
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual(saved);
    expect(ui.lastResolved.plan.selectedIds).toEqual(["zsh-config"]);

    f.context.platform = "darwin";
    f.catalog = loadCatalog({ platform: "darwin", arch: f.context.arch });
    await run(f);
    expect(f.ui.runSetupSession.mock.calls[0][0].previous.selectedIds).toEqual(saved);
    const initial = resolveInitialSelection({ catalog: f.catalog, previous: { selectedIds: saved } });
    expect(initial.selectedIds).toEqual(saved);
    expect(initial.selectedIds).not.toContain("ghostty-app");
  });

  test("cancelling selection writes nothing", async () => {
    const f = await fixture();
    const result = await run(f);

    expect(result).toEqual({ status: "cancelled", reason: "selection" });
    await expect(readFile(statePath(f.context), "utf8")).rejects.toThrow();
    expect(f.engine.run).not.toHaveBeenCalled();
  });

  test("an explicit empty selection is accepted and persisted without config writes", async () => {
    const f = await fixture({
      ui: makeUi({ selection: { selectedIds: [], clean: false } }),
    });

    const result = await run(f);

    expect(result.status).toBe("applied");
    expect(f.engine.run.mock.calls[0][0].rows).toEqual([]);
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual([]);
    expect(await readdir(f.home)).toEqual(["state"]);
    expect(f.stdout.text).toContain("Suitup: setup complete.");
    expect(f.stdout.text).toContain("Tasks: 0 succeeded, 0 skipped, 0 failed.");
    expect(f.stdout.text).toContain(firstArtLine);
    expect(f.stdout.text.indexOf(firstArtLine)).toBeLessThan(
      f.stdout.text.indexOf("Suitup: setup complete.")
    );
  });

  test("prints the exact font-family recipe for selected font presets", async () => {
    const f = await fixture({
      ui: makeUi({
        selection: {
          selectedIds: ["font-maple-mono-nf-cn", "font-monaspace-radon"],
          clean: false,
        },
      }),
    });

    const result = await run(f);
    const byId = new Map(f.catalog.entries.map((entry) => [entry.id, entry]));
    const maple = byId.get("font-maple-mono-nf-cn");
    const monaspace = byId.get("font-monaspace-radon");

    expect(result.status).toBe("applied");
    expect(f.stdout.text).toContain(`Font preset: ${maple.label}.`);
    expect(f.stdout.text).toContain(`font-family = "${maple.fontFamily}"`);
    expect(f.stdout.text).toContain(`Font preset: ${monaspace.label}.`);
    expect(f.stdout.text).toContain(`font-family = "${monaspace.fontFamily}"`);
    expect(f.stdout.text).toContain("To use in Ghostty:");
  });

  test("review cancel never writes state and never reopens the picker", async () => {
    const f = await fixture({
      ui: makeUi({ selection: { selectedIds: ["zsh-config", "zinit"], clean: false }, action: "cancel" }),
    });

    const result = await run(f);

    expect(result).toEqual({ status: "cancelled", reason: "review" });
    await expect(readFile(statePath(f.context), "utf8")).rejects.toThrow();
    expect(f.engine.run).not.toHaveBeenCalled();
    expect(f.ui.runSetupSession).toHaveBeenCalledTimes(1);
  });

  test("previous accepted choices are passed back to the picker", async () => {
    const f = await fixture();
    const previous = { selectedIds: ["ghostty-theme"] };
    const { writeState } = await import("../src/setup/state.js");
    await writeState(previous.selectedIds, f.context);

    await run(f);

    expect(f.ui.runSetupSession.mock.calls[0][0].previous).toEqual(previous);
  });

  test("offers both former Monaspace families without rewriting state on cancellation", async () => {
    const f = await fixture();
    await writeState(["font-monaspace"], f.context);
    await run(f);
    expect(f.ui.runSetupSession.mock.calls[0][0].previous.selectedIds).toEqual([
      "font-monaspace-argon", "font-monaspace-neon",
    ]);
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual(["font-monaspace"]);
  });

  test("drops retired built-in choices only when the remaining choices are accepted", async () => {
    const f = await fixture();
    const previous = { selectedIds: ["oh-my-zsh", "zsh-config", "shuttle"] };
    const { writeState } = await import("../src/setup/state.js");
    await writeState(previous.selectedIds, f.context);

    await run(f);
    expect(f.ui.runSetupSession.mock.calls[0][0].previous).toEqual({ selectedIds: ["zsh-config"] });
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual(previous.selectedIds);

    const ui = makeUi({ selection: { selectedIds: ["zsh-config"] } });
    expect((await run(f, { ui })).status).toBe("applied");
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual(["zsh-config"]);
  });

  test("saves the accepted explicit ids exactly, including duplicates", async () => {
    const selectedIds = ["ghostty-app", "ghostty-theme", "ghostty-theme"];
    const f = await fixture({
      ui: makeUi({
        selection: { selectedIds, clean: false },
      }),
    });

    const result = await run(f);

    expect(result.status).toBe("applied");
    expect(result.selectedIds).toEqual(selectedIds);
    expect(JSON.parse(await readFile(statePath(f.context), "utf8")).selectedIds).toEqual(selectedIds);
  });

  test("a blocked plan is reported and never executed", async () => {
    const f = await fixture({
      ui: makeUi({ selection: { selectedIds: ["zsh-config", "p10k"], clean: false } }),
    });

    const result = await run(f);

    expect(result.status).toBe("blocked");
    expect(result.plan.canApply).toBe(false);
    expect(f.engine.run).not.toHaveBeenCalled();
    await expect(readFile(statePath(f.context), "utf8")).rejects.toThrow();
  });

  test("bypassing the picker and review cannot save or run an incomplete rebuild", async () => {
    const f = await managedFixture();
    const state = statePath(f.context);
    await mkdir(join(f.context.env.XDG_STATE_HOME, "suitup"), { recursive: true });
    const previous = '{"selectedIds":["aliases"]}\n';
    await writeFile(state, previous);
    const original = await readFile(f.path);
    const ui = {
      async runSetupSession({ resolvePlan, persistSelection, run: apply }) {
        const { plan } = await resolvePlan({ selectedIds: ["aliases"], clean: true });
        expect(plan.canApply).toBe(false);
        await expect(persistSelection()).rejects.toThrow("Cannot apply a blocked");
        await expect(apply()).rejects.toThrow("Cannot apply a blocked");
        return { status: "blocked", plan };
      },
    };

    const result = await run(f, { ui });
    expect(result.plan.blockers).toEqual([
      expect.objectContaining({ kind: "unselected-dependency", ids: ["aliases", "zsh-config"] }),
    ]);
    expect(await readFile(state, "utf8")).toBe(previous);
    expect(await readFile(f.path)).toEqual(original);
    expect(f.engine.run).not.toHaveBeenCalled();
  });
});

/** A home with one owned, marked file that a Clean & Install may rebuild. */
async function managedFixture() {
  const f = await fixture({
    ui: makeUi({ selection: { selectedIds: ["zsh-config"], clean: true } }),
  });
  const path = join(f.home, ".config", "zsh", "core", "env.zsh");
  await mkdir(join(f.home, ".config", "zsh", "core"), { recursive: true });
  await writeFile(path, "# Generated by suitup\nexport SUITUP_TEST=1\n", "utf8");
  f.path = path;
  f.managedZshFiles.mockResolvedValue([{ source: "/tmp/env.zsh", target: path, mode: "replace" }]);
  return f;
}

describe("clean rebuild", () => {
  test("backs up and verifies managed files before rebuilding", async () => {
    const f = await managedFixture();
    let existedDuringRun = null;
    f.engine.run.mockImplementation(async (plan) => {
      existedDuringRun = await readFile(f.path, "utf8").then(() => true, () => false);
      return { ok: true, results: plan.rows.map((row) => ({ id: row.id, status: "succeeded" })) };
    });

    const result = await run(f);

    expect(result).toMatchObject({ status: "applied" });
    expect(existedDuringRun).toBe(false);
    expect(result.rebuild.backup.files).toEqual([f.path]);

    const backups = await readdir(join(f.context.env.XDG_STATE_HOME, "suitup", "backups"));
    expect(backups).toHaveLength(1);
    const manifest = JSON.parse(
      await readFile(
        join(f.context.env.XDG_STATE_HOME, "suitup", "backups", backups[0], "manifest.json"),
        "utf8"
      )
    );
    expect(manifest.entries[0]).toMatchObject({ target: f.path, existed: true });
  });

  test("restores files when the rebuild fails", async () => {
    const f = await managedFixture();
    f.engine.run.mockResolvedValue({ ok: false, results: [{ id: "zsh-config", status: "failed" }] });

    const result = await run(f);

    expect(result.status).toBe("failed");
    expect(result.summary.restored).toBe(true);
    expect(result.restored).toBe(true);
    expect(await readFile(f.path, "utf8")).toBe(
      "# Generated by suitup\nexport SUITUP_TEST=1\n"
    );
    expect(f.stdout.text).toContain("setup finished with failures");
    expect(f.stdout.text).toContain("restored the backup from");
  });

  test("excludes user-owned local aliases and unrelated files", async () => {
    const f = await fixture({
      ui: makeUi({ selection: { selectedIds: [], clean: true } }),
    });
    const aliases = join(f.home, ".config", "zsh", "local", "aliases.zsh");
    await mkdir(join(f.home, ".config", "zsh", "local"), { recursive: true });
    await writeFile(aliases, "# Generated by suitup\nalias mine=1\n", "utf8");
    const unrelated = join(f.home, "notes", "zsh");
    await mkdir(join(f.home, "notes"), { recursive: true });
    await writeFile(unrelated, "# Generated by suitup\nnot suitup config\n", "utf8");
    f.managedZshFiles.mockResolvedValue([{ target: aliases }, { target: unrelated }]);

    const result = await run(f);

    expect(result.rebuild).toBeNull();
    expect(await readFile(aliases, "utf8")).toContain("alias mine=1");
    expect(await readFile(unrelated, "utf8")).toContain("not suitup config");
  });
});

describe("Zsh startup protection", () => {
  const mac = process.platform === "darwin";
  const selection = { selectedIds: ["zsh-config", "zsh-startup-protection"] };
  let f;
  let paths;

  async function setup(options, overrides = {}) {
    return run(f, { ui: makeUi({ selection: options }), ...overrides });
  }

  function locked(path) {
    if (!mac) return (statSync(path).mode & 0o222) === 0;
    return execFileSync("/usr/bin/stat", ["-f", "%Sf", path], { encoding: "utf8" }).includes("uchg");
  }

  beforeEach(async () => {
    f = await fixture({ managedZshFiles });
    f.engine = createEngine({ context: f.context, adapters: zshAdapters });
    paths = [".zshrc", ".zprofile", ".zshenv"].map((name) => join(f.home, name));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (!mac) return;
    for (const path of paths) {
      if (existsSync(path) && locked(path)) execFileSync("/usr/bin/chflags", ["-h", "nouchg", path]);
    }
  });

  test.runIf(mac)("locks only after confirmation, resists installer edits and preserves locks across updates", async () => {
    const [rc] = paths;
    await setup(selection, { dryRun: true });
    expect(existsSync(rc)).toBe(false);
    const result = await setup(selection);
    expect(result.status).toBe("applied");
    expect(paths.map(locked)).toEqual([true, true, true]);
    expect(f.stdout.text).toContain("chflags nouchg");
    await expect(writeFile(rc, "# installer\n", { flag: "a" })).rejects.toMatchObject({ code: "EPERM" });
    await expect(rm(rc)).rejects.toMatchObject({ code: "EPERM" });
    const temp = join(f.home, "installer.tmp");
    await writeFile(temp, "replacement");
    await expect(rename(temp, rc)).rejects.toMatchObject({ code: "EPERM" });
    const local = join(f.home, ".config/zsh/local/machine.zsh");
    await writeFile(local, "export MY_TOOL=1\n");
    expect((await setup(selection)).plan.rows.map((row) => row.decision.action)).toEqual(["reuse", "reuse"]);

    for (const path of paths) {
      execFileSync("/usr/bin/chflags", ["nouchg", path]);
      await writeFile(path, "# Generated by suitup\n# old\n");
      execFileSync("/usr/bin/chflags", ["uchg", path]);
    }
    const update = await setup({ selectedIds: ["zsh-config"] });
    expect(update.status).toBe("applied");
    expect(paths.map(locked)).toEqual([true, true, true]);
    for (const path of paths) {
      expect(await readFile(path, "utf8")).toBe(await readFile(join(ZSH_DOTFILES_DIR, `${basename(path).slice(1)}.template`), "utf8"));
    }
    expect(await readFile(local, "utf8")).toBe("export MY_TOOL=1\n");
  });

  test("Linux removes only write bits, including after a rebuild, and reports unsupported protection", async () => {
    f.context.platform = "linux";
    f.catalog = loadCatalog(f.context);
    f.engine = createEngine({ context: f.context, adapters: zshAdapters });
    await setup({ selectedIds: ["zsh-config"] });
    const [rc, profile, env] = paths;
    await chmod(rc, 0o600);
    await chmod(profile, 0o640);
    await chmod(env, 0o644);
    const denied = vi.spyOn(fs, "fchmodSync").mockImplementationOnce(() => { throw new Error("not supported"); });
    const partial = await setup(selection);
    denied.mockRestore();
    expect(partial.status).toBe("applied");
    expect(f.stdout.text).toContain("Could not confirm protection: ~/.zshrc");
    expect(f.stdout.text).toContain("chmod u+w ~/.zprofile ~/.zshenv");
    expect(paths.map((path) => statSync(path).mode & 0o777)).toEqual([0o600, 0o440, 0o444]);
    expect((await setup(selection)).status).toBe("applied");
    if (process.getuid() !== 0) await expect(writeFile(rc, "# installer", { flag: "a" })).rejects.toThrow();
    expect((await setup(selection)).plan.rows.at(-1).decision.action).toBe("reuse");
    expect((await setup({ selectedIds: ["zsh-config"], clean: true })).status).toBe("applied");
    expect(paths.map((path) => statSync(path).mode & 0o777)).toEqual([0o400, 0o440, 0o444]);
  });

  test.runIf(mac)("an unsupported macOS flag falls back to read-only for just that file", async () => {
    await setup({ selectedIds: ["zsh-config"] });
    vi.spyOn(childProcess, "execFileSync").mockImplementationOnce(() => { throw new Error("unsupported flag"); });
    expect((await setup(selection)).status).toBe("applied");
    expect(paths.map(locked)).toEqual([false, true, true]);
    expect(statSync(paths[0]).mode & 0o222).toBe(0);
    expect(f.stdout.text).toContain("chmod u+w ~/.zshrc");
    expect(f.stdout.text).toContain("chflags nouchg ~/.zprofile ~/.zshenv");
  });

  test("excludes personal files and symlinks from both Review targets and flag changes", async () => {
    const [rc, profile, env] = paths;
    await writeFile(profile, "# mine\n");
    await symlink(profile, env);
    const result = await setup(selection);
    expect(result.status).toBe("applied");
    expect(result.plan.rows.at(-1).decision.targets).toEqual(["~/.zshrc"]);
    expect(locked(rc)).toBe(true);
    expect(locked(profile)).toBe(false);
    expect(await readFile(env, "utf8")).toBe("# mine\n");
  });

  test("Clean & Install restores the original lock set on rollback and retains it on rebuild", async () => {
    const [rc] = paths;
    await setup({ selectedIds: ["zsh-config"] });
    const original = "# Generated by suitup\n# older version\n";
    await writeFile(rc, original);
    if (mac) execFileSync("/usr/bin/chflags", ["uchg", rc]);
    else await chmod(rc, 0o400);
    const engine = createEngine({ context: f.context, adapters: {
      ...zshAdapters,
      homebrew: { inspect: () => ({}), apply() { throw new Error("fixture failure"); } },
    } });
    const failed = await setup({ selectedIds: [...selection.selectedIds, "homebrew"], clean: true }, { engine });
    expect(failed.summary.rows.find(({ id }) => id === "zsh-startup-protection").changed).toBe(true);
    expect(failed.restored).toBe(true);
    expect(await readFile(rc, "utf8")).toBe(original);
    expect(paths.map(locked)).toEqual([true, false, false]);
    expect((await setup({ selectedIds: ["zsh-config"], clean: true })).status).toBe("applied");
    expect(paths.map(locked)).toEqual([true, false, false]);
  });
});

describe("Clean & Install with the real engine", () => {
  const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
  const shippedZshrc = readFileSync(join(ZSH_DOTFILES_DIR, "zshrc.template"), "utf8");
  const shippedAliases = readFileSync(join(ZSH_DOTFILES_DIR, "shared", "aliases.zsh"), "utf8");
  // Owned content that differs from what a rebuild writes, so a restored file
  // can be told apart from a regenerated one.
  const originalZshrc = `${shippedZshrc}# personal line added after the first setup\n`;

  function bytes(path) {
    return existsSync(path) ? { body: readFileSync(path, "utf8"), mode: statSync(path).mode & 0o777 } : null;
  }

  /** A home after a complete first setup, where the user then edited two owned files. */
  async function ownedHome() {
    const home = await mkdtemp(join(tmpdir(), "suitup-clean-"));
    sandboxes.push(home);
    const context = {
      home,
      env: { HOME: home, XDG_STATE_HOME: join(home, "state"), PATH: process.env.PATH, SHELL: "/bin/zsh" },
      platform: "darwin",
      arch: "arm64",
    };
    const entryById = new Map(catalog.entries.map((entry) => [entry.id, entry]));
    await zshAdapters["zsh-config"].apply(entryById.get("zsh-config"), { ...context, log: () => {} });
    await zshAdapters.aliases.apply(entryById.get("aliases"), { ...context, log: () => {} });

    const files = {
      zshrc: join(home, ".zshrc"),
      aliases: join(home, ".config", "zsh", "shared", "aliases.zsh"),
      secrets: join(home, ".config", "zsh", "local", "secrets.zsh"),
      p10k: join(home, ".p10k.zsh"),
    };
    await writeFile(files.zshrc, originalZshrc);
    await chmod(files.zshrc, 0o640);
    await writeFile(files.aliases, `${shippedAliases}# personal alias line\n`);
    await writeFile(files.secrets, "export TOKEN=personal\n");
    await writeFile(files.p10k, "# personal p10k\n");
    return { home, context, files };
  }

  function selecting(selectedIds) {
    return makeUi({ selection: { selectedIds, clean: true } });
  }

  test("an approved setup backs up a personal startup file and loads aliases and Powerlevel10k from the managed replacement", async () => {
    const { home, context, files } = await ownedHome();
    const personal = "# My zshrc\nexport PERSONAL_FLAG=kept\nalias mine='print personal'\nalias ll='print personal-ll'\nmy_function() { print personal; }";
    await writeFile(files.zshrc, personal);
    await rm(files.p10k);
    await writeFile(join(home, ".zprofile"), "# personal login settings\n");
    await writeFile(join(home, ".zshenv"), "# personal environment settings\n");
    const cache = join(home, "cache");
    const zinit = join(home, ".local/share/zinit");
    const p10k = join(zinit, "plugins/romkatv---powerlevel10k");
    await mkdir(p10k, { recursive: true });
    await writeFile(join(p10k, "powerlevel10k.zsh-theme"), "print MOCK_THEME_LOADED\np10k() { :; }\n");
    await mkdir(join(zinit, "zinit.git"), { recursive: true });
    await writeFile(join(zinit, "zinit.git/zinit.zsh"), `zinit() {
  [[ $1 == light && $2 == romkatv/powerlevel10k ]] &&
    source "$HOME/.local/share/zinit/plugins/romkatv---powerlevel10k/powerlevel10k.zsh-theme"
}
`);
    context.env.PATH = "/usr/bin:/bin";
    const shell = (flags, commands) => execFileSync("/bin/zsh", [flags, "-c", commands], {
      env: { HOME: home, ZDOTDIR: home, XDG_CACHE_HOME: cache, PATH: context.env.PATH, TERM: "dumb", _SUITUP_BREW_ENV_CHECKED: "1" },
      encoding: "utf8",
    });
    const engine = createEngine({ context, adapters: {
      ...zshAdapters,
      "homebrew": { inspect: () => ({}), apply() { throw new Error("fixture Homebrew failure"); } },
    } });
    const runEngine = vi.spyOn(engine, "run");
    const selection = { selectedIds: ["zsh-config", "aliases", "zinit", "p10k"] };
    const stdout = { text: "", write(chunk) { this.text += chunk; } };
    const input = { context, catalog, engine, managedZshFiles, stdout };
    const ui = makeUi({ selection });
    const accounts = { plan: vi.fn() };
    await run({ ...input, ui }, { dryRun: true, accountsOverride: accounts });
    expect(ui.runSetupSession.mock.calls[0][0].accounts).toBeUndefined();
    const reviewed = ui.lastResolved.plan.rows.find((row) => row.id === "zsh-config");
    expect(reviewed).toMatchObject({ decision: { action: "configure" } });
    expect(reviewed.decision.targets).toEqual(expect.arrayContaining(["~/.zshrc", expect.stringContaining(basename(reviewed.zshStartupSnapshot.backup))]));
    expect((await run({ ...input, ui: makeUi({ selection, action: "cancel" }) })).status).toBe("cancelled");
    expect(runEngine).not.toHaveBeenCalled();
    expect((await readdir(home)).filter((name) => name.startsWith(".zshrc.suitup-backup-"))).toEqual([]);
    expect(existsSync(statePath(context))).toBe(false);
    expect(await readFile(files.zshrc, "utf8")).toBe(personal);

    const result = await run({ ...input, ui });
    expect(result.status).toBe("applied");
    expect(result.plan.rows.find((row) => row.id === "p10k").decision.action).toBe("configure");
    expect(runEngine.mock.calls[0][0]).toBe(ui.lastResolved.plan);
    expect(stdout.text.match(/Open a new Zsh tab/g)).toHaveLength(1);
    expect(existsSync(files.p10k)).toBe(false);
    const backup = result.plan.rows.find(({ id }) => id === "zsh-config").zshStartupSnapshot.backup;
    expect(stdout.text).toContain(backup);
    expect(await readFile(backup, "utf8")).toBe(personal);
    expect(await readFile(files.zshrc, "utf8")).toBe(shippedZshrc);
    for (const flags of ["-di", "-dil"]) {
      const output = shell(flags, [
        "alias reload-zsh ll gco",
        '[[ -z $PERSONAL_FLAG ]] && print PERSONAL_RC_NOT_LOADED',
        "bindkey -M emacs '^I'",
        "whence -w p10k",
      ].join("; "));
      expect(output).toContain("reload-zsh=");
      expect(output).toContain("gco='git checkout'");
      expect(output).toContain("PERSONAL_RC_NOT_LOADED");
      expect(output).toContain("expand-or-complete");
      expect(output).toContain("p10k: function");
      expect(output.match(/MOCK_THEME_LOADED/g)).toHaveLength(1);
    }

    const repeatUi = makeUi({ selection: { selectedIds: [...selection.selectedIds, "homebrew"] } });
    stdout.text = "";
    const repeat = await run({ ...input, ui: repeatUi });
    expect(repeat.status).toBe("failed");
    expect(repeat.plan.rows.filter(({ id }) => selection.selectedIds.includes(id)).map(({ decision }) => decision.action))
      .toEqual(["reuse", "reuse", "reuse", "reuse"]);
    expect(stdout.text).toContain("fixture Homebrew failure");
    expect(stdout.text).not.toContain("Open a new Zsh tab");
    expect(await readFile(files.zshrc, "utf8")).toBe(shippedZshrc);
    expect(await readFile(join(home, ".zprofile"), "utf8")).toBe("# personal login settings\n");
    expect(await readFile(join(home, ".zshenv"), "utf8")).toBe("# personal environment settings\n");

    const clean = await run({ ...input, ui: selecting(selection.selectedIds) });
    expect(clean.status).toBe("applied");
    expect(clean.rebuild.backup.files).toContain(files.zshrc);
    expect(clean.rebuild.backup.files).not.toContain(backup);
    expect(await readFile(backup, "utf8")).toBe(personal);
  });

  function ttyCapture() {
    const stdout = new PassThrough();
    stdout.isTTY = true;
    stdout.columns = 100;
    stdout.rows = 32;
    const chunks = [];
    stdout.on("data", (chunk) => chunks.push(chunk));
    const write = stdout.write.bind(stdout);
    stdout.write = (chunk, ...rest) => {
      if (typeof stdout.onWrite === "function") stdout.onWrite(String(chunk));
      return write(chunk, ...rest);
    };
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.setRawMode = () => {};
    return { stdin, stdout, text: () => Buffer.concat(chunks).toString("utf8") };
  }

  test("reports a kept Zsh startup change after an unrelated failure and stays quiet on reuse", async () => {
    const { context, files } = await ownedHome();
    const personal = "# Personal startup\nalias mine='print kept'\n";
    await writeFile(files.zshrc, personal);
    const ids = ["zsh-config", "aliases", "homebrew"];
    const choices = {
      ...catalog,
      entries: catalog.entries.filter((entry) => ids.includes(entry.id))
        .map((entry) => ({ ...entry, defaultOnFresh: true })),
    };
    const engine = createEngine({ context, adapters: {
      ...zshAdapters,
      "homebrew": { inspect: () => ({}), apply() { throw new Error("Fixture Homebrew failure."); } },
    } });
    const { stdin, stdout, text } = ttyCapture();
    stdout.columns = 152;
    const pending = run({ context, catalog: choices, engine, ui: realUi, managedZshFiles, stdin, stdout });
    let result;
    try {
      await vi.waitFor(() => expect(text()).toContain("Reselect"));
      stdin.write("\r");
      await vi.waitFor(() => expect(text()).toContain("Select the components"));
      stdin.write("\r");
      await vi.waitFor(() => expect(text()).toContain("enter apply"));
      stdin.write("\r");
      result = await pending;
    } finally {
      if (!result) {
        stdin.write("\u0003");
        await pending;
      }
    }
    const cue = "Open a new Zsh tab to load the updated configuration.";
    const summary = stripVTControlCharacters(text().split("\u001b[?1049l").at(-1));
    expect(exitCodeForResult(result)).toBe(1);
    expect(summary).toContain("Fixture Homebrew failure.");
    expect(summary).toContain(cue);
    expect(await readFile(files.zshrc, "utf8")).toBe(shippedZshrc);

    const repeatUi = makeUi({ selection: { selectedIds: ["zsh-config", "aliases"] } });
    const repeatOut = { text: "", write(chunk) { this.text += chunk; } };
    const repeat = await run({ context, catalog: choices, engine, ui: repeatUi, managedZshFiles, stdout: repeatOut });
    expect(repeat.plan.rows.map((row) => row.decision.action)).toEqual(["reuse", "reuse"]);
    expect(repeatOut.text).not.toContain(cue);

    await rm(files.aliases);
    repeatOut.text = "";
    const aliasesOnly = await run({ context, catalog: choices, engine, ui: repeatUi, managedZshFiles, stdout: repeatOut });
    expect(aliasesOnly.plan.rows.map((row) => row.decision.action)).toEqual(["reuse", "configure"]);
    expect(repeatOut.text).toContain(cue);
  });

  test("a failed Clean & Install restores a replaced personal startup and retains its sibling backup", async () => {
    const { home, context, files } = await ownedHome();
    const personal = "#!/bin/zsh\r\nalias my-alias=ls";
    await writeFile(files.zshrc, personal);
    const engine = createEngine({ context, adapters: {
      ...zshAdapters,
      "homebrew": { inspect: () => ({}), apply() { throw new Error("Fixture Homebrew failure."); } },
    } });
    const stdout = { text: "", write(chunk) { this.text += chunk; } };
    const ui = selecting(["zsh-config", "aliases", "homebrew"]);

    const result = await run({ context, catalog, engine, ui, managedZshFiles, stdout });

    expect(result.status).toBe("failed");
    expect(result.restored).toBe(true);
    const { backup } = result.plan.rows.find(({ id }) => id === "zsh-config").zshStartupSnapshot;
    expect(await readFile(files.zshrc, "utf8")).toBe(personal);
    expect(await readFile(backup, "utf8")).toBe(personal);
    expect((await readdir(home)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(stdout.text).not.toContain("Open a new Zsh tab");
  });

  /** A software task that only ends when the run is aborted, like a cancelled download. */
  function stallingAdapter(onAbort = () => {}) {
    return {
      lane: "test-stall",
      inspect: () => ({ installed: false }),
      apply(entry, { signal }) {
        return new Promise((resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              onAbort();
              const error = new Error("The operation was aborted");
              error.name = "AbortError";
              reject(error);
            },
            { once: true }
          );
        });
      },
    };
  }

  test("reviews owned targets as rewrites and executes exactly the reviewed plan", async () => {
    const { context, files } = await ownedHome();
    const personalCore = join(context.home, ".config/zsh/core/my-tool.zsh");
    await writeFile(personalCore, "# Custom tool\n");
    const engine = createEngine({ context, adapters: { ...zshAdapters } });
    const runEngine = vi.spyOn(engine, "run");
    const ui = selecting(["zsh-config", "aliases"]);
    const stdout = { text: "", write(chunk) { this.text += chunk; } };

    const result = await run({ context, catalog, engine, ui, managedZshFiles, stdout });

    const reviewed = ui.lastResolved;
    expect(reviewed.rebuild.backup.files).toEqual(expect.arrayContaining([
      files.zshrc, files.aliases, join(context.home, ".config/zsh/core/env.zsh"),
    ]));
    expect(reviewed.rebuild.backup.files).not.toContain(personalCore);
    expect(reviewed.rebuild.backup.files).not.toContain(files.secrets);
    expect(reviewed.rebuild.backup.files.filter((file) => file.includes("/.config/zsh/local/"))).toEqual([]);
    expect(reviewed.plan.rows.map((row) => [row.id, row.decision.action, row.decision.reason])).toEqual([
      ["zsh-config", "configure", "rebuild"],
      ["aliases", "configure", "rebuild"],
    ]);

    expect(result.status).toBe("applied");
    expect(runEngine.mock.calls[0][0]).toBe(reviewed.plan);
    expect(bytes(files.zshrc)).toEqual({ body: shippedZshrc, mode: 0o644 });
    expect(await readFile(files.aliases, "utf8")).toBe(shippedAliases);
    expect(await readFile(files.secrets, "utf8")).toBe("export TOKEN=personal\n");
    expect(await readFile(files.p10k, "utf8")).toBe("# personal p10k\n");
    expect(await readFile(personalCore, "utf8")).toBe("# Custom tool\n");

    const [backup] = await readdir(join(context.env.XDG_STATE_HOME, "suitup", "backups"));
    expect(await readFile(join(context.env.XDG_STATE_HOME, "suitup", "backups", backup, ".zshrc"), "utf8")).toBe(
      originalZshrc
    );
    expect(stdout.text).toContain("Clean & Install backup: ");
  });

  test("an optional macOS preference failure gives manual guidance without rolling back a successful rebuild", async () => {
    const { context, files } = await ownedHome();
    const engine = createEngine({ context, adapters: {
      ...zshAdapters,
      "cursor-size": {
        inspect: () => ({}),
        apply() { throw new Error("Fixture pointer preference denied"); },
      },
    } });
    const stdout = { text: "", write(chunk) { this.text += chunk; } };
    const result = await run({ context, catalog, engine, ui: selecting(["zsh-config", "aliases", "cursor-size"]), managedZshFiles, stdout });

    expect(result.status).toBe("applied");
    expect(exitCodeForResult(result)).toBe(0);
    expect(result.restored).not.toBe(true);
    expect(bytes(files.zshrc)).toEqual({ body: shippedZshrc, mode: 0o644 });
    expect(stdout.text).toContain("Pointer size");
    expect(stdout.text).toContain("System Settings");
    expect(stdout.text).not.toContain("restored the backup");
  });

  // Failure path: a row fails, which already counted as an unsuccessful run.
  test("a failed task restores the original files byte-for-byte after the rebuild rewrote them", async () => {
    const { context, files } = await ownedHome();
    let rewrittenBeforeFailure = false;
    const engine = createEngine({
      context,
      adapters: {
        ...zshAdapters,
        homebrew: {
          lane: "test-fail",
          inspect: () => ({ installed: false }),
          async apply() {
            await vi.waitFor(() => {
              const current = bytes(files.zshrc);
              if (current?.body !== shippedZshrc) throw new Error("~/.zshrc not rewritten yet");
            });
            rewrittenBeforeFailure = true;
            throw new Error("Download failed (503 Service Unavailable)");
          },
        },
      },
    });
    const ui = selecting(["zsh-config", "aliases", "homebrew"]);
    const stdout = { text: "", write(chunk) { this.text += chunk; } };

    const result = await run({ context, catalog, engine, ui, managedZshFiles, stdout });

    expect(rewrittenBeforeFailure).toBe(true);
    expect(result.status).toBe("failed");
    expect(result.summary.rows.find((row) => row.id === "homebrew")).toMatchObject({
      status: "failed",
      error: "Download failed (503 Service Unavailable)",
    });
    expect(result.restored).toBe(true);
    expect(bytes(files.zshrc)).toEqual({ body: originalZshrc, mode: 0o640 });
    expect(await readFile(files.aliases, "utf8")).toBe(`${shippedAliases}# personal alias line\n`);
    expect(stdout.text).toContain("Suitup: setup finished with failures.");
    expect(stdout.text).toContain("Clean & Install failed; restored the backup from");
    expect(stdout.text).not.toContain("Open a new Zsh tab");
  });

  // Interruption path: no row fails. The stalled row ends as skipped, so only
  // the abort itself says the rebuilt files must not stay.
  test("an interrupted rebuild with only skipped tasks restores the originals after partial rewrites, before the summary", async () => {
    const { context, files } = await ownedHome();
    let atAbort = null;
    const engine = createEngine({
      context,
      adapters: {
        ...zshAdapters,
        homebrew: stallingAdapter(() => {
          atAbort = { zshrc: bytes(files.zshrc)?.body, aliases: bytes(files.aliases)?.body };
        }),
      },
    });
    const { stdin, stdout, text } = ttyCapture();
    let atSummary = "summary not printed";
    stdout.onWrite = (chunk) => {
      if (chunk.includes("Suitup: interrupted")) atSummary = bytes(files.zshrc);
    };
    const ui = {
      ...realUi,
      runSetupSession: vi.fn(async (options) => {
        const selection = { selectedIds: ["zsh-config", "aliases", "homebrew"], clean: true };
        const resolved = await options.resolvePlan(selection);
        await options.persistSelection(selection);
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 400);
        const summary = await options.run({ onEvent: () => {}, signal: controller.signal });
        return {
          status: "cancelled",
          reason: "install",
          plan: resolved.plan,
          rebuild: resolved.rebuild,
          selectedIds: selection.selectedIds,
          summary: {
            ...summary,
            status: "cancelled",
            cancelled: true,
            tasks: (summary.rows ?? []).map((row) => ({
              id: row.id,
              title: row.title,
              status: row.status,
            })),
            failed: (summary.rows ?? [])
              .filter((row) => row.status === "failed")
              .map((row) => row.id),
          },
        };
      }),
    };

    const result = await run({ context, catalog, engine, ui, managedZshFiles, stdin, stdout });

    // The rebuild had already replaced both owned files when the abort arrived.
    expect(atAbort).toEqual({ zshrc: shippedZshrc, aliases: shippedAliases });
    expect(result.summary.tasks.map((task) => [task.id, task.status])).toEqual([
      ["homebrew", "skipped"],
      ["zsh-config", "succeeded"],
      ["aliases", "succeeded"],
    ]);
    expect(result.summary.failed).toEqual([]);
    expect(result).toMatchObject({ status: "cancelled", reason: "install", restored: true });
    expect(atSummary).toEqual({ body: originalZshrc, mode: 0o640 });
    expect(bytes(files.zshrc)).toEqual({ body: originalZshrc, mode: 0o640 });
    expect(await readFile(files.aliases, "utf8")).toBe(`${shippedAliases}# personal alias line\n`);
    expect(text()).toContain("Suitup: interrupted.");
    expect(text()).toContain("Clean & Install was interrupted; restored the backup from");
  }, 10_000);

  test("reports a backup that could not be restored instead of claiming a restore", async () => {
    const f = await managedFixture();
    f.engine.run.mockImplementation(async () => {
      await rm(join(f.context.env.XDG_STATE_HOME, "suitup", "backups"), { recursive: true, force: true });
      return { ok: false, results: [{ id: "zsh-config", status: "failed" }] };
    });

    const result = await run(f);

    expect(result.status).toBe("failed");
    expect(result.restored).toBe(false);
    await expect(readFile(f.path, "utf8")).rejects.toThrow();
    expect(f.stdout.text).not.toContain("restored the backup from");
    expect(f.stdout.text).toContain("could not restore the backup");
  });
});

describe("final outcome summary", () => {
  test.each(["install", "brew failure", "saved preview"])("Homebrew choices through Picker and Review: %s", async (scenario) => {
    const f = await fixture();
    const home = join(f.home, "Mac User");
    const apps = join(home, "Applications");
    const fonts = join(home, "Library", "Fonts");
    const prefix = join(home, "brew");
    const brew = join(prefix, "bin", "brew");
    const formulae = ["eza", "htop", "tree", "jq"];
    const dependents = ["itsycal", "postman", "font-space-mono", ...formulae];
    const allIds = ["homebrew", ...dependents];
    const labels = ["Space Mono", "Itsycal", "Postman", ...formulae];
    const fontFiles = ["Bold", "BoldItalic", "Italic", "Regular"].map((face) => `SpaceMono-${face}.ttf`);
    const context = {
      ...f.context,
      home,
      env: {
        HOME: home,
        PATH: join(home, "bin"),
        XDG_STATE_HOME: join(home, "state"),
        HOMEBREW_PREFIX: prefix,
        HOMEBREW_CASK_OPTS: "--force --appdir=/Applications --fontdir=/Library/Fonts",
      },
    };
    const startup = join(home, ".zshrc");
    if (scenario !== "install") {
      await writeState(scenario === "saved preview" ? allIds : dependents, context);
      await writeFile(startup, readFileSync(join(ZSH_DOTFILES_DIR, "zshrc.template")));
    }

    let active = 0;
    let brewReady = false;
    const runProcess = vi.fn(async (command, args, options) => {
      if (command === "/usr/bin/plutil") return readFixturePlist(command, args);
      if (command === "/bin/bash") {
        if (scenario === "brew failure") throw new Error("Fixture Homebrew failure");
        await mkdir(join(prefix, "bin"), { recursive: true });
        await mkdir(join(prefix, "Library", "Homebrew"), { recursive: true });
        await writeFile(brew, "#!/bin/sh\n# Homebrew/brew.sh\n", { mode: 0o755 });
        for (const file of ["brew.sh", "brew.rb"]) await writeFile(join(prefix, "Library", "Homebrew", file), "fixture\n");
        await new Promise((resolve) => setTimeout(resolve, 15));
        brewReady = true;
        return {};
      }
      expect(command).toBe(brew);
      expect(brewReady).toBe(true);
      expect(active).toBe(0);
      expect(options.env.HOMEBREW_CASK_OPTS).toBeUndefined();
      expect(options.env.HOMEBREW_NO_INSTALL_UPGRADE).toBe("1");
      expect(options.env.HOMEBREW_NO_INSTALL_CLEANUP).toBe("1");
      active++;
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        const name = basename(args.at(-1));
        if (formulae.includes(name)) {
          expect(args).toEqual(["install", "--formula", `homebrew/core/${name}`]);
          await writeFile(join(dirname(brew), name), "#!/bin/sh\n", { mode: 0o755 });
        } else if (name === "font-space-mono") {
          expect(args).toEqual(["install", "--cask", `--fontdir=${fonts}`, "homebrew/cask/font-space-mono"]);
          for (const file of fontFiles) await writeFile(join(fonts, file), "fixture font");
        } else {
          const [executable, id] = {
            itsycal: ["Itsycal", "com.mowglii.ItsycalApp"],
            postman: ["Postman", "com.postmanlabs.mac"],
          }[name];
          expect(args).toEqual(["install", "--cask", `--appdir=${apps}`, `homebrew/cask/${name}`]);
          makeAppBundle(join(apps, `${executable}.app`), { executable, id });
        }
      } finally {
        active--;
      }
      return {};
    });
    const download = vi.fn(async (_url, path) => writeFile(path, "fixture Homebrew script\n"));
    const adapters = createSoftwareAdapters({ runProcess, download });
    const sandboxed = (runtime) => ({
      ...runtime,
      sharedApplicationsDirs: [join(home, "shared-apps")],
      sharedFontDirs: [join(home, "shared-fonts")],
    });
    for (const id of ["itsycal-app", "postman-app", "font-space-mono"]) {
      const adapter = adapters[id];
      adapters[id] = {
        ...adapter,
        inspect: (entry, runtime) => adapter.inspect(entry, sandboxed(runtime)),
        apply: (row, runtime) => adapter.apply(row, sandboxed(runtime)),
      };
    }
    const engine = createEngine({ context, adapters });
    const catalog = {
      ...f.catalog,
      entries: f.catalog.entries.filter(({ id }) => allIds.includes(id)),
    };
    const stdout = new PassThrough();
    stdout.isTTY = true;
    stdout.columns = 100;
    stdout.rows = 42;
    let output = "";
    stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.setRawMode = () => {};
    const controller = new AbortController();
    const setup = run(f, {
      context, engine, catalog, ui: realUi, stdin, stdout, signal: controller.signal,
      dryRun: scenario === "saved preview",
      managedZshFiles: () => scenario === "install" ? [] : [startup],
    });
    const frame = () => visibleScreen(output, 100, 42).join("\n");
    const printed = (text) => vi.waitFor(() => expect(frame()).toContain(text));
    const press = async (key) => {
      stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    let result;
    try {
      if (scenario !== "install") {
        await printed("Previous selections");
        await press("\r");
      }
      if (scenario !== "saved preview") {
        await printed("□ Homebrew");
        if (scenario === "install") {
          for (const label of labels) {
            await press("\u001b[B");
            await press(" ");
            await printed(`■ ${label}`);
            await printed("■ Homebrew");
          }
        } else {
          for (const label of labels) expect(frame()).toContain(`■ ${label}`);
          await press(" ");
          await printed("■ Homebrew");
        }
        await printed(`${allIds.length} selected`);
        await press("\r");
      }
      await printed("enter ");
      expect(frame()).toContain("Postman");
      expect(frame()).not.toContain("Peer install");
      expect(frame()).not.toContain("Manual setup guides");
      expect(runProcess).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
      expect(existsSync(apps)).toBe(false);
      if (scenario === "install") expect(existsSync(statePath(context))).toBe(false);
      stdin.write("\r");
      result = await setup;
    } finally {
      stdin.write("\u0003");
      controller.abort();
      await setup.catch(() => {});
    }
    expect(result.plan.selectedIds).toEqual(expect.arrayContaining(allIds));
    expect(JSON.parse(await readFile(statePath(context), "utf8")).selectedIds).toEqual(result.plan.selectedIds);
    expect(result.plan.rows.map(({ id, implied, decision }) => [id, implied, decision.action]))
      .toEqual(allIds.map((id) => [id, false, "install"]));
    if (scenario === "saved preview") {
      expect(result.status).toBe("previewed");
      expect(runProcess).not.toHaveBeenCalled();
      expect(download).not.toHaveBeenCalled();
    } else if (scenario === "brew failure") {
      expect(result.summary.tasks).toMatchObject([
        { id: "homebrew", status: "failed" },
        ...dependents.map((id) => ({ id, status: "skipped", reason: "dependency-failed" })),
      ]);
      expect(stripVTControlCharacters(output)).toContain("Itsycal: Skipped because Homebrew failed.");
      expect(runProcess.mock.calls.map(([command]) => command)).toEqual(["/bin/bash"]);
      expect(existsSync(apps)).toBe(false);
    } else {
      expect(result.status).toBe("applied");
      expect(await readdir(apps)).toEqual(["Itsycal.app", "Postman.app"]);
      expect(await readdir(fonts)).toEqual(fontFiles);
      expect(existsSync(join(home, ".config", "ghostty"))).toBe(false);
      expect(existsSync(join(home, ".local", "bin"))).toBe(false);
      // A macOS-provided jq on PATH is just as reusable as a formula.
      await rm(join(dirname(brew), "jq"));
      await mkdir(context.env.PATH);
      await writeFile(join(context.env.PATH, "jq"), "#!/bin/sh\n", { mode: 0o755 });
      const retry = await createPlan(catalog, result.plan.selectedIds, { inspect: engine.inspect });
      expect(retry.rows.map(({ id, decision }) => [id, decision.action]))
        .toEqual(allIds.map((id) => [id, "reuse"]));
      await engine.run(retry);
      expect(runProcess.mock.calls.filter(([command]) => command === brew)).toHaveLength(dependents.length);
    }
  }, 12_000);

  test("offers Git identity after a reused tool and an unrelated Homebrew failure, then preserves the failure", async () => {
    const f = await fixture();
    const bin = join(f.home, "bin");
    const config = join(f.home, ".gitconfig");
    const original = "[user]\n\tname = Ada\n";
    await mkdir(bin);
    await writeFile(config, original);
    await writeFile(join(bin, "git"), `#!/bin/sh
case "$*" in
  "config --global --get user.name"|"config --global --includes --get user.name") printf 'Ada\\n' ;;
  "config --global --get user.email"|"config --global --includes --get user.email") exit 1 ;;
  *) printf 'unexpected write\\n' >> "$HOME/.gitconfig"; exit 2 ;;
esac
`, { mode: 0o755 });
    f.context.env.PATH = bin;
    const ids = ["commitizen", "homebrew"];
    const catalog = {
      ...f.catalog,
      entries: f.catalog.entries.filter(({ id }) => ids.includes(id))
        .map((entry) => ({ ...entry, dependsOn: [], defaultOnFresh: true })),
    };
    const engine = createEngine({
      context: f.context,
      adapters: {
        commitizen: { inspect: () => ({ installed: true }) },
        "homebrew": { inspect: () => ({}), apply() { throw new Error("Fixture Homebrew failure."); } },
      },
    });
    const stdout = new PassThrough();
    stdout.isTTY = true;
    stdout.columns = 100;
    stdout.rows = 32;
    let output = "";
    stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.setRawMode = () => {};
    const controller = new AbortController();
    const setup = run(f, { engine, catalog, ui: realUi, stdin, stdout, signal: controller.signal });
    const printed = (text) => vi.waitFor(() => expect(stripVTControlCharacters(output)).toContain(text));
    let result;
    try {
      await printed("Select the components");
      stdin.write("\r");
      await printed("enter apply");
      stdin.write("\r");
      await Promise.race([printed("Global user.email missing."), setup]);
      expect(stripVTControlCharacters(output)).toContain("Global user.email missing.");
      expect(stripVTControlCharacters(output)).not.toContain("Global user.name missing.");
      stdin.write("s");
      await printed("Git identity: skipped.");
      stdin.write("f");
      result = await setup;
    } finally {
      controller.abort();
      await setup;
    }
    expect(result.plan.rows.find(({ id }) => id === "commitizen").decision.action).toBe("reuse");
    expect(result.accounts.items).toMatchObject([{ id: "git-identity", status: "skipped" }]);
    expect(result.summary.failed).toEqual(["homebrew"]);
    expect(exitCodeForResult(result)).toBe(1);
    expect(stripVTControlCharacters(output)).toContain("Suitup: setup finished with failures.");
    expect(stripVTControlCharacters(output)).toContain("Git identity: skipped.");
    expect(stripVTControlCharacters(output)).toContain("Fixture Homebrew failure.");
    expect(await readFile(config, "utf8")).toBe(original);
  });

  test.each([[false, 80, 24], [true, 100, 32], [false, 152, 40]])(
    "prints failures after restoring the terminal (interrupted=%s, %i×%i)",
    async (interrupted, columns, rows) => {
      const f = await fixture();
      f.context.env.TERM_PROGRAM = "Apple_Terminal";
      f.context.env.COLORTERM = "truecolor";
      const ids = ["ghostty-app", "ghostty-theme", "cursor-size", "trackpad-tap-to-click"];
      const catalog = {
        ...f.catalog,
        entries: f.catalog.entries.filter((entry) => ids.includes(entry.id))
          .map((entry) => ({ ...entry, defaultOnFresh: true })),
      };
      const failing = (message) => ({
        inspect: () => ({}),
        apply() { throw new Error(message); },
      });
      let release;
      const engine = createEngine({
        context: f.context,
        adapters: {
          "ghostty-app": failing("\x1b[31mFixture download failed (503).\x1b[0m " +
            "https://example.invalid/private-fixture?token=query-fixture token=credential-fixture\n    at fixture stack"),
          "ghostty-theme": { inspect: () => ({}) },
          "cursor-size": failing("Could not apply and verify pointer size: 2.85×. " +
            "Adjust it in System Settings → Accessibility → Display → Pointer size."),
          "trackpad-tap-to-click": {
            inspect: () => ({}),
            apply(_, { signal }) {
              return new Promise((resolve) => {
                release = resolve;
                signal.addEventListener("abort", resolve, { once: true });
              });
            },
          },
        },
      });
      const stdout = new PassThrough();
      stdout.isTTY = true;
      stdout.columns = columns;
      stdout.rows = rows;
      let output = "";
      stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
      stdout.write("Fixture bootstrap output\n");
      const stdin = new PassThrough();
      stdin.isTTY = true;
      stdin.setRawMode = () => {};
      const controller = new AbortController();
      const setup = run(f, { engine, catalog, ui: realUi, stdin, stdout, signal: controller.signal });
      const printed = (text) => vi.waitFor(() => expect(output).toContain(text));
      let result;
      try {
        await printed("Select the components");
        stdin.write("\r");
        await printed("enter apply");
        stdin.write("\r");
        await printed("Running: Trackpad tap to click");
        await printed("3/4 processed");
        expect(output).toContain("\x1b[?1049h");
        expect(output).not.toContain("\x1b[?1049l");
        expect(output).not.toContain("Installation errors:");
        if (interrupted) stdin.write("\u0003");
        else release();
        result = await setup;
      } finally {
        controller.abort();
        await setup;
      }
      expect(exitCodeForResult(result)).toBe(interrupted ? 130 : 1);
      expect(result.summary.failed).toEqual(["ghostty-app"]);
      const leave = "\x1b[?1049l";
      expect(output.indexOf("Fixture bootstrap output")).toBeLessThan(output.indexOf("\x1b[?1049h"));
      const after = output.slice(output.lastIndexOf(leave) + leave.length);
      const text = stripVTControlCharacters(after);
      const compact = text.replace(/\s+/g, " ");
      expect(text).toContain(interrupted ? "Suitup: interrupted." : "Suitup: setup finished with failures.");
      expect(text).not.toContain("Suitup: setup complete.");
      expect(compact).toContain("Installation errors: failed: Ghostty App Fixture download failed (503).");
      expect(compact).toContain("Pointer size:");
      expect(compact).toContain("Could not apply and verify pointer size: 2.85×.");
      expect(compact).toContain("Ghostty theme: Skipped because Ghostty App failed.");
      expect(compact).not.toContain("failed: Ghostty theme");
      expect(after).not.toMatch(/\x1b_G|\x1b\[31m|\[31m|private-fixture|query-fixture|credential-fixture|at fixture stack/);
      if (interrupted) {
        expect(after).not.toContain("\x1b[48;2;");
        expect(after).toMatch(/\x1b\[38;2;\d+;\d+;\d+mSuitup: interrupted\./);
      } else {
        const outputLines = after.replace(/^\x1b\[\?25h/, "").split("\n");
        expect(outputLines[0]).toBe("");
        expect(stripVTControlCharacters(outputLines[1])).toBe("─".repeat(columns - 1));
        const artwork = brandArtLines(true);
        expect(outputLines.slice(2, 2 + artwork.length).map(
          (line, index) => line.slice(0, artwork[index].length),
        )).toEqual(artwork);
        expect(after).toMatch(/\x1b\[38;2;\d+;\d+;\d+mSuitup: setup finished with failures\.\x1b\[39m/);
        expect(after).toMatch(/\x1b\[38;2;\d+;\d+;\d+m1 succeeded\x1b\[39m/);
        expect(after).toMatch(/\x1b\[38;2;\d+;\d+;\d+m1 skipped\x1b\[39m/);
        expect(after).toMatch(/\x1b\[38;2;\d+;\d+;\d+m1 failed\x1b\[39m/);
        expect(text).toContain("Pointer size:");
        expect(text.split("\n").find((line) => line.includes("Suitup:")).indexOf("Suitup:")).toBe(39);
        const report = text.split("\n").slice(2).map((line) => line.slice(39));
        const errorsIndex = report.findIndex((line) => line === "Installation errors:");
        expect(errorsIndex).toBeGreaterThan(0);
        expect(report[errorsIndex + 1]).toBe("  failed: Ghostty App");
        expect(report[errorsIndex + 2]).toMatch(/^ {4}Fixture download failed/);
        expect(report.every((line) => line === line.trimEnd())).toBe(true);
      }
    },
  );

  test("puts manual choices in their own completion guide after actual failures", async () => {
    const f = await fixture({
      ui: makeUi({
        selection: { selectedIds: ["manual-fixture", "fnm-node"], clean: false },
        summary: {
          status: "failed",
          failed: ["fnm-node"],
          tasks: [
            { id: "manual-fixture", status: "skipped" },
            { id: "fnm-node", status: "failed" },
          ],
        },
      }),
    });
    f.catalog = { ...f.catalog, entries: [...f.catalog.entries, manualFixture] };

    const result = await run(f);

    expect(result.status).toBe("failed");
    expect(f.stdout.text).toContain("Suitup: setup finished with failures.");
    expect(f.stdout.text).toContain("Tasks: 0 succeeded, 0 skipped, 1 failed.");
    expect(f.stdout.text).toMatch(/Installation errors:[\s\S]+failed: fnm and Node\.js[\s\S]+Manual setup guide:\n- Manual fixture: Follow the tool's official installation instructions\./);
    expect(f.stdout.text).toContain(firstArtLine);
  });

  test("a manual-only run completes successfully and only prints guidance for the selected items", async () => {
    const f = await fixture({ ui: makeUi({ selection: { selectedIds: ["manual-fixture"] } }) });
    f.catalog = { ...f.catalog, entries: [
      ...f.catalog.entries, manualFixture, { ...manualFixture, id: "unselected-manual", label: "Unselected manual fixture" },
    ] };
    f.engine = createEngine({ context: f.context });

    const result = await run(f);

    expect(exitCodeForResult(result)).toBe(0);
    expect(f.stdout.text).toContain("Tasks: 0 succeeded, 0 skipped, 0 failed.");
    expect(f.stdout.text).toContain("Manual setup guide:");
    expect(f.stdout.text).toContain("Manual fixture: Follow the tool's official installation instructions.");
    expect(f.stdout.text).not.toContain("Installation errors:");
    expect(f.stdout.text).not.toContain("Unselected manual fixture");
  });

  test("optional accounts outcome never overwrites a successful install", async () => {
    const f = await fixture({
      ui: makeUi({
        selection: { selectedIds: ["gh"], clean: false },
        accounts: {
          status: "completed",
          items: [
            {
              id: "git-identity",
              kind: "git",
              title: "Git identity",
              status: "needs-attention",
            },
          ],
        },
      }),
    });

    const result = await run(f);

    expect(result.status).toBe("applied");
    expect(result.summary).toMatchObject({ ok: true });
    expect(result.accounts).toMatchObject({ status: "completed" });
    expect(f.stdout.text).toContain("Git identity: needs attention.");
  });

  test("reports an interrupted install and keeps completed task outcomes", async () => {
    const f = await fixture({
      ui: makeUi({
        selection: { selectedIds: ["ghostty-app", "ghostty-theme"], clean: false },
        summary: {
          status: "cancelled",
          cancelled: true,
          failed: [],
          tasks: [{ id: "ghostty-theme", status: "succeeded" }],
        },
      }),
    });

    const result = await run(f);

    expect(result).toEqual(
      expect.objectContaining({ status: "cancelled", reason: "install" })
    );
    expect(f.stdout.text).toContain("Suitup: interrupted");
    expect(f.stdout.text).toContain("1 succeeded");
    expect(f.stdout.text).toContain("Partial installs from completed tasks remain in place.");
    expect(f.stdout.text).not.toContain(firstArtLine);
  });
});

test("a new Powerlevel10k install prompts one terminal reopening when Zsh and Zinit are reused", async () => {
  const selectedIds = ["zsh-config", "zinit", "p10k"];
  const f = await fixture({
    ui: makeUi({
      selection: { selectedIds },
      summary: { status: "succeeded", tasks: selectedIds.map((id) => ({
        id, status: "succeeded", changed: id === "p10k",
      })) },
    }),
  });
  f.engine.inspect.mockImplementation(async (entry) => ({
    configured: entry.id === "zsh-config",
    installed: entry.id === "zinit",
  }));

  expect((await run(f)).status).toBe("applied");
  expect(f.stdout.text.match(/Open a new Zsh tab/g)).toHaveLength(1);
});
