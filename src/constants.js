import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Absolute path to the setup/ directory in the suitup project. */
export const SETUP_DIR = join(__dirname, "..", "setup");

/** Absolute path to the setup catalog. */
export const CATALOG_PATH = join(SETUP_DIR, "catalog.yaml");

/** Absolute path to the dotfiles shipped by suitup. */
export const DOTFILES_DIR = join(SETUP_DIR, "dotfiles");

/** Absolute path to the zsh dotfiles. */
export const ZSH_DOTFILES_DIR = join(DOTFILES_DIR, "zsh");

/** Absolute path to the Ghostty dotfiles. */
export const GHOSTTY_DOTFILES_DIR = join(DOTFILES_DIR, "ghostty");
