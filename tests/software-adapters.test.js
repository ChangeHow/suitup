import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { loadCatalog } from "../src/setup/catalog.js";
import { createEngine } from "../src/setup/engine.js";
import { createPlan } from "../src/setup/plan.js";
import { FONT_PACKAGES } from "../src/steps/software/fonts.js";
import { createSoftwareAdapters } from "../src/steps/software/index.js";
import { makeAppBundle, readFixturePlist } from "./helpers.js";

function makeExecutable(path, contents = "") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
  chmodSync(path, 0o755);
}

function makeCommitizen(prefix, packageName = "commitizen") {
  const modules = join(prefix, "lib", "node_modules");
  const root = join(modules, packageName);
  const entry = "bin/git-cz";
  makeExecutable(join(root, entry), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: packageName, bin: { cz: entry, "git-cz": entry },
  }));
  const adapter = join(modules, "cz-conventional-changelog");
  mkdirSync(adapter, { recursive: true });
  writeFileSync(join(adapter, "index.js"), "exports.prompter = () => {};\n");
  mkdirSync(join(prefix, "bin"), { recursive: true });
  for (const name of ["cz", "git-cz"]) {
    symlinkSync(join("..", "lib", "node_modules", packageName, entry), join(prefix, "bin", name));
  }
}

function makeContext(home, overrides = {}) {
  return {
    home,
    env: {
      PATH: join(home, "bin"),
      HOME: home,
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CACHE_HOME: join(home, ".cache"),
      SUITUP_APPLICATIONS_DIR: join(home, "Applications"),
    },
    platform: "darwin",
    arch: "arm64",
    sharedFontDirs: [join(home, "shared-fonts")],
    ...overrides,
  };
}

function userApplicationsContext(home, sharedDir) {
  const base = makeContext(home);
  const env = { ...base.env };
  delete env.SUITUP_APPLICATIONS_DIR;
  return {
    ...base,
    env,
    ...(sharedDir ? { sharedApplicationsDirs: [sharedDir] } : {}),
  };
}

function dmgHarness(appName) {
  const downloads = [];
  const download = vi.fn(async (url, destination) => {
    downloads.push(url);
    writeFileSync(destination, "disk image");
  });
  const runProcess = vi.fn(async (command, args, options) => {
    if (command === "/usr/bin/plutil") return readFixturePlist(command, args, options);
    if (command === "/usr/bin/sw_vers") {
      return { code: 0, stdout: "15.6\n", stderr: "" };
    }
    if (command === "/usr/bin/hdiutil" && args[0] === "attach") {
      makeAppBundle(join(args[args.indexOf("-mountpoint") + 1], appName));
    }
    return { code: 0, stdout: "", stderr: "" };
  });
  return { downloads, download, runProcess };
}

function makeAltTabBundle(app) {
  makeAppBundle(app, { executable: "AltTab" });
}

function makeHomebrewFixture(prefix) {
  makeExecutable(join(prefix, "bin", "brew"), "#!/bin/sh\n# Homebrew/brew.sh\n");
  const library = join(prefix, "Library", "Homebrew");
  mkdirSync(library, { recursive: true });
  for (const file of ["brew.sh", "brew.rb"]) writeFileSync(join(library, file), "fixture\n");
}

describe("software catalog", () => {
  test("prechecks the agreed first-run software and keeps opt-ins unchecked", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    for (const id of [
      "fnm-node",
      "bun",
      "pnpm",
      "commitizen",
      "git-cz",
      "openchamber-desktop",
      "ghostty-app",
      "vscode-app",
      "chrome-app",
      "vscode-code",
    ]) {
      expect(byId.get(id).defaultOnFresh, id).toBe(true);
    }
    for (const id of ["homebrew", "obsidian-app", "alfred-app", "raycast", "mole", "alttab", "itsycal"]) {
      expect(byId.get(id), id).toBeDefined();
      expect(byId.get(id).defaultOnFresh, id).toBe(false);
    }
    expect(byId.get("opencode-tui").defaultOnFresh).toBe(false);
    expect(byId.get("codex").defaultOnFresh).toBe(false);
    expect(byId.get("alttab-app").selectable).toBe(false);
    expect(byId.has("nix")).toBe(false);
  });

  test("offers the formerly manual choices as macOS Homebrew opt-ins", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    for (const id of [
      "eza",
      "htop",
      "tree",
      "jq",
      "postman",
      "font-space-mono",
    ]) {
      expect(byId.get(id), id).toBeDefined();
      expect(byId.get(id)).toMatchObject({
        source: "homebrew", platforms: ["darwin"], dependsOn: ["homebrew"], defaultOnFresh: false,
      });
    }

    expect(byId.get("raycast").installer).toBe("raycast-app");
    expect(byId.get("raycast").source).toBe("official");

    expect(byId.get("git-cz").kind).toBe("config");
    expect(byId.get("git-cz").installer).toBe("git-cz-config");
    expect(byId.get("git-cz").resources[0].target).toBe("~/.czrc");
  });

  test("wires optional macOS font presets without prechecking them", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    for (const id of ["font-monaspace", "font-maple-mono-nf-cn"]) {
      expect(byId.get(id), id).toBeDefined();
      expect(byId.get(id).source, id).toBe("official");
      expect(byId.get(id).platforms, id).toEqual(["darwin"]);
      expect(byId.get(id).defaultOnFresh, id).toBe(false);
      expect(byId.get(id).targets.length, id).toBeGreaterThan(0);
      expect(
        byId.get(id).targets.every((target) => target.startsWith("~/Library/Fonts/")),
        id
      ).toBe(true);
    }

    expect(byId.get("font-monaspace").fontFamilies).toEqual([
      "Monaspace Neon",
      "Monaspace Argon",
    ]);
    expect(byId.get("font-maple-mono-nf-cn").fontFamily).toBe("Maple Mono NF CN");
    expect(byId.get("font-space-mono").fontFamily).toBe("Space Mono");

    for (const [id, packageInfo] of Object.entries(FONT_PACKAGES)) {
      expect(byId.get(id).targets, id).toEqual(
        packageInfo.files.map((file) => `~/Library/Fonts/${file.target}`)
      );
    }
  });

  test("uses official macOS disk images for the named apps and the Mole install command", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    for (const [id, installer, target] of [
      ["ghostty-app", "ghostty-app", "~/Applications/Ghostty.app"],
      ["openchamber-desktop", "openchamber-desktop", "~/Applications/OpenChamber.app"],
      ["vscode-app", "vscode-app", "~/Applications/Visual Studio Code.app"],
      ["chrome-app", "chrome-app", "~/Applications/Google Chrome.app"],
      ["obsidian-app", "obsidian-app", "~/Applications/Obsidian.app"],
      ["alfred-app", "alfred-app", "~/Applications/Alfred 6.app"],
      ["raycast", "raycast-app", "~/Applications/Raycast.app"],
      ["iina-app", "iina-app", "~/Applications/IINA.app"],
      ["keka-app", "keka-app", "~/Applications/Keka.app"],
      ["paper", "paper-app", "~/Applications/pap.er.app"],
    ]) {
      expect(byId.get(id), id).toBeDefined();
      expect(byId.get(id).installer).toBe(installer);
      expect(byId.get(id).source).toBe("official");
      expect(byId.get(id).platforms).toEqual(["darwin"]);
      expect(byId.get(id).targets).toContain(target);
    }

    expect(byId.get("mole").installer).toBe("mole");
    expect(byId.get("mole").source).toBe("official");
    expect(byId.get("mole").targets).toContain("~/.local/bin/mo");
    expect(byId.get("mole").description).toMatch(/never runs cleanup/i);

    expect(byId.get("iina-app").description).toMatch(/free, open-source/i);
    expect(byId.get("keka-app").description).toMatch(/official Keka web download/i);
    expect(byId.get("keka-app").description).toMatch(/free/i);
    expect(byId.get("paper")).toMatchObject({
      label: "Pap.er",
      installer: "paper-app",
      source: "official",
      kind: "software",
      defaultOnFresh: false,
      targets: ["~/Applications/pap.er.app"],
    });
    expect(byId.get("paper").description).toMatch(/official paperapp\.net DMG/i);
    expect(byId.get("paper").description).toMatch(/never launches it/i);

    expect(byId.get("alttab")).toMatchObject({
      label: "AltTab",
      installer: "alttab-preferences",
      source: "official",
      kind: "config",
      selectable: true,
      defaultOnFresh: false,
    });
    expect(byId.get("alttab").targets).toContain(
      "~/Library/Preferences/com.lwouis.alt-tab-macos.plist"
    );
    expect(byId.get("alttab-app")).toMatchObject({
      installer: "alttab-app",
      source: "official",
      kind: "software",
      selectable: false,
      defaultOnFresh: false,
      targets: ["~/Applications/AltTab.app"],
    });

    expect(byId.get("shuttle")).toMatchObject({
      installer: "shuttle",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      targets: ["~/Applications/Loomhand/Shuttle.app", "~/.local/bin/shuttle"],
    });
    expect(byId.get("shuttle").description).toMatch(/OpenChamber CUA/i);
    expect(byId.get("shuttle").description).toMatch(/manual/i);
    expect(byId.get("gh")).toMatchObject({
      installer: "github-cli",
      source: "official",
      kind: "software",
      platforms: ["darwin"],
      defaultOnFresh: false,
      targets: ["~/.local/bin/gh"],
    });
    expect(byId.get("gh").description).toMatch(/sign-in.*optional/i);
  });

  test("wires the verified official direct macOS tools without prechecking them", () => {
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const byId = new Map(catalog.entries.map((entry) => [entry.id, entry]));

    for (const [id, binary] of [
      ["bat", "bat"],
      ["fzf", "fzf"],
      ["fd", "fd"],
      ["atuin", "atuin"],
      ["zoxide", "zoxide"],
      ["ripgrep", "rg"],
    ]) {
      expect(byId.get(id), id).toBeDefined();
      expect(byId.get(id).installer).toBe(id);
      expect(byId.get(id).source).toBe("official");
      expect(byId.get(id).defaultOnFresh).toBe(false);
      expect(byId.get(id).platforms).toEqual(["darwin"]);
      expect(byId.get(id).targets).toContain(`~/.local/bin/${binary}`);
    }
  });
});

