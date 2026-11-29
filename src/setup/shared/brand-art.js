import { readFileSync } from "node:fs";
import cells from "../../../setup/assets/brand-art-cells.json" with { type: "json" };

export const BRAND_WIDTH = cells[0].length;
// Reserve a few extra rows for wider fonts; the protocol derives height from width.
export const BRAND_IMAGE_ROWS = 22;

function rgb(hex) {
  return hex.match(/../g).map((value) => Number.parseInt(value, 16)).join(";");
}

function monochrome(hex) {
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  if (green > 220) return "#";
  if (green > 160) return "*";
  if (red > 180) return "|";
  if (green > 110) return "+";
  if (green > 65) return ":";
  return ".";
}

export function brandArtLines(color = false) {
  return cells.map((row) => {
    if (!color) {
      return row.map(monochrome).join("");
    }

    let line = "";
    let background = "";
    for (const cell of row) {
      if (cell !== background) {
        line += `\u001b[48;2;${rgb(cell)}m`;
        background = cell;
      }
      line += " ";
    }
    return `${line}\u001b[0m`;
  });
}

export function supportsBrandImage(env) {
  if (env.CI || env.TMUX || env.STY || env.ZELLIJ || env.SSH_CONNECTION) return false;
  return (env.TERM_PROGRAM === "ghostty" && env.TERM === "xterm-ghostty") ||
    (Boolean(env.KITTY_WINDOW_ID) && env.TERM === "xterm-kitty");
}

export function brandImage() {
  const png = readFileSync(new URL("../../../setup/assets/brand-art.png", import.meta.url));
  const data = png.toString("base64");
  const chunkSize = 4096;
  let sequence = "";
  for (let start = 0; start < data.length; start += chunkSize) {
    const more = Number(start + chunkSize < data.length);
    const placement = start === 0
      ? `a=T,f=100,q=2,C=1,c=${BRAND_WIDTH},`
      : "";
    sequence += `\u001b_G${placement}m=${more};${data.slice(start, start + chunkSize)}\u001b\\`;
  }
  return sequence;
}
