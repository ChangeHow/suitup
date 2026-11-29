import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

const STATE_VERSION = 1;

function stateRoot({ home, env = {} }) {
  const base = env.XDG_STATE_HOME || join(home, ".local", "state");
  return join(base, "suitup");
}

/** Absolute path of the persisted setup choices. */
export function statePath(context) {
  return join(stateRoot(context), "state.json");
}

/** Absolute path of the directory holding explicit rebuild backups. */
export function backupRoot(context) {
  return join(stateRoot(context), "backups");
}

function normalizeState(value) {
  if (!value || typeof value !== "object") return null;
  if (!Array.isArray(value.selectedIds)) return null;
  if (!value.selectedIds.every((id) => typeof id === "string")) return null;
  return { selectedIds: [...value.selectedIds] };
}

/**
 * Read the last accepted explicit selection.
 *
 * A missing or malformed file is treated as "no previous choices"; it never
 * falls back to defaults. The returned array preserves order and duplicates.
 */
export async function readState(context) {
  try {
    const raw = await readFile(statePath(context), "utf8");
    return normalizeState(JSON.parse(raw));
  } catch (error) {
    if (error && (error.code === "ENOENT" || error instanceof SyntaxError)) return null;
    throw error;
  }
}

/**
 * Persist the accepted explicit selection atomically.
 *
 * Writes a sibling temporary file, fsyncs it, then renames it into place. The
 * previous file is left untouched if any step fails. An empty selection is a
 * valid choice and is written exactly as an empty array.
 */
export async function writeState(selectedIds, context) {
  if (!Array.isArray(selectedIds) || !selectedIds.every((id) => typeof id === "string")) {
    throw new TypeError("selectedIds must be an array of strings");
  }

  const path = statePath(context);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });

  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  const body = `${JSON.stringify(
    { version: STATE_VERSION, selectedIds: [...selectedIds] },
    null,
    2
  )}\n`;

  let handle;
  try {
    handle = await open(temporary, "w", 0o600);
    await handle.writeFile(body, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, path);
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }

  return { path, selectedIds: [...selectedIds] };
}
