import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { getHelpText, resolveCommand } from "../src/cli-config.js";
import { exitCodeForResult, hasInteractiveTty } from "../src/cli.js";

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
function runCliInPty(home, args, ready, keys) {
  const base = sandbox();
  const transcript = join(base, "terminal.log");
  const statusFile = join(base, "status");
  const drive = join(base, "drive.exp");
  const command =
    `stty rows 24 cols 80; "${process.execPath}" "${CLI}" ${args.join(" ")}; ` +
    `echo "exit=$?" > "${statusFile}"`;
  // Ink renders non-interactively when CI is set, even on a real terminal.
  const env = { ...process.env };
  delete env.CI;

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
    env: { ...env, HOME: home, XDG_STATE_HOME: join(home, "state"), TERM: "xterm-256color" },
    encoding: "utf8",
    timeout: 90_000,
  });
  // The driver exits early (3 to 5) when the CLI ends or stalls before a step.
  const ran = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  return {
    status: Number(ran(statusFile).trim().split("=")[1]),
    terminal: ran(transcript).replace(/\u001b\[[0-9;]*m/g, ""),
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
    expect(resolveCommand("--help")).toBe("help");
    expect(resolveCommand("help")).toBe("help");
  });

  test("help lists only setup and ghostty-theme", () => {
    const help = getHelpText();
    expect(help).toContain("setup");
    expect(help).toContain("ghostty-theme");
    expect(help).not.toContain("init");
    expect(help).not.toContain("append");
    expect(help).not.toContain("clean");
    expect(help).not.toContain("migrate-paths");
  });

  test("help exits 0 without needing a TTY", () => {
    const result = runCli(["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("ghostty-theme");
  });

  test("rejects removed and unknown commands with status 2", () => {
    for (const command of ["init", "append", "verify", "clean", "nope"]) {
      const result = runCli([command]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`unknown command: ${command}`);
    }
  });

  test("setup without a TTY exits 2 before writing state", () => {
    const home = sandbox();
    for (const command of [[], ["setup"], ["ghostty-theme"]]) {
      const result = runCli(command, { home });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("interactive terminal");
      expect(readdirSync(home)).toEqual([]);
    }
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
    const { status, terminal } = runCliInPty(home, ["ghostty-theme"], "Write theme", [
      "\\x1b\\[B",
      "\\r",
    ]);

    expect(terminal, shown({ status, terminal })).toContain("Path: ~/.config/ghostty/themes/suitup");
    expect(terminal).toContain("Cancel   Write theme");
    expect(status).toBe(0);
    expect(terminal).toContain("Ghostty theme written: ~/.config/ghostty/themes/suitup");
    expect(terminal).toContain("theme = suitup");

    const theme = join(home, ".config", "ghostty", "themes", "suitup");
    expect(readdirSync(home, { recursive: true }).sort()).toEqual([
      ".config",
      ".config/ghostty",
      ".config/ghostty/themes",
      ".config/ghostty/themes/suitup",
    ]);
    expect(readFileSync(theme, "utf8")).toBe(readFileSync(PRESET, "utf8"));
  });

  test.skipIf(!HAS_EXPECT)("ghostty-theme cancels from its default action without writing", () => {
    const home = sandbox();
    const { status, terminal } = runCliInPty(home, ["ghostty-theme"], "Write theme", ["\\r"]);

    expect(status, shown({ status, terminal })).toBe(0);
    expect(terminal).not.toContain("Ghostty theme written");
    expect(readdirSync(home)).toEqual([]);
  });
});
