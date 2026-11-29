import { renderToString, Text } from "ink";
import { createElement } from "react";
import { BRAND_IMAGE_ROWS, BRAND_WIDTH, brandArtLines, brandImage, supportsBrandImage } from "./brand-art.js";

const GAP = 3;
const DIVIDER_MAX = 32;
const MIN_SUMMARY_WIDTH = "Tasks: 0 succeeded, 0 skipped, 0 failed.".length;

export function printCompletion(stdout, env, notes, { failed = false } = {}) {
  const imageTerminal = supportsBrandImage(env);
  const trueColor = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit" || imageTerminal;
  const color = stdout.isTTY && !env.NO_COLOR && env.TERM !== "dumb" && trueColor;
  const columns = stdout.isTTY ? stdout.columns : undefined;
  const title = failed ? "Suitup: setup finished with failures." : color
    ? "\u001b[1m\u001b[38;5;153mSuitup: setup complete.\u001b[0m"
    : "Suitup: setup complete.";
  const sidebarWidth = columns - BRAND_WIDTH - GAP - 1;
  const sideBySide = sidebarWidth >= MIN_SUMMARY_WIDTH;
  const stackedWidth = columns > 0 ? Math.max(1, columns - 1) : DIVIDER_MAX;
  const dividerWidth = Math.max(
    1,
    Math.min(DIVIDER_MAX, sideBySide ? sidebarWidth : stackedWidth)
  );
  const divider = "\u2500".repeat(dividerWidth);
  const text = [title, divider, ...notes].join("\n");
  const summary = columns > 1
    ? renderToString(createElement(Text, { wrap: "wrap" }, text), {
        columns: sideBySide ? sidebarWidth : columns - 1,
      })
    : text;

  // Very small viewports can still show the complete summary without wrapping the art.
  if (columns > 0 && columns <= BRAND_WIDTH) {
    stdout.write(`${summary}\n`);
    return;
  }

  const image = color && stdout.rows > BRAND_IMAGE_ROWS && imageTerminal;
  if (image) {
    // Pre-scroll before placing the image so it also fits when the shell's
    // prompt was already at the bottom of the primary screen.
    const advance = BRAND_IMAGE_ROWS - 1;
    stdout.write(`${"\n".repeat(advance)}\u001b[${advance}A\r${brandImage()}`);
  }
  const art = image ? Array(BRAND_IMAGE_ROWS).fill("") : brandArtLines(color);

  if (!sideBySide) {
    stdout.write(`${art.join("\n")}\n\n${summary}\n`);
    return;
  }

  const lines = summary.split("\n");
  const output = [];
  for (let index = 0; index < Math.max(art.length, lines.length); index += 1) {
    const line = lines[index];
    const drawing = art[index] ?? "";
    const gap = drawing ? GAP : BRAND_WIDTH + GAP;
    output.push(line ? `${drawing}${" ".repeat(gap)}${line}` : drawing);
  }
  stdout.write(`${output.join("\n")}\n`);
}
