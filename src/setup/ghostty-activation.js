import { FONT_PACKAGES, fontPackageInstalled } from "../steps/software/fonts.js";
import { inspectGhosttyTheme } from "./ghostty-theme.js";

export const GHOSTTY_THEME_ACTIVATION = "appearance: theme = suitup";

/**
 * Resolve the appearance activation from the explicit selection.
 *
 * A selected theme is activated only when its file is absent (it will be
 * installed) or Suitup-owned. A user-owned file at the preset path is reused
 * but never activated as `theme = suitup`.
 */
export async function resolveGhosttyActivation(context, selectedIds = []) {
  const themeSelected = selectedIds.includes("ghostty-theme");
  let theme = false;

  if (themeSelected) {
    const inspection = await inspectGhosttyTheme(context);
    theme = inspection.configured ? inspection.owned === true : true;
  }

  return { theme, themeSelected };
}

/** Insert the optional theme before the appearance settings. */
export function withAppearanceActivation(base, { theme }) {
  if (!theme) return base;

  const lines = String(base).trimEnd().split("\n");
  const firstSetting = lines.findIndex((line) => /^[a-z]/.test(line));
  const at = firstSetting === -1 ? lines.length : firstSetting;
  lines.splice(at, 0, "theme = suitup");
  return `${lines.join("\n")}\n`;
}

/**
 * Refuse to write an activation line whose selected dependency is not ready.
 * The plan orders the config after those rows; this is the final safety check.
 */
export async function verifyGhosttyActivation(context, activation) {
  if (activation.theme) {
    const inspection = await inspectGhosttyTheme(context);
    if (!inspection.configured || inspection.owned !== true) {
      throw new Error("The selected Ghostty theme is not available; Ghostty configuration was not written.");
    }
  }
  for (const id of ["font-monaspace-argon", "font-maple-mono-nf-cn"]) {
    const font = FONT_PACKAGES[id];
    if (!fontPackageInstalled(context, font)) {
      throw new Error(
        `The selected ${font.label} font is not installed; Ghostty configuration was not written.`
      );
    }
  }
}
