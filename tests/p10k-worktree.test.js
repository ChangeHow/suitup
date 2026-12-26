import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import { zshAdapters } from "../setup/dotfiles/zsh/init.js";
import { createSandbox } from "./helpers.js";

const hash = "ABcd1234" + "abcd".repeat(8);
const root = ".local/share/opencode/worktree";
let sandbox, context, checkout;

beforeEach(async () => {
  sandbox = createSandbox();
  const home = realpathSync(sandbox.path);
  context = { home, env: { HOME: home, PATH: "/usr/bin:/bin", TERM: "xterm-256color", LC_ALL: "C" } };
  const zinit = join(home, ".local/share/zinit");
  mkdirSync(join(zinit, "zinit.git"), { recursive: true });
  writeFileSync(join(zinit, "zinit.git/zinit.zsh"), "");
  checkout = join(zinit, "plugins/romkatv---powerlevel10k");
  mkdirSync(checkout, { recursive: true });
  await zshAdapters["zsh-config"].apply({}, context);
  await zshAdapters.zinit.apply({}, context);
});

afterEach(() => sandbox.cleanup());

function runZsh(script, args = []) {
  return execFileSync("zsh", ["-dfi", "-c", `
    PROMPT='%m%# '
    RPROMPT=''
    zinit() { source "$THEME"; }
    loader=$HOME/.config/zsh/shared/prompt.zsh
    ${script}
  `, "zsh", ...args], {
    env: { ...context.env, THEME: join(checkout, "powerlevel10k.zsh-theme") },
    encoding: "utf8",
    timeout: 10000,
  }).trimEnd();
}

test("P10k uses installed gitstatus offline and preserves explicit settings", async () => {
  writeFileSync(join(checkout, "powerlevel10k.zsh-theme"), "p10k() { :; }\n__p9k_enabled=1\n");
  await zshAdapters.p10k.apply({}, context);
  const inspect = (settings = "") => runZsh(`
    ${settings}
    source "$loader"
    print -r -- "$GITSTATUS_AUTO_INSTALL:\${POWERLEVEL9K_DISABLE_GITSTATUS:-false}"
  `);
  expect(inspect()).toBe("0:true");
  expect(inspect("GITSTATUS_AUTO_INSTALL=1")).toBe("1:false");
  expect(inspect("POWERLEVEL9K_DISABLE_GITSTATUS=false")).toBe("0:false");
  const cache = join(context.home, ".cache/gitstatus");
  mkdirSync(cache, { recursive: true });
  const platform = execFileSync("uname", ["-sm"], { encoding: "utf8" }).trim().toLowerCase().replace(" ", "-");
  writeFileSync(join(cache, `gitstatusd-${platform}`), "#!/bin/sh\n", { mode: 0o755 });
  expect(inspect()).toBe("0:false");
  writeFileSync(join(context.home, ".p10k.zsh"), "unset POWERLEVEL9K_DISABLE_GITSTATUS\n");
  expect(inspect("POWERLEVEL9K_DISABLE_GITSTATUS=true")).toBe("0:true");
  writeFileSync(join(context.home, ".p10k.zsh"), "POWERLEVEL9K_DISABLE_GITSTATUS=true\n");
  expect(inspect("GITSTATUS_AUTO_INSTALL=1")).toBe("1:true");
});

test("the selected loader shortens only the project component and survives reload and deselection", async () => {
  // Model the upstream dir component/cache boundary; the opt-in checkout test
  // below exercises the actual styling, dynamic shortening and Git renderer.
  writeFileSync(join(checkout, "powerlevel10k.zsh-theme"), `
    p10k() { :; }
    __p9k_enabled=1
    _p9k_cache_ephemeral_get() { return 1; }
    prompt_dir() {
      local _p9k__cwd=$PWD p=\${PWD#"$HOME"/} w=0 fake_first=0
      local -a parts=("\${(@s:/:)p}")
      if ! _p9k_cache_ephemeral_get $0 $_p9k__cwd $p $w $fake_first "\${parts[@]}"; then
        print -r -- "\${(j:/:)parts}"
      fi
    }
  `);
  const cases = [
    [`${root}/${hash}`, `${root}/ABcd1234...`],
    [`${root}/${hash}/feature/${hash}`, `${root}/ABcd1234.../feature/${hash}`],
    ...[`${root}/${hash}0/feature`, `${root}/${hash.slice(1)}`, `${root}/g${hash.slice(1)}`,
      `${root}/other/${hash}`, `elsewhere/${root}/${hash}`].map((path) => [path, path]),
  ];
  const paths = cases.map(([path]) => join(context.home, path));
  for (const path of paths) mkdirSync(path, { recursive: true });
  const render = `source "$loader"; source "$loader"; for dir in "$@"; do cd "$dir"; prompt_dir; done`;
  expect(runZsh(render, paths.slice(0, 1))).toBe(cases[0][0]);
  await zshAdapters.p10k.apply({}, context);
  expect((await zshAdapters.p10k.apply({}, context)).changed).toBe(false);
  await zshAdapters["zsh-config"].apply({}, context);
  expect(runZsh(render, paths).split("\n")).toEqual(cases.map(([, expected]) => expected));
});

