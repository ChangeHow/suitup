import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, test } from "vitest";
import cells from "../setup/assets/brand-art-cells.json" with { type: "json" };
import { brandArtLines } from "../src/setup/shared/brand-art.js";
import { printCompletion } from "../src/setup/shared/completion.js";

function parseColorCells(line) {
  let background;
  return Array.from(line.matchAll(/\x1b\[48;2;(\d+);(\d+);(\d+)m|\x1b\[0m|( )/gu))
    .flatMap((match) => {
      if (match[1]) {
        background = match.slice(1, 4).map((value) => Number(value).toString(16).padStart(2, "0")).join("");
      }
      return match[4] === " " ? [background] : [];
    });
}

const tasks = "Tasks: 1 succeeded, 0 skipped, 0 failed.";
const manual = "Manual install required: Example Tool. Suitup did not install these.";
const accounts = "Accounts & access: Git identity needs attention; Shuttle permissions manual follow-up.";
const diagnostic = `Clean & Install backup: /tmp/${"目录".repeat(17)}/suitup-backups.`;
const longUrl = `https://example.invalid/${"long-segment/".repeat(8)}manual`;
const recipe = 'Font preset: Example Font. Add font-family = "Example Font" to the Ghostty config.';
const fontCommand = 'font-family = "Example Font"';

function completion(columns, rows, env, isTTY = true, status = "applied") {
  let text = "";
  const line = (text, tone, hanging) => ({ parts: [{ text, tone }], hanging });
  printCompletion({ columns, rows, isTTY, write: (chunk) => { text += chunk; } }, env, [
    [line(status === "failed" ? "Tasks: 1 succeeded, 1 skipped, 1 failed." : tasks, "green")],
    [line(manual, "yellow", 2), line(accounts, "yellow", 2)],
    [{
      parts: [
        { text: "Font preset: Example Font. Add ", tone: "focusMuted" },
        { text: fontCommand, tone: "focusMuted", keepTogether: true },
        { text: " to the Ghostty config.", tone: "focusMuted" },
      ],
      hanging: 2,
    }, line(diagnostic, "focusMuted", 2), line(`Manual: ${longUrl}`, "focusMuted", 2)],
  ], { status });
  return text;
}

describe("Suitup brand art", () => {
  test("renders every source-derived ANSI cell as a seamless background fill", () => {
    const lines = brandArtLines(true);
    expect(lines.map(parseColorCells)).toEqual(cells);
    expect(lines.every((line) => line.endsWith("\u001b[0m"))).toBe(true);
    expect(lines.map(stripVTControlCharacters)).toEqual(cells.map((row) => " ".repeat(row.length)));
    expect(brandArtLines().join("\n")).toMatch(/#.*\|.*\*/);
    expect(brandArtLines().join("\n")).not.toContain("\u001b");
  });

  test.each([[80, 24], [100, 32], [152, 40]])("prints all text to the right at %d×%d", (columns, rows) => {
    const text = completion(columns, rows, { TERM_PROGRAM: "Apple_Terminal", COLORTERM: "truecolor" });
    const artWidth = cells[0].length;
    const left = artWidth + 3;
    const lines = stripVTControlCharacters(text).split("\n");
    expect(lines.slice(0, 2)).toEqual(["", "─".repeat(columns - 1)]);
    expect(lines[2].indexOf("Suitup:")).toBe(left);
    expect(lines[3].slice(left)).toBe(tasks);
    expect(lines[4].slice(left)).toBe("");
    expect(lines.filter((line) => line.includes("─"))).toHaveLength(1);
    expect(lines.find((line) => line.includes("Accounts & access:")).indexOf("Accounts")).toBe(left);
    const side = lines.map((line) => line.slice(left)).filter(Boolean);
    expect(side.join(" ").replace(/\s+/g, " ")).toContain(manual);
    expect(side.join(" ").replace(/\s+/g, " ")).toContain(accounts);
    expect(side.join(" ").replace(/\s+/g, " ")).toContain(recipe);
    expect(side.some((line) => line.includes(fontCommand))).toBe(true);
    expect(side.join("").replace(/\s+/g, "")).toContain(diagnostic.replace(/\s+/g, ""));
    expect(side.join("").replace(/\s+/g, "")).toContain(longUrl);
    expect(side.every((line) => line === line.trimEnd())).toBe(true);
    if (columns === 80) {
      expect(side).toContain("  Suitup did not install these.");
      expect(side.some((line) => line.startsWith("  font-family"))).toBe(true);
    }
    for (const line of lines) {
      // In this fixture every non-ASCII character is CJK text and needs two columns.
      expect(line.length + (line.match(/\p{Script=Han}/gu)?.length ?? 0)).toBeLessThan(columns);
    }
    expect(text).not.toContain("\u001b_G");
    expect(text).toContain("\x1b[38;2;166;227;161mSuitup: setup complete.");
    expect(text).toContain("\x1b[38;2;249;226;175mManual install required:");
    expect(text).toContain("\x1b[38;2;166;173;200mFont preset:");
  });

  test.each([[80, 24], [100, 32], [152, 40]])(
    "colors the report without COLORTERM at %d×%d without changing the art",
    (columns, rows) => {
      const env = { TERM_PROGRAM: "Apple_Terminal", TERM: "xterm-256color" };
      const text = completion(columns, rows, env, true, "failed");
      const lines = stripVTControlCharacters(text).split("\n");
      expect(text).toContain("\x1b[38;5;114mTasks: 1 succeeded");
      expect(text).toContain("\x1b[38;5;210mSuitup: setup finished with failures.");
      expect(text).toContain("\x1b[38;5;222mManual install required:");
      expect(text).toContain("\x1b[38;5;250mFont preset:");
      expect(text).not.toMatch(/\x1b\[(?:38|48);2;|\x1b_G/);
      expect(lines[2].startsWith(brandArtLines()[0])).toBe(true);
      expect(lines.every((line) => line.length + (line.match(/\p{Script=Han}/gu)?.length ?? 0) < columns))
        .toBe(true);
    },
  );

  test("stacks plain art and complete text below the opening divider at 48×24", () => {
    const text = completion(48, 24, { NO_COLOR: "1", COLORTERM: "truecolor" });
    const lines = text.split("\n");
    const title = lines.indexOf("Suitup: setup complete.");

    expect(text.startsWith(`\n${"─".repeat(47)}\n${brandArtLines().join("\n")}\n\nSuitup: setup complete.\n`)).toBe(true);
    expect(title).toBeGreaterThan(-1);
    expect(lines[title + 1]).toBe(tasks);
    expect(text).not.toContain("\u001b");
    expect(text.replace(/\s+/g, " ")).toContain(accounts);
    expect(completion(48, 24, { TERM: "xterm-256color", NO_COLOR: "1" })).toBe(text);
    expect(completion(48, 24, { TERM: "unknown-terminal" })).toBe(text);
    expect(completion(48, 24, { TERM: "xterm-256color" }, false)).not.toContain("\x1b");
    expect(completion(48, 24, { TERM: "dumb", COLORTERM: "truecolor" })).toBe(text);
  });

  test("keeps the divider inside a narrow stacked column", () => {
    const text = completion(30, 24, { NO_COLOR: "1" });
    const lines = text.split("\n");
    const title = lines.indexOf("Suitup: setup complete.");

    expect(title).toBeGreaterThan(-1);
    expect(lines.slice(0, 2)).toEqual(["", "─".repeat(29)]);
  });

  test("sends the exact PNG in quiet chunks only to a supported, direct color TTY", () => {
    const env = { TERM_PROGRAM: "ghostty", TERM: "xterm-ghostty" };
    const text = completion(80, 24, env);
    const chunks = Array.from(text.matchAll(/\x1b_G([^;]*);([A-Za-z0-9+/=]+)\x1b\\/gu));
    expect(stripVTControlCharacters(text.slice(0, chunks[0].index)).split("\n").slice(0, 2))
      .toEqual(["", "─".repeat(79)]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0][1]).toContain("a=T,f=100,q=2,C=1,c=36,m=1");
    expect(chunks.at(-1)[1]).toBe("m=0");
    expect(chunks.every((chunk) => chunk[2].length <= 4096)).toBe(true);
    const png = readFileSync(new URL("../setup/assets/brand-art.png", import.meta.url));
    expect(Buffer.from(chunks.map((chunk) => chunk[2]).join(""), "base64").equals(png)).toBe(true);
    expect(text.slice(chunks.at(-1).index + chunks.at(-1)[0].length)).toMatch(/^ {39}\x1b/);
    expect(completion(80, 24, env, false)).not.toContain("\u001b_G");
    expect(completion(80, 24, { ...env, TMUX: "true" })).not.toContain("\u001b_G");
  });
});
