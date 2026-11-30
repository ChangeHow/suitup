import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createSandbox } from "./helpers.js";
import { zshAdapters } from "../setup/dotfiles/zsh/init.js";

const execFileAsync = promisify(execFile);

function writeExecutable(filePath, content) {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  chmodSync(filePath, 0o755);
}

function createFnmStub(binDir) {
  writeExecutable(
    join(binDir, "fnm"),
    `#!/bin/sh
if [ "$1" = "env" ]; then
  shell_dir="$HOME/.fnm-multishells/$$"
  mkdir -p "$shell_dir"
  printf 'export FNM_MULTISHELL_PATH=%s\\n' "$shell_dir"
  printf 'export PATH=%s:$PATH\\n' "$shell_dir"
  exit 0
fi
if [ "$1" = "--version" ]; then
  echo "fnm 1.0.0"
  exit 0
fi
exit 0
`
  );
}

function processEnv(home, binDir, extra = {}) {
  const env = {
    ...process.env,
    HOME: home,
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    PATH: `${binDir}:/usr/bin:/bin`,
    SHELL: "/bin/zsh",
    SUITUP_STARTUP_REPORT_THRESHOLD_MS: "999999",
    _SUITUP_BREW_ENV_CHECKED: "1",
    ...extra,
  };

  for (const key of ["BUN_INSTALL", "FNM_DIR", "PNPM_HOME", "NPM_CONFIG_PREFIX", "ZSH", "ZSH_CUSTOM"]) {
    delete env[key];
  }

  return env;
}

async function setupHome(home, env) {
  await zshAdapters["zsh-config"].apply(
    { id: "zsh-config", resources: [] },
    { home, env, platform: "darwin", arch: "arm64" }
  );

  for (const directory of [
    join(home, ".local", "bin"),
    join(home, ".local", "share", "pnpm"),
    join(home, ".local", "share", "pnpm", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".local", "share", "fnm", "aliases", "default", "bin"),
  ]) {
    mkdirSync(directory, { recursive: true });
  }
}

async function runZsh(env, args) {
  const { stdout } = await execFileAsync("zsh", args, {
    env,
    encoding: "utf8",
    timeout: 20000,
  });
  return stdout.trim();
}

