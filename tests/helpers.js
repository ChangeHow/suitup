import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

/**
 * Create a temporary sandbox directory for testing.
 * Returns { path, cleanup } where cleanup removes the directory.
 */
export function createSandbox() {
  const path = mkdtempSync(join(tmpdir(), "suitup-test-"));
  return {
    path,
    cleanup() {
      rmSync(path, { recursive: true, force: true });
    },
  };
}

export function makeAppBundle(app, { executable = "fixture-app", id = "test.suitup.app" } = {}) {
  const contents = join(app, "Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  writeFileSync(join(contents, "MacOS", executable), "fixture executable", { mode: 0o755 });
  writeFileSync(join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleExecutable</key><string>${executable}</string>
</dict></plist>
`);
}

export function readFixturePlist(command, args) {
  const [operation, key, format, outputFlag, output, path] = args;
  if (command !== "/usr/bin/plutil" || operation !== "-extract" || format !== "xml1" ||
      outputFlag !== "-o" || output !== "-" ||
      !["CFBundleExecutable", "CFBundleIdentifier"].includes(key)) {
    throw new Error(`Unexpected plist command: ${command} ${args.join(" ")}`);
  }
  const value = readFileSync(path, "utf8").match(new RegExp(`<key>${key}</key><string>([^<]+)</string>`))?.[1];
  if (!value) throw Object.assign(new Error(`Missing fixture metadata: ${key}`), { exitCode: 1 });
  return { code: 0, stdout: `<plist version="1.0"><string>${value}</string></plist>\n`, stderr: "" };
}

/**
 * Reconstruct what a terminal of the given size shows after `output`.
 *
 * Applies what a terminal does with the escape sequences Ink writes on the
 * primary screen: printable text, line feeds, cursor moves and line or screen
 * erases. Lines pushed past the bottom edge scroll the top lines away exactly
 * as the terminal would, so a frame taller than the screen is caught even
 * though the byte stream itself looks complete.
 *
 * Entering the alternate screen (DEC 1049) swaps in a blank buffer but keeps
 * the cursor wherever the primary screen left it, as xterm and Ghostty do;
 * leaving restores the earlier buffer and cursor.
 *
 * @param {string} output everything written to the terminal, in order
 * @returns {string[]} one string per screen row, trailing blanks removed
 */
export function visibleScreen(output, columns, rows) {
  const blankScreen = () => Array.from({ length: rows }, () => Array(columns).fill(" "));
  let screen = blankScreen();
  const blank = () => Array(columns).fill(" ");
  let row = 0;
  let column = 0;
  let primary = null;

  const lineFeed = () => {
    if (row === rows - 1) {
      screen.shift();
      screen.push(blank());
    } else {
      row += 1;
    }
  };
  const put = (char) => {
    if (column >= columns) {
      column = 0;
      lineFeed();
    }
    screen[row][column] = char;
    column += 1;
  };
  const eraseLine = (line) => screen[line].fill(" ");
  const apply = (params, final) => {
    const values = params.split(";").map((value) => (value === "" ? 0 : Number(value)));
    const count = (value) => Math.max(1, Number(value) || 1);
    const at = (value, limit) => Math.max(0, Math.min(limit, (Number(value) || 1) - 1));

    switch (final) {
      case "h":
      case "l":
        if (params.split(";").includes("?1049")) {
          if (final === "h" && !primary) {
            primary = { screen, row, column };
            screen = blankScreen();
          } else if (final === "l" && primary) {
            ({ screen, row, column } = primary);
            primary = null;
          }
        }
        break;
      case "A":
        row = Math.max(0, row - count(values[0]));
        break;
      case "B":
        row = Math.min(rows - 1, row + count(values[0]));
        break;
      case "C":
        column = Math.min(columns - 1, column + count(values[0]));
        break;
      case "D":
        column = Math.max(0, column - count(values[0]));
        break;
      case "G":
        column = at(values[0], columns - 1);
        break;
      case "H":
      case "f":
        row = at(values[0], rows - 1);
        column = at(values[1], columns - 1);
        break;
      case "J":
        if (values[0] === 0) {
          screen[row].fill(" ", column);
          for (let line = row + 1; line < rows; line++) eraseLine(line);
        } else if (values[0] >= 2) {
          for (let line = 0; line < rows; line++) eraseLine(line);
        }
        break;
      case "K":
        if (values[0] === 0) screen[row].fill(" ", column);
        else if (values[0] === 1) screen[row].fill(" ", 0, column + 1);
        else eraseLine(row);
        break;
      case "X":
        screen[row].fill(" ", column, Math.min(columns, column + count(values[0])));
        break;
      default:
        // Modes, colours, charset selection and friends do not move anything.
        break;
    }
  };

  const text = String(output ?? "");
  for (let index = 0; index < text.length; ) {
    const char = text[index];
    if (char === "\u001b") {
      const sequence = /^\u001b\[(?<params>[0-9;?<>=!]*)(?<final>[A-Za-z@`])/.exec(
        text.slice(index, index + 24)
      );
      if (sequence) {
        apply(sequence.groups.params, sequence.groups.final);
        index += sequence[0].length;
      } else {
        index += 1;
      }
      continue;
    }
    // Node's raw mode leaves ONLCR on, so a written line feed also returns to column 0.
    if (char === "\n") {
      lineFeed();
      column = 0;
    } else if (char === "\r") {
      column = 0;
    } else if (char >= " ") {
      put(char);
    }
    index += 1;
  }

  return screen.map((line) => line.join("").trimEnd());
}
