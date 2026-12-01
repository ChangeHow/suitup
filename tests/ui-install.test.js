import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { showInstall } from "../src/setup/stages/session.js";
import { InstallView } from "../src/setup/stages/install/install-view.js";
import {
  activeTasks,
  applyInstallEvent,
  createInstallState,
  summarizeInstall,
  taskLogEntries,
} from "../src/setup/stages/install/install.js";
import { visibleScreen } from "./helpers.js";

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

  test("summarizes actual statuses", () => {
    const rows = Array.from({ length: 8 }, (_, index) => row(`task-${index}`));
    const state = createInstallState(plan(rows));

    let running = applyInstallEvent(state, { type: "status", taskId: "task-6", status: "running" });
    running = applyInstallEvent(running, { type: "status", taskId: "task-4", status: "failed" });
    expect(summarizeInstall(running)).toMatchObject({ status: "failed", failed: ["task-4"] });
    expect(summarizeInstall(running, { cancelled: true })).toMatchObject({
      status: "cancelled",
      cancelled: true,
    });
  });
});

describe("install screen", () => {
  test("shows failures and dependency skips even without subprocess output", () => {
    let state = createInstallState(plan([
      { ...row("ghostty"), title: "Ghostty App" },
      { ...row("theme", ["ghostty"]), title: "Ghostty theme" },
    ]));
    state = applyInstallEvent(state, {
      type: "status",
      taskId: "ghostty",
      status: "failed",
      error: "Fixture download failed (503 Service Unavailable).",
    });
    state = applyInstallEvent(state, {
      type: "status",
      taskId: "theme",
      status: "skipped",
      reason: "dependency-failed",
    });
    const screen = (focusIndex) => renderToString(
      createElement(InstallView, { tasks: state.tasks, focusIndex }),
      { columns: 80 },
    );

    expect(screen(0)).toContain("Fixture download failed (503 Service Unavailable).");
    expect(screen(1)).toContain("Skipped because Ghostty App failed.");
  });

  test.each([[80, 24, 8], [100, 32, 12], [152, 40, 16], [52, 18, 5]])(
    "splits the setup body between tasks and logs at %i×%i",
    (columns, rows, expectedHeight) => {
      const state = createInstallState(plan(Array.from({ length: 25 }, (_, index) => row(`task-${index}`))));
      const lines = renderToString(
        createElement(InstallView, { tasks: state.tasks, columns, rows: rows - 2 }),
        { columns },
      ).split("\n");
      const top = lines.findIndex((line) => line.includes("┌"));
      const bottom = lines.findIndex((line) => line.includes("└"));
      expect(lines.slice(0, top).filter((line) => line.includes("· TASK-"))).toHaveLength(expectedHeight);
      expect(bottom - top + 1).toBe(expectedHeight);
      expect(lines[bottom + 1]).toMatch(/ctrl\+c/i);
      expect(lines[1]).toContain("0/25 processed · 0 running · 25 waiting");
      expect(lines[2]).toContain("Running: none");
      expect(lines).toHaveLength(rows - 2);
    },
  );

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
        focusIndex: 1,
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
          focusIndex: 1,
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
        (line) => line.includes("Selected") && line.includes("Running")
      );
      const hint = lines.find((line) => line.includes("tab / shift+tab log"));
      const log = lines.find((line) => line.includes("line-39"));

      // Frame order: task block, then panel tabs and logs, then fixed hints.
      expect(lines.indexOf(task)).toBeLessThan(lines.indexOf(border));
      expect(lines.indexOf(border)).toBeLessThan(lines.indexOf(tabs));
      expect(lines.indexOf(tabs)).toBeLessThan(lines.indexOf(log));
      expect(lines.indexOf(log)).toBeLessThan(lines.indexOf(hint));

      // One outer edge for the task block/panel, one inset inside the panel.
      expect(border.indexOf("\u250c")).toBe(2);
      expect(tabs.indexOf("Selected")).toBe(4);
      expect(hint.indexOf("↑/↓ tasks")).toBe(2);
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

  test("Running shows concurrent output and remains available when nothing is running", () => {
    let state = createInstallState(plan([row("a"), row("b"), row("c")]));
    state = applyInstallEvent(state, { type: "status", taskId: "a", status: "running" });
    state = applyInstallEvent(state, { type: "status", taskId: "b", status: "running" });
    state = applyInstallEvent(state, { type: "log", taskId: "a", stream: "stdout", text: "first output" });
    state = applyInstallEvent(state, { type: "log", taskId: "b", stream: "stderr", text: "second output" });
    const screen = (tasks) => renderToString(createElement(InstallView, {
      tasks, focusIndex: 2, logTab: "running", columns: 80, rows: 24,
    }), { columns: 80 });
    const running = screen(state.tasks);
    expect(running).toContain("Selected Running");
    expect(running).toContain("A: first output");
    expect(running).toContain("B: second output");
    state = applyInstallEvent(state, { type: "status", taskId: "a", status: "succeeded" });
    state = applyInstallEvent(state, { type: "status", taskId: "b", status: "succeeded" });
    expect(screen(state.tasks)).toContain("No tasks running.");
  });

  test("keeps both log tabs available when only the selected task is active", () => {
    const tasks = [
      { id: "a", title: "Only task", depth: 0, status: "running", percent: null, logs: [] },
      { id: "b", title: "Finished task", depth: 0, status: "succeeded", percent: null, logs: [] },
    ];
    const output = renderToString(
      createElement(InstallView, {
        tasks,
        columns: 80,
        rows: 24,
        logLines: [],
      }),
      { columns: 80 }
    );

    expect(output).toContain("Running: Only task");
    expect(output).toContain("Selected Running · Only task");
    expect(output).toContain("ctrl+c cancel");
    expect(output).toContain("tab / shift+tab log");
  });
});

