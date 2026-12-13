import { createHash, randomUUID } from "node:crypto";
import { constants, closeSync, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isSuitupManagedZshrc } from "../../../src/utils/config-diff.js";
import { setStartupImmutable, startupImmutable, ZSH_STARTUP_FILES } from "../../../src/utils/zsh-startup-lock.js";

export const DISPATCHER = ".config/zsh/shared/startup.zsh";
const SOURCE = `\\builtin source "$HOME/${DISPATCHER}"`;
const LOAD = `if [[ -r "$HOME/${DISPATCHER}" ]]; then ${SOURCE}; fi`;
const DISPATCHER_HEADER = "# Suitup Zsh dispatcher (managed)\n";

function fingerprint(info) {
  return [info.dev, info.ino, info.mode, info.nlink, info.uid, info.gid, info.mtimeNs, info.ctimeNs].join(":");
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function ordinaryFile(info) {
  return info?.isFile() && info.nlink === 1n && info.uid === BigInt(process.getuid());
}

function startupSnapshot(path) {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!info) return null;
  if (!ordinaryFile(info)) throw new Error(`${path} is not a singly linked file owned by this user.`);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const key = fingerprint(info);
    if (fingerprint(fstatSync(fd, { bigint: true })) !== key) throw changedStartup(path);
    const bytes = readFileSync(fd);
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!current || fingerprint(current) !== key) throw changedStartup(path);
    return { bytes, fingerprint: `${key}:${sha256(bytes)}`, mode: Number(info.mode & 0o777n) };
  } finally {
    closeSync(fd);
  }
}

function changedStartup(path) {
  return new Error(`${path} changed after Review; rerun setup to review it again.`);
}

export function inspectStartup(home, env, removed = [], template) {
  const path = join(home, ".zshrc");
  if (env.ZDOTDIR && resolve(env.ZDOTDIR) !== resolve(home)) return { kind: "manual" };
  let snapshot = null;
  if (!removed.includes(path)) {
    try {
      snapshot = startupSnapshot(path);
    } catch {
      return { kind: "manual" };
    }
  }
  const fingerprint = snapshot?.fingerprint ?? null;
  if (!snapshot || isSuitupManagedZshrc(snapshot.bytes.toString("utf8"))) {
    return { kind: "standard", fingerprint, current: snapshot?.bytes.equals(Buffer.from(template ?? "")) === true };
  }
  if (startupImmutable(path)) return { kind: "manual" };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return { kind: "replace", fingerprint, backup: join(home, `.zshrc.suitup-backup-${stamp}-${randomUUID().slice(0, 8)}`) };
}