describe("software adapters", () => {
  let sandbox;

  beforeEach(() => {
    sandbox = mkdtempSync(join(tmpdir(), "suitup-software-"));
  });

  afterEach(() => {
    rmSync(sandbox, { recursive: true, force: true });
  });

  test("inspects fnm, pnpm, VS Code, OpenChamber, and Ghostty without writing", async () => {
    const context = makeContext(sandbox);
    const adapters = createSoftwareAdapters({
      runProcess: vi.fn(async (command, args, options) => command === "/usr/bin/plutil"
        ? readFixturePlist(command, args, options)
        : { code: 0, stdout: command === "/usr/bin/sw_vers" ? "15.6\n" : "", stderr: "" }),
      download: vi.fn(),
      fetchJson: vi.fn(),
    });

    expect(await adapters.pnpm.inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["fnm-node"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters.bat.inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["vscode-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["alttab-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["alttab-preferences"].inspect({}, context)).toMatchObject({
      configured: false,
      preview: expect.stringContaining("showHiddenWindows=1"),
    });
    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({ installed: false });
    expect(await adapters["github-cli"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["openchamber-desktop"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["ghostty-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["chrome-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["obsidian-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["alfred-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["raycast-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["iina-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["keka-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["paper-app"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["font-monaspace"].inspect({}, context)).toEqual({ installed: false });
    expect(await adapters["font-maple-mono-nf-cn"].inspect({}, context)).toEqual({
      installed: false,
    });
    expect(await adapters.mole.inspect({}, context)).toEqual({ installed: false });

    makeExecutable(join(sandbox, ".local", "bin", "pnpm"));
    makeExecutable(join(sandbox, ".local", "bin", "bat"));
    makeExecutable(join(sandbox, ".local", "bin", "mo"));
    makeExecutable(join(sandbox, ".local", "bin", "gh"));
    makeExecutable(join(sandbox, ".local", "bin", "fnm"));
    const fnmBin = join(sandbox, ".local", "share", "fnm", "aliases", "default", "bin");
    makeExecutable(join(fnmBin, "node"));
    expect(adapters["fnm-node"].inspect({}, context)).toEqual({ installed: false });
    makeExecutable(join(fnmBin, "npm"));
    for (const app of [
      "Visual Studio Code.app",
      "AltTab.app",
      "OpenChamber.app",
      "Ghostty.app",
      "Google Chrome.app",
      "Obsidian.app",
      "Raycast.app",
      "IINA.app",
      "Keka.app",
      "pap.er.app",
    ]) {
      makeAppBundle(join(sandbox, "Applications", app));
    }
    const alfred = join(sandbox, "Applications", "Alfred 5.app");
    makeAppBundle(alfred);
    const shuttle = join(sandbox, "Applications", "Loomhand", "Shuttle.app");
    makeAppBundle(shuttle, { executable: "shuttle" });
    symlinkSync(join(shuttle, "Contents", "MacOS", "shuttle"), join(sandbox, ".local", "bin", "shuttle"));
    mkdirSync(join(sandbox, "Library", "Fonts"), { recursive: true });
    for (const file of [
      ...FONT_PACKAGES["font-monaspace"].files,
      ...FONT_PACKAGES["font-maple-mono-nf-cn"].files,
    ]) {
      writeFileSync(join(sandbox, "Library", "Fonts", file.target), "font");
    }

    for (const id of ["chrome-app", "obsidian-app", "raycast-app", "iina-app", "keka-app", "paper-app"]) {
      expect(await adapters[id].inspect({}, context), id).toMatchObject({ installed: true });
    }
    expect(await adapters["alfred-app"].inspect({}, context)).toEqual({ installed: true, targets: [alfred] });
    expect(await adapters["font-monaspace"].inspect({}, context)).toEqual({ installed: true });
    expect(await adapters["font-maple-mono-nf-cn"].inspect({}, context)).toEqual({
      installed: true,
    });
    expect(await adapters.mole.inspect({}, context)).toEqual({ installed: true });

    expect(adapters.pnpm.inspect({}, context)).toEqual({ installed: true });
    expect(adapters.bat.inspect({}, context)).toEqual({ installed: true });
    expect(adapters["fnm-node"].inspect({}, context)).toEqual({ installed: true });
    expect(await adapters["vscode-app"].inspect({}, context)).toMatchObject({ installed: true });
    expect(await adapters["alttab-app"].inspect({}, context)).toMatchObject({ installed: true });
    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({ installed: true });
    expect(adapters["github-cli"].inspect({}, context)).toEqual({ installed: true });
    expect(await adapters["openchamber-desktop"].inspect({}, context)).toMatchObject({ installed: true });
    expect(await adapters["ghostty-app"].inspect({}, context)).toEqual({
      installed: true,
      targets: [join(sandbox, "Applications", "Ghostty.app")],
    });
  });

  test("installs pnpm into the managed npm prefix and launches it from PATH", async () => {
    const calls = [];
    const runProcess = vi.fn(async (command, args, options) => {
      calls.push({ command, args, env: options.env });
      makeExecutable(
        join(options.env.npm_config_prefix, "bin", "pnpm"),
        "#!/bin/sh\necho 11.21.0\n"
      );
      return { code: 0, stdout: "", stderr: "" };
    });
    const adapters = createSoftwareAdapters({
      runProcess,
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const base = makeContext(sandbox);
    const context = {
      ...base,
      env: { ...base.env, PATH: `${join(sandbox, ".local", "bin")}:/usr/bin:/bin` },
    };

    await adapters.pnpm.apply({ id: "pnpm" }, { ...context, log: () => {} });

    expect(calls[0].command).toBe("npm");
    expect(calls[0].args).toContain("pnpm@11.21.0");
    expect(calls[0].env).toMatchObject({
      npm_config_prefix: join(sandbox, ".local"),
      NPM_CONFIG_PREFIX: join(sandbox, ".local"),
      npm_config_cache: join(sandbox, ".cache", "suitup", "npm"),
      NPM_CONFIG_CACHE: join(sandbox, ".cache", "suitup", "npm"),
      PNPM_HOME: join(sandbox, ".local", "share", "pnpm"),
    });
    expect(calls[0].env.NPM_CONFIG_USERCONFIG).toBe(
      join(sandbox, ".cache", "suitup", "npm", "npmrc")
    );
    expect(existsSync(join(sandbox, ".local", "npm"))).toBe(false);
    expect(
      execFileSync("pnpm", ["--version"], { env: context.env, encoding: "utf8" }).trim()
    ).toBe("11.21.0");
  });

  test("uses Commitizen for the git-cz shim instead of the standalone git-cz package", async () => {
    const calls = [];
    const runProcess = vi.fn(async (command, args, options) => {
      calls.push({ command, args });
      makeCommitizen(options.env.npm_config_prefix);
      return { code: 0, stdout: "", stderr: "" };
    });
    const adapters = createSoftwareAdapters({
      runProcess,
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);

    await adapters.commitizen.apply({ id: "commitizen" }, { ...context, log: () => {} });

    const packages = calls[0].args;
    expect(packages).toContain("commitizen@4.3.1");
    expect(packages).toContain("cz-conventional-changelog@3.3.0");
    expect(packages).not.toContain("git-cz");
    expect(existsSync(join(sandbox, ".local", "bin", "cz"))).toBe(true);
    expect(existsSync(join(sandbox, ".local", "bin", "git-cz"))).toBe(true);
  });

  test("reuses a complete npm Commitizen on PATH without installing or creating shims", async () => {
    makeCommitizen(sandbox);
    const runProcess = vi.fn();
    const context = makeContext(sandbox);
    const adapters = createSoftwareAdapters({ runProcess });
    const engine = createEngine({ context, adapters });
    const plan = await createPlan(loadCatalog({ platform: "darwin" }), ["fnm-node", "commitizen"], {
      inspect: (entry) => entry.id === "fnm-node" ? { installed: true } : engine.inspect(entry),
    });
    expect(plan.rows.find(({ id }) => id === "commitizen").decision.action).toBe("reuse");
    await engine.run(plan);
    expect(runProcess).not.toHaveBeenCalled();
    expect(existsSync(join(sandbox, ".local", "bin"))).toBe(false);
  });

  test.each(["standalone", "missing alias", "missing adapter", "shadowed alias"])(
    "does not reuse %s as a complete Commitizen installation", (scenario) => {
      const context = makeContext(sandbox);
      makeCommitizen(sandbox, scenario === "standalone" ? "git-cz" : "commitizen");
      if (scenario === "missing alias") rmSync(join(sandbox, "bin", "git-cz"));
      if (scenario === "missing adapter") rmSync(join(sandbox, "lib", "node_modules", "cz-conventional-changelog", "index.js"));
      if (scenario === "shadowed alias") {
        makeExecutable(join(sandbox, "other", "git-cz"), "#!/bin/sh\nexit 0\n");
        context.env.PATH = `${join(sandbox, "other")}:${context.env.PATH}`;
      }
      expect(createSoftwareAdapters().commitizen.inspect({}, context)).toMatchObject({ installed: false });
    }
  );

  test("rechecks shadowing during install and skips npm on the next plan until PATH is fixed", async () => {
    const context = makeContext(sandbox);
    const bin = join(sandbox, ".local", "bin");
    const other = join(sandbox, "bin");
    const foreign = join(other, "git-cz");
    context.env.PATH = `${other}:${bin}`;
    const runProcess = vi.fn(async () => {
      makeCommitizen(join(sandbox, ".local"));
      makeExecutable(foreign, "foreign command");
    });
    const adapters = createSoftwareAdapters({ runProcess });
    const engine = createEngine({ context, adapters });
    const plan = () => createPlan(loadCatalog({ platform: "darwin" }), ["fnm-node", "commitizen", "git-cz"], {
      inspect: (entry) => entry.id === "fnm-node" ? { installed: true } : engine.inspect(entry),
    });
    const initial = await plan();
    expect(initial.rows[1].decision.action).toBe("install");
    const result = await engine.run(initial);
    expect(result.rows.map(({ status }) => status)).toEqual(["succeeded", "failed", "skipped"]);
    const blocked = await plan();
    expect(blocked.rows[1].decision).toMatchObject({ action: "skip", reason: expect.stringContaining(foreign) });
    await engine.run(blocked);
    expect(existsSync(join(sandbox, ".czrc"))).toBe(false);
    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(readFileSync(foreign, "utf8")).toBe("foreign command");
    context.env.PATH = `${bin}:${other}`;
    expect((await plan()).rows[1].decision.action).toBe("reuse");
  });

  test("only installs ahead of an existing standalone git-cz after the user prioritizes the managed bin", async () => {
    const context = makeContext(sandbox);
    const prefix = join(sandbox, ".local");
    const bin = join(prefix, "bin");
    const other = join(sandbox, "bin");
    const foreign = join(other, "git-cz");
    makeExecutable(foreign, "original standalone command");
    const runProcess = vi.fn(async () => makeCommitizen(prefix));
    const adapter = createSoftwareAdapters({ runProcess }).commitizen;
    context.env.PATH = `${other}:${bin}`;
    expect(adapter.inspect({}, context)).toMatchObject({ blocked: true });
    await expect(adapter.apply({}, context)).rejects.toThrow(foreign);
    expect(runProcess).not.toHaveBeenCalled();

    context.env.PATH = `${bin}:${other}`;
    expect(adapter.inspect({}, context)).toEqual({ installed: false });
    await adapter.apply({}, context);
    expect(adapter.inspect({}, context)).toEqual({ installed: true });
    await adapter.apply({}, context);
    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(readFileSync(foreign, "utf8")).toBe("original standalone command");
  });

  test("never asks npm to overwrite an occupied managed command", async () => {
    const context = makeContext(sandbox);
    const target = join(sandbox, ".local", "bin", "git-cz");
    makeExecutable(target, "personal command");
    const runProcess = vi.fn();
    const adapter = createSoftwareAdapters({ runProcess }).commitizen;
    expect(adapter.inspect({}, context)).toMatchObject({ blocked: true });
    await expect(adapter.apply({}, context)).rejects.toThrow(target);
    expect(runProcess).not.toHaveBeenCalled();
    expect(readFileSync(target, "utf8")).toBe("personal command");
  });

  test("selected fnm, Commitizen, and git-cz install in dependency order and write configuration", async () => {
    const fixture = join(sandbox, "runtime-fixture");
    const npmPackages = join(sandbox, "npm-packages");
    makeCommitizen(npmPackages);
    makeExecutable(
      join(fixture, "node"),
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`
    );
    makeExecutable(
      join(fixture, "npm"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const prefix = process.env.npm_config_prefix;
const bin = path.join(prefix, "bin");
fs.cpSync(${JSON.stringify(npmPackages)}, prefix, { recursive: true, verbatimSymlinks: true });
fs.writeFileSync(path.join(bin, "npm-path"), process.env.PATH, "utf8");
`
    );
    makeExecutable(
      join(sandbox, ".local", "bin", "fnm"),
      `#!/bin/sh
case "$1" in
install) echo "Installing Node v22.20.0" ;;
default) /bin/mkdir -p "$FNM_DIR/aliases/default/bin"
         /bin/cp "${fixture}/node" "${fixture}/npm" "$FNM_DIR/aliases/default/bin/" ;;
*) exit 1 ;;
esac
`
    );
    // This earlier executable would fail npm's shebang if the fnm runtime
    // were placed behind ~/.local/bin in PATH.
    makeExecutable(join(sandbox, ".local", "bin", "node"), "#!/bin/sh\nexit 1\n");
    const context = makeContext(sandbox);
    const adapters = createSoftwareAdapters();
    const engine = createEngine({ context, adapters });
    const plan = await createPlan(loadCatalog({ platform: "darwin" }), ["fnm-node", "commitizen", "git-cz"], { inspect: engine.inspect });
    expect(plan.rows.map(({ id, implied, decision }) => [id, implied, decision.action])).toEqual([
      ["fnm-node", false, "install"],
      ["commitizen", false, "install"],
      ["git-cz", false, "configure"],
    ]);
    const result = await engine.run(plan);
    expect(result.rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded", "succeeded"]);

    expect(existsSync(join(sandbox, ".local", "bin", "cz"))).toBe(true);
    expect(existsSync(join(sandbox, ".local", "bin", "git-cz"))).toBe(true);
    const fnmBin = join(sandbox, ".local", "share", "fnm", "aliases", "default", "bin");
    expect(readFileSync(join(sandbox, ".local", "bin", "npm-path"), "utf8").split(":")[0]).toBe(fnmBin);
    expect(readFileSync(join(sandbox, ".czrc"), "utf8")).toContain("cz-conventional-changelog");
    expect(adapters["fnm-node"].inspect({}, context)).toEqual({ installed: true });
    expect(adapters.commitizen.inspect({}, context)).toEqual({ installed: true });
  });

  test("keeps an existing Commitizen configuration untouched", async () => {
    const adapters = createSoftwareAdapters({
      runProcess: vi.fn(),
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);
    const czrc = join(sandbox, ".czrc");

    expect(adapters["git-cz-config"].inspect({}, context)).toMatchObject({
      configured: false,
      preview: "cz: path = cz-conventional-changelog",
    });
    await adapters["git-cz-config"].apply({}, { ...context, log: () => {} });
    expect(JSON.parse(readFileSync(czrc, "utf8"))).toEqual({
      path: "cz-conventional-changelog",
    });

    writeFileSync(czrc, '{"path":"custom-adapter"}\n');
    await adapters["git-cz-config"].apply({}, { ...context, log: () => {} });
    expect(readFileSync(czrc, "utf8")).toBe('{"path":"custom-adapter"}\n');
  });

  test("preserves a dangling Commitizen configuration link without writing its target", async () => {
    const adapter = createSoftwareAdapters()["git-cz-config"];
    const context = makeContext(sandbox);
    const target = join(sandbox, "personal-config");
    symlinkSync(target, join(sandbox, ".czrc"));
    expect(adapter.inspect({}, context)).toMatchObject({ configured: true });
    await adapter.apply({}, { ...context, log: () => {} });
    expect(readlinkSync(join(sandbox, ".czrc"))).toBe(target);
    expect(existsSync(target)).toBe(false);
  });

  test("supports the VS Code code command and refuses to overwrite a conflict", async () => {
    const adapters = createSoftwareAdapters({
      runProcess: readFixturePlist,
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);
    const app = join(sandbox, "Applications", "Visual Studio Code.app");
    makeAppBundle(app);
    const binary = join(app, "Contents", "Resources", "app", "bin", "code");
    makeExecutable(binary);

    expect(await adapters["vscode-code"].inspect({}, context)).toEqual({ configured: false });
    await adapters["vscode-code"].apply({}, { ...context, log: () => {} });
    expect(readlinkSync(join(sandbox, ".local", "bin", "code"))).toBe(binary);
    expect(await adapters["vscode-code"].inspect({}, context)).toEqual({ configured: true });

    rmSync(join(sandbox, ".local", "bin", "code"));
    makeExecutable(join(sandbox, ".local", "bin", "code"), "other");
    await expect(
      adapters["vscode-code"].apply({}, { ...context, log: () => {} })
    ).rejects.toThrow(/different code command/);
    expect(readFileSync(join(sandbox, ".local", "bin", "code"), "utf8")).toBe("other");
  });

  test("does not publish an interrupted VS Code ZIP, then retries and reuses", async () => {
    const context = makeContext(sandbox);
    const applications = join(sandbox, "Applications");
    const app = join(applications, "Visual Studio Code.app");
    const download = vi.fn(async (_url, destination) => writeFileSync(destination, "zip"));
    let interrupted = true;
    const runProcess = async (command, args, options) => {
      if (command === "/usr/bin/plutil") return readFixturePlist(command, args, options);
      expect(command).toBe("/usr/bin/ditto");
      const candidate = join(args.at(-1), basename(app));
      if (interrupted) {
        mkdirSync(candidate);
        throw new Error("ZIP extraction interrupted");
      }
      makeAppBundle(candidate);
      return { code: 0, stdout: "", stderr: "" };
    };
    const { "vscode-app": vscode } = createSoftwareAdapters({ download, runProcess });
    await expect(vscode.apply({}, context)).rejects.toThrow("ZIP extraction interrupted");
    expect(readdirSync(applications)).toEqual([]);
    expect(await vscode.inspect({}, context)).toEqual({ installed: false });

    interrupted = false;
    await vscode.apply({}, context);
    await vscode.apply({}, context);
    expect(readdirSync(applications)).toEqual([basename(app)]);
    expect(await vscode.inspect({}, context)).toEqual({ installed: true, targets: [app] });
    expect(download).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenLastCalledWith(
      "https://update.code.visualstudio.com/latest/darwin-arm64/stable",
      expect.any(String),
      expect.any(Object)
    );
  });

  test("retries AltTab after partial extraction and reuses the published bundle", async () => {
    const applications = join(sandbox, "Applications");
    const app = join(applications, "AltTab.app");
    const context = makeContext(sandbox);
    const download = vi.fn(async (_url, destination) => {
      writeFileSync(destination, "zip");
    });
    let extraction = "fail";
    const runProcess = vi.fn(async (command, args) => {
      if (command === "/usr/bin/ditto") {
        const extracted = join(args.at(-1), "AltTab.app");
        mkdirSync(extracted, { recursive: true });
        if (extraction === "fail") throw new Error("extraction interrupted");
        if (extraction !== "incomplete") makeAltTabBundle(extracted);
        if (extraction === "occupied") {
          mkdirSync(app);
          writeFileSync(join(app, "keep"), "user data");
        }
        if (extraction === "already-repaired") {
          makeAltTabBundle(app);
          writeFileSync(join(app, "keep"), "existing valid bundle");
        }
        return { code: 0, stdout: "", stderr: "" };
      }
      return readFixturePlist(command, args, { env: context.env });
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
    const engine = createEngine({ context, adapters });
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const plan = () => createPlan(catalog, ["alttab"], { inspect: engine.inspect });
    const appAction = async () => (await plan()).rows.find(({ id }) => id === "alttab-app").decision.action;
    const adapter = adapters["alttab-app"];
    const apply = () => adapter.apply({}, { ...context, log: () => {} });

    await expect(apply()).rejects.toThrow("extraction interrupted");
    expect(await appAction()).toBe("install");
    expect(readdirSync(applications)).toEqual([]);

    extraction = "incomplete";
    await expect(apply()).rejects.toThrow(/incomplete.*AltTab\.app/i);
    expect(readdirSync(applications)).toEqual([]);

    extraction = "occupied";
    await expect(apply()).rejects.toThrow(`Cannot safely replace AltTab at ${app}`);
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);
    expect(readFileSync(join(app, "keep"), "utf8")).toBe("user data");
    rmSync(app, { recursive: true });

    extraction = "already-repaired";
    await apply();
    expect(readFileSync(join(app, "keep"), "utf8")).toBe("existing valid bundle");
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);
    rmSync(app, { recursive: true });

    extraction = "complete";
    await apply();
    expect(download).toHaveBeenLastCalledWith(
      "https://github.com/lwouis/alt-tab-macos/releases/download/v11.10.2/AltTab-11.10.2.zip",
      expect.any(String),
      expect.any(Object)
    );
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);
    expect(await appAction()).toBe("reuse");
    expect(existsSync(join(app, "Contents", "MacOS", "AltTab"))).toBe(true);
    download.mockClear();
    await apply();
    expect(download).not.toHaveBeenCalled();
  });

  test("reinstalls a broken user AltTab only after the replacement is validated", async () => {
    const context = makeContext(sandbox);
    const applications = join(sandbox, "Applications");
    const app = join(applications, "AltTab.app");
    const executable = join(app, "Contents", "MacOS", "AltTab");
    const plist = join(app, "Contents", "Info.plist");
    makeAltTabBundle(app);
    rmSync(executable);
    const oldPlist = readFileSync(plist, "utf8");

    const download = vi.fn()
      .mockRejectedValueOnce(new Error("download failed"))
      .mockImplementation(async (_url, destination) => writeFileSync(destination, "zip"));
    let invalidCandidate = true;
    const runProcess = vi.fn(async (command, args, options) => {
      if (command !== "/usr/bin/ditto") return readFixturePlist(command, args, options);
      expect(readFileSync(plist, "utf8")).toBe(oldPlist);
      const staged = join(args.at(-1), "AltTab.app");
      makeAltTabBundle(staged);
      if (invalidCandidate) rmSync(join(staged, "Contents", "MacOS", "AltTab"));
      return { code: 0, stdout: "", stderr: "" };
    });
    const adapters = createSoftwareAdapters({ download, runProcess });
    const engine = createEngine({ context, adapters });
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const plan = () => createPlan(catalog, ["alttab"], { inspect: engine.inspect });
    const appRow = (value) => value.rows.find(({ id }) => id === "alttab-app");
    const adapter = adapters["alttab-app"];

    expect(appRow(await plan())).toMatchObject({
      preview: `Reinstall incomplete AltTab at ${app} after checking its bundle ID`,
      decision: { action: "install" },
    });
    expect(download).not.toHaveBeenCalled();
    await expect(adapter.apply({}, context)).rejects.toThrow("download failed");
    await expect(adapter.apply({}, context)).rejects.toThrow(/incomplete.*AltTab\.app/i);
    expect(readFileSync(plist, "utf8")).toBe(oldPlist);
    expect(existsSync(executable)).toBe(false);
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);

    invalidCandidate = false;
    const rename = fs.renameSync;
    const publish = vi.spyOn(fs, "renameSync").mockImplementation((source, destination) => {
      if (destination === app && basename(dirname(source)) === "extracted") {
        throw new Error("injected publication failure");
      }
      return rename(source, destination);
    });
    syncBuiltinESMExports();
    try {
      await expect(adapter.apply({}, context)).rejects.toThrow(/original was restored.*injected publication failure/);
    } finally {
      publish.mockRestore();
      syncBuiltinESMExports();
    }
    expect(readFileSync(plist, "utf8")).toBe(oldPlist);
    expect(existsSync(executable)).toBe(false);
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);

    await adapter.apply({}, context);
    expect(readFileSync(executable, "utf8")).toBe("fixture executable");
    expect(readdirSync(applications)).toEqual(["AltTab.app"]);
    expect(appRow(await plan()).decision.action).toBe("reuse");
    download.mockClear();
    await adapter.apply({}, context);
    expect(download).not.toHaveBeenCalled();

    rmSync(executable);
    let recoveryPath;
    const collision = vi.spyOn(fs, "renameSync").mockImplementation((source, destination) => {
      if (source === app) recoveryPath = destination;
      if (destination === app && basename(dirname(source)) === "extracted") {
        writeFileSync(app, "new entry");
        throw new Error("target occupied during publication");
      }
      return rename(source, destination);
    });
    syncBuiltinESMExports();
    try {
      await expect(adapter.apply({}, context)).rejects.toThrow(/The original was preserved at/);
      expect(recoveryPath).toBeTruthy();
      expect(readFileSync(join(recoveryPath, "Contents", "Info.plist"), "utf8")).toBe(oldPlist);
      expect(readFileSync(app, "utf8")).toBe("new entry");
    } finally {
      collision.mockRestore();
      syncBuiltinESMExports();
    }
  });

  test("preserves ambiguous AltTab paths and reuses a valid shared copy", async () => {
    const sharedDir = join(sandbox, "Shared Applications");
    const context = userApplicationsContext(sandbox, sharedDir);
    const userApp = join(sandbox, "Applications", "AltTab.app");
    mkdirSync(dirname(userApp), { recursive: true });
    writeFileSync(userApp, "user data");
    const download = vi.fn(async (_url, destination) => writeFileSync(destination, "zip"));
    const runProcess = async (command, args, options) => {
      if (command !== "/usr/bin/ditto") return readFixturePlist(command, args, options);
      makeAltTabBundle(join(args.at(-1), "AltTab.app"));
      return { code: 0, stdout: "", stderr: "" };
    };
    const adapters = createSoftwareAdapters({ download, runProcess });
    const adapter = adapters["alttab-app"];

    const guidance = `Cannot safely replace AltTab at ${userApp}`;
    expect(await adapter.inspect({}, context)).toMatchObject({
      installed: false,
      blocked: true,
      blockReason: expect.stringContaining(guidance),
    });
    const engine = createEngine({ context: makeContext(sandbox), adapters });
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const plan = await createPlan(catalog, ["alttab"], { inspect: engine.inspect });
    expect(plan.rows.find(({ id }) => id === "alttab-app").decision).toMatchObject({
      action: "skip",
      reason: expect.stringContaining(guidance),
    });
    await expect(adapter.apply({}, context)).rejects.toThrow(guidance);

    const sharedApp = join(sharedDir, "AltTab.app");
    makeAltTabBundle(sharedApp);
    const executable = join(sharedApp, "Contents", "MacOS", "AltTab");
    rmSync(executable);
    makeExecutable(`${executable}-real`, "fixture executable");
    symlinkSync("AltTab-real", executable);
    expect(await adapter.inspect({}, context)).toMatchObject({ installed: true });
    await adapter.apply({}, context);
    expect(download).not.toHaveBeenCalled();
    expect(readFileSync(userApp, "utf8")).toBe("user data");

    rmSync(executable);
    rmSync(userApp);
    symlinkSync("missing AltTab.app", userApp);
    await expect(adapter.apply({}, context)).rejects.toThrow(guidance);
    expect(readlinkSync(userApp)).toBe("missing AltTab.app");
    rmSync(userApp);
    expect(await adapter.inspect({}, context)).toEqual({ installed: false });
    await adapter.apply({}, context);
    expect(download).toHaveBeenCalledTimes(1);
    expect(await adapter.inspect({}, context)).toMatchObject({ installed: true, targets: [userApp] });
    expect(existsSync(sharedApp)).toBe(true);
    expect(existsSync(executable)).toBe(false);
  });

  test("installs Shuttle from the official archive with checksum validation and no daemon start", async () => {
    const downloads = [];
    const archives = new Map();
    const download = vi.fn(async (url, destination) => {
      downloads.push(url);
      if (url.endsWith(".tar.gz")) {
        const body = "shuttle-archive";
        archives.set(url, body);
        writeFileSync(destination, body);
        return;
      }
      if (url.endsWith("SHA256SUMS")) {
        const archiveUrl = [...archives.keys()][0];
        const asset = basename(archiveUrl);
        const hash = createHash("sha256").update(archives.get(archiveUrl)).digest("hex");
        writeFileSync(destination, `${hash}  ${asset}\n`);
        return;
      }
      throw new Error(`Unexpected download: ${url}`);
    });
    let incomplete = true;
    const runProcess = vi.fn(async (command, args, options) => {
      if (command === "/usr/bin/plutil") return readFixturePlist(command, args, options);
      if (command === "/usr/bin/sw_vers") {
        return { code: 0, stdout: "15.0\n", stderr: "" };
      }
      if (command === "tar") {
        const destination = args[args.indexOf("-C") + 1];
        const bundle = join(destination, "Shuttle.app");
        makeAppBundle(bundle, { executable: "shuttle" });
        if (incomplete) rmSync(join(bundle, "Contents", "MacOS", "shuttle"));
        return { code: 0, stdout: "", stderr: "" };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
    const context = makeContext(sandbox);
    const app = join(sandbox, "Applications", "Loomhand", "Shuttle.app");
    const bin = join(sandbox, ".local", "bin", "shuttle");
    const command = join(app, "Contents", "MacOS", "shuttle");
    mkdirSync(app, { recursive: true });
    mkdirSync(dirname(bin), { recursive: true });
    symlinkSync(command, bin);

    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({
      installed: false,
      preview: `Reinstall incomplete Shuttle at ${app}`,
    });
    await expect(adapters.shuttle.apply({}, context)).rejects.toThrow(/incomplete Shuttle\.app bundle/);
    expect(readdirSync(app)).toEqual([]);
    expect(readdirSync(dirname(app))).toEqual(["Shuttle.app"]);
    expect(readlinkSync(bin)).toBe(command);
    expect(existsSync(bin)).toBe(false);
    downloads.length = 0;
    incomplete = false;
    rmSync(bin);
    const link = fs.symlinkSync;
    const failCommandLink = vi.spyOn(fs, "symlinkSync").mockImplementation((target, destination, type) => {
      if (destination === bin) throw new Error("Shuttle link creation failed");
      return link(target, destination, type);
    });
    syncBuiltinESMExports();
    try {
      await expect(adapters.shuttle.apply({}, context)).rejects.toThrow("Shuttle link creation failed");
    } finally {
      failCommandLink.mockRestore();
      syncBuiltinESMExports();
    }
    expect(existsSync(command)).toBe(true);
    expect(existsSync(bin)).toBe(false);

    expect(downloads).toEqual([
      "https://github.com/loomhand/shuttle/releases/download/v0.1.62/shuttle-v0.1.62-macos-arm64.tar.gz",
      "https://github.com/loomhand/shuttle/releases/download/v0.1.62/SHA256SUMS",
    ]);
    expect(readdirSync(dirname(app))).toEqual(["Shuttle.app"]);
    expect(
      runProcess.mock.calls.some(([command]) => String(command).includes("serve"))
    ).toBe(false);

    downloads.length = 0;
    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({
      installed: false,
      preview: `Repair Shuttle command link at ${bin}`,
    });
    await adapters.shuttle.apply({ id: "shuttle" }, { ...context, log: () => {} });
    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({ installed: true });
    expect(readlinkSync(bin)).toBe(command);
    expect(existsSync(bin)).toBe(true);
    expect(downloads).toEqual([]);

    rmSync(bin);
    makeExecutable(bin, "user command");
    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({
      installed: false,
      blocked: true,
      blockReason: expect.stringContaining(bin),
    });
    await expect(adapters.shuttle.apply({}, context)).rejects.toThrow(/different shuttle command/);
    expect(readFileSync(bin, "utf8")).toBe("user command");
    expect(downloads).toEqual([]);
  });

  test("blocks Shuttle from installing older than macOS 13.5", async () => {
    const runProcess = vi.fn(async () => ({
      code: 0,
      stdout: "13.4\n",
      stderr: "",
    }));
    const adapters = createSoftwareAdapters({
      runProcess,
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);

    expect(await adapters.shuttle.inspect({}, context)).toMatchObject({
      installed: false,
      blocked: true,
      blockReason: "Shuttle requires macOS 13.5 or later",
    });
    await expect(
      adapters.shuttle.apply({ id: "shuttle" }, { ...context, log: () => {} })
    ).rejects.toThrow(/13\.5/);
  });

  test("installs GitHub CLI from the official macOS asset using its checksums", async () => {
    const downloads = [];
    const archives = new Map();
    const download = vi.fn(async (url, destination) => {
      downloads.push(url);
      if (url.endsWith(".zip")) {
        const body = "gh-archive";
        archives.set(url, body);
        writeFileSync(destination, body);
        return;
      }
      if (url.endsWith("_checksums.txt")) {
        const archiveUrl = [...archives.keys()][0];
        const asset = basename(archiveUrl);
        const hash = createHash("sha256").update(archives.get(archiveUrl)).digest("hex");
        writeFileSync(destination, `${hash}  ${asset}\n`);
        return;
      }
      throw new Error(`Unexpected download: ${url}`);
    });
    const runProcess = vi.fn(async (command, args) => {
      if (command === "/usr/bin/ditto") {
        makeExecutable(
          join(args.at(-1), "gh_2.106.0_macOS_arm64", "bin", "gh"),
          "#!/bin/sh\n"
        );
        return { code: 0, stdout: "", stderr: "" };
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
    const context = makeContext(sandbox);

    expect(await adapters["github-cli"].inspect({}, context)).toEqual({ installed: false });
    await adapters["github-cli"].apply({ id: "gh" }, { ...context, log: () => {} });

    expect(downloads).toEqual([
      "https://github.com/cli/cli/releases/download/v2.106.0/gh_2.106.0_macOS_arm64.zip",
      "https://github.com/cli/cli/releases/download/v2.106.0/gh_2.106.0_checksums.txt",
    ]);
    expect(existsSync(join(sandbox, ".local", "bin", "gh"))).toBe(true);

    downloads.length = 0;
    await adapters["github-cli"].apply({ id: "gh" }, { ...context, log: () => {} });
    expect(downloads).toEqual([]);
  });

  test("writes AltTab preferences only when absent and preserves an existing file", async () => {
    const adapters = createSoftwareAdapters({
      runProcess: vi.fn(),
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);
    const target = join(
      sandbox,
      "Library",
      "Preferences",
      "com.lwouis.alt-tab-macos.plist"
    );

    expect(await adapters["alttab-preferences"].inspect({}, context)).toMatchObject({
      configured: false,
      preview: expect.stringContaining("showHiddenWindows=1"),
    });
    await adapters["alttab-preferences"].apply({}, { ...context, log: () => {} });

    const written = readFileSync(target, "utf8");
    expect(written).toContain("<!DOCTYPE plist");
    for (const [key, value] of [
      ["appearanceSize", "0"],
      ["settingsWindowShownOnFirstLaunch", "true"],
      ["showHiddenWindows", "1"],
      ["showOnScreen", "1"],
      ["showWindowlessApps", "1"],
      ["updatePolicy", "1"],
    ]) {
      expect(written).toContain(`<key>${key}</key>`);
      expect(written).toContain(`<string>${value}</string>`);
    }
    expect(await adapters["alttab-preferences"].inspect({}, context)).toMatchObject({
      configured: true,
      preview: "existing AltTab preferences preserved",
    });

    const custom = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict><key>appearanceSize</key><string>99</string></dict></plist>',
      "",
    ].join("\n");
    writeFileSync(target, custom);
    await adapters["alttab-preferences"].apply({}, { ...context, log: () => {} });
    expect(readFileSync(target, "utf8")).toBe(custom);
  });

  test("installs verified direct CLI tool archives from their official GitHub releases", async () => {
    const cases = [
      ["bat", "bat", "sharkdp/bat", "v0.27.0", "bat-v0.27.0-aarch64-apple-darwin.tar.gz", false],
      ["fzf", "fzf", "junegunn/fzf", "v0.75.0", "fzf-0.75.0-darwin_arm64.tar.gz", true],
      ["fd", "fd", "sharkdp/fd", "v10.5.2", "fd-v10.5.2-aarch64-apple-darwin.tar.gz", false],
      ["atuin", "atuin", "atuinsh/atuin", "v18.25.1", "atuin-aarch64-apple-darwin.tar.gz", true],
      ["zoxide", "zoxide", "ajeetdsouza/zoxide", "v0.10.0", "zoxide-0.10.0-aarch64-apple-darwin.tar.gz", false],
      ["ripgrep", "rg", "BurntSushi/ripgrep", "16.0.0", "ripgrep-16.0.0-aarch64-apple-darwin.tar.gz", true],
    ];

    for (const [id, binary, repo, tag, asset, verified] of cases) {
      const downloads = [];
      const archives = new Map();
      const download = vi.fn(async (url, destination) => {
        downloads.push(url);
        if (url.endsWith(".tar.gz")) {
          const body = `archive:${url}`;
          archives.set(url, body);
          writeFileSync(destination, body);
          return;
        }

        const archiveUrl = [...archives.keys()].find((candidate) => candidate.endsWith(".tar.gz"));
        const archiveName = basename(archiveUrl);
        const hash = createHash("sha256").update(archives.get(archiveUrl)).digest("hex");
        const separator = basename(url).includes("checksums") ? "  " : " *";
        writeFileSync(destination, `${hash}${separator}${archiveName}\n`);
      });
      const runProcess = vi.fn(async (command, args) => {
        if (command === "tar") {
          const destination = args[args.indexOf("-C") + 1];
          makeExecutable(join(destination, `${id}-bundle`, binary));
        }
        return { code: 0, stdout: "", stderr: "" };
      });
      const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
      const context = makeContext(sandbox);

      await adapters[id].apply({ id }, { ...context, log: () => {} });

      const assetUrl = `https://github.com/${repo}/releases/download/${tag}/${asset}`;
      expect(downloads[0], id).toBe(assetUrl);
      if (verified) {
        expect(
          downloads.some(
            (url) => url.endsWith(".sha256") || url.includes("checksums.txt")
          ),
          id
        ).toBe(true);
      }
      expect(existsSync(join(sandbox, ".local", "bin", binary)), id).toBe(true);
      rmSync(join(sandbox, ".local", "bin", binary));
    }
  });

  test("installs Homebrew non-interactively without installing unselected packages", async () => {
    const calls = [];
    const runProcess = vi.fn(async (command, args, options) => {
      calls.push({ command, args, options });
      if (command === "/usr/bin/sudo") return { code: 0, stdout: "", stderr: "" };
      const prefix = options.env.HOMEBREW_PREFIX;
      makeExecutable(join(prefix, "bin", "brew"), "#!/bin/bash\n# Homebrew/brew.sh\n");
      const library = join(prefix, "Library", "Homebrew");
      mkdirSync(library, { recursive: true });
      for (const file of ["brew.sh", "brew.rb"]) {
        writeFileSync(join(library, file), "# layout fixture\n");
      }
      return { code: 0, stdout: "", stderr: "" };
    });
    const download = vi.fn(async (url, destination) => {
      writeFileSync(destination, "#!/bin/bash\n");
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
    const homebrewPrefix = join(sandbox, "homebrew");
    const suspendTerminal = vi.fn(async (callback) => callback());
    const context = makeContext(sandbox, {
      env: { ...makeContext(sandbox).env, HOMEBREW_PREFIX: homebrewPrefix, INTERACTIVE: "1" },
      suspendTerminal,
    });

    await adapters.homebrew.apply({ id: "homebrew" }, { ...context, log: () => {} });

    expect(download).toHaveBeenCalledWith(
      "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh",
      expect.any(String),
      expect.any(Object)
    );
    expect(calls[0]).toMatchObject({ command: "/usr/bin/sudo", args: ["-v"], options: { foreground: true } });
    expect(suspendTerminal).toHaveBeenCalledTimes(1);
    expect(calls[1].command).toBe("/bin/bash");
    expect(calls[1].args[0]).toMatch(/install\.sh$/);
    expect(calls[1].options.env).toMatchObject({ NONINTERACTIVE: "1", SUDO_ASKPASS: "/usr/bin/false" });
    expect(calls[1].options.env.INTERACTIVE).toBeUndefined();
    expect(calls[1].options.foreground).not.toBe(true);
    expect(calls.some((call) => call.command === "brew")).toBe(false);
  });

  test.each(["failed", "cancelled"])("Homebrew authorization %s never launches the installer", async (outcome) => {
    const controller = new AbortController();
    const download = vi.fn(async (_url, destination) => writeFileSync(destination, "fixture"));
    const runProcess = vi.fn(async (command) => {
      expect(command).toBe("/usr/bin/sudo");
      if (outcome === "cancelled") controller.abort();
      throw new Error("fake authorization denied");
    });
    const suspendTerminal = vi.fn((callback) => callback());
    const context = makeContext(sandbox, {
      env: { ...makeContext(sandbox).env, HOMEBREW_PREFIX: join(sandbox, "homebrew") },
      signal: controller.signal,
      suspendTerminal,
    });
    const { homebrew } = createSoftwareAdapters({ runProcess, download });
    await expect(homebrew.apply({}, context)).rejects.toThrow(
      outcome === "failed" ? /authorization failed.*manually/i : /fake authorization denied/i,
    );
    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(suspendTerminal).toHaveBeenCalledTimes(1);
    expect(existsSync(download.mock.calls[0][1])).toBe(false);
  });

  test.each(["download", "authorization"])("rechecks Homebrew after %s and reuses a concurrent install", async (point) => {
    const prefix = join(sandbox, "homebrew");
    const download = vi.fn(async (_url, destination) => {
      writeFileSync(destination, "fixture");
      if (point === "download") makeHomebrewFixture(prefix);
    });
    const runProcess = vi.fn(async (command) => {
      expect(command).toBe("/usr/bin/sudo");
      makeHomebrewFixture(prefix);
      return { code: 0, stdout: "", stderr: "" };
    });
    const suspendTerminal = vi.fn((callback) => callback());
    const context = makeContext(sandbox, {
      env: { ...makeContext(sandbox).env, HOMEBREW_PREFIX: prefix },
      suspendTerminal,
    });
    const { homebrew } = createSoftwareAdapters({ runProcess, download });
    await expect(homebrew.apply({}, context)).resolves.toEqual({ reused: true });
    expect(runProcess).toHaveBeenCalledTimes(point === "download" ? 0 : 1);
    expect(suspendTerminal).toHaveBeenCalledTimes(point === "download" ? 0 : 1);
    expect(existsSync(download.mock.calls[0][1])).toBe(false);
  });

  test("a stalled Homebrew download fails without starting its terminal prompt", async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    const runProcess = vi.fn();
    const suspendTerminal = vi.fn();
    const download = vi.fn((_url, path, { signal }) => {
      writeFileSync(path, "partial download fixture\n");
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const context = makeContext(sandbox, {
      env: { HOMEBREW_PREFIX: join(sandbox, "homebrew"), PATH: sandbox },
      signal: new AbortController().signal,
      suspendTerminal,
    });
    const { homebrew } = createSoftwareAdapters({ runProcess, download });

    try {
      const applying = homebrew.apply({ id: "homebrew" }, context);
      const outcome = expect(applying).rejects.toThrow("Homebrew installer download timed out after 30 seconds");
      deadline.abort(new DOMException("fixture deadline", "TimeoutError"));
      await outcome;
      expect(timeout).toHaveBeenCalledWith(30_000);
      expect(suspendTerminal).not.toHaveBeenCalled();
      expect(runProcess).not.toHaveBeenCalled();
      expect(existsSync(download.mock.calls[0][1])).toBe(false);
    } finally {
      timeout.mockRestore();
    }
  });

  test("reviews native and legacy Homebrew layouts without executing their launchers", () => {
    const runProcess = vi.fn();
    const { homebrew } = createSoftwareAdapters({ runProcess });
    const prefix = join(sandbox, "prefix");
    const command = join(prefix, "bin", "brew");
    const context = makeContext(sandbox, {
      env: { PATH: dirname(command), HOMEBREW_PREFIX: prefix },
    });
    const launcher = "#!/bin/bash\nexec /bin/bash Homebrew/brew.sh\n";
    makeExecutable(command, launcher);
    expect(homebrew.inspect({}, context)).toMatchObject({
      installed: false,
      preview: expect.stringContaining(`Incomplete Homebrew at ${command}`),
    });

    const nativeLibrary = join(prefix, "Library", "Homebrew");
    mkdirSync(nativeLibrary, { recursive: true });
    for (const file of ["brew.sh", "brew.rb"]) {
      writeFileSync(join(nativeLibrary, file), "# layout fixture\n");
    }
    expect(homebrew.inspect({}, context)).toMatchObject({
      installed: true,
      preview: `Found Homebrew launcher and core files at ${command}`,
    });

    rmSync(command);
    symlinkSync("../Homebrew/bin/brew", command);
    const intel = { ...context, arch: "x64" };
    expect(homebrew.inspect({}, intel)).toMatchObject({
      installed: false,
      preview: expect.stringContaining(`Incomplete Homebrew at ${command}`),
    });
    const repository = join(prefix, "Homebrew");
    const legacyLibrary = join(repository, "Library", "Homebrew");
    makeExecutable(join(repository, "bin", "brew"), launcher);
    mkdirSync(legacyLibrary, { recursive: true });
    for (const file of ["brew.sh", "brew.rb"]) {
      writeFileSync(join(legacyLibrary, file), "# layout fixture\n");
    }
    expect(homebrew.inspect({}, intel)).toMatchObject({
      installed: true,
      preview: `Found Homebrew launcher and core files at ${command}`,
    });
    expect(runProcess).not.toHaveBeenCalled();
  });

  test("does not install over an unrecognized file at Homebrew's target path", async () => {
    const download = vi.fn();
    const { homebrew } = createSoftwareAdapters({ download });
    const prefix = join(sandbox, "prefix");
    const command = join(prefix, "bin", "brew");
    const context = makeContext(sandbox, { env: { PATH: sandbox, HOMEBREW_PREFIX: prefix } });
    makeExecutable(command, "#!/bin/sh\nexit 1\n");

    expect(homebrew.inspect({}, context)).toEqual({
      blocked: true,
      blockReason: `Unrecognized file at the Homebrew installation path: ${command}`,
    });
    await expect(homebrew.apply({}, context)).rejects.toThrow("Unrecognized file");
    expect(download).not.toHaveBeenCalled();
    expect(readFileSync(command, "utf8")).toBe("#!/bin/sh\nexit 1\n");
  });

  test("installs the named apps from their official macOS disk images", async () => {
    const downloads = [];
    let mountedApp = "";
    const download = vi.fn(async (url, destination) => {
      downloads.push(url);
      writeFileSync(destination, "disk image");
    });
    const fetchJson = vi.fn(async (url) => {
      if (url === "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json") {
        return { latestVersion: "1.15.1" };
      }
      throw new Error(`Unexpected release lookup: ${url}`);
    });
    const runProcess = vi.fn(async (command, args, options) => {
      if (command === "/usr/bin/plutil") return readFixturePlist(command, args, options);
      if (command === "/usr/bin/sw_vers") {
        return { code: 0, stdout: "26.0\n", stderr: "" };
      }
      if (command === "/usr/bin/hdiutil" && args[0] === "attach") {
        makeAppBundle(join(args[args.indexOf("-mountpoint") + 1], mountedApp));
      }
      return { code: 0, stdout: "", stderr: "" };
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson });
    const context = makeContext(sandbox);

    for (const [id, app, url] of [
      [
        "chrome-app",
        "Google Chrome.app",
        "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg",
      ],
      [
        "obsidian-app",
        "Obsidian.app",
        "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/Obsidian-1.15.1.dmg",
      ],
      ["alfred-app", "Alfred 6.app", "https://cachefly.alfredapp.com/Alfred_6.0.3_3225.dmg"],
      [
        "raycast-app",
        "Raycast.app",
        "https://x.raycast-releases.com/download/web?platform=macos&architecture=arm64",
      ],
      ["iina-app", "IINA.app", "https://dl.iina.io/IINA.v1.5.1.dmg"],
      ["keka-app", "Keka.app", "https://d.keka.io/"],
      ["snipaste-app", "Snipaste.app", "https://dl.snipaste.com/mac"],
      ["bitwarden-app", "Bitwarden.app", "https://vault.bitwarden.com/download/?app=desktop&platform=macos&variant=dmg"],
      [
        "paper-app",
        "pap.er.app",
        "https://updates.paperapp.net/app/pap.er_v5.6.5_71_f9947c843c7e65.dmg",
      ],
    ]) {
      mountedApp = app;
      await adapters[id].apply({ id }, { ...context, log: () => {} });

      expect(downloads.at(-1), id).toBe(url);
      expect(existsSync(join(sandbox, "Applications", app)), id).toBe(true);
      rmSync(join(sandbox, "Applications", app), { recursive: true, force: true });
    }

    expect(fetchJson).toHaveBeenCalledWith(
      "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json",
      expect.any(Object)
    );
  });

  test.each(["arm64", "x64"])("installs Ghostty's official stable universal DMG on %s", async (arch) => {
    const context = makeContext(sandbox, { arch });
    const harness = dmgHarness("Ghostty.app");
    const appcast = "https://release.files.ghostty.org/appcast.xml";
    const expected = "https://release.files.ghostty.org/1.4.0/Ghostty.dmg";
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toBe(appcast);
      return new Response(`<rss><channel>
  <item><enclosure url="${expected}" /></item>
  <item><enclosure url="https://release.files.ghostty.org/1.3.1/Ghostty.dmg" /></item>
  <item><enclosure url="https://release.files.ghostty.org/1.5.0-tip/Ghostty.dmg" /></item>
</channel></rss>`);
    });
    const download = vi.fn(async (url, destination) => {
      if (url === "https://release.files.ghostty.org/stable/Ghostty.dmg") {
        throw new Error(`Download failed (404 Not Found): ${url}`);
      }
      expect(url).toBe(expected);
      await harness.download(url, destination);
    });
    const { "ghostty-app": ghostty } = createSoftwareAdapters({ ...harness, download, fetchImpl });

    expect(await ghostty.inspect({}, context)).toMatchObject({ installed: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    await ghostty.apply({}, context);
    expect(readdirSync(context.env.SUITUP_APPLICATIONS_DIR)).toEqual(["Ghostty.app"]);
    await ghostty.apply({}, context);
    expect(harness.downloads).toEqual([expected]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("reports a Ghostty stable appcast HTTP failure before downloading a DMG", async () => {
    const context = makeContext(sandbox);
    const harness = dmgHarness("Ghostty.app");
    const { "ghostty-app": ghostty } = createSoftwareAdapters({
      ...harness,
      fetchImpl: async () => new Response(null, { status: 503 }),
    });
    await expect(ghostty.apply({}, context)).rejects.toThrow(/Ghostty stable appcast \(HTTP 503\)/);
    expect(harness.download).not.toHaveBeenCalled();
    expect(readdirSync(context.env.SUITUP_APPLICATIONS_DIR)).toEqual([]);
  });

  test("skips a new Ghostty install on macOS 12 before fetching release metadata", async () => {
    const context = makeContext(sandbox);
    const fetchImpl = vi.fn();
    const { "ghostty-app": ghostty } = createSoftwareAdapters({
      runProcess: async () => ({ stdout: "12.7\n" }),
      fetchImpl,
    });
    expect(await ghostty.inspect({}, context)).toMatchObject({
      installed: false,
      blocked: true,
      blockReason: "Ghostty requires macOS 13 or later",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("installs into the user Applications folder even when a shared folder is writable", async () => {
    const sharedDir = join(sandbox, "shared-apps");
    mkdirSync(sharedDir, { recursive: true });
    const context = userApplicationsContext(sandbox, sharedDir);
    const harness = dmgHarness("Google Chrome.app");
    const adapters = createSoftwareAdapters({
      runProcess: harness.runProcess,
      download: harness.download,
      fetchJson: vi.fn(),
    });

    await adapters["chrome-app"].apply({ id: "chrome-app" }, { ...context, log: () => {} });

    expect(harness.downloads).toContain(
      "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg"
    );
    expect(existsSync(join(sandbox, "Applications", "Google Chrome.app"))).toBe(true);
    expect(existsSync(join(sharedDir, "Google Chrome.app"))).toBe(false);
  });

  test("stages the DMG copy and replaces only the matching damaged user bundle", async () => {
    const sharedDir = join(sandbox, "shared-apps");
    const context = userApplicationsContext(sandbox, sharedDir);
    const app = join(sandbox, "Applications", "Google Chrome.app");
    const shared = join(sharedDir, basename(app));
    mkdirSync(shared, { recursive: true });
    const harness = dmgHarness(basename(app));
    const { "chrome-app": chrome } = createSoftwareAdapters(harness);

    const copy = fs.cpSync;
    const interruptCopy = vi.spyOn(fs, "cpSync").mockImplementation((source, destination, options) => {
      if (basename(destination) !== basename(app)) return copy(source, destination, options);
      mkdirSync(destination);
      throw new Error("DMG copy interrupted");
    });
    syncBuiltinESMExports();
    try {
      await expect(chrome.apply({}, context)).rejects.toThrow("DMG copy interrupted");
    } finally {
      interruptCopy.mockRestore();
      syncBuiltinESMExports();
    }
    expect(readdirSync(dirname(app))).toEqual([]);
    expect(await chrome.inspect({}, context)).toEqual({ installed: false });

    makeAppBundle(app, { id: "test.other.bundle" });
    const executable = join(app, "Contents", "MacOS", "fixture-app");
    rmSync(executable);
    const plist = join(app, "Contents", "Info.plist");
    const otherIdentity = readFileSync(plist, "utf8");
    expect(await chrome.inspect({}, context)).toMatchObject({
      installed: false,
      preview: expect.stringContaining(app),
    });
    await expect(chrome.apply({}, context)).rejects.toThrow(/bundle identifier does not match/);
    expect(readFileSync(plist, "utf8")).toBe(otherIdentity);
    expect(existsSync(executable)).toBe(false);

    makeAppBundle(app);
    rmSync(executable);
    await chrome.apply({}, context);
    expect(existsSync(executable)).toBe(true);
    expect(readdirSync(dirname(app))).toEqual([basename(app)]);
    expect(readdirSync(shared)).toEqual([]);
    await chrome.apply({}, context);
    expect(harness.downloads).toHaveLength(3);
  });

  test("reuses a shared app read-only without copying or downloading", async () => {
    const sharedDir = join(sandbox, "shared-apps");
    const sharedApp = join(sharedDir, "Google Chrome.app");
    makeAppBundle(sharedApp);
    const context = userApplicationsContext(sandbox, sharedDir);
    const download = vi.fn();
    const runProcess = vi.fn(readFixturePlist);
    const adapters = createSoftwareAdapters({
      runProcess,
      download,
      fetchJson: vi.fn(),
    });

    expect(await adapters["chrome-app"].inspect({}, context)).toEqual({ installed: true, targets: [sharedApp] });
    await adapters["chrome-app"].apply({ id: "chrome-app" }, { ...context, log: () => {} });

    expect(download).not.toHaveBeenCalled();
    expect(runProcess.mock.calls.every(([command]) => command === "/usr/bin/plutil")).toBe(true);
    expect(existsSync(join(sharedDir, "Google Chrome.app"))).toBe(true);
    expect(existsSync(join(sandbox, "Applications"))).toBe(false);
  });

  test.each([
    ["itsycal-app", "Itsycal", "com.mowglii.ItsycalApp"],
    ["postman-app", "Postman", "com.postmanlabs.mac"],
  ])("%s reuses a matching shared bundle and protects an unrelated user bundle", async (installer, name, id) => {
    const shared = join(sandbox, "shared");
    const context = userApplicationsContext(sandbox, shared);
    const app = join(sandbox, "Applications", `${name}.app`);
    makeAppBundle(app, { id: "test.other.bundle", executable: name });
    const before = readFileSync(join(app, "Contents", "Info.plist"), "utf8");
    const download = vi.fn();
    const adapter = createSoftwareAdapters({ download, runProcess: readFixturePlist })[installer];
    await expect(adapter.apply({}, context)).rejects.toThrow(`Cannot safely replace ${name}`);

    const sharedApp = join(shared, `${name}.app`);
    makeAppBundle(sharedApp, { id, executable: name });
    const executable = join(sharedApp, "Contents", "MacOS", name);
    expect(await adapter.inspect({}, context)).toEqual({ installed: true, targets: [sharedApp] });
    await adapter.apply({}, context);
    expect(download).not.toHaveBeenCalled();
    expect(readFileSync(executable, "utf8")).toBe("fixture executable");
    expect(readFileSync(join(app, "Contents", "Info.plist"), "utf8")).toBe(before);
  });

  test("Space Mono reuses complete faces and refuses a partial Cask collision without touching fonts", async () => {
    const context = makeContext(sandbox);
    const fonts = join(sandbox, "Library", "Fonts");
    const regular = join(fonts, "SpaceMono-Regular.ttf");
    mkdirSync(fonts, { recursive: true });
    writeFileSync(regular, "my own font");
    const runProcess = vi.fn();
    const { "font-space-mono": adapter } = createSoftwareAdapters({ runProcess });

    expect(adapter.inspect({}, context)).toMatchObject({
      blocked: true,
      blockReason: expect.stringContaining("installs all four faces together"),
    });
    await expect(adapter.apply({}, context)).rejects.toThrow("SpaceMono-Regular.ttf");
    expect(readdirSync(fonts)).toEqual(["SpaceMono-Regular.ttf"]);

    const [shared] = context.sharedFontDirs;
    mkdirSync(shared);
    for (const face of ["Bold", "BoldItalic", "Italic", "Regular"]) {
      writeFileSync(join(shared, `SpaceMono-${face}.ttf`), "shared copy");
    }
    expect(adapter.inspect({}, context)).toEqual({ installed: true });
    await adapter.apply({}, context);
    expect(readFileSync(regular, "utf8")).toBe("my own font");
    expect(runProcess).not.toHaveBeenCalled();
  });

  test("Space Mono refuses a symlinked font directory and rejects a Cask missing an expected face", async () => {
    const context = makeContext(sandbox);
    const prefix = join(sandbox, "brew");
    context.env.HOMEBREW_PREFIX = prefix;
    makeHomebrewFixture(prefix);
    const fonts = join(sandbox, "Library", "Fonts");
    const external = join(sandbox, "other-fonts");
    mkdirSync(dirname(fonts));
    mkdirSync(external);
    symlinkSync(external, fonts);
    const runProcess = vi.fn(async () => {
      for (const face of ["Regular", "Bold", "Italic"]) {
        writeFileSync(join(fonts, `SpaceMono-${face}.ttf`), "fixture font");
      }
    });
    const { "font-space-mono": adapter } = createSoftwareAdapters({ runProcess });

    await expect(adapter.apply({}, context)).rejects.toThrow("needs a real user font directory");
    expect(readdirSync(external)).toEqual([]);
    expect(runProcess).not.toHaveBeenCalled();

    rmSync(fonts);
    await expect(adapter.apply({}, context)).rejects.toThrow("SpaceMono-BoldItalic.ttf");
    expect(runProcess).toHaveBeenCalledOnce();
  });

  test.each([false, true])("Itsycal uses the confirmed Homebrew dependency (Homebrew failure: %s)", async (brewFails) => {
    const home = join(sandbox, "Test User");
    const appdir = join(home, "Applications");
    const app = join(appdir, "Itsycal.app");
    const prefix = join(home, "brew");
    const brew = join(prefix, "bin", "brew");
    const context = userApplicationsContext(home, join(home, "shared"));
    context.env.HOMEBREW_PREFIX = prefix;
    context.env.HOMEBREW_CASK_OPTS = "--force --appdir=/Applications";
    const download = vi.fn(async (_url, destination) => writeFileSync(destination, "fixture installer\n"));
    const runProcess = vi.fn(async (command, args, { env }) => {
      if (command === "/usr/bin/plutil") return readFixturePlist(command, args);
      if (command === "/bin/bash") {
        if (brewFails) throw new Error("Fixture Homebrew failure");
        makeHomebrewFixture(prefix);
        return {};
      }
      expect(command).toBe(brew);
      expect(args).toEqual(["install", "--cask", `--appdir=${appdir}`, "homebrew/cask/itsycal"]);
      expect(env).not.toHaveProperty("HOMEBREW_CASK_OPTS");
      expect(env).toMatchObject({ HOMEBREW_NO_INSTALL_UPGRADE: "1", HOMEBREW_NO_INSTALL_CLEANUP: "1" });
      makeAppBundle(app, { id: "com.mowglii.ItsycalApp", executable: "Itsycal" });
      return {};
    });
    const adapters = createSoftwareAdapters({ download, runProcess });
    const itsycal = adapters["itsycal-app"];
    const sandboxed = (runtime) => ({ ...runtime, sharedApplicationsDirs: context.sharedApplicationsDirs });
    const engine = createEngine({
      context,
      adapters: {
        ...adapters,
        "itsycal-app": {
          ...itsycal,
          inspect: (entry, runtime) => itsycal.inspect(entry, sandboxed(runtime)),
          apply: (row, runtime) => itsycal.apply(row, sandboxed(runtime)),
        },
      },
    });
    const catalog = loadCatalog({ platform: "darwin", arch: "arm64" });
    const review = (ids) => createPlan(catalog, ids, { inspect: engine.inspect });
    expect((await review([])).rows).toEqual([]);
    const plan = await review(["homebrew", "itsycal"]);
    expect(plan.rows.map(({ id, selected, decision }) => [id, selected, decision.action]))
      .toEqual([["homebrew", true, "install"], ["itsycal", true, "install"]]);
    expect(plan.rows[1].decision.targets).toEqual(["~/Applications/Itsycal.app"]);
    expect(runProcess).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(existsSync(appdir)).toBe(false);
    const result = await engine.run(plan);
    if (brewFails) {
      expect(result.rows.map(({ status }) => status)).toEqual(["failed", "skipped"]);
      expect(result.rows[1].reason).toBe("dependency-failed");
      expect(runProcess.mock.calls.map(([command]) => command)).toEqual(["/bin/bash"]);
      expect(existsSync(appdir)).toBe(false);
    } else {
      expect(result.rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
      expect(readdirSync(appdir)).toEqual(["Itsycal.app"]);
      const reused = await review(plan.selectedIds);
      expect(reused.rows.map(({ decision }) => decision.action)).toEqual(["reuse", "reuse"]);
      await engine.run(reused);
      expect(runProcess.mock.calls.filter(([command]) => command === brew)).toHaveLength(1);
    }
  });

  test("Itsycal rejects a broken Cask result and restores a recognized damaged user app", async () => {
    const context = userApplicationsContext(sandbox, join(sandbox, "shared"));
    const prefix = join(sandbox, "brew");
    context.env.HOMEBREW_PREFIX = prefix;
    const brew = join(prefix, "bin", "brew");
    makeHomebrewFixture(prefix);
    const runProcess = vi.fn(async (command, args) => {
      if (command === brew) return { stdout: "" };
      return readFixturePlist(command, args);
    });
    const { "itsycal-app": adapter } = createSoftwareAdapters({ runProcess });
    const app = join(sandbox, "Applications", "Itsycal.app");
    makeAppBundle(app, { id: "com.mowglii.ItsycalApp", executable: "Itsycal" });
    rmSync(join(app, "Contents", "MacOS", "Itsycal"));
    const info = join(app, "Contents", "Info.plist");
    const original = readFileSync(info, "utf8");
    expect(await adapter.inspect({}, context)).toMatchObject({ preview: expect.stringContaining("Reinstall incomplete Itsycal") });

    await expect(adapter.apply({}, context)).rejects.toThrow("Homebrew did not create a valid Itsycal.app");
    expect(runProcess.mock.calls.some(([command]) => command === brew)).toBe(true);
    expect(readFileSync(info, "utf8")).toBe(original);
    expect(readdirSync(dirname(app))).toEqual(["Itsycal.app"]);
  });

  test("honors explicit SUITUP_APPLICATIONS_DIR without falling back to shared", async () => {
    const sharedDir = join(sandbox, "shared-apps");
    const injected = join(sandbox, "injected-apps");
    mkdirSync(sharedDir, { recursive: true });
    const base = makeContext(sandbox);
    const context = {
      ...base,
      env: { ...base.env, SUITUP_APPLICATIONS_DIR: injected },
      sharedApplicationsDirs: [sharedDir],
    };
    const harness = dmgHarness("Google Chrome.app");
    const adapters = createSoftwareAdapters({
      runProcess: harness.runProcess,
      download: harness.download,
      fetchJson: vi.fn(),
    });

    await adapters["chrome-app"].apply({ id: "chrome-app" }, { ...context, log: () => {} });

    expect(existsSync(join(injected, "Google Chrome.app"))).toBe(true);
    expect(existsSync(join(sandbox, "Applications", "Google Chrome.app"))).toBe(false);
    expect(existsSync(join(sharedDir, "Google Chrome.app"))).toBe(false);
  });

  test.each(["arm64", "x64"])("installs OpenChamber on %s without relying on GitHub release API access", async (arch) => {
    const context = makeContext(sandbox, { arch });
    const harness = dmgHarness("OpenChamber.app");
    const base = "https://downloads.openchamber.dev/desktop/stable/";
    const fetchImpl = vi.fn(async (url) => {
      if (url === `${base}latest-mac.yml`) {
        return new Response(`version: 2.8.1
files:
  - url: OpenChamber-2.8.1-mac-arm64.zip
  - url: OpenChamber-2.8.1-mac-arm64.dmg
  - url: OpenChamber-2.8.1-mac-x64.zip
  - url: OpenChamber-2.8.1-mac-x64.dmg
`);
      }
      if (url === "https://api.github.com/repos/openchamber/openchamber/releases/latest") {
        return new Response("API rate limit exceeded", { status: 403, statusText: "Forbidden" });
      }
      throw new Error(`Unexpected network request: ${url}`);
    });
    const adapters = createSoftwareAdapters({ ...harness, fetchImpl });
    const engine = createEngine({ context, adapters });
    const catalog = loadCatalog({ platform: "darwin", arch });
    const plan = await createPlan(catalog, ["openchamber-desktop"], { inspect: engine.inspect });
    expect(plan.rows.map(({ id, decision }) => [id, decision.action])).toEqual([
      ["openchamber-desktop", "install"],
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();

    const result = await engine.run(plan);
    expect(result.rows).toMatchObject([{ id: "openchamber-desktop", status: "succeeded" }]);
    expect(harness.downloads).toEqual([`${base}OpenChamber-2.8.1-mac-${arch}.dmg`]);
    expect(readdirSync(context.env.SUITUP_APPLICATIONS_DIR)).toEqual(["OpenChamber.app"]);
    expect(await adapters["openchamber-desktop"].inspect({}, context)).toMatchObject({ installed: true });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([`${base}latest-mac.yml`]);
  });

  test("does not download a mismatched OpenChamber image", async () => {
    const context = makeContext(sandbox);
    const harness = dmgHarness("OpenChamber.app");
    const adapters = createSoftwareAdapters({
      ...harness,
      fetchImpl: async () => new Response("version: 2.8.1\nfiles:\n  - url: OpenChamber-2.8.1-mac-x64.dmg\n"),
    });

    await expect(adapters["openchamber-desktop"].apply({}, context)).rejects.toThrow(
      /OpenChamber 2\.8\.1.*no macOS arm64 disk image/
    );
    expect(harness.downloads).toEqual([]);
    expect(readdirSync(context.env.SUITUP_APPLICATIONS_DIR)).toEqual([]);
  });

  test("reuses a shared OpenChamber app without release lookup or download", async () => {
    const sharedDir = join(sandbox, "shared-apps");
    const sharedApp = join(sharedDir, "OpenChamber.app");
    makeAppBundle(sharedApp);
    const context = userApplicationsContext(sandbox, sharedDir);
    const download = vi.fn();
    const fetchJson = vi.fn();
    const adapters = createSoftwareAdapters({
      runProcess: readFixturePlist,
      download,
      fetchJson,
    });

    expect(await adapters["openchamber-desktop"].inspect({}, context)).toEqual({
      installed: true,
      targets: [sharedApp],
    });
    await adapters["openchamber-desktop"].apply(
      { id: "openchamber-desktop" },
      { ...context, log: () => {} }
    );

    expect(download).not.toHaveBeenCalled();
    expect(fetchJson).not.toHaveBeenCalled();
    expect(existsSync(join(sharedDir, "OpenChamber.app"))).toBe(true);
  });

  test("reuses an existing Pap.er app without downloading or launching it", async () => {
    const app = join(sandbox, "Applications", "pap.er.app");
    makeAppBundle(app);
    const download = vi.fn();
    const runProcess = vi.fn(readFixturePlist);
    const adapters = createSoftwareAdapters({
      runProcess,
      download,
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);

    expect(await adapters["paper-app"].inspect({}, context)).toEqual({ installed: true, targets: [app] });
    await adapters["paper-app"].apply({ id: "paper" }, { ...context, log: () => {} });

    expect(download).not.toHaveBeenCalled();
    expect(runProcess.mock.calls.every(([command]) => command === "/usr/bin/plutil")).toBe(true);
  });

  test("uses the official Raycast 1 universal build before macOS 26 and on Intel", async () => {
    for (const [arch, version] of [
      ["arm64", "15.6"],
      ["x64", "15.6"],
    ]) {
      const downloads = [];
      const download = vi.fn(async (url, destination) => {
        downloads.push(url);
        writeFileSync(destination, "disk image");
      });
      const runProcess = vi.fn(async (command, args, options) => {
        if (command === "/usr/bin/plutil") return readFixturePlist(command, args, options);
        if (command === "/usr/bin/sw_vers") {
          return { code: 0, stdout: `${version}\n`, stderr: "" };
        }
        if (command === "/usr/bin/hdiutil" && args[0] === "attach") {
          makeAppBundle(join(args[args.indexOf("-mountpoint") + 1], "Raycast.app"));
        }
        return { code: 0, stdout: "", stderr: "" };
      });
      const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
      const context = { ...makeContext(sandbox), arch };

      await adapters["raycast-app"].apply({ id: "raycast" }, { ...context, log: () => {} });

      expect(downloads.at(-1), arch).toBe("https://releases.raycast.com/download");
      expect(existsSync(join(sandbox, "Applications", "Raycast.app")), arch).toBe(true);
      rmSync(join(sandbox, "Applications", "Raycast.app"), { recursive: true, force: true });
    }
  });

  test("reuses an existing Raycast install before checking macOS compatibility", async () => {
    const runProcess = vi.fn(readFixturePlist);
    const adapters = createSoftwareAdapters({
      runProcess,
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);
    const app = join(sandbox, "Applications", "Raycast.app");
    makeAppBundle(app);

    expect(await adapters["raycast-app"].inspect({}, context)).toEqual({ installed: true, targets: [app] });
    expect(runProcess.mock.calls.every(([command]) => command === "/usr/bin/plutil")).toBe(true);
  });

  test("blocks Raycast when the Mac is older than the official macOS 13 minimum", async () => {
    const adapters = createSoftwareAdapters({
      runProcess: vi.fn(async (command) => ({
        code: 0,
        stdout: command === "/usr/bin/sw_vers" ? "12.7\n" : "",
        stderr: "",
      })),
      download: vi.fn(),
      fetchJson: vi.fn(),
    });
    const context = makeContext(sandbox);

    expect(await adapters["raycast-app"].inspect({}, context)).toEqual({
      installed: false,
      blocked: true,
      blockReason: "Raycast requires macOS 13 or later",
    });
  });

  test("blocks IINA only below its per-architecture macOS minimum", async () => {
    for (const [arch, version, expected] of [
      [
        "arm64",
        "11.7",
        {
          installed: false,
          blocked: true,
          blockReason: "IINA requires macOS 12 or later on Apple Silicon",
        },
      ],
      ["arm64", "12.0", { installed: false }],
      ["x64", "11.7", { installed: false }],
    ]) {
      const adapters = createSoftwareAdapters({
        runProcess: vi.fn(async (command) => ({
          code: 0,
          stdout: command === "/usr/bin/sw_vers" ? `${version}\n` : "",
          stderr: "",
        })),
        download: vi.fn(),
        fetchJson: vi.fn(),
      });
      const context = { ...makeContext(sandbox), arch };

      expect(await adapters["iina-app"].inspect({}, context), `${arch} ${version}`).toEqual(
        expected
      );
    }
  });

  test("installs Mole with its official command and never runs cleanup", async () => {
    const calls = [];
    const download = vi.fn(async (url, destination) => {
      writeFileSync(destination, "#!/bin/bash\n");
    });
    const runProcess = vi.fn(async (command, args) => {
      calls.push({ command, args });
      makeExecutable(join(sandbox, ".local", "bin", "mo"));
      return { code: 0, stdout: "", stderr: "" };
    });
    const adapters = createSoftwareAdapters({ runProcess, download, fetchJson: vi.fn() });
    const context = makeContext(sandbox);

    await adapters.mole.apply({ id: "mole" }, { ...context, log: () => {} });

    expect(download).toHaveBeenCalledWith(
      "https://raw.githubusercontent.com/tw93/mole/main/install.sh",
      expect.any(String),
      expect.any(Object)
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("/bin/bash");
    expect(calls[0].args.slice(1)).toEqual(["--prefix", join(sandbox, ".local", "bin")]);
    expect(calls.some((call) => call.command === "mo")).toBe(false);
    expect(adapters.mole.inspect({}, context)).toEqual({ installed: true });
  });

  test("blocks manual entries instead of reporting fake success", async () => {
    const adapters = createSoftwareAdapters({
      runProcess: vi.fn(),
      download: vi.fn(),
      fetchJson: vi.fn(),
    });

    expect(adapters.manual.supported).toBe(false);
    expect(adapters.manual.inspect()).toEqual({ installed: false });
    await expect(adapters.manual.apply({ id: "bat", title: "bat" })).rejects.toThrow(/manual/);
  });
});
