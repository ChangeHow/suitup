import { rowsWithDepth } from "../review/plan-view.js";

/** Build the initial per-task install model from the resolved plan. */
export function createInstallState(plan) {
  return {
    tasks: rowsWithDepth(plan.rows).map((row) => ({
      id: row.id,
      title: row.title,
      depth: row.depth,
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
          ? { ...task, logs: [...task.logs, { stream: event.stream, text: event.text }].slice(-400) }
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
      };
    }),
  };
}

export function activeTasks(tasks) {
  return tasks.filter((task) => task.status === "running");
}

/** At most five contiguous plan rows, anchored on the first running task. */
export function visibleTasks(tasks, max = 5) {
  if (tasks.length <= max) return tasks;
  const firstRunning = tasks.findIndex((task) => task.status === "running");
  const lastProgress = tasks.reduce(
    (last, task, index) => (task.status !== "pending" ? index : last),
    0
  );
  const anchor = firstRunning === -1 ? lastProgress : firstRunning;
  const start = Math.max(0, Math.min(anchor - Math.floor(max / 2), tasks.length - max));
  return tasks.slice(start, start + max);
}

export function taskLogEntries(task) {
  if (!task) return [];
  const entries = [];
  for (const chunk of task.logs) {
    const lines = String(chunk.text ?? "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n");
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
