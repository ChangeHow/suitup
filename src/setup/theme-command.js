import {
  GHOSTTY_THEME_PRESET,
  applyGhosttyTheme,
  ghosttyThemeInstruction,
  ghosttyThemePath,
  inspectGhosttyTheme,
  readGhosttyThemePreset,
} from "./ghostty-theme.js";

function relativePath(context, path) {
  const home = context.home.replace(/[\\/]+$/, "");
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

/**
 * Apply the standalone Ghostty theme preset.
 *
 * Shows the exact preset name, destination, and file content before writing.
 * Writes only the theme file: the app, behavior config, and saved setup choices
 * are not touched.
 */
export async function runGhosttyTheme({ context, confirmAction, stdin, stdout }) {
  const inspection = await inspectGhosttyTheme(context);
  const target = ghosttyThemePath(context);

  if (inspection.configured && !inspection.owned) {
    throw new Error(
      `Refusing to overwrite an existing Ghostty theme that Suitup does not own: ${relativePath(
        context,
        target
      )}`
    );
  }

  const preset = await readGhosttyThemePreset();
  if (inspection.configured && inspection.owned) {
    stdout.write(`${await ghosttyThemeInstruction(context)}\n`);
    return { status: "unchanged", path: target };
  }

  // What will be written and where stays on screen; the preset itself is long,
  // so the confirmation pages through it.
  const confirmed = await confirmAction({
    title: "Ghostty theme",
    description: [
      `Preset: ${GHOSTTY_THEME_PRESET}`,
      `Path: ${relativePath(context, target)}`,
      "",
      "Suitup will write only this theme file. It will not change your Ghostty",
      "behavior config, launch Ghostty, or alter saved setup choices.",
    ].join("\n"),
    details: ["", "--- themes/suitup ---", ...preset.trimEnd().split("\n"), "----------------------"],
    confirmLabel: "Write theme",
    stdin,
    stdout,
  });

  if (!confirmed) return { status: "cancelled" };

  await applyGhosttyTheme(context);
  stdout.write(`Ghostty theme written: ${relativePath(context, target)}\n`);
  stdout.write(`${await ghosttyThemeInstruction(context)}\n`);
  return { status: "applied", path: target };
}
