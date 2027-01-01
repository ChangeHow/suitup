import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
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

  test("reports the slowest stage once per interactive startup or reload, including work outside Suitup", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"), {
      TERM: "xterm-256color", NO_COLOR: "1", ZDOTDIR: home, SUITUP_STARTUP_REPORT_THRESHOLD_MS: "100",
    });
    await setupHome(home, env);
    await zshAdapters.aliases.apply({}, { home, env });
    // Use the shipped timer and alias without the machine's plugins or history.
    writeFileSync(join(home, ".zshrc"), `
      zmodload zsh/zselect
      if [[ -z $phase ]]; then
        SECONDS=5
      elif [[ $phase == prefix ]]; then
        zselect -t 20
      fi
      source ~/.config/zsh/core/perf.zsh
      _stage env
      source ~/.config/zsh/shared/aliases.zsh
      precmd() { if [[ $phase == prompt ]]; then zselect -t 20; fi; return 0 }
      if [[ $phase == theme || $phase == prompt ]]; then
        _p9k_precmd() { if [[ $phase == theme ]]; then zselect -t 20; fi; return 0 }
        precmd_functions=(_p9k_precmd)
      fi
      PROMPT='fixture> '
      _zsh_report
    `);
    const drive = join(home, "report.exp");
    writeFileSync(drive, String.raw`
      set timeout 5
      spawn -noecho zsh -di
      foreach cmd {{true} {phase=prefix; reload-zsh} {phase=prompt; reload-zsh} {phase=theme; reload-zsh} {SUITUP_STARTUP_REPORT_THRESHOLD_MS=999999; reload-zsh} {exit 0}} {
        expect {
          -exact "\033\[?2004h" { send -- "$cmd\r" }
          timeout { exit 2 }
          eof { exit 3 }
        }
      }
      expect eof
    `);
    const { stdout } = await execFileAsync("expect", ["-f", drive], { env, cwd: home, timeout: 15000 });
    const reports = [...stdout.matchAll(/zsh (\d+)ms \(total\) · (\w+) (\d+)ms \(slowest\)/g)];
    expect(reports.map((match) => match[2])).toEqual(["bootstrap", "bootstrap", "ready", "p10k"]);
    expect(stdout).toMatch(/ready \d+ms \(slowest\) · p10k \d+ms/);
    expect(stdout).not.toMatch(/p10k \d+ms \(slowest\) · p10k/);
    expect(Number(reports[0][3])).toBeGreaterThanOrEqual(5000);
    for (const [, total, , slowest] of reports.slice(1)) {
      expect(Number(slowest)).toBeGreaterThanOrEqual(190);
      expect(Number(total)).toBeLessThan(5000);
    }
  }, 20000);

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

  test("reload-zsh reuses the current shell fnm multishell and avoids duplicating atuin strategy", async () => {
    const bin = join(sandbox.path, "bin");
    writeExecutable(
      join(bin, "fnm"),
      `#!/bin/sh
if [ "$1" = "env" ]; then
  count_file="$HOME/.fnm-calls"
  n=$(( $(cat "$count_file" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$count_file"
  shell_dir="$HOME/.fnm-multishells/$$-$n"
  mkdir -p "$shell_dir"
  printf 'export FNM_MULTISHELL_PATH=%s\\n' "$shell_dir"
  printf 'export PATH=%s:$PATH\\n' "$shell_dir"
fi
`
    );
    writeExecutable(
      join(bin, "atuin"),
      `#!/bin/sh
if [ "$1" = "uuid" ]; then
  echo "should-not-fork-atuin-uuid" >> "$HOME/.atuin-uuid-calls"
  echo "01900000000070008000000000000000"
elif [ "$1" = "--version" ]; then
  echo "atuin 18.0.0"
elif [ "$1" = "init" ]; then
  cat <<'EOF'
if [ -n "\${ZSH_AUTOSUGGEST_STRATEGY:-}" ]; then
  ZSH_AUTOSUGGEST_STRATEGY=("atuin" "\${ZSH_AUTOSUGGEST_STRATEGY[@]}")
else
  ZSH_AUTOSUGGEST_STRATEGY=("atuin")
fi
if [[ -z "\${ATUIN_SESSION:-}" || "\${ATUIN_SHLVL:-}" != "$SHLVL" ]]; then
  export ATUIN_SESSION=\$(atuin uuid)
  export ATUIN_SHLVL=$SHLVL
fi
_atuin_preexec() { :; }
EOF
fi
`
    );
    const env = processEnv(sandbox.path, bin);
    await setupHome(sandbox.path, env);

    const output = await runZsh(env, [
      "-d",
      "-i",
      "-c",
      `first=$FNM_MULTISHELL_PATH
       source "$HOME/.zshrc"
       source "$HOME/.zshrc"
       print -r -- "$first|$FNM_MULTISHELL_PATH|\${#ZSH_AUTOSUGGEST_STRATEGY}|$ATUIN_SESSION"`,
    ]);
    const [first, afterReload, strategyCount, session] = output.split("|");
    expect(first).toBeTruthy();
    expect(afterReload).toBe(first);
    expect(readFileSync(join(sandbox.path, ".fnm-calls"), "utf8").trim()).toBe("1");
    expect(strategyCount).toBe("1");
    expect(session).toMatch(/^[0-9a-f]{12}7[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
    expect(existsSync(join(sandbox.path, ".atuin-uuid-calls"))).toBe(false);
  }, 30000);

  test("stale 7-day completion cache still hits fast path when fpath directories are unchanged", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"));
    delete env.FPATH;
    await setupHome(home, env);
    const dump = join(env.XDG_CACHE_HOME, "zsh", ".zcompdump");
    mkdirSync(join(env.XDG_CACHE_HOME, "zsh"), { recursive: true });

    const runComp = () =>
      runZsh(env, [
        "-dfc",
        'source "$HOME/.config/zsh/shared/completion.zsh"; print -r -- "$_zsh_completion_cache_mode"',
      ]);

    expect(await runComp()).toBe("refresh");
    expect(await runComp()).toBe("cache-hit");
    // Backdate dump mtime by 10 days without changing fpath directory mtimes.
    const oldTime = Math.floor(Date.now() / 1000) - 10 * 86400;
    utimesSync(dump, oldTime, oldTime);
    expect(await runComp()).toBe("cache-hit");
  }, 30000);

  test("standard Homebrew prefix sets shellenv in pure Zsh without spawning brew", async () => {
    const home = sandbox.path;
    const fakeBrew = join(home, "fakebrew");
    mkdirSync(join(fakeBrew, "Cellar"), { recursive: true });
    mkdirSync(join(fakeBrew, "share", "zsh", "site-functions"), { recursive: true });
    writeExecutable(
      join(fakeBrew, "bin", "brew"),
      `#!/bin/sh
echo spawned >> "$HOME/.brew-spawned"
exit 1
`
    );
    const env = processEnv(home, join(home, "bin"), { HOMEBREW_PREFIX: fakeBrew });
    delete env._SUITUP_BREW_ENV_CHECKED;
    await setupHome(home, env);

    const output = await runZsh(env, [
      "-d",
      "-c",
      'print -r -- "$HOMEBREW_PREFIX|$HOMEBREW_CELLAR|$HOMEBREW_REPOSITORY|${fpath[(Ie)$HOMEBREW_PREFIX/share/zsh/site-functions]}"',
    ]);
    expect(output).toBe(`${fakeBrew}|${fakeBrew}/Cellar|${fakeBrew}|1`);
    expect(existsSync(join(home, ".brew-spawned"))).toBe(false);
  }, 30000);

  test("selecting P10k enables its cached prompt before local settings on startup only", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"), { ZDOTDIR: home });
    await setupHome(home, env);
    const account = (await execFileAsync("id", ["-un"], { env, encoding: "utf8" })).stdout.trim();
    mkdirSync(env.XDG_CACHE_HOME, { recursive: true });
    writeFileSync(join(env.XDG_CACHE_HOME, `p10k-instant-prompt-${account}.zsh`), "print -r -- instant >> ~/.prompt-order\n");
    writeFileSync(join(home, ".config/zsh/local/machine.zsh"), "print -r -- local >> ~/.prompt-order\n");

    const readOrder = () => runZsh(env, [
      "-dic",
      '_suitup_reload_start=$EPOCHREALTIME source ~/.zshrc; /bin/cat ~/.prompt-order',
    ]);
    expect(await readOrder()).toBe("local\nlocal");

    const zinit = join(env.XDG_DATA_HOME, "zinit");
    const checkout = join(zinit, "plugins/romkatv---powerlevel10k");
    mkdirSync(join(zinit, "zinit.git"), { recursive: true });
    mkdirSync(checkout, { recursive: true });
    writeFileSync(join(zinit, "zinit.git/zinit.zsh"), "zinit() { :; }\n");
    writeFileSync(join(checkout, "powerlevel10k.zsh-theme"), "");
    const context = { home, env };
    const review = zshAdapters.p10k.review({}, context);
    expect(review.configureInstalled).toBe(true);
    await zshAdapters.p10k.apply({ zshActivationSnapshots: review.zshActivationSnapshots }, context);

    writeFileSync(join(home, ".prompt-order"), "");
    expect(await readOrder()).toBe("instant\nlocal\nlocal");
  }, 20000);

  test("interactive startup discovers personal completions after the cache is built", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"), { SUITUP_STARTUP_REPORT_THRESHOLD_MS: "0" });
    delete env.FPATH;
    await setupHome(home, env);
    const completions = join(home, ".config/zsh/local/completions");
    const inspect = () => runZsh(env, ["-dic", '"${_comps[suitup-fixture]}"']);

    expect(await runZsh(env, ["-dic", "exit"])).toMatch(/^zsh \d+ms \(total\) · \w+ \d+ms \(slowest\) · cache refresh$/);
    mkdirSync(completions);
    writeFileSync(join(completions, "_tool"), "#compdef suitup-fixture\nprint -r -- personal\n");
    expect(await inspect()).toMatch(/ · cache refresh\npersonal$/);
    expect(await inspect()).toMatch(/ · cache hit\npersonal$/);
  }, 30000);

  test("Tab highlights a completion candidate and moves the highlight on the next Tab", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"), { TERM: "xterm-256color", ZDOTDIR: home });
    await setupHome(home, env);
    const local = join(home, ".config/zsh/local");
    const completions = join(local, "completions");
    mkdirSync(completions);
    writeFileSync(join(completions, "_fixture"), "#compdef suitup-fixture\ncompadd -- fixture-alpha fixture-beta\n");
    writeFileSync(join(local, "machine.zsh"), "PROMPT='completion> '\n");

    const drive = join(home, "completion.exp");
    writeFileSync(drive, String.raw`
      set timeout 5
      spawn -noecho zsh -di
      expect {
        -exact "\033\[?2004h" { send -- "suitup-fixture \t" }
        timeout { error "Zsh did not become ready" }
        eof { error "Zsh exited before becoming ready" }
      }
      foreach candidate {alpha beta} {
        expect {
          -re "\033\\\[(0;)?0?7mfixture-$candidate" { send -- "\t" }
          timeout { error "No highlight for fixture-$candidate" }
          eof { error "Zsh exited before highlighting fixture-$candidate" }
        }
      }
    `);
    await execFileAsync("expect", ["-f", drive], { env, cwd: home, timeout: 15000 });
  }, 20000);

  test("completion cache follows new files and changes in fpath precedence", async () => {
    const home = sandbox.path;
    const env = processEnv(home, join(home, "bin"));
    delete env.FPATH;
    await setupHome(home, env);
    const first = join(home, "first");
    const second = join(home, "second");
    for (const dir of [first, second]) mkdirSync(dir);
    writeFileSync(join(first, "_fixture"), "#compdef first-command\n");
    writeFileSync(join(second, "_fixture"), "#compdef second-command\n");

    const inspect = (dirs) =>
      runZsh(env, [
        "-dfc",
        `fpath=("$@" $fpath)
         source "$HOME/.config/zsh/shared/completion.zsh"
         print -r -- "$_zsh_completion_cache_mode:\${_comps[first-command]}:\${_comps[second-command]}:\${_comps[added-command]}"`,
        "zsh",
        ...dirs,
      ]);
    mkdirSync(join(env.XDG_CACHE_HOME, "zsh"), { recursive: true });
    expect(await inspect([first, second])).toBe("refresh:_fixture::");
    expect(await inspect([first, first, second])).toBe("cache-hit:_fixture::");
    writeFileSync(join(first, "_added"), "#compdef added-command\n");
    expect(await inspect([first, second])).toBe("refresh:_fixture::_added");
    const reload = await runZsh(env, [
      "-dfc",
      `module="$HOME/.config/zsh/shared/completion.zsh"
       fpath=("$HOME/first" "$HOME/second" $fpath)
       source "$module"
       compdef _fixture custom-command
       source "$module"
       print -r -- "\${_comps[custom-command]}"
       fpath=("$HOME/second" $fpath)
       source "$module"
       print -r -- "$_zsh_completion_cache_mode:\${_comps[first-command]}:\${_comps[second-command]}"`,
    ]);
    expect(reload).toBe("_fixture\nrefresh::_fixture");
    expect(await inspect([second, first])).toBe("cache-hit::_fixture:_added");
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
