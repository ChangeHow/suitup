import { stripVTControlCharacters } from "node:util";
import { wrapLine } from "../../shared/text.js";
import { rowsWithDepth, skipReasonDetail } from "../review/plan-view.js";

/** Build the initial per-task install model from the resolved plan. */
export function createInstallState(plan) {
  return {
    tasks: rowsWithDepth(plan.rows).map((row) => ({
      id: row.id,
      title: row.title,
      depth: row.depth,
      dependencies: row.dependencies ?? [],
      status: "pending",
      percent: null,
      logs: [],
    })),
    runError: null,
  };
}

function validPercent(value) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value)))
    : null;
}

/** Apply one immutable engine event to the install model. */
export function applyInstallEvent(state, event) {
  if (!event || (event.type !== "status" && event.type !== "log")) return state;

  if (event.type === "log") {
    return {
      ...state,
      tasks: state.tasks.map((task) =>
        task.id === event.taskId
          ? { ...task, logs: [...task.logs, { stream: event.stream, text: safeTaskText(event.text) }].slice(-400) }
          : task
      ),
    };
  }

  return {
    ...state,
    tasks: state.tasks.map((task) => {
      if (task.id !== event.taskId) return task;
      const percent = validPercent(event.percent);
      return {
        ...task,
        status: event.status,
        percent: percent ?? task.percent,
        error: event.error ? safeTaskText(event.error) : undefined,
        reason: event.status === "skipped" ? event.reason : undefined,
        ...(event.backup && { backup: event.backup }),
      };
    }),
  };
}

export function activeTasks(tasks) {
  return tasks.filter((task) => task.status === "running");
}

/** Follow the first running task, or the last non-pending task in plan order. */
export function installTaskAnchor(tasks) {
  const firstRunning = tasks.findIndex((task) => task.status === "running");
  if (firstRunning !== -1) return firstRunning;
  return tasks.reduce(
    (last, task, index) => (task.status !== "pending" ? index : last),
    0
  );
}

function safeTaskText(value) {
  return stripVTControlCharacters(String(value ?? ""))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    .replace(/https?:\/\/[^\s<>"'`]+/gi, (url) => {
      try {
        return new URL(url).origin;
      } catch {
        return "[URL omitted]";
      }
    })
    .replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 [redacted]")
    .replace(
      /(\b(?:password|passwd|authorization|(?:access[_-]?)?token|secret|api[_-]?key)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
      "$1[redacted]",
    );
}

/** Fit a diagnostic and its manual instructions without surfacing a stack trace. */
export function taskDiagnosticLines(message, width, limit = 6) {
  const text = safeTaskText(message).split(/\r?\n[ \t]+at /, 1)[0].trim();
  if (!text) return [];
  const lines = wrapLine(text.slice(0, 2000), width);
  const visible = lines.slice(0, limit);
  if (lines.length > limit || text.length > 2000) {
    visible[visible.length - 1] = `${visible.at(-1).slice(0, width - 1)}…`;
  }
  return visible;
}

export function taskSkipExplanation(task, tasks) {
  if (task.error) {
    return task.reason === "cancelled" ? task.error : `Manual setup required. ${task.error}`;
  }
  if (task.reason === "dependency-failed" || task.reason === "dependency-skipped") {
    const status = task.reason === "dependency-failed" ? "failed" : "skipped";
    const dependency = task.dependencies?.map((id) => tasks.find((item) => item.id === id))
      .find((item) => item?.status === status);
    if (status === "failed") return `Skipped because ${dependency?.title ?? "a dependency"} failed.`;
    return `Skipped because ${dependency?.title ?? "a dependency"} was skipped.`;
  }
  if (task.reason === "cancelled") return "Skipped because the run was interrupted.";
  if (!task.reason || task.reason === "skipped") return "Skipped.";
  return `Skipped: ${skipReasonDetail({ decision: { reason: task.reason } })}.`;
}

export function taskLogEntries(task) {
  if (!task) return [];
  const entries = [];
  for (const chunk of task.logs) {
    const lines = String(chunk.text ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n");
    // A terminating delimiter closes the preceding line, not another blank row.
    if (lines.at(-1) === "") lines.pop();
    for (const line of lines) entries.push({ stream: chunk.stream, text: line });
  }
  return entries;
}

/** Aggregate the actual events into the model G prints after the terminal is restored. */
export function summarizeInstall(state, { cancelled = false } = {}) {
  const tasks = state.tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    percent: task.percent,
    ...(task.error && { error: task.error }),
    ...(task.reason && { reason: task.reason }),
    ...(task.backup && { backup: task.backup }),
  }));
  const failed = tasks.filter((task) => task.status === "failed").map((task) => task.id);
  const completed = tasks.filter((task) => task.status === "succeeded").length;
  const summary = {
    status: cancelled ? "cancelled" : failed.length > 0 || state.runError ? "failed" : "succeeded",
    cancelled: Boolean(cancelled),
    completed,
    total: tasks.length,
    failed,
    tasks,
  };
  if (state.runError) summary.error = state.runError;
  return summary;
}

/** Small external store so the engine and Ink subscribe to the same actual events. */
export function createInstallStore(plan) {
  let state = createInstallState(plan);
  const listeners = new Set();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    apply(event) {
      const next = applyInstallEvent(state, event);
      if (next === state) return;
      state = next;
      emit();
    },
    fail(error) {
      state = { ...state, runError: String(error?.message ?? error) };
      emit();
    },
    /** The run was interrupted; tasks are still draining. */
    interrupt() {
      if (state.interrupted) return;
      state = { ...state, interrupted: true };
      emit();
    },
  };
}
