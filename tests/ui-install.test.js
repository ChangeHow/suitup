import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test } from "vitest";
import { showInstall } from "../src/setup/stages/session.js";
import { InstallView } from "../src/setup/stages/install/install-view.js";
import {
  activeTasks,
  applyInstallEvent,
  createInstallState,
  summarizeInstall,
  taskLogEntries,
  visibleTasks,
} from "../src/setup/stages/install/install.js";

function ttyStreams(columns = 80, rows = 24) {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return { stdin, stdout };
}

function row(id, dependencies = []) {
  return {
    id,
    title: id.toUpperCase(),
    group: "test",
    dependencies,
    selected: true,
    implied: false,
    installer: null,
    kind: "software",
    decision: { action: "install", reason: "not-installed", targets: [] },
  };
}

function plan(rows) {
  return { selectedIds: rows.map((item) => item.id), rows, blockers: [], canApply: true };
}

describe("install model", () => {
  test("collects simultaneous logs separately and records reported percentages only", () => {
    let state = createInstallState(plan([row("a"), row("b")]));
    state = applyInstallEvent(state, { type: "status", taskId: "a", status: "running" });
    state = applyInstallEvent(state, { type: "log", taskId: "a", stream: "stdout", text: "a-one\na-two" });
    state = applyInstallEvent(state, {
      type: "status",
      taskId: "b",
      status: "running",
      percent: 42,
    });
    state = applyInstallEvent(state, { type: "log", taskId: "b", stream: "stderr", text: "b-one" });

    expect(activeTasks(state.tasks).map((task) => task.id)).toEqual(["a", "b"]);
    expect(state.tasks[0]).toMatchObject({ percent: null });
    expect(state.tasks[1]).toMatchObject({ percent: 42 });
    expect(taskLogEntries(state.tasks[0]).map((entry) => entry.text)).toEqual(["a-one", "a-two"]);
    expect(taskLogEntries(state.tasks[1])).toEqual([{ stream: "stderr", text: "b-one" }]);
  });

  test("caps the read-only task window at five rows and summarizes actual statuses", () => {
    const rows = Array.from({ length: 8 }, (_, index) => row(`task-${index}`));
    const state = createInstallState(plan(rows));

    expect(visibleTasks(state.tasks)).toHaveLength(5);
    expect(visibleTasks(state.tasks, 5).map((task) => task.id)).toEqual([
      "task-0",
      "task-1",
      "task-2",
      "task-3",
      "task-4",
    ]);

    let running = applyInstallEvent(state, { type: "status", taskId: "task-6", status: "running" });
    running = applyInstallEvent(running, { type: "status", taskId: "task-4", status: "failed" });
    expect(visibleTasks(running.tasks).map((task) => task.id)).toContain("task-6");
    expect(summarizeInstall(running)).toMatchObject({ status: "failed", failed: ["task-4"] });
    expect(summarizeInstall(running, { cancelled: true })).toMatchObject({
      status: "cancelled",
      cancelled: true,
    });
  });
});

describe("install screen", () => {
  test("shows installing without a made-up percent and shows a real reported percent", () => {
    let state = createInstallState(plan([row("a"), row("b"), row("c")]));
    state = applyInstallEvent(state, { type: "status", taskId: "a", status: "running" });
    state = applyInstallEvent(state, {
      type: "status",
      taskId: "b",
      status: "running",
      percent: 42,
    });
    state = applyInstallEvent(state, { type: "log", taskId: "b", stream: "stdout", text: "b log" });

    const output = renderToString(
      createElement(InstallView, {
        tasks: state.tasks,
        activeIds: ["a", "b"],
        selectedId: "b",
        columns: 80,
        rows: 24,
      }),
      { columns: 80 }
    );

    expect(output).toMatch(/A\s+installing/);
    expect(output).toContain("42%");
    expect(output).toContain("b log");
    expect(output).toContain("tab / shift+tab log");
    expect(output).not.toContain("Prerequisites");
    expect(output).not.toContain("simulated");
  });

  test("uses one task block and one log panel with a shared inset at 80x24 and 100x32", () => {
    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const tasks = [
        { id: "a", title: "Short task", depth: 0, status: "running", percent: null, logs: [] },
        { id: "b", title: "A much longer task name", depth: 1, status: "running", percent: 42, logs: [] },
        { id: "c", title: "Done task", depth: 0, status: "succeeded", percent: null, logs: [] },
      ];
      const logLines = Array.from({ length: 40 }, (_, index) => ({
        stream: "stdout",
        text: `line-${String(index).padStart(2, "0")}`,
      }));
      const output = renderToString(
        createElement(InstallView, {
          tasks,
          activeIds: ["a", "b"],
          selectedId: "b",
          columns,
          rows,
          logLines,
        }),
        { columns }
      );
      const lines = output.split("\n");
      const task = lines.find((line) => line.includes("\u203a Short task"));
      const border = lines.find((line) => line.includes("\u250c"));
      const tabs = lines.find(
        (line) => line.includes("Short task") && line.includes("A much longer task name")
      );
      const hint = lines.find((line) => line.includes("tab / shift+tab log"));
      const log = lines.find((line) => line.includes("line-39"));

      // Frame order: task block, then panel tabs, hints, and log viewport.
      expect(lines.indexOf(task)).toBeLessThan(lines.indexOf(border));
      expect(lines.indexOf(border)).toBeLessThan(lines.indexOf(tabs));
      expect(lines.indexOf(tabs)).toBeLessThan(lines.indexOf(hint));
      expect(lines.indexOf(hint)).toBeLessThan(lines.indexOf(log));

      // One outer edge for the task block/panel, one inset inside the panel.
      expect(border.indexOf("\u250c")).toBe(2);
      expect(tabs.indexOf("Short task")).toBe(4);
      expect(hint.indexOf("tab / shift+tab log")).toBe(4);
      expect(log.indexOf("line-39")).toBe(4);

      expect(task.indexOf("\u203a")).toBe(2);
      // One dependency level keeps its own indent.
      const longTask = lines.find((line) => line.includes("\u203a A much longer task name"));
      expect(longTask.indexOf("\u203a")).toBe(4);
      // Variable title lengths still share one right-side status column.
      expect(task.trimEnd().length).toBe(columns - 2);
      expect(longTask.trimEnd().length).toBe(columns - 2);

      // The panel stays inside the frame and keeps the log tail.
      expect(lines.length).toBeLessThanOrEqual(rows);
      expect(output).not.toContain("line-00");
      expect(output).toContain("line-39");
    }
  });

  test("shows one tab and only the honest ctrl-c hint when one task is active", () => {
    const tasks = [
      { id: "a", title: "Only task", depth: 0, status: "running", percent: null, logs: [] },
      { id: "b", title: "Finished task", depth: 0, status: "succeeded", percent: null, logs: [] },
    ];
    const output = renderToString(
      createElement(InstallView, {
        tasks,
        activeIds: ["a"],
        selectedId: "a",
        columns: 80,
        rows: 24,
        logLines: [],
      }),
      { columns: 80 }
    );

    expect(output.match(/Only task/g)).toHaveLength(2);
    expect(output).toContain("ctrl+c cancel");
    expect(output).not.toContain("tab / shift+tab log");
  });
});