export function startupReview(startup) {
  if (startup.kind === "replace") return {
    summary: "Replace personal Zsh startup after a verified backup",
    lines: [
      "Save a verified copy of your current ~/.zshrc before replacing it with the managed entry point.",
      "To restore, copy that backup over ~/.zshrc.",
    ],
  };
  if (startup.kind === "manual") return {
    summary: "Manual Zsh startup; keep the existing entry point unchanged",
    lines: [
      "Suitup cannot safely replace this startup file. Review the .zshrc your shell uses and back it up before making changes.",
      "If you want that file to load Suitup, add the following before any early return:",
      LOAD,
    ],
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
    '# The dispatcher only runs once. Restart instead of re-sourcing ~/.zshrc.',
    'if [[ $aliases[reload-zsh] == "source ~/.zshrc" || $aliases[reload-zsh] == _suitup_reload_start=* ]]; then',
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

export function dispatcherState(home, expected, removed = []) {
  const target = join(home, DISPATCHER);
  let existing = dirname(target);
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
  const relativeParent = relative(realpathSync(home), realpathSync(existing));
  if (relativeParent === ".." || relativeParent.startsWith(`..${sep}`)) {
    throw new Error(`Zsh dispatcher resolves outside the home directory: ${target}`);
  }
  if (removed.includes(target)) return "missing";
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

function sameStartup(path, expected) {
  const current = startupSnapshot(path);
  if ((current?.fingerprint ?? null) !== expected) throw changedStartup(path);
  return current;
}

function writeExclusive(path, bytes, mode) {
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, bytes);
    fchmodSync(fd, mode);
    fsyncSync(fd);
    const expected = `${fingerprint(fstatSync(fd, { bigint: true }))}:${sha256(bytes)}`;
    if (startupSnapshot(path)?.fingerprint !== expected) throw new Error(`Verification failed for ${path}`);
    return expected;
  } catch (error) {
    const created = fstatSync(fd, { bigint: true });
    const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (current?.dev === created.dev && current.ino === created.ino) rmSync(path, { force: true });
    throw error;
  } finally {
    closeSync(fd);
  }
}

function replaceStartup(staged, path, expected, restorePersonal) {
  sameStartup(path, expected);
  // Atomic replacement already preserves the reviewed mode, including read-only.
  if (!ZSH_STARTUP_FILES.includes(basename(path)) || !startupImmutable(path)) {
    return renameSync(staged, path);
  }
  setStartupImmutable(path, false);
  let replaced = false;
  try {
    // chflags changes ctime. Recheck identity, mode, mtime and content.
    const unlocked = startupSnapshot(path);
    const withoutCtime = (key) => key.split(":").toSpliced(-2, 1).join(":");
    if (!unlocked || withoutCtime(unlocked.fingerprint) !== withoutCtime(expected)) throw changedStartup(path);
    renameSync(staged, path);
    replaced = true;
  } finally {
    if (!replaced || !restorePersonal) setStartupImmutable(path, true);
  }
}

function publishStartup(path, bytes, mode, expected, { verify, restorePersonal } = {}) {
  const staged = `${path}.suitup-${randomUUID()}.tmp`;
  writeExclusive(staged, bytes, mode);
  try {
    verify?.();
    if (expected === null) {
      linkSync(staged, path);
    } else {
      replaceStartup(staged, path, expected, restorePersonal);
    }
  } finally {
    rmSync(staged, { force: true });
  }
}

function checkActivationParent(home, path) {
  let parent = home;
  for (const segment of relative(home, dirname(path)).split(sep)) {
    if (segment === "..") throw new Error(`Zsh configuration is outside the home directory: ${path}`);
    parent = join(parent, segment);
    const info = lstatSync(parent, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error(`Unsafe Zsh configuration directory: ${parent}`);
  }
}

export function zshFileSnapshot(home, path, removed = []) {
  checkActivationParent(home, path);
  return removed.includes(path) ? null : startupSnapshot(path);
}

export function inspectActivationFile(home, path, template, isManaged, removed = []) {
  try {
    const snapshot = zshFileSnapshot(home, path, removed);
    if (!snapshot) return { state: "missing", fingerprint: null };
    const existing = snapshot.bytes.toString("utf8");
    return {
      state: snapshot.bytes.equals(Buffer.from(template)) ? "current" : isManaged(existing) ? "outdated" : "preserved",
      fingerprint: snapshot.fingerprint,
    };
  } catch {
    return { state: "preserved" };
  }
}

export function writeActivationFile(home, path, template, expected) {
  checkActivationParent(home, path);
  const current = sameStartup(path, expected);
  mkdirSync(dirname(path), { recursive: true });
  publishStartup(path, Buffer.from(template), current?.mode ?? (0o644 & ~process.umask()), expected, {
    verify: () => checkActivationParent(home, path),
  });
}

function replacementBackup(home, startup) {
  if (!startup.backup || dirname(startup.backup) !== home ||
      !basename(startup.backup).startsWith(".zshrc.suitup-backup-")) {
    throw new Error("No reviewed sibling backup path for ~/.zshrc.");
  }
  return startup.backup;
}

export function writeStartup(home, startup, template) {
  const path = join(home, ".zshrc");
  const current = sameStartup(path, startup.fingerprint);
  const bytes = Buffer.from(template, "utf8");
  if (startup.kind === "standard") {
    if (current?.bytes.equals(bytes)) return false;
    publishStartup(path, bytes, current?.mode ?? 0o644, startup.fingerprint);
    return true;
  }
  const backup = replacementBackup(home, startup);
  if (!current) throw changedStartup(path);
  const backupFingerprint = writeExclusive(backup, current.bytes, current.mode);
  try {
    publishStartup(path, bytes, current.mode, startup.fingerprint, { verify: () => sameStartup(backup, backupFingerprint) });
  } catch (error) {
    throw new Error(`${error.message} Your verified Zsh startup backup is at ${backup}.`);
  }
  return true;
}

export function restoreStartup(home, startup, template) {
  if (startup?.kind !== "replace") return;
  const backup = replacementBackup(home, startup);
  const path = join(home, ".zshrc");
  const current = startupSnapshot(path);
  if (current?.fingerprint === startup.fingerprint) return;
  const prior = startupSnapshot(backup);
  if (!prior) return;
  const reviewed = startup.fingerprint.split(":");
  if (sha256(prior.bytes) !== reviewed.at(-1) || prior.mode !== Number(BigInt(reviewed[2]) & 0o777n) ||
      current?.bytes.toString("utf8") !== template) {
    throw new Error(`Cannot safely restore ~/.zshrc; the startup file or backup changed. Backup: ${backup}`);
  }
  publishStartup(path, prior.bytes, prior.mode, current.fingerprint, { restorePersonal: true });
}
