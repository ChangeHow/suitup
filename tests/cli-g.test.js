import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { getHelpText, parseDiagnoseOptions, resolveCommand } from "../src/cli-config.js";
import { exitCodeForResult, hasInteractiveTty } from "../src/cli.js";
import { hasFixableWarnings, runDiagnose } from "../src/setup/diagnose-command.js";
import { visibleScreen } from "./helpers.js";

const CLI = join(import.meta.dirname, "..", "src", "cli.js");
const PRESET = join(import.meta.dirname, "..", "setup", "dotfiles", "ghostty", "themes", "suitup");
const HAS_EXPECT = spawnSync("sh", ["-c", "command -v expect"], { encoding: "utf8" }).status === 0;
const sandboxes = [];

function sandbox() {
  const path = mkdtempSync(join(tmpdir(), "suitup-cli-g-"));
  sandboxes.push(path);
  return path;
}

function runCli(args, { home = sandbox(), input = "" } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: join(import.meta.dirname, ".."),
    env: { ...process.env, HOME: home, XDG_STATE_HOME: join(home, "state") },
    input,
    encoding: "utf8",
  });
}

/**
 * Run the real CLI in an 80x24 pseudo-terminal that is also its controlling
 * terminal, so `/dev/tty` opens as it does from a terminal window. Once the
 * `ready` text is painted, the dialog is paged with tab until it redraws, which
 * proves it is reading keys; only then are `keys` sent. The result carries the
 * exit status and everything the terminal received, with colours removed.
 */
