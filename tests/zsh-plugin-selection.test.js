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

function createGitStub(binDir) {
  writeExecutable(
    join(binDir, "git"),
    `#!/bin/sh
if [ "$1" != "clone" ]; then
  exit 1
fi

dest=""
for arg in "$@"; do
  dest="$arg"
done

mkdir -p "$dest"
case "$dest" in
  */zinit.git) cp "$HOME/zinit-template.zsh" "$dest/zinit.zsh" ;;
  *zsh-users---zsh-autosuggestions) : > "$dest/zsh-autosuggestions.zsh" ;;
  *zsh-users---zsh-syntax-highlighting) : > "$dest/zsh-syntax-highlighting.zsh" ;;
esac
exit 0
`
  );
}

function processEnv(home, binDir) {
  const env = {
    ...process.env,
    HOME: home,
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    PATH: `${binDir}:/usr/bin:/bin`,
    SHELL: "/bin/zsh",
    SUITUP_STARTUP_REPORT_THRESHOLD_MS: "999999",
    _SUITUP_BREW_ENV_CHECKED: "1",
  };

  for (const key of [
    "BUN_INSTALL",
    "FNM_DIR",
    "NPM_CONFIG_PREFIX",
    "PNPM_HOME",
    "ZDOTDIR",
    "ZSH",
    "ZSH_CUSTOM",
  ]) {
    delete env[key];
  }

  return env;
}

async function setupHome(home, context) {
  writeFileSync(
    join(home, "zinit-template.zsh"),
    `echo ZINIT_LOADED
zinit() {
  case "$1" in
    ice) return 0 ;;
    light) echo "ZINIT_PLUGIN $2" ;;
  esac
}
`,
    "utf8"
  );
  await zshAdapters["zsh-config"].apply({ id: "zsh-config", resources: [] }, { ...context, log: () => {} });
}

function runZsh(env) {
  return execFileAsync("zsh", ["-d", "-i", "-c", "true"], {
    env,
    encoding: "utf8",
    timeout: 20000,
  }).then(({ stdout }) => stdout.trim());
}

describe("zsh plugin selection at startup", () => {
  let sandbox;

  beforeEach(() => {
    sandbox = createSandbox();
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  test("Zinit alone never fetches Powerlevel10k; a reviewed checkout loads once", async () => {
    const bin = join(sandbox.path, "bin");
    createGitStub(bin);
    const env = processEnv(sandbox.path, bin);
    const context = { home: sandbox.path, env, platform: "darwin", arch: "arm64" };
    await setupHome(sandbox.path, context);
    await zshAdapters.zinit.apply({ id: "zinit", resources: [] }, { ...context, log: () => {} });

    const before = await runZsh(env);
    expect(before).toContain("ZINIT_LOADED");
    expect(before).not.toContain("ZINIT_PLUGIN romkatv/powerlevel10k");
    const checkout = join(env.XDG_DATA_HOME, "zinit/plugins/romkatv---powerlevel10k");
    mkdirSync(checkout, { recursive: true });
    writeFileSync(join(checkout, "powerlevel10k.zsh-theme"), "# installed theme fixture\n");

    // Mirror the stock /etc/zshrc PS1 on macOS, even on hosts using -d.
    if (process.platform === "darwin") {
      writeFileSync(join(sandbox.path, ".zshenv"), "PS1='%n@%m %1~ %# '\n");
    }
    const output = await runZsh(env);
    expect(output).toContain("ZINIT_LOADED");
    expect(output.match(/ZINIT_PLUGIN romkatv\/powerlevel10k/g)).toHaveLength(1);
    expect(output).not.toContain("ZINIT_PLUGIN zsh-users/zsh-autosuggestions");
    expect(output).not.toContain("ZINIT_PLUGIN zsh-users/zsh-syntax-highlighting");

    writeFileSync(join(sandbox.path, ".config/zsh/local/machine.zsh"), "PROMPT='My prompt %# '\n");
    expect(await runZsh(env)).not.toContain("ZINIT_PLUGIN romkatv/powerlevel10k");
  }, 30000);

  test("selected plugins enable exactly their Zinit loaders", async () => {
    const bin = join(sandbox.path, "bin");
    createGitStub(bin);
    const env = processEnv(sandbox.path, bin);
    const context = { home: sandbox.path, env, platform: "darwin", arch: "arm64" };
    await setupHome(sandbox.path, context);
    await zshAdapters.zinit.apply({ id: "zinit", resources: [] }, { ...context, log: () => {} });

    await zshAdapters["zsh-autosuggestions"].apply(
      { id: "zsh-autosuggestions", resources: [] },
      { ...context, log: () => {} }
    );
    const onlyAutosuggestions = await runZsh(env);
    expect(onlyAutosuggestions).toContain("ZINIT_PLUGIN zsh-users/zsh-autosuggestions");
    expect(onlyAutosuggestions).not.toContain("ZINIT_PLUGIN zsh-users/zsh-syntax-highlighting");
    expect(existsSync(join(sandbox.path, ".local", "share", "suitup", "zsh-plugins"))).toBe(false);

    await zshAdapters["zsh-syntax-highlighting"].apply(
      { id: "zsh-syntax-highlighting", resources: [] },
      { ...context, log: () => {} }
    );
    const bothPlugins = await runZsh(env);
    expect(bothPlugins).toContain("ZINIT_PLUGIN zsh-users/zsh-syntax-highlighting");
    expect(bothPlugins.match(/ZINIT_PLUGIN zsh-users\/zsh-autosuggestions/g)).toHaveLength(1);
  }, 30000);

  test("an older shared plugins declaration is not enabled a second time", async () => {
    const bin = join(sandbox.path, "bin");
    createGitStub(bin);
    const env = processEnv(sandbox.path, bin);
    const context = { home: sandbox.path, env, platform: "darwin", arch: "arm64" };
    await setupHome(sandbox.path, context);
    await zshAdapters.zinit.apply({ id: "zinit", resources: [] }, { ...context, log: () => {} });

    writeFileSync(
      join(sandbox.path, ".config", "zsh", "shared", "plugins.zsh"),
      `# Generated by suitup
zinit ice wait"0" lucid atload'_zsh_autosuggest_bind_widgets'
zinit light 'zsh-users/zsh-autosuggestions'
zinit ice depth"1"
zinit light romkatv/powerlevel10k
`,
      "utf8"
    );

    await zshAdapters["zsh-autosuggestions"].apply(
      { id: "zsh-autosuggestions", resources: [] },
      { ...context, log: () => {} }
    );
    const output = await runZsh(env);

    expect(output.match(/ZINIT_PLUGIN zsh-users\/zsh-autosuggestions/g)).toHaveLength(1);
    expect(output).toContain("ZINIT_PLUGIN romkatv/powerlevel10k");
  }, 30000);
});