describe("showInstall", () => {
  test("scrolls to queued and failed tasks without losing the selected log as the run advances", async () => {
    const { stdin, stdout } = ttyStreams();
    let output = "";
    stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    const frame = () => visibleScreen(output, 80, 24).join("\n");
    const expectFrame = (text) => vi.waitFor(() => expect(frame()).toContain(text));
    const press = async (key, text) => {
      stdin.write(key);
      await expectFrame(text);
    };
    const rows = Array.from({ length: 12 }, (_, index) => row(`task-${index}`));
    rows[1].title = "OpenChamber";
    let emit;
    const session = showInstall({
      plan: plan(rows),
      stdin,
      stdout,
      run: async ({ onEvent, signal }) => {
        emit = onEvent;
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      },
    });
    const status = (task, status, percent) =>
      emit({ type: "status", taskId: `task-${task}`, status, percent });
    const log = (task, text, stream = "stdout") =>
      emit({ type: "log", taskId: `task-${task}`, stream, text });

    try {
      await expectFrame("Selected Running · TASK-0");
      expect(frame()).not.toContain("TASK-11");
      status(0, "succeeded");
      log(1, "OpenChamber installer failed", "stderr");
      status(1, "failed");
      status(9, "running", 42);
      log(9, "active task log");
      await expectFrame("active task log");
      expect(frame()).toContain("42%");

      await press("\u001b[B", "Selected Running · TASK-10");
      await press("\u001b[B", "Selected Running · TASK-11");
      expect(frame()).toMatch(/^  · TASK-11\s+waiting$/m);
      expect(frame().split("\n").filter((line) => /^  [·›✓✗–] /.test(line))).toHaveLength(9);
      expect(frame()).toContain("2/12 processed · 1 running · 9 waiting");
      expect(frame()).toContain("Running: TASK-9");
      expect(frame()).toContain("↑/↓ tasks");
      expect(frame()).toContain("pgup/pgdn page");
      expect(frame()).toContain("ctrl+c cancel");
      expect(frame()).not.toContain("TASK-0");

      status(9, "succeeded");
      status(2, "running");
      log(2, "different task started");
      await vi.waitFor(() => expect(frame()).toMatch(/TASK-9\s+done/));
      expect(frame()).toContain("Selected Running · TASK-11");
      expect(frame()).toContain("3/12 processed · 1 running · 8 waiting");
      expect(frame()).toContain("Running: TASK-2");
      expect(frame()).not.toMatch(/^  › TASK-2\s+installing$/m);
      await press("\u001b[5~", "Selected Running · TASK-2");
      await press("\u001b[6~", "Selected Running · TASK-11");
      await press("\u001b[5~", "Selected Running · TASK-2");
      await press("\u001b[A", "Selected Running · OpenChamber");
      await expectFrame("OpenChamber installer failed");
      expect(frame()).toMatch(/^  ✗ OpenChamber\s+failed$/m);
      status(10, "running", 70);
      log(1, "failure details arrived");
      await expectFrame("failure details arrived");
      expect(frame()).toContain("Selected Running · OpenChamber");
      expect(frame()).toContain("3/12 processed · 2 running · 7 waiting");
      expect(frame()).toContain("Running: TASK-2, TASK-10");
      expect(frame()).not.toMatch(/^  › TASK-10/m);
      expect(frame()).not.toContain("different task started");

      await press("\u001b[A", "Selected Running · TASK-0");
      await press("\t", "different task started");
      expect(frame()).toContain("TASK-2: different task started");
      expect(frame()).toContain("Running: TASK-2, TASK-10");
      await press("\u001b[Z", "Selected Running · TASK-0");
      expect(frame()).not.toContain("different task started");
      expect(frame()).toContain("tab / shift+tab log");
    } finally {
      stdin.write("\u0003");
      await session;
    }
    await expect(session).resolves.toMatchObject({ status: "cancelled", failed: ["task-1"] });
  });

  test("ctrl+n and ctrl+p move the selected task like down and up", async () => {
    const { stdin, stdout } = ttyStreams();
    let output = "";
    stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    const frame = () => visibleScreen(output, 80, 24).join("\n");
    const rows = Array.from({ length: 3 }, (_, index) => row(`task-${index}`));
    const session = showInstall({
      plan: plan(rows),
      stdin,
      stdout,
      run: async ({ signal }) => {
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      },
    });
    try {
      await vi.waitFor(() => expect(frame()).toContain("Selected Running · TASK-0"));
      stdin.write("\u000e");
      await vi.waitFor(() => expect(frame()).toContain("Selected Running · TASK-1"));
      stdin.write("\u000e");
      await vi.waitFor(() => expect(frame()).toContain("Selected Running · TASK-2"));
      stdin.write("\u0010");
      await vi.waitFor(() => expect(frame()).toContain("Selected Running · TASK-1"));
    } finally {
      stdin.write("\u0003");
      await session;
    }
    await expect(session).resolves.toMatchObject({ status: "cancelled" });
  });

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
