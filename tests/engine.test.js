import { describe, expect, test, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCatalog } from "../src/setup/catalog.js";
import { createEngine } from "../src/setup/engine.js";
import { createPlan } from "../src/setup/plan.js";

function makeRow(
  id,
  { dependencies = [], action = "install", installer = id, kind = "software" } = {}
) {
  return {
    id,
    title: id,
    group: "test",
    dependencies,
    selected: true,
    implied: false,
    installer,
    kind,
    decision: { action, reason: "test", targets: [] },
  };
}

function makePlan(rows, overrides = {}) {
  return {
    selectedIds: rows.map((row) => row.id),
    rows,
    blockers: [],
    canApply: true,
    ...overrides,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function makeContext(overrides = {}) {
  return {
    home: "/sandbox/home",
    env: { PATH: "/usr/bin:/bin" },
    platform: "darwin",
    arch: "arm64",
    ...overrides,
  };
}

describe("setup engine inspection", () => {
  test("uses the exact installer key from the catalog and sanitizes the result", async () => {
    const inspect = vi.fn(async () => ({
      installed: true,
      configured: false,
      preview: "ready",
      focus: ["appearance: 16 pt", 42],
      details: [
        { title: "Settings", lines: ["font-size = 16", 42] },
        { title: 42, lines: ["dropped"] },
      ],
      targets: ["/Applications/Test.app", 42],
      blockReason: "none",
      privateValue: "dropped",
    }));
    const engine = createEngine({
      context: makeContext(),
      adapters: { testInstaller: { inspect } },
    });

    const result = await engine.inspect({ id: "app", installer: "testInstaller" });

    expect(inspect).toHaveBeenCalledWith(
      { id: "app", installer: "testInstaller" },
      expect.objectContaining({
        home: "/sandbox/home",
        platform: "darwin",
        selectedIds: [],
      })
    );
    expect(result).toEqual({
      installed: true,
      configured: false,
      preview: "ready",
      focus: ["appearance: 16 pt"],
      details: [{ title: "Settings", lines: ["font-size = 16"] }],
      targets: ["/Applications/Test.app"],
      blockReason: "none",
    });
  });

  test("returns an empty inspection when no adapter is registered", async () => {
    const engine = createEngine({ context: makeContext(), adapters: {} });
    await expect(engine.inspect({ id: "missing", installer: "missing" })).resolves.toEqual({});
  });

});

describe("setup engine execution", () => {
  test("keeps the early Homebrew failure in the reviewed plan and continues independent tasks", async () => {
    const calls = [];
    const savedFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      calls.push("homebrew");
      return new Response("offline fixture", { status: 503 });
    });
    try {
      const engine = createEngine({
        context: makeContext({
          env: { PATH: "", HOMEBREW_PREFIX: join(tmpdir(), `suitup-no-brew-${process.pid}`) },
        }),
        adapters: {
          independent: { apply: async () => calls.push("independent") },
          dependent: { apply: async () => calls.push("dependent") },
        },
      });
      const plan = makePlan([
        makeRow("independent"),
        makeRow("homebrew"),
        makeRow("dependent", { dependencies: ["homebrew"] }),
      ]);
      const foreground = { suspendTerminal: vi.fn(), requestCancel: vi.fn() };
      const result = await engine.run(plan, {
        foreground,
        beforeTasks: async () => calls.push("prepare"),
      });

      expect(calls).toEqual(["homebrew", "prepare", "independent"]);
      expect(foreground.suspendTerminal).not.toHaveBeenCalled();
      expect(result.rows).toMatchObject([
        { id: "independent", status: "succeeded" },
        { id: "homebrew", status: "failed", error: expect.stringContaining("503") },
        { id: "dependent", status: "skipped", reason: "dependency-failed" },
      ]);
    } finally {
      globalThis.fetch = savedFetch;
    }
  });

  test("rejects a blocked plan before emitting events or calling adapters", async () => {
    const apply = vi.fn();
    const events = [];
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });
    const plan = makePlan([makeRow("a")], {
      canApply: false,
      blockers: [{ kind: "missing", ids: ["a"], message: "blocked" }],
    });

    await expect(engine.run(plan, { onEvent: (event) => events.push(event) })).rejects.toThrow(
      /blockers/
    );
    expect(apply).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  test("marks reuse as succeeded without writing", async () => {
    const apply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });
    const events = [];
    const result = await engine.run(makePlan([makeRow("a", { action: "reuse" })]), {
      onEvent: (event) => events.push(event),
    });

    expect(apply).not.toHaveBeenCalled();
    expect(result.rows[0]).toMatchObject({ id: "a", status: "succeeded", reused: true });
    expect(events.map((event) => [event.type, event.status])).toEqual([
      ["status", "pending"],
      ["status", "succeeded"],
    ]);
  });

  test("runs confirmed rows, forwards logs, and passes the common context", async () => {
    const apply = vi.fn(async (entry, context) => {
      context.log("stdout", "installing\n");
      context.log("stderr", "warning\n");
    });
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });
    const events = [];
    const result = await engine.run(makePlan([makeRow("a")]), {
      onEvent: (event) => events.push(event),
    });

    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      expect.objectContaining({
        home: "/sandbox/home",
        platform: "darwin",
        arch: "arm64",
        signal: undefined,
        log: expect.any(Function),
      })
    );
    expect(result.rows[0]).toMatchObject({ id: "a", status: "succeeded" });
    expect(events.filter((event) => event.type === "log")).toEqual([
      { type: "log", taskId: "a", stream: "stdout", text: "installing\n" },
      { type: "log", taskId: "a", stream: "stderr", text: "warning\n" },
    ]);
    expect(events.map((event) => event.status).filter(Boolean)).toEqual([
      "pending",
      "running",
      "succeeded",
    ]);
  });

  test("fails only the failed task and its dependents", async () => {
    const apply = vi.fn(async (entry) => {
      if (entry.id === "a") throw new Error("installer exploded");
    });
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply }, b: { apply }, c: { apply } },
    });

    const result = await engine.run(
      makePlan([
        makeRow("a"),
        makeRow("b", { dependencies: ["a"] }),
        makeRow("c"),
      ]),
      { concurrency: 2 }
    );

    expect(result.rows).toMatchObject([
      { id: "a", status: "failed", error: "installer exploded" },
      { id: "b", status: "skipped", reason: "dependency-failed" },
      { id: "c", status: "succeeded" },
    ]);
    expect(apply.mock.calls.map(([entry]) => entry.id).sort()).toEqual(["a", "c"]);
  });

  test("does not write AltTab preferences when the app install fails", async () => {
    const preferencesApply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: {
        "alttab-app": {
          apply: async () => {
            throw new Error("download failed");
          },
        },
        "alttab-preferences": { apply: preferencesApply },
      },
    });
    const plan = await createPlan(
      loadCatalog({ platform: "darwin", arch: "arm64" }),
      ["alttab"],
      {
        inspect: async (entry) => ({
          installed: entry.id === "alttab-app" ? false : undefined,
          configured: entry.id === "alttab" ? false : undefined,
        }),
      }
    );

    const result = await engine.run(plan);

    expect(preferencesApply).not.toHaveBeenCalled();
    expect(result.rows.find((row) => row.id === "alttab")).toMatchObject({
      status: "skipped",
      reason: "dependency-failed",
    });
  });

  test("allows independent tasks to run in parallel", async () => {
    const first = deferred();
    const second = deferred();
    const started = [];
    const apply = vi.fn((entry) => {
      started.push(entry.id);
      return entry.id === "a" ? first.promise : second.promise;
    });
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply }, b: { apply } },
    });

    const execution = engine.run(makePlan([makeRow("a"), makeRow("b")]), {
      concurrency: 2,
    });

    await vi.waitFor(() => expect(started).toEqual(["a", "b"]));
    first.resolve();
    second.resolve();
    const result = await execution;

    expect(result.rows.map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
  });

  test("serializes tasks that declare the same lane", async () => {
    const first = deferred();
    const second = deferred();
    const other = deferred();
    const started = [];
    const apply = vi.fn((entry) => {
      started.push(entry.id);
      if (entry.id === "npm-one") return first.promise;
      if (entry.id === "npm-two") return second.promise;
      return other.promise;
    });
    const engine = createEngine({
      context: makeContext(),
      adapters: {
        "npm-one": { lane: "npm-prefix", apply },
        "npm-two": { lane: "npm-prefix", apply },
        independent: { lane: "applications", apply },
      },
    });

    const execution = engine.run(
      makePlan([
        makeRow("npm-one", { installer: "npm-one" }),
        makeRow("npm-two", { installer: "npm-two" }),
        makeRow("independent", { installer: "independent" }),
      ]),
      { concurrency: 3 }
    );

    await vi.waitFor(() => expect(started).toEqual(["npm-one", "independent"]));
    expect(started).not.toContain("npm-two");

    first.resolve();
    await vi.waitFor(() => expect(started).toEqual(["npm-one", "independent", "npm-two"]));
    second.resolve();
    other.resolve();
    const result = await execution;

    expect(result.rows.map((row) => row.status)).toEqual([
      "succeeded",
      "succeeded",
      "succeeded",
    ]);
  });

  test("serializes rows that write the same target path without an explicit lane", async () => {
    const first = deferred();
    const second = deferred();
    const started = [];
    const apply = vi.fn((entry) => {
      started.push(entry.id);
      return entry.id === "one" ? first.promise : second.promise;
    });
    const engine = createEngine({
      context: makeContext(),
      adapters: { one: { apply }, two: { apply } },
    });
    const shared = { ...makeRow("one", { installer: "one" }) };
    shared.decision = { ...shared.decision, targets: ["~/.config/shared"] };
    const other = { ...makeRow("two", { installer: "two" }) };
    other.decision = { ...other.decision, targets: ["~/.config/shared"] };

    const execution = engine.run(makePlan([shared, other]), { concurrency: 2 });
    await vi.waitFor(() => expect(started).toEqual(["one"]));

    first.resolve();
    await vi.waitFor(() => expect(started).toEqual(["one", "two"]));
    second.resolve();
    const result = await execution;

    expect(result.rows.map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
  });

  test("blocks unsupported rows without calling apply or reporting success", async () => {
    const apply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: { manual: { supported: false, blockReason: "manual-install", apply } },
    });

    const result = await engine.run(makePlan([makeRow("bat", { installer: "manual" })]));

    expect(apply).not.toHaveBeenCalled();
    expect(result.rows[0]).toMatchObject({
      id: "bat",
      status: "skipped",
      reason: "manual-install",
    });
  });

  test("fails a row whose adapter is missing", async () => {
    const engine = createEngine({ context: makeContext(), adapters: {} });
    const result = await engine.run(makePlan([makeRow("unknown")]));

    expect(result.rows[0]).toMatchObject({
      id: "unknown",
      status: "failed",
      error: 'No adapter is registered for installer "unknown"',
    });
  });

  test("honours skip decisions without calling apply", async () => {
    const apply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });

    const result = await engine.run(
      makePlan([makeRow("a", { action: "skip" })])
    );

    expect(apply).not.toHaveBeenCalled();
    expect(result.rows[0]).toMatchObject({ status: "skipped" });
  });

  test("marks unstarted rows skipped when the signal is already aborted", async () => {
    const apply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });
    const controller = new AbortController();
    controller.abort();

    const result = await engine.run(makePlan([makeRow("a")]), {
      signal: controller.signal,
    });

    expect(apply).not.toHaveBeenCalled();
    expect(result.rows[0]).toMatchObject({ status: "skipped", reason: "cancelled" });
  });

  test("rejects malformed plans before mutation", async () => {
    const apply = vi.fn();
    const engine = createEngine({
      context: makeContext(),
      adapters: { a: { apply } },
    });

    await expect(
      engine.run(makePlan([makeRow("a"), makeRow("a")]))
    ).rejects.toThrow(/Duplicate/);
    await expect(
      engine.run(makePlan([makeRow("a", { dependencies: ["missing"] })]))
    ).rejects.toThrow(/missing row/);
    await expect(engine.run(makePlan([makeRow("a")]), { concurrency: 0 })).rejects.toThrow(
      /positive integer/
    );
    expect(apply).not.toHaveBeenCalled();
  });
});
