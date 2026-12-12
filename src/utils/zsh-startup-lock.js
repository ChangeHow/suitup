import childProcess from "node:child_process";
import fs from "node:fs";
import { basename, join } from "node:path";
import { isSuitupManagedZshrc, isSuitupOwnedFile } from "./config-diff.js";

export const ZSH_STARTUP_FILES = [".zshrc", ".zprofile", ".zshenv"];

export function startupImmutable(path, platform = process.platform) {
  if (platform !== "darwin" || process.platform !== "darwin") return null;
  // Node's Stats object does not expose the BSD st_flags field.
  const { status, stdout } = childProcess.spawnSync("/usr/bin/stat", ["-f", "%f", path], { encoding: "utf8" });
  if (status !== 0 || !/^\d+$/.test(stdout.trim())) return null;
  return (Number(stdout) & 0x2) !== 0; // UF_IMMUTABLE
}

export function startupProtection(path, platform) {
  const info = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1 || info.uid !== process.getuid()) return null;
  if (startupImmutable(path, platform)) return "uchg";
  return (info.mode & 0o222) === 0 ? "read-only" : null;
}

export function startupProtectionGuide({ home, platform }, targets) {
  const groups = { uchg: [], "read-only": [], skipped: [] };
  for (const name of ZSH_STARTUP_FILES) {
    if (!targets.includes(`~/${name}`)) continue;
    try {
      const method = startupProtection(join(home, name), platform);
      groups[method ?? "skipped"].push(`~/${name}`);
    } catch {
      groups.skipped.push(`~/${name}`);
    }
  }
  return [
    groups.uchg.length && `Locked. To unlock: \`chflags nouchg ${groups.uchg.join(" ")}\`.`,
    groups["read-only"].length && `Read-only. To allow edits: \`chmod u+w ${groups["read-only"].join(" ")}\`.`,
    groups.skipped.length && `Could not confirm protection: ${groups.skipped.join(" ")}.`,
  ].filter(Boolean);
}

function managedStartup(path) {
  const name = basename(path);
  const info = fs.lstatSync(path);
  const managed = name === ".zshrc" ? isSuitupManagedZshrc : isSuitupOwnedFile;
  if (!ZSH_STARTUP_FILES.includes(name) || !info.isFile() || info.nlink !== 1 ||
      info.uid !== process.getuid() || !managed(fs.readFileSync(path, "utf8"))) {
    throw new Error(`Cannot change protection on an unmanaged Zsh startup file: ${path}`);
  }
  return info;
}

// Existing immutable flags must be restored, even when the option is unchecked.
export function setStartupImmutable(path, locked) {
  managedStartup(path);
  childProcess.execFileSync("/usr/bin/chflags", ["-h", locked ? "uchg" : "nouchg", path], { stdio: "pipe" });
}

export function setStartupMode(path, mode) {
  const info = managedStartup(path);
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const current = fs.fstatSync(fd);
    if (current.dev !== info.dev || current.ino !== info.ino || current.nlink !== 1) {
      throw new Error(`Zsh startup file changed: ${path}`);
    }
    fs.fchmodSync(fd, mode);
  } finally {
    fs.closeSync(fd);
  }
}

export function protectStartup(path, platform) {
  // Only try uchg when we can also detect it on subsequent updates.
  if (startupImmutable(path, platform) === false) {
    try {
      setStartupImmutable(path, true);
      if (startupImmutable(path, platform)) return "uchg";
    } catch {
      // A mounted home may support POSIX permissions but not BSD flags.
    }
  }
  setStartupMode(path, fs.lstatSync(path).mode & 0o555);
  return startupProtection(path, platform);
}
