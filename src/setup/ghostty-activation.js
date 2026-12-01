import { FONT_PACKAGES, fontPackageInstalled } from "../steps/software/fonts.js";
import { inspectGhosttyTheme } from "./ghostty-theme.js";

export const GHOSTTY_THEME_ACTIVATION = "appearance: theme = suitup";

const FONT_IDS = Object.freeze({
  "font-maple-mono-nf-cn": "Maple Mono NF CN",
  "font-monaspace": "Monaspace Neon",
});

/** The font family the config should activate, in priority order. */
export function selectedGhosttyFont(selectedIds = []) {
  const selected = new Set(selectedIds);
  if (selected.has("font-maple-mono-nf-cn")) return FONT_IDS["font-maple-mono-nf-cn"];
  if (selected.has("font-monaspace")) return FONT_IDS["font-monaspace"];
  return null;
}

/**
 * Resolve the appearance activation from the explicit selection.
 *
 * A selected theme is activated only when its file is absent (it will be
 * installed) or Suitup-owned. A user-owned file at the preset path is reused
 * but never activated as `theme = suitup`.
 */
export async function resolveGhosttyActivation(context, selectedIds = []) {
  const selected = new Set(selectedIds);
  const fontFamily = selectedGhosttyFont(selectedIds);
  const themeSelected = selected.has("ghostty-theme");
  let theme = false;

  if (themeSelected) {
    const inspection = await inspectGhosttyTheme(context);
    theme = inspection.configured ? inspection.owned === true : true;
  }

  const fontFamilies = fontFamily ? [fontFamily] : [];
  if (fontFamily && context.platform === "darwin") fontFamilies.push("PingFang SC");
  return { theme, themeSelected, fontFamily, fontFamilies };
}

/** Insert the selected activation lines into the appearance fragment. */
export function withAppearanceActivation(base, { theme, fontFamilies }) {
  if (!theme && !fontFamilies.length) return base;

  const lines = String(base).trimEnd().split("\n");
  const activation = [];
  if (theme) activation.push("theme = suitup");
  for (const family of fontFamilies) activation.push(`font-family = "${family}"`);

  const firstSetting = lines.findIndex((line) => /^[a-z]/.test(line));
  const at = firstSetting === -1 ? lines.length : firstSetting;
  return `${[...lines.slice(0, at), ...activation, ...lines.slice(at)].join("\n")}\n`;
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
  if (activation.fontFamily) {
    const key = Object.keys(FONT_IDS).find((id) => FONT_IDS[id] === activation.fontFamily);
    if (!key || !fontPackageInstalled(context, FONT_PACKAGES[key])) {
      throw new Error(
        `The selected ${activation.fontFamily} font is not installed; Ghostty configuration was not written.`
      );
    }
  }
}
