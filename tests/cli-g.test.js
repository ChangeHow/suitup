import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, test } from "vitest";
import { getHelpText, resolveCommand } from "../src/cli-config.js";
import { exitCodeForResult, hasInteractiveTty } from "../src/cli.js";

const CLI = join(import.meta.dirname, "..", "src", "cli.js");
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
});
