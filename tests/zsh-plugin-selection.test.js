import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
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
  *zsh-users---zsh-autosuggestions)
    echo 'echo AUTOSUGGESTIONS_LOADED; _zsh_autosuggest_start() { :; }' > "$dest/zsh-autosuggestions.zsh" ;;
  *zsh-users---zsh-syntax-highlighting)
    echo 'echo HIGHLIGHTING_LOADED compdef=$+functions[compdef]; _zsh_highlight() { :; }' > "$dest/zsh-syntax-highlighting.zsh" ;;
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

async function setupHome(home) {
  const bin = join(home, "bin");
  createGitStub(bin);
  const env = processEnv(home, bin);
  const context = { home, env, platform: "darwin", arch: "arm64", log: () => {} };
  writeFileSync(
    join(home, "zinit-template.zsh"),
    `echo ZINIT_LOADED
zinit() {
  case "$1" in
    ice) return 0 ;;
    light|load) echo "ZINIT_PLUGIN $2" ;;
  esac
}
`,
    "utf8"
  );
  const install = (id) => zshAdapters[id].apply({ id, resources: [] }, context);
  await install("zsh-config");
  await install("zinit");
  return { env, install };
}

function runZsh(env, command = "true") {
  return execFileAsync("zsh", ["-d", "-i", "-c", command], {
    env,
    encoding: "utf8",
    timeout: 20000,
  }).then(({ stdout }) => stdout.trim());
}

describe("zsh plugin selection at startup", () => {
  let sandbox;
  let env;
  let install;

  beforeEach(async () => {
    sandbox = createSandbox();
    ({ env, install } = await setupHome(sandbox.path));
  });

  afterEach(() => {
    sandbox.cleanup();
  });

  test("Zinit alone never fetches Powerlevel10k; a reviewed checkout loads once", async () => {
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

  test("selected checkouts load before the first command and only once across reload", async () => {
    await install("zsh-autosuggestions");
    const onlyAutosuggestions = await runZsh(env);
    expect(onlyAutosuggestions).toContain("AUTOSUGGESTIONS_LOADED");
    expect(onlyAutosuggestions).not.toContain("HIGHLIGHTING_LOADED");
    expect(onlyAutosuggestions).not.toContain("ZINIT_PLUGIN zsh-users/");
    expect(existsSync(join(sandbox.path, ".local", "share", "suitup", "zsh-plugins"))).toBe(false);

    await install("zsh-syntax-highlighting");
    const bothPlugins = await runZsh(env, 'echo FIRST_COMMAND; source "$HOME/.zshrc"; print -r -- "ZINIT_FN=$+functions[zinit]"');
    expect(bothPlugins.split("\n").filter((line) => /_LOADED|FIRST_COMMAND|ZINIT_PLUGIN|ZINIT_FN/.test(line))).toEqual([
      "ZINIT_LOADED",
      "AUTOSUGGESTIONS_LOADED",
      "HIGHLIGHTING_LOADED compdef=1",
      "FIRST_COMMAND",
      "ZINIT_FN=1",
    ]);
  }, 30000);

  test("missing checkouts are skipped until the configured plugin directory contains them", async () => {
    await install("zsh-autosuggestions");
    await install("zsh-syntax-highlighting");
    const custom = join(sandbox.path, "custom plugins");
    renameSync(join(env.XDG_DATA_HOME, "zinit/plugins"), custom);
    const missing = await runZsh(env);
    expect(missing).toContain("ZINIT_LOADED");
    expect(missing).not.toMatch(/ZINIT_PLUGIN zsh-users\/|AUTOSUGGESTIONS_LOADED|HIGHLIGHTING_LOADED/);
    writeFileSync(
      join(sandbox.path, ".config/zsh/shared/plugins.zsh"),
      'typeset -gA ZINIT=(PLUGINS_DIR "$HOME/custom plugins")\n'
    );
    const relocated = await runZsh(env);
    expect(relocated).toContain("AUTOSUGGESTIONS_LOADED");
    expect(relocated).toContain("HIGHLIGHTING_LOADED");
  }, 30000);

  test("legacy standalone copies load only without a plugin manager", async () => {
    await install("zsh-autosuggestions");
    await install("zsh-syntax-highlighting");
    const standalone = join(env.XDG_DATA_HOME, "suitup/zsh-plugins");
    mkdirSync(standalone, { recursive: true });
    for (const id of ["zsh-autosuggestions", "zsh-syntax-highlighting"]) {
      renameSync(join(env.XDG_DATA_HOME, `zinit/plugins/zsh-users---${id}`), join(standalone, id));
    }
    expect(await runZsh(env)).not.toMatch(/AUTOSUGGESTIONS_LOADED|HIGHLIGHTING_LOADED/);

    renameSync(join(env.XDG_DATA_HOME, "zinit"), join(sandbox.path, "disabled-zinit"));
    const output = await runZsh(env);
    expect(output).toContain("AUTOSUGGESTIONS_LOADED");
    expect(output).toContain("HIGHLIGHTING_LOADED");

    const omz = join(sandbox.path, ".oh-my-zsh");
    mkdirSync(omz);
    writeFileSync(join(omz, "oh-my-zsh.sh"), "echo OMZ_LOADED\n");
    writeFileSync(join(sandbox.path, ".config/zsh/shared/plugin-manager.zsh"), 'SUITUP_PLUGIN_MANAGER="oh-my-zsh"\n');
    const withOmz = await runZsh(env);
    expect(withOmz).toContain("OMZ_LOADED");
    expect(withOmz).not.toMatch(/AUTOSUGGESTIONS_LOADED|HIGHLIGHTING_LOADED/);
  }, 30000);

  test("an older shared plugins declaration is not enabled a second time", async () => {
    writeFileSync(
      join(sandbox.path, ".config", "zsh", "shared", "plugins.zsh"),
      `# Generated by suitup
zinit ice wait"0" lucid atload'_zsh_autosuggest_bind_widgets'
zinit light 'zsh-users/zsh-autosuggestions'
zinit load zsh-users/zsh-syntax-highlighting
zinit ice depth"1"
zinit light romkatv/powerlevel10k
`,
      "utf8"
    );

    await install("zsh-autosuggestions");
    await install("zsh-syntax-highlighting");
    const output = await runZsh(env);

    expect(output.match(/ZINIT_PLUGIN zsh-users\/zsh-autosuggestions/g)).toHaveLength(1);
    expect(output.match(/ZINIT_PLUGIN zsh-users\/zsh-syntax-highlighting/g)).toHaveLength(1);
    expect(output).not.toMatch(/AUTOSUGGESTIONS_LOADED|HIGHLIGHTING_LOADED/);
    expect(output).toContain("ZINIT_PLUGIN romkatv/powerlevel10k");
  }, 30000);
});
