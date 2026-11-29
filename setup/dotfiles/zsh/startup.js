import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isSuitupManagedZshrc } from "../../../src/utils/config-diff.js";

export const DISPATCHER = ".config/zsh/shared/startup.zsh";
const SOURCE = `\\builtin source "$HOME/${DISPATCHER}"`;
const LOAD = `if [[ -r "$HOME/${DISPATCHER}" ]]; then ${SOURCE}; fi`;
const BLOCK = `# Suitup Zsh startup (integration only)\n${LOAD}\n# End Suitup Zsh startup\n`;
const DISPATCHER_HEADER = "# Suitup Zsh dispatcher (managed)\n";

function existingHook(body) {
  return body.includes(BLOCK) || body.split(/\r?\n/).some((line) => {
    const command = line.trim();
    return [LOAD, SOURCE, `source "$HOME/${DISPATCHER}"`, `. "$HOME/${DISPATCHER}"`].includes(command);
  });
}

export function inspectStartup(home, env, removed = []) {
  const path = join(home, ".zshrc");
  if (env.ZDOTDIR && resolve(env.ZDOTDIR) !== resolve(home)) return "manual";
  if (removed.includes(path)) return "standard";
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return "standard";
  if (!info.isFile() || info.nlink !== 1) return "manual";
  let body;
  try {
    body = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "EACCES" || error.code === "EPERM") return "manual";
    throw error;
  }
  if (existingHook(body)) return "linked";
  if (isSuitupManagedZshrc(body)) return "standard";
  // Legacy append-mode setups can already source individual Suitup modules.
  if (body.includes("# >>> suitup/") || /^[ \t]*(?:source|\.|source_if_exists)\s+.*\/\.config\/zsh\/(?:core|shared)\//m.test(body)) {
    return "legacy";
  }
  return "append";
}

export function startupReview(startup) {
  if (startup === "append") return {
    summary: "Append a load block to ~/.zshrc; keep existing content",
    lines: [`Append to ~/.zshrc (existing bytes kept):`, ...BLOCK.trimEnd().split("\n")],
  };
  if (startup === "linked") return {
    summary: "Keep the existing ~/.zshrc load hook",
    lines: ["Keep the existing ~/.zshrc load hook and all other content.", `Dispatcher: ~/${DISPATCHER}`],
  };
  if (startup === "manual") return {
    summary: "Manual Zsh startup hook; keep ~/.zshrc unchanged",
    lines: ["In the .zshrc your shell uses, before any early return, add:", LOAD],
  };
  if (startup === "legacy") return {
    summary: "Keep existing Zsh hooks; review manual integration",
    lines: ["Keep existing Suitup module hooks. To switch to the full entrypoint, replace those hooks manually with:", LOAD],
  };
  return null;
}

export function dispatcherContent(template) {
  return [
    DISPATCHER_HEADER.trimEnd(),
    '(( $+_suitup_startup_loaded )) && return 0',
    'typeset -g _suitup_startup_loaded=1',
    'zmodload zsh/parameter',
    'typeset -A _suitup_startup_aliases=( "${(@kv)aliases}" )',
    '',
    template.trimEnd(),
    '',
    '# The historical shipped alias re-sourced ~/.zshrc. Restart the shell instead.',
    'if [[ $aliases[reload-zsh] == "source ~/.zshrc" ]]; then',
    "  alias reload-zsh='if [[ -o login ]]; then exec zsh -il; else exec zsh -i; fi'",
    'fi',
    '# Keep aliases set by the personal .zshrc before Suitup was loaded.',
    'for _suitup_alias_name _suitup_alias_value in "${(@kv)_suitup_startup_aliases}"; do',
    '  aliases[$_suitup_alias_name]=$_suitup_alias_value',
    'done',
    'unset _suitup_startup_aliases _suitup_alias_name _suitup_alias_value',
    '',
  ].join("\n");
}

export function dispatcherState(home, expected) {
  const target = join(home, DISPATCHER);
  const info = lstatSync(target, { throwIfNoEntry: false });
  if (!info) return "missing";
  if (!info.isFile() || info.nlink !== 1) return "conflict";
  const body = readFileSync(target, "utf8");
  if (body === expected) return "current";
  return body.startsWith(DISPATCHER_HEADER) && isSuitupManagedZshrc(body.slice(body.indexOf("# ==="))) ?
    "outdated" : "conflict";
}

export function writeDispatcher(home, expected) {
  const target = join(home, DISPATCHER);
  const parent = dirname(target);
  let existing = parent;
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
  const relativeParent = relative(realpathSync(home), realpathSync(existing));
  if (relativeParent === ".." || relativeParent.startsWith(`..${sep}`)) {
    throw new Error(`Zsh dispatcher resolves outside the home directory: ${target}`);
  }
  const state = dispatcherState(home, expected);
  if (state === "conflict") throw new Error(`Zsh dispatcher exists and was left untouched: ${target}`);
  if (state === "current") return { target, changed: false };
  mkdirSync(parent, { recursive: true });
  const flag = state === "missing"
    ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
    : constants.O_WRONLY | constants.O_TRUNC;
  const fd = openSync(target, flag | constants.O_NOFOLLOW);
  try {
    writeFileSync(fd, expected);
  } finally {
    closeSync(fd);
  }
  return { target, changed: true };
}

export function appendStartup(home) {
  const path = join(home, ".zshrc");
  const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw new Error("~/.zshrc changed after Review; no load block was added");
    const bytes = readFileSync(fd);
    const body = bytes.toString("utf8");
    if (existingHook(body)) return false;
    if (inspectStartup(home, {}) !== "append") throw new Error("~/.zshrc changed after Review; no load block was added");
    // A blank line also separates the block from a trailing shell continuation.
    const separator = body.endsWith("\n") || bytes.length === 0 ? "\n" : "\n\n";
    writeFileSync(fd, `${separator}${BLOCK}`);
    return true;
  } finally {
    closeSync(fd);
  }
}
