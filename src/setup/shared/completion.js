import { renderToString, Text } from "ink";
import { createElement } from "react";
import { BRAND_IMAGE_ROWS, BRAND_WIDTH, brandArtLines, brandImage, supportsBrandImage } from "./brand-art.js";
import { theme } from "./theme.js";

const GAP = 3;
const MIN_SUMMARY_WIDTH = "Tasks: 0 succeeded, 0 skipped, 0 failed.".length;
const REPORT_PALETTE_256 = { green: 114, red: 210, yellow: 222, muted: 244, focusMuted: 250 };
const TITLES = {
  applied: { text: "Suitup: setup complete.", tone: "green" },
  failed: { text: "Suitup: setup finished with failures.", tone: "red" },
  cancelled: { text: "Suitup: interrupted. Remaining tasks were not run.", tone: "yellow" },
};

function paint(text, tone, color, bold = false) {
  if (!color || !tone) return text;
  const foreground = color === "rgb"
    ? `2;${theme[tone].slice(1).match(/../g).map((part) => Number.parseInt(part, 16)).join(";")}`
    : `5;${REPORT_PALETTE_256[tone]}`;
  return `${bold ? "\u001b[1m" : ""}\u001b[38;${foreground}m${text}\u001b[39m${bold ? "\u001b[22m" : ""}`;
}

function formatLine({ parts, indent = 0, hanging = 0 }, width, color) {
  const text = parts.map(({ text, tone, bold, keepTogether }) =>
    paint(width && keepTogether ? text.replaceAll(" ", "\u00a0") : text, tone, color, bold)
  ).join("");
  if (!width) return [" ".repeat(indent) + text];
  const offset = Math.min(Math.max(indent, hanging), Math.max(0, width - 2));
  const wrapped = renderToString(createElement(Text, { wrap: "wrap" }, text), { columns: width - offset });
  return wrapped.split("\n").map((line, index) => {
    const padding = Math.min(index === 0 ? indent : Math.max(indent, hanging), offset);
    // Ink's wrapper preserves spaces at the wrap point, even beside SGR codes.
    const clean = line
      .replaceAll("\u00a0", " ")
      .replace(/^((?:\u001b\[[0-9;]*m)*)[ \t]+/, "$1")
      .replace(/[ \t]+(?=(?:\u001b\[[0-9;]*m)*$)/, "");
    return clean ? " ".repeat(padding) + clean : "";
  });
}

export function printCompletion(stdout, env, sections, { status = "applied" } = {}) {
  const imageTerminal = supportsBrandImage(env);
  const trueColor = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit" || imageTerminal;
  const colorAllowed = stdout.isTTY && !env.NO_COLOR && env.TERM !== "dumb";
  const artColor = colorAllowed && trueColor;
  const paletteTerminal = env.TERM_PROGRAM === "Apple_Terminal" || env.TERM?.includes("-256color");
  const color = artColor ? "rgb" : colorAllowed && paletteTerminal ? "256" : null;
  const columns = stdout.isTTY ? stdout.columns : undefined;
  const showArt = status !== "cancelled" && !(columns > 0 && columns <= BRAND_WIDTH);
  const sidebarWidth = columns - BRAND_WIDTH - GAP - 1;
  const sideBySide = showArt && sidebarWidth >= MIN_SUMMARY_WIDTH;
  const width = sideBySide ? sidebarWidth : columns > 1 ? columns - 1 : undefined;
  const title = { parts: [{ ...TITLES[status], bold: true }] };
  const lines = formatLine(title, width, color);
  sections.filter((section) => section.length > 0).forEach((section, index) => {
    if (index > 0) lines.push("");
    for (const row of section) lines.push(...formatLine(row, width, color));
  });
  const summary = lines.join("\n");
  const divider = "\u2500".repeat(columns > 1 ? columns - 1 : columns === 1 ? 1 : 40);
  stdout.write(`\n${paint(divider, "muted", color)}\n`);

  // Very small viewports can still show the complete summary without wrapping the art.
  if (!showArt) {
    stdout.write(`${summary}\n`);
    return;
  }

  const image = artColor && stdout.rows > BRAND_IMAGE_ROWS && imageTerminal;
  if (image) {
    // Pre-scroll before placing the image so it also fits when the shell's
    // prompt was already at the bottom of the primary screen.
    const advance = BRAND_IMAGE_ROWS - 1;
    stdout.write(`${"\n".repeat(advance)}\u001b[${advance}A\r${brandImage()}`);
  }
  const art = image ? Array(BRAND_IMAGE_ROWS).fill("") : brandArtLines(artColor);

  if (!sideBySide) {
    stdout.write(`${art.join("\n")}\n\n${summary}\n`);
    return;
  }

  const output = [];
  for (let index = 0; index < Math.max(art.length, lines.length); index += 1) {
    const line = lines[index];
    const drawing = art[index] ?? "";
    const gap = drawing ? GAP : BRAND_WIDTH + GAP;
    output.push(line ? `${drawing}${" ".repeat(gap)}${line}` : drawing);
  }
  stdout.write(`${output.join("\n")}\n`);
}
