import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, readFile, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

const VIMRC = "~/.vimrc";
const PRESET = "~/.config/zsh/local/config.vim";
const VIMRC_SOURCE = new URL("./vimrc", import.meta.url);
const PRESET_SOURCE = new URL("../zsh/local/config.vim", import.meta.url);

function homePath(home, file) {
  return file.startsWith("~/") ? join(home, file.slice(2)) : file;
}

async function isOccupied(path) {
  try {
    // An occupied pathname, including a dangling symlink, stays untouched.
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    return false;
  }
}

async function existingStartup({ home, env }) {
  const xdg = env.XDG_CONFIG_HOME;
  const configDir = xdg && isAbsolute(xdg) ? xdg : "~/.config";
  const files = [
    VIMRC, "~/_vimrc", "~/.vim/vimrc", join(configDir, "vim", "vimrc"),
    "~/.exrc", "~/.vim/exrc", join(configDir, "vim", "exrc"),
  ];
  for (const file of files) {
    if (await isOccupied(homePath(home, file))) return file;
  }
  if (env.VIMINIT) return "$VIMINIT";
  if (env.EXINIT) return "$EXINIT";
  return null;
}

async function createFile(file, source, { home, log }) {
  const path = homePath(home, file);
  await mkdir(dirname(path), { recursive: true });
  const staged = `${path}.suitup-${randomUUID()}.tmp`;
  await copyFile(source, staged, constants.COPYFILE_EXCL);
  try {
    // Publish the complete file without replacing anything created since Review.
    await link(staged, path);
    log("stdout", `Created ${file}`);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    log("stdout", `Kept existing ${file}`);
  } finally {
    await unlink(staged);
  }
}

export const vimAdapters = {
  "vim-preset": {
    async inspect(entry, { home }) {
      if (await isOccupied(homePath(home, PRESET))) {
        return {
          configured: true,
          details: [{ title: "Vim settings", lines: [`Keep existing ${PRESET}`], targets: [PRESET] }],
        };
      }
      const config = await readFile(PRESET_SOURCE, "utf8");
      const lines = config.split("\n").filter((line) => line && !line.startsWith('"'));
      return { details: [{ title: `Create ${PRESET}`, lines, targets: [PRESET] }] };
    },
    async apply(row, context) {
      await createFile(PRESET, PRESET_SOURCE, context);
    },
  },
  "vim-config": {
    async inspect(entry, context) {
      const startup = await existingStartup(context);
      if (startup) {
        return {
          configured: true,
          targets: [],
          details: [{
            title: "Vim startup",
            lines: [`Keep existing ${startup}`, `To load the preset if needed: source ${PRESET}`],
          }],
        };
      }
      return {
        details: [{ title: `Create ${VIMRC}`, lines: [`Loads ${PRESET}`], targets: [VIMRC] }],
      };
    },
    async apply(row, context) {
      const startup = await existingStartup(context);
      if (startup) context.log("stdout", `Kept existing ${startup}`);
      else await createFile(VIMRC, VIMRC_SOURCE, context);
    },
  },
};