test("a missing or failed theme leaves the original prompt usable", async () => {
  const theme = join(checkout, "powerlevel10k.zsh-theme");
  writeFileSync(theme, "PROMPT=broken; RPROMPT=broken; p10k() { :; }; return 1\n");
  await zshAdapters.p10k.apply({}, context);
  const startup = `source "$loader" && source "$loader" && print -r -- "ready:$PROMPT:$RPROMPT"`;
  expect(runZsh(startup)).toBe("ready:%m%# :");
  writeFileSync(theme, "PROMPT=partial; p10k() { :; }; return 0\n");
  expect(runZsh(startup)).toBe("ready:%m%# :");
  expect(runZsh(`PROMPT=personal; RPROMPT=right; ${startup}`)).toBe("ready:personal:right");
  unlinkSync(theme);
  expect(runZsh(startup)).toBe("ready:%m%# :");
});

test.skipIf(!process.env.SUITUP_TEST_P10K_DIR)("real P10k renders the short hash alongside its own directory and Git formatting", async () => {
  cpSync(process.env.SUITUP_TEST_P10K_DIR, checkout, {
    recursive: true, verbatimSymlinks: true, filter: (path) => basename(path) !== ".git" && !path.endsWith(".zwc"),
  });
  const worktree = join(context.home, root, hash, "feature");
  const leaf = join(worktree, "long-directory", "leaf");
  mkdirSync(leaf, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "branch-proof", worktree], { env: context.env });
  writeFileSync(join(context.home, ".p10k.zsh"), `
    typeset -ga POWERLEVEL9K_LEFT_PROMPT_ELEMENTS=(dir vcs)
    typeset -ga POWERLEVEL9K_RIGHT_PROMPT_ELEMENTS=()
    typeset -g POWERLEVEL9K_INSTANT_PROMPT=off
    typeset -g POWERLEVEL9K_SHORTEN_DELIMITER=''
  `);
  await zshAdapters.p10k.apply({}, context);
  // A loader can report failure even after the theme has registered precmd.
  expect(runZsh(`
    zinit() { source "$THEME"; return 1; }
    source "$loader"; source "$loader"
    for hook in $precmd_functions; do "$hook"; done
    print -r -- "ready:$PROMPT:$RPROMPT"
  `)).toBe("ready:%m%# :");
  for (const [strategy, length, directory] of [
    ["truncate_to_unique", "1", "/ABcd1234.../"],
    ["truncate_middle", "1", "/ABcd1234.../fe/ly/leaf"],
    ["truncate_absolute", "31", "ABcd1234.../feature/long-directory/leaf"],
    ["truncate_to_last", "1", "leaf"],
  ]) {
    const output = runZsh(`
      POWERLEVEL9K_SHORTEN_STRATEGY=$2
      POWERLEVEL9K_SHORTEN_DIR_LENGTH=$3
      source "$loader"; source "$loader"
      cd "$1"; COLUMNS=55
      for hook in $precmd_functions; do "$hook"; done
      print -rP -- "$PROMPT"
      print -r -- "cwd=$PWD"
    `, [leaf, strategy, length]);
    const [prompt, cwd] = stripVTControlCharacters(output).trim().split("\n").slice(-2);
    expect(cwd).toBe(`cwd=${leaf}`);
    expect(prompt).toContain(directory);
    expect(prompt).toContain("branch-proof");
    if (strategy === "truncate_to_unique") expect(prompt).toContain("/l/leaf");
    if (strategy === "truncate_to_last") expect(prompt).not.toContain("ABcd1234");
  }
});
