import {
  GHOSTTY_THEME_PRESET,
  applyGhosttyTheme,
  ghosttyThemeInstruction,
  ghosttyThemePath,
  inspectGhosttyTheme,
  readGhosttyThemePreset,
} from "./ghostty-theme.js";

const INSET = "  ";
const ACCENT = "\u001b[1m\u001b[38;5;153m";
const FAINT = "\u001b[38;5;240m";
const RESET = "\u001b[0m";

function relativePath(context, path) {
  const home = context.home.replace(/[\\/]+$/, "");
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

/** Read the exact colours the shipped preset sets, for the preview only. */
function themePreview(contents) {
  const named = {};
  const palette = [];
  for (const line of String(contents).split("\n")) {
    const swatch = /^\s*palette\s*=\s*\d+\s*=\s*(#[0-9a-fA-F]{6})\s*$/.exec(line);
    if (swatch) {
      palette.push(swatch[1]);
      continue;
    }
    const color = /^\s*([a-z-]+)\s*=\s*(#[0-9a-fA-F]{6})\s*$/.exec(line);
    if (color) named[color[1]] = color[2];
  }
  return {
    background: named.background,
    foreground: named.foreground,
    selectionBackground: named["selection-background"],
    selectionForeground: named["selection-foreground"],
    splitDivider: named["split-divider-color"],
    palette,
  };
}

function colorEnabled(stdout, env) {
  return Boolean(stdout.isTTY) && !env?.NO_COLOR && env?.TERM !== "dumb";
}

/**
 * Print a titled block in the same two-column inset the Ink screens use, so
 * the receipt belongs to the dialog it follows. Without colour support the
 * heading and rule are still readable.
 */
function writeSection(stdout, env, title, body) {
  const color = colorEnabled(stdout, env);
  const rule = "\u2500".repeat(title.length);
  stdout.write(`${INSET}${color ? ACCENT : ""}${title}${color ? RESET : ""}\n`);
  stdout.write(`${INSET}${color ? FAINT : ""}${rule}${color ? RESET : ""}\n`);
  for (const line of String(body).split("\n")) {
    stdout.write(line.length > 0 ? `${INSET}${line}\n` : "\n");
  }
}

/**
 * Apply the standalone Ghostty theme preset.
 *
 * Shows the exact preset name, destination, colours, and file content before
 * writing. Writes only the theme file: the app, behavior config, and saved
 * setup choices are not touched.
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
    writeSection(stdout, context.env, "Ghostty theme", await ghosttyThemeInstruction(context));
    return { status: "unchanged", path: target };
  }

  // What will be written and where stays on screen; the preset itself is long,
  // so the confirmation pages through it while the colours stay visible.
  const confirmed = await confirmAction({
    title: "Ghostty theme",
    description: [
      `Preset: ${GHOSTTY_THEME_PRESET}`,
      `Path: ${relativePath(context, target)}`,
      "",
      "Suitup will write only this theme file. It will not change your Ghostty",
      "behavior config, launch Ghostty, or alter saved setup choices.",
    ].join("\n"),
    preview: themePreview(preset),
    details: ["", "--- themes/suitup ---", ...preset.trimEnd().split("\n"), "----------------------"],
    confirmLabel: "Write theme",
    stdin,
    stdout,
  });

  if (!confirmed) return { status: "cancelled" };

  await applyGhosttyTheme(context);
  // The paged preset has served its purpose; the receipt starts at the top
  // rather than under whatever page was showing.
  if (stdout.isTTY) stdout.write("\u001b[H\u001b[J");
  writeSection(
    stdout,
    context.env,
    "Ghostty theme saved",
    await ghosttyThemeInstruction(context)
  );
  return { status: "applied", path: target };
}
