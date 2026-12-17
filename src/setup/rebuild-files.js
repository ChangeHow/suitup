import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { backupRoot } from "./state.js";
import { isPathOwnedZshConfig, isSuitupManagedZshrc, isSuitupOwnedFile } from "../utils/config-diff.js";
import { setStartupImmutable, setStartupMode, startupImmutable, ZSH_STARTUP_FILES } from "../utils/zsh-startup-lock.js";

const LOCAL_CONFIG = join(".config", "zsh", "local");

function isInside(parent, target) {
  return target === parent || target.startsWith(`${parent}${sep}`);
}

function insideHome(home, target) {
  return isInside(resolve(home), resolve(target));
}

function isLocalConfig(home, target) {
  return isInside(resolve(home, LOCAL_CONFIG), resolve(target));
}

function isKnownManagedPath(home, target) {
  const relativeTarget = relative(resolve(home), resolve(target));
  if (ZSH_STARTUP_FILES.includes(relativeTarget)) return true;
  if (relativeTarget === ".config/zsh/AGENTS.md") return true;
  if (!relativeTarget.endsWith(".zsh")) return false;
  return (
    relativeTarget.startsWith(`${join(".config", "zsh", "core")}${sep}`) ||
    relativeTarget.startsWith(`${join(".config", "zsh", "shared")}${sep}`)
  );
}

async function hasOwnershipEvidence(target, home) {
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid()) return false;
    const localPath = relative(home, target);
    if (await realpath(target) !== join(await realpath(home), localPath)) return false;
    const content = await readFile(target, "utf8");
    if (localPath === ".zshrc") return isSuitupManagedZshrc(content);
    if (localPath === ".config/zsh/shared/startup.zsh") return content.startsWith("# Suitup Zsh dispatcher (managed)\n");
    return isPathOwnedZshConfig(localPath) || isSuitupOwnedFile(content);
  } catch {
    return false;
  }
}

/**
 * Reduce a managed-file report to files Suitup may rebuild.
 *
 * A target must be a regular file inside the home directory, carry Suitup
 * ownership evidence, and stay outside the user-owned `local/` directory.
 * Unknown report shapes or targets are ignored rather than guessed.
 */
export async function selectRebuildFiles(files, { home }) {
  if (!Array.isArray(files)) return [];

  const selected = [];
  const seen = new Set();

  for (const file of files) {
    const target = typeof file === "string" ? file : file?.target;
    if (typeof target !== "string" || !isAbsolute(target)) continue;

    const resolved = resolve(target);
    if (!insideHome(home, resolved)) continue;
    if (isLocalConfig(home, resolved)) continue;
    if (!isKnownManagedPath(home, resolved)) continue;
    if (seen.has(resolved)) continue;

    if (!(await hasOwnershipEvidence(resolved, resolve(home)))) continue;

    seen.add(resolved);
    selected.push({
      source: typeof file?.source === "string" ? file.source : null,
      target: resolved,
      mode: file?.mode === "merge" ? "merge" : "replace",
    });
  }

  return selected;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

/** Timestamped backup directory shown in the rebuild review. */
export function createBackupDirectory(context) {
  return join(backupRoot(context), stamp());
}

/**
 * Copy every rebuild target to a timestamped backup and verify the copies.
 *
 * Completes before any target is removed. Throws on the first copy or checksum
 * mismatch, leaving the original targets untouched.
 */
export async function backupRebuild({ files, context, directory = createBackupDirectory(context) }) {
  const home = resolve(context.home);
  await mkdir(directory, { recursive: true, mode: 0o700 });

  const entries = [];
  for (const file of files) {
    const target = resolve(file.target);
    const relativeTarget = relative(home, target);
    if (!relativeTarget || relativeTarget.startsWith("..") || isAbsolute(relativeTarget)) {
      throw new Error(`Refusing to back up a path outside the home directory: ${target}`);
    }

    const destination = join(directory, relativeTarget);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });

    let body = null;
    let mode = null;
    try {
      const info = await stat(target);
      if (!info.isFile()) {
        throw new Error(`Refusing to back up a non-file target: ${target}`);
      }
      body = await readFile(target);
      mode = info.mode & 0o777;
    } catch (error) {
      if (error && error.code === "ENOENT") {
        entries.push({ target, relative: relativeTarget, existed: false, mode: null, sha256: null });
        continue;
      }
      throw error;
    }

    const locked = ZSH_STARTUP_FILES.includes(relativeTarget) && startupImmutable(target);
    // A backup must remain writable even if the original has the immutable flag.
    if (locked) await writeFile(destination, body, { mode, flag: "wx" });
    else await copyFile(target, destination);
    const copy = await readFile(destination);
    const expected = sha256(body);
    if (sha256(copy) !== expected) {
      throw new Error(`Backup verification failed for ${target}`);
    }

    entries.push({ target, relative: relativeTarget, existed: true, mode, sha256: expected, ...(locked && { locked }) });
  }

  await writeFile(
    join(directory, "manifest.json"),
    `${JSON.stringify({ createdAt: new Date().toISOString(), entries }, null, 2)}\n`,
    { mode: 0o600 }
  );

  return { directory, entries };
}

/** Remove rebuild targets after a verified backup. */
export async function removeRebuildTargets(backup) {
  for (const entry of backup.entries) {
    if (entry.locked) setStartupImmutable(entry.target, false);
    await rm(entry.target, { force: true });
  }
}

export function relockRebuiltStartup(backup) {
  for (const { target, relative, mode, locked } of backup.entries) {
    if (!ZSH_STARTUP_FILES.includes(relative) || mode === null || !existsSync(target)) continue;
    if ((mode & 0o222) === 0) {
      const immutable = startupImmutable(target);
      if (immutable) setStartupImmutable(target, false);
      try {
        setStartupMode(target, mode);
      } finally {
        if (immutable) setStartupImmutable(target, true);
      }
    }
    if (locked) setStartupImmutable(target, true);
  }
}

/**
 * Restore a verified backup. Targets that did not exist before the rebuild are
 * removed so a failed rebuild leaves no partial Suitup files behind.
 */
export async function restoreRebuild(backup) {
  for (const entry of backup.entries) {
    if (!entry.existed) {
      await rm(entry.target, { force: true });
      continue;
    }

    const source = join(backup.directory, entry.relative);
    await mkdir(dirname(entry.target), { recursive: true, mode: 0o700 });
    if (ZSH_STARTUP_FILES.includes(entry.relative) && existsSync(entry.target)) {
      if (startupImmutable(entry.target)) setStartupImmutable(entry.target, false);
      if (!((await lstat(entry.target)).mode & 0o200)) setStartupMode(entry.target, 0o600);
    }
    try {
      await copyFile(source, entry.target);
      if (entry.mode !== null) await chmod(entry.target, entry.mode);
    } finally {
      if (entry.locked) setStartupImmutable(entry.target, true);
    }
  }
}
