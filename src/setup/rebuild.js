import { deepFreeze } from "./immutable.js";

/**
 * Describe a Clean & Install backup/rebuild without touching the filesystem.
 *
 * This is deliberately separate from createPlan(): the rebuild list is not an
 * installation choice and is only shown after managed files have been detected.
 * The caller supplies explicit files and the timestamped backup directory.
 *
 * @param {{
 *   files: Array<{ source: string, target: string, mode?: "replace" | "merge" }>,
 *   backupDirectory: string,
 * }} options
 */
export function createRebuildPlan({ files, backupDirectory } = {}) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new TypeError("Clean & Install rebuild requires explicit files");
  }
  if (!backupDirectory) {
    throw new TypeError("Clean & Install rebuild requires a backup directory");
  }

  const rebuildFiles = files.map((file) => ({
    source: file.source,
    target: file.target,
    mode: file.mode ?? "replace",
  }));
  const targets = rebuildFiles.map((file) => file.target);

  return deepFreeze({
    kind: "clean-install",
    backup: {
      directory: backupDirectory,
      files: [...targets],
    },
    rebuild: rebuildFiles,
    restore: {
      directory: backupDirectory,
      files: [...targets],
    },
  });
}
