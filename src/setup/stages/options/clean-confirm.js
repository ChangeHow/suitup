import { managedFiles } from "./selection.js";
import { wrapLine } from "../../shared/text.js";

function fileLines(files, width) {
  const groups = new Map();
  for (const file of files) {
    const index = file.lastIndexOf("/");
    const directory = index === -1 ? "" : file.slice(0, index);
    const name = index === -1 ? file : file.slice(index + 1);
    if (!groups.has(directory)) groups.set(directory, []);
    groups.get(directory).push(name);
  }

  const lines = [];
  for (const [directory, names] of groups) {
    const full = directory ? `${directory}/${names[0]}` : names[0];
    if (names.length === 1 && full.length <= width) {
      lines.push(full);
      continue;
    }
    if (directory) lines.push(`${directory}/`);
    lines.push(...wrapLine(names.join("  "), width - 2).map((line) => `  ${line}`));
  }
  return lines;
}

/**
 * What the Clean & Install confirmation says. The description is what the
 * action does and stays on screen; the targets and backup locations can be
 * long, so the dialog pages through them.
 */
export function cleanConfirmation(hasManagedFiles, { dryRun = false } = {}) {
  const files = managedFiles(hasManagedFiles);
  const directory =
    hasManagedFiles && typeof hasManagedFiles === "object" && !Array.isArray(hasManagedFiles)
      ? hasManagedFiles.backupDirectory ?? hasManagedFiles.restore?.directory ?? null
      : null;
  const targets =
    files.length > 0 ? fileLines(files, 72) : ["All recognized Suitup-managed configuration files"];
  const locations = directory
    ? [`Backup: ${directory}`, `Restore: ${directory}`]
    : ["Backup and restore: a timestamped directory under Suitup state"];

  return {
    description: dryRun ? [
      "Preview the same backup and rebuild plan as a real run.",
      "Suitup will not create a backup or remove any files.",
    ] : [
      "These files will be backed up and removed; selected items are rebuilt.",
      "The backup is restored if the rebuild or install fails.",
      "This cannot be undone without that backup.",
    ],
    details: [...targets, ...locations],
  };
}
