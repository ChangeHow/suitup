import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { backupRoot, readState, statePath, writeState } from "../src/setup/state.js";

const sandboxes = [];

async function context() {
  const home = await mkdtemp(join(tmpdir(), "suitup-state-"));
  sandboxes.push(home);
  return { home, env: { XDG_STATE_HOME: join(home, "state") } };
}

afterEach(async () => {
  await Promise.all(sandboxes.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("setup state", () => {
  test("missing state means no previous choices", async () => {
    expect(await readState(await context())).toBeNull();
  });

  test("writes an empty accepted selection exactly", async () => {
    const ctx = await context();
    await writeState([], ctx);

    const body = JSON.parse(await readFile(statePath(ctx), "utf8"));
    expect(body.selectedIds).toEqual([]);
    expect((await stat(statePath(ctx))).mode & 0o777).toBe(0o600);
  });

  test("preserves order and duplicate explicit ids", async () => {
    const ctx = await context();
    await writeState(["ghostty-theme", "p10k", "ghostty-theme"], ctx);

    expect(await readState(ctx)).toEqual({
      selectedIds: ["ghostty-theme", "p10k", "ghostty-theme"],
    });
  });

  test("malformed state falls back to no previous choices", async () => {
    const ctx = await context();
    const path = statePath(ctx);
    await mkdir(join(ctx.home, "state", "suitup"), { recursive: true });
    await writeFile(path, "{not json", "utf8");

    expect(await readState(ctx)).toBeNull();
  });

  test("a failed write leaves the previous state untouched", async () => {
    const ctx = await context();
    const good = { home: ctx.home, env: { XDG_STATE_HOME: join(ctx.home, "ok-state") } };
    await writeState(["ghostty-theme"], good);

    await expect(
      writeState(["p10k"], { home: ctx.home, env: { XDG_STATE_HOME: statePath(good) } })
    ).rejects.toThrow();

    expect(await readState(good)).toEqual({ selectedIds: ["ghostty-theme"] });
  });

  test("backups live under Suitup user state", async () => {
    const ctx = await context();
    expect(backupRoot(ctx)).toBe(join(ctx.home, "state", "suitup", "backups"));
  });
});