describe("showInstall", () => {
  test("runs the engine and returns the actual task summary", async () => {
    const { stdin, stdout } = ttyStreams();
    const result = await showInstall({
      plan: plan([row("a"), row("b")]),
      stdin,
      stdout,
      run: async ({ onEvent }) => {
        onEvent({ type: "status", taskId: "a", status: "running" });
        onEvent({ type: "log", taskId: "a", stream: "stdout", text: "a log" });
        onEvent({ type: "status", taskId: "a", status: "succeeded" });
        onEvent({ type: "status", taskId: "b", status: "running" });
        onEvent({ type: "status", taskId: "b", status: "failed" });
      },
    });

    expect(result).toMatchObject({
      status: "failed",
      cancelled: false,
      completed: 1,
      total: 2,
      failed: ["b"],
    });
  });

  test("preserves engine summary metadata such as a restored rebuild", async () => {
    const { stdin, stdout } = ttyStreams();
    const result = await showInstall({
      plan: plan([row("a")]),
      stdin,
      stdout,
      run: async ({ onEvent }) => {
        onEvent({ type: "status", taskId: "a", status: "failed" });
        return { restored: true, rows: [{ id: "a", status: "failed" }] };
      },
    });

    expect(result).toMatchObject({ status: "failed", restored: true });
  });

  test("Ctrl-C restores the view, aborts the engine signal, and returns cancelled", async () => {
    const { stdin, stdout } = ttyStreams();
    let aborted = false;

    setTimeout(() => stdin.write("\u0003"), 100);
    const result = await showInstall({
      plan: plan([row("a")]),
      stdin,
      stdout,
      run: async ({ onEvent, signal }) => {
        onEvent({ type: "status", taskId: "a", status: "running" });
        await new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve();
          });
        });
      },
    });

    expect(aborted).toBe(true);
    expect(result).toMatchObject({ status: "cancelled", cancelled: true });
  });

  test("Ctrl-C keeps the view until the run has settled so recovery finishes before the summary", async () => {
    const { stdin, stdout } = ttyStreams();
    let settled = false;

    setTimeout(() => stdin.write("\u0003"), 100);
    const result = await showInstall({
      plan: plan([row("a")]),
      stdin,
      stdout,
      run: async ({ signal }) => {
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        // Draining the aborted task and restoring a backup happen after the abort.
        await new Promise((resolve) => setTimeout(resolve, 100));
        settled = true;
      },
    });

    expect(settled).toBe(true);
    expect(result).toMatchObject({ status: "cancelled", cancelled: true });
  });

  test("an external abort restores the view and returns cancelled", async () => {
    const { stdin, stdout } = ttyStreams();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);

    const result = await showInstall({
      plan: plan([row("a")]),
      stdin,
      stdout,
      signal: controller.signal,
      run: async ({ onEvent, signal }) => {
        onEvent({ type: "status", taskId: "a", status: "running" });
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      },
    });

    expect(result).toMatchObject({ status: "cancelled", cancelled: true });
  });

  test("an engine error is reported as a failed summary", async () => {
    const { stdin, stdout } = ttyStreams();
    const result = await showInstall({
      plan: plan([row("a")]),
      stdin,
      stdout,
      run: async () => {
        throw new Error("adapter exploded");
      },
    });

    expect(result).toMatchObject({ status: "failed", error: "adapter exploded" });
  });
});
