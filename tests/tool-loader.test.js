import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createSandbox } from "./helpers.js";

const loader = fileURLToPath(new URL("../setup/dotfiles/zsh/shared/tools/_loader.zsh", import.meta.url));
let sandbox;
let shared, local;

beforeEach(() => {
  sandbox = createSandbox();
  shared = join(sandbox.path, "shared tools");
  local = join(sandbox.path, "personal tools");
  mkdirSync(shared);
  mkdirSync(local);
});

afterEach(() => sandbox.cleanup());

function run(script) {
  return spawnSync("zsh", ["-f", "-c", `source "$1"\n_zsh_tools_dir="$2"\n${script}`, "zsh", loader, shared, local], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: sandbox.path },
  });
}

test("the optional directory selects which module to load", () => {
  writeFileSync(join(shared, "sample.zsh"), "print shared\n");
  writeFileSync(join(local, "sample.zsh"), "print personal\n");
  const result = run('_load_tool_config sample && _load_tool_config sample "$3"');
  expect(result.status).toBe(0);
  expect(result.stdout).toBe("shared\npersonal\n");
  expect(result.stderr).toBe("");
});

test("a missing module warns and continues; a failing module retains its exit status", () => {
  writeFileSync(join(local, "broken.zsh"), "print continued\nreturn 7\n");
  const result = run('_load_tool_config missing "$3" && _load_tool_config broken "$3"');
  expect(result.stderr).toContain(join(local, "missing.zsh"));
  expect(result.stdout).toBe("continued\n");
  expect(result.status).toBe(7);
});