describe("independent zsh process resolution", () => {
  let sandbox;

  beforeEach(() => {
    sandbox = createSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  test("simultaneous shells get separate fnm multishell paths without a shared cache", async () => {
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const command = ["-d", "-i", "-c", "print -r -- $FNM_MULTISHELL_PATH"];
    const [first, second] = await Promise.all([runZsh(env, command), runZsh(env, command)]);

    expect(first).toContain(join(sandbox.path, ".fnm-multishells"));
    expect(second).toContain(join(sandbox.path, ".fnm-multishells"));
    expect(first).not.toBe(second);
    expect(existsSync(join(sandbox.path, ".cache", "zsh", "fnm-init.zsh"))).toBe(false);
  }, 30000);

  test("non-interactive shells resolve stable npm and pnpm locations", async () => {
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const output = await runZsh(env, [
      "-d",
      "-c",
      'print -r -- "$NPM_CONFIG_PREFIX|$PNPM_HOME|$PATH"',
    ]);
    const [npmPrefix, pnpmHome, pathValue] = output.split("|");

    expect(npmPrefix).toBe(join(sandbox.path, ".local"));
    expect(pnpmHome).toBe(join(sandbox.path, ".local", "share", "pnpm"));
    expect(pnpmHome).not.toBe(npmPrefix);
    expect(pathValue.split(":")).toEqual(
      expect.arrayContaining([
        join(sandbox.path, ".local", "bin"),
        join(sandbox.path, ".local", "share", "pnpm"),
        join(sandbox.path, ".local", "share", "pnpm", "bin"),
        join(sandbox.path, ".bun", "bin"),
      ])
    );
  }, 30000);

  test("child shells drop inherited fnm multishell paths", async () => {
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const inherited = join(
      sandbox.path,
      ".local",
      "share",
      "fnm",
      "fnm_multishells",
      "12345",
      "bin"
    );
    mkdirSync(inherited, { recursive: true });
    env.PATH = `${inherited}:${env.PATH}`;
    env.FNM_MULTISHELL_PATH = join(sandbox.path, ".local", "share", "fnm", "fnm_multishells", "12345");

    const pathValue = await runZsh(env, ["-d", "-c", "print -r -- $PATH"]);

    expect(pathValue).not.toContain("fnm_multishells");
    expect(pathValue.split(":")).toContain(
      join(sandbox.path, ".local", "share", "fnm", "aliases", "default", "bin")
    );
  }, 30000);

  test("login profile restores managed PATH entries after a path_helper-style reset", async () => {
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const pathValue = await runZsh(env, [
      "-d",
      "-l",
      "-c",
      'PATH=/usr/bin:/bin; source "$HOME/.zprofile"; print -r -- $PATH',
    ]);
    const entries = pathValue.split(":");

    expect(entries).toContain(join(sandbox.path, ".local", "bin"));
    expect(entries).toContain(join(sandbox.path, ".local", "share", "pnpm"));
    expect(entries.indexOf(join(sandbox.path, ".local", "bin"))).toBeLessThan(
      entries.indexOf("/usr/bin")
    );
  }, 30000);

  test("concurrent throwaway homes do not share profile values", async () => {
    const firstHome = join(sandbox.path, "home-a");
    const secondHome = join(sandbox.path, "home-b");
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);

    for (const home of [firstHome, secondHome]) {
      mkdirSync(home, { recursive: true });
      await setupHome(home, processEnv(home, bin));
    }

    const command = ["-d", "-c", 'print -r -- "$NPM_CONFIG_PREFIX|$PNPM_HOME"'];
    const [first, second] = await Promise.all([
      runZsh(processEnv(firstHome, bin), command),
      runZsh(processEnv(secondHome, bin), command),
    ]);

    expect(first).toBe(
      `${join(firstHome, ".local")}|${join(firstHome, ".local", "share", "pnpm")}`
    );
    expect(second).toBe(
      `${join(secondHome, ".local")}|${join(secondHome, ".local", "share", "pnpm")}`
    );
    expect(first).not.toContain(secondHome);
    expect(second).not.toContain(firstHome);
  }, 30000);

  test("startup loads only the selected plugin manager when both clones exist", async () => {
    const bin = join(sandbox.path, "bin");
    createFnmStub(bin);
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const zinitHome = join(sandbox.path, ".local", "share", "zinit", "zinit.git");
    const omzHome = join(sandbox.path, ".oh-my-zsh");
    mkdirSync(zinitHome, { recursive: true });
    mkdirSync(omzHome, { recursive: true });
    writeFileSync(join(zinitHome, "zinit.zsh"), "echo ZINIT_LOADED\n", "utf8");
    writeFileSync(join(omzHome, "oh-my-zsh.sh"), "echo OMZ_LOADED\n", "utf8");

    const marker = join(sandbox.path, ".config", "zsh", "shared", "plugin-manager.zsh");
    writeFileSync(marker, 'SUITUP_PLUGIN_MANAGER="zinit"\n', "utf8");
    const zinitOutput = await runZsh(env, ["-d", "-i", "-c", "true"]);
    expect(zinitOutput).toContain("ZINIT_LOADED");
    expect(zinitOutput).not.toContain("OMZ_LOADED");

    writeFileSync(marker, 'SUITUP_PLUGIN_MANAGER="oh-my-zsh"\n', "utf8");
    const omzOutput = await runZsh(env, ["-d", "-i", "-c", "true"]);
    expect(omzOutput).toContain("OMZ_LOADED");
    expect(omzOutput).not.toContain("ZINIT_LOADED");
  }, 30000);
});
