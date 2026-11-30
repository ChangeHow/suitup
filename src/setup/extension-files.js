import { link, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function info(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function destination(home, target, createParents = false) {
  // Targets were constructed from validated path segments under the extension
  // root. Never follow a preexisting symlink beneath the resolved home.
  const parts = target.slice(2).split("/");
  const name = parts.pop();
  let directory = home;
  for (const part of parts) {
    directory = join(directory, part);
    let entry = await info(directory);
    if (!entry && createParents) {
      await mkdir(directory, { mode: 0o700 }).catch((error) => {
        if (error.code !== "EEXIST") throw error;
      });
      entry = await info(directory);
    }
    if (!entry && !createParents) return null;
    if (!entry?.isDirectory()) {
      throw new Error(`Extension files require real parent directories: ${target}`);
    }
  }
  return { directory, path: join(directory, name) };
}

async function createFile(home, { target, content }) {
  const { directory, path } = await destination(home, target, true);
  if (await info(path)) return false;

  // Publish a complete file atomically. A concurrent writer may claim the
  // destination first; link never replaces their file, directory or symlink.
  const temporary = await mkdtemp(join(directory, ".suitup-tmp-"));
  const staged = join(temporary, "file");
  try {
    await writeFile(staged, content, { mode: 0o600, flag: "wx" });
    await link(staged, path);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return false;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export const extensionFilesAdapter = {
  async inspect(entry, { home }) {
    const root = await realpath(home);
    const existingTargets = [];
    for (const { target } of entry.resources) {
      const file = await destination(root, target);
      if (file && await info(file.path)) existingTargets.push(target);
    }
    return { configured: existingTargets.length === entry.resources.length, existingTargets };
  },

  async apply(row, { home, signal, log }) {
    const root = await realpath(home);
    for (const file of row.extension.files) {
      signal?.throwIfAborted();
      if (file.operation !== "create") continue;
      const created = await createFile(root, file);
      log("stdout", `${created ? "Created" : "Kept existing"} ${file.target}`);
    }
  },
};
