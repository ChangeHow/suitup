import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { loadCatalog } from "../src/setup/catalog.js";
import { createPlan } from "../src/setup/plan.js";
import { createSetupRuntime } from "../src/setup/runtime.js";

const catalog = loadCatalog();
const presetTarget = "~/.config/zsh/local/config.vim";
const sourceLine = `source ${presetTarget}`;
let home;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "suitup-vim-"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function setup(env = {}) {
  const { engine } = createSetupRuntime({ context: { home, env } });
  return { engine, review: () => createPlan(catalog, ["vim-config"], { inspect: engine.inspect }) };
}

test("reviews and installs the Vim preset once, preserving later user edits", async () => {
  const { engine, review } = setup();
  const vimrc = join(home, ".vimrc");
  const presetPath = join(home, presetTarget.slice(2));
  const plan = await review();
  expect(plan.rows).toMatchObject([
    { id: "vim-preset", implied: true, decision: { action: "configure", targets: [presetTarget] } },
    { id: "vim-config", decision: { action: "configure", targets: ["~/.vimrc"] } },
  ]);
  expect(plan.rows[0].details[0].lines).toContain("set relativenumber");
  await expect(readFile(presetPath)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(vimrc)).rejects.toMatchObject({ code: "ENOENT" });

  expect((await engine.run(plan)).rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
  const loader = await readFile(vimrc, "utf8");
  expect(loader).toContain(sourceLine);
  expect(loader).not.toContain("set relativenumber");
  const preset = await readFile(presetPath, "utf8");
  for (const setting of [
    "syntax enable", "set relativenumber", "set expandtab", "set tabstop=2",
    "set shiftwidth=2", "set cursorline", "inoremap jk <Esc>", "nnoremap <C-j> 3j",
  ]) {
    expect(preset.split("\n")).toContain(setting);
  }

  const edited = `${preset}\nset nowrap\n`;
  await writeFile(presetPath, edited);
  const next = await review();
  expect(next.rows.map(({ decision }) => decision.action)).toEqual(["reuse", "reuse"]);
  expect((await engine.run(next)).rows.map(({ reused }) => reused)).toEqual([true, true]);
  expect(await readFile(presetPath, "utf8")).toBe(edited);
  expect(await readFile(vimrc, "utf8")).toBe(loader);
});

test("restores a missing preset for a legacy vimrc that already sources it", async () => {
  const { engine, review } = setup();
  const vimrc = join(home, ".vimrc");
  const presetPath = join(home, presetTarget.slice(2));
  const legacy = `set number\nexecute 'source ' . fnameescape('${presetPath}')\n`;
  await writeFile(vimrc, legacy);

  const plan = await review();
  expect(plan.rows.map(({ decision }) => decision.action)).toEqual(["configure", "reuse"]);
  expect((await engine.run(plan)).rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
  expect(await readFile(presetPath, "utf8")).toContain("set relativenumber");
  expect(await readFile(vimrc, "utf8")).toBe(legacy);
});

test("leaves an existing XDG vimrc active instead of creating a higher-priority file", async () => {
  const configHome = join(home, "personal-config");
  const vim = join(configHome, "vim");
  await mkdir(vim, { recursive: true });
  await writeFile(join(vim, "vimrc"), "set number\n");
  const { engine, review } = setup({ XDG_CONFIG_HOME: configHome });
  const plan = await review();
  expect(plan.rows.map(({ decision }) => decision.action)).toEqual(["configure", "reuse"]);
  expect((await engine.run(plan)).rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
  expect(await readFile(join(home, presetTarget.slice(2)), "utf8")).toContain("set relativenumber");
  await expect(readFile(join(home, ".vimrc"))).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(join(vim, "vimrc"), "utf8")).toBe("set number\n");
});

test("preserves a vimrc symlink created after Review", async () => {
  const { engine, review } = setup();
  const plan = await review();
  const personal = join(home, "personal.vim");
  await writeFile(personal, "set wrap\n");
  const target = join(home, ".vimrc");
  await symlink(personal, target);
  expect((await engine.run(plan)).rows.map(({ status }) => status)).toEqual(["succeeded", "succeeded"]);
  expect(await readlink(target)).toBe(personal);
  expect(await readFile(personal, "utf8")).toBe("set wrap\n");
});