function runCliInPty(
  home,
  args,
  ready,
  keys,
  { columns = 80, rows = 24, noColor = false, ci = true } = {}
) {
  const base = sandbox();
  const transcript = join(base, "terminal.log");
  const statusFile = join(base, "status");
  const drive = join(base, "drive.exp");
  const command =
    `stty rows ${rows} cols ${columns}; "${process.execPath}" "${CLI}" ${args.join(" ")}; ` +
    `echo "exit=$?" > "${statusFile}"`;
  // A controlling terminal must remain interactive even in a CI process.
  // Ink 8 pulls chalk 6, which treats an unrecognised CI as colour level 0, so
  // the palette test opts out of CI to let COLORTERM=truecolor pick truecolor.
  const env = { ...process.env };
  delete env.CI;
  if (ci) env.CI = "true";
  delete env.FORCE_COLOR;
  delete env.NO_COLOR;
  if (noColor) env.NO_COLOR = "1";
  else env.COLORTERM = "truecolor";

  writeFileSync(
    drive,
    [
      "match_max 100000",
      "log_user 0",
      `log_file -a ${transcript}`,
      "set timeout 30",
      `spawn /bin/sh -c {${command}}`,
      "expect {",
      `  -re {${ready}} {}`,
      "  timeout { exit 3 }",
      "  eof { exit 4 }",
      "}",
      // Ink switches the terminal to raw mode just after the first paint and
      // discards keys until then. Tab repages this dialog, so a redraw answers it.
      "set timeout 1",
      "set tries 0",
      "while { $tries < 15 } {",
      `  send "\\t"`,
      "  expect {",
      `    -re {${ready}} { break }`,
      "    timeout { incr tries }",
      "  }",
      "}",
      "set timeout 30",
      ...keys.flatMap((key) => [`send "${key}"`, "sleep 0.3"]),
      "expect {",
      "  eof {}",
      "  timeout { exit 5 }",
      "}",
    ].join("\n")
  );

  spawnSync("expect", ["-f", drive], {
    env: {
      ...env,
      HOME: home,
      XDG_STATE_HOME: join(home, "state"),
      TERM: noColor ? "dumb" : "xterm-256color",
    },
    encoding: "utf8",
    timeout: 90_000,
  });
  // The driver exits early (3 to 5) when the CLI ends or stalls before a step.
  const ran = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const raw = ran(transcript);
  return {
    status: Number(ran(statusFile).trim().split("=")[1]),
    raw,
    screen: visibleScreen(raw, columns, rows),
    terminal: raw.replace(/\u001b\[[0-9;]*m/g, ""),
  };
}

/** Failure text that shows what the terminal actually showed and how the CLI ended. */
function shown({ status, terminal }) {
  return `exit=${status}\n${terminal}`;
}

afterEach(() => {
  for (const path of sandboxes.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});

describe("cli command surface", () => {
  test("defaults to setup and resolves only the public commands", () => {
    expect(resolveCommand()).toBe("setup");
    expect(resolveCommand("setup")).toBe("setup");
    expect(resolveCommand("ghostty-theme")).toBe("ghostty-theme");
    expect(resolveCommand("diagnose")).toBe("diagnose");
    expect(resolveCommand("--help")).toBe("help");
    expect(resolveCommand("help")).toBe("help");
  });

  test("help lists setup, ghostty-theme, and diagnose", () => {
    const help = getHelpText();
    expect(help).toContain("setup");
    expect(help).toContain("ghostty-theme");
    expect(help).toContain("diagnose");
    expect(help).toContain("font-family");
    expect(help).toContain("~/Library/Fonts");
    expect(help).not.toContain("init");
    expect(help).not.toContain("append");
    expect(help).not.toContain("clean");
    expect(help).not.toContain("migrate-paths");
  });

  test("help exits 0 without needing a TTY", () => {
    for (const args of [["--help"], ["diagnose", "--help"]]) {
      const result = runCli(args);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("ghostty-theme");
      expect(result.stdout).toContain("diagnose");
    }
  });

  test("parseDiagnoseOptions accepts --fix and --runs and rejects bad flags", () => {
    expect(parseDiagnoseOptions([])).toEqual({ fix: false, runs: 3 });
    expect(parseDiagnoseOptions(["--fix", "--runs", "5"])).toEqual({ fix: true, runs: 5 });
    expect(() => parseDiagnoseOptions(["--runs", "0"])).toThrow(/positive integer/);
    expect(() => parseDiagnoseOptions(["--fix", "--fix"])).toThrow(/Invalid or repeated/);
    expect(() => parseDiagnoseOptions(["--bogus"])).toThrow(/Invalid or repeated/);
  });

  test("rejects removed and unknown commands with status 2", () => {
    for (const command of ["init", "append", "verify", "clean", "nope"]) {
      const result = runCli([command]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`unknown command: ${command}`);
    }
  });

  test("public commands without a TTY exit 2 before writing state", () => {
    const home = sandbox();
    for (const command of [[], ["setup"], ["ghostty-theme"], ["diagnose"], ["diagnose", "--fix"]]) {
      const result = runCli(command, { home });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("interactive terminal");
      expect(readdirSync(home)).toEqual([]);
    }
  });

  test("runDiagnose offers safe maintenance only when fixable warnings are present", async () => {
    expect(hasFixableWarnings("  [WARN] Uncompiled .zwc (run with --fix)\n")).toBe(true);
    expect(hasFixableWarnings("  [WARN] Slow file-open scan (endpoint security)\n")).toBe(false);

    const calls = [];
    const runner = async ({ fix, runs }) => {
      calls.push({ fix, runs });
      return {
        exitCode: 0,
        output: fix ? "  [OK] fixed\n" : "  [WARN] Atuin WAL bloated (run with --fix)\n",
      };
    };

    let prompted = false;
    const confirmed = await runDiagnose({
      fix: false,
      runs: 2,
      runner,
      confirmAction: async (opts) => {
        prompted = true;
        expect(opts.title).toBe("Zsh maintenance");
        return true;
      },
    });
    expect(prompted).toBe(true);
    expect(confirmed).toEqual({ status: "fixed", exitCode: 0 });
    expect(calls).toEqual([
      { fix: false, runs: 2 },
      { fix: true, runs: 2 },
    ]);

    const skippedCalls = [];
    const skipped = await runDiagnose({
      fix: false,
      runs: 3,
      runner: async ({ fix }) => {
        skippedCalls.push(fix);
        return { exitCode: 0, output: "  [OK] all healthy\n" };
      },
      confirmAction: async () => {
        throw new Error("should not prompt without fixable warnings");
      },
    });
    expect(skipped).toEqual({ status: "diagnosed", exitCode: 0 });
    expect(skippedCalls).toEqual([false]);
  });

  test("hasInteractiveTty rejects non-TTY streams", () => {
    expect(hasInteractiveTty({ stdin: {}, stdout: {} })).toBe(false);
    expect(hasInteractiveTty({ stdin: { isTTY: true }, stdout: {} })).toBe(false);
  });

  test("maps completed outcomes to stable exit codes", () => {
    expect(exitCodeForResult({ status: "applied" })).toBe(0);
    expect(exitCodeForResult({ status: "cancelled", reason: "selection" })).toBe(0);
    expect(exitCodeForResult({ status: "cancelled", reason: "review" })).toBe(0);
    expect(exitCodeForResult({ status: "cancelled", reason: "install" })).toBe(130);
    expect(exitCodeForResult({ status: "failed" })).toBe(1);
    expect(exitCodeForResult({ status: "blocked" })).toBe(2);
  });

  test.skipIf(!HAS_EXPECT)("ghostty-theme confirms in a real terminal and writes only the theme file", () => {
    const home = sandbox();
    // The dialog opens on Cancel; move down to "Write theme" and confirm.
    const { status, terminal, screen } = runCliInPty(home, ["ghostty-theme"], "Write theme", [
      "\\x1b\\[B",
      "\\r",
    ]);

    expect(terminal, shown({ status, terminal })).toContain("Path: ~/.config/ghostty/themes/suitup");
    expect(terminal).toContain("Cancel   Write theme");
    expect(status).toBe(0);
    expect(terminal).toContain("theme = suitup");

    // The receipt replaces the paged preset and starts in the same inset.
    const receipt = screen.filter((line) => line.length > 0);
    expect(receipt[0]).toBe("  Ghostty theme saved");
    expect(receipt).toContain("  Path: ~/.config/ghostty/themes/suitup");
    expect(receipt.join("\n")).toContain("theme = suitup");
    expect(receipt.join("\n")).not.toMatch(/\bApplied\b/);
    for (const line of receipt) expect(line.startsWith("  ")).toBe(true);

    const theme = join(home, ".config", "ghostty", "themes", "suitup");
    expect(readdirSync(home, { recursive: true }).sort()).toEqual([
      ".config",
      ".config/ghostty",
      ".config/ghostty/themes",
      ".config/ghostty/themes/suitup",
    ]);
    expect(readFileSync(theme, "utf8")).toBe(readFileSync(PRESET, "utf8"));
  });

  test.skipIf(!HAS_EXPECT)("ghostty-theme preview stays readable without terminal colours", () => {
    const home = sandbox();
    const { status, raw, screen, terminal } = runCliInPty(
      home,
      ["ghostty-theme"],
      "Write theme",
      ["\\r"],
      { noColor: true }
    );

    expect(status, shown({ status, terminal })).toBe(0);
    expect(screen[0]).toBe("  Ghostty theme");
    const preview = screen.find((line) => line.includes("Appearance preview"));
    expect(preview, screen.join("\n")).toBeDefined();
    expect(preview.indexOf("Appearance preview")).toBe(2);
    expect(screen.join("\n")).toContain("Suitup preset  Aa Bb Cc 123");
    expect(screen.join("\n")).toContain("Selected text");
    expect(screen.join("\n")).toContain("Palette");
    expect(screen.join("\n")).toContain("tab/shift+tab scroll");
    expect(screen.join("\n")).toMatch(/palette = 0=#[0-9a-f]{6}/i);
    expect(terminal).toContain("# Generated by suitup (ghostty theme preset: suitup)");
    expect(raw).not.toMatch(/\u001b\[48;[25](?:;\d+)*m/);
    expect(readdirSync(home)).toEqual([]);
  });

  test.skipIf(!HAS_EXPECT)("ghostty-theme paints the preset palette at 100x32 inside the same inset", () => {
    const home = sandbox();
    const { status, raw, screen } = runCliInPty(
      home,
      ["ghostty-theme"],
      "Write theme",
      ["\\x1b"],
      { columns: 100, rows: 32, ci: false }
    );

    expect(screen[0]).toBe("  Ghostty theme");
    const preview = screen.find((line) => line.includes("Appearance preview"));
    expect(preview, screen.join("\n")).toBeDefined();
    expect(preview.indexOf("Appearance preview")).toBe(2);
    expect(screen.join("\n")).toContain("Palette");
    expect(screen.join("\n")).toMatch(/palette = 15=#[0-9a-f]{6}/i);
    expect(screen.join("\n")).toContain("tab/shift+tab scroll");
    expect(status).toBe(0);

    const backgrounds = new Set(
      [...raw.matchAll(/\u001b\[48;[25](?:;\d+)*m/g)].map((match) => match[0])
    );
    expect(backgrounds.size).toBeGreaterThanOrEqual(8);
    expect(readdirSync(home)).toEqual([]);
  });
});
