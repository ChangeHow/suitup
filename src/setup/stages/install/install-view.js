import { createElement as h, useState, useSyncExternalStore } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { truncate } from "../../shared/text.js";
import {
  activeTasks,
  installTaskAnchor,
  taskDiagnosticLines,
  taskLogEntries,
  taskSkipExplanation,
} from "./install.js";

function installLayout(rows, columns) {
  const paddingY = rows >= 14 ? 1 : 0;
  const gap = paddingY;
  const framed = rows >= 9 && columns >= 20;
  const panelChrome = framed ? 3 : 1;
  // Reserve two overview rows and the footer, then split the two panes.
  const available = Math.max(0, rows - 3 - 2 * paddingY - gap);
  const taskCapacity = Math.min(Math.floor(available / 2), Math.max(0, available - panelChrome - 2));
  return { paddingY, gap, framed, panelChrome, taskCapacity, logCapacity: available - taskCapacity };
}

function taskWindowStart(focus, size, total, offset = focus - Math.floor(size / 2)) {
  const start = Math.min(offset, focus, total - size);
  return Math.max(0, start, focus - size + 1);
}

function statusMark(status) {
  if (status === "running") return "\u203a";
  if (status === "succeeded") return "\u2713";
  if (status === "failed") return "\u2717";
  if (status === "skipped") return "\u2013";
  return "\u00b7";
}

function statusColor(status) {
  if (status === "running") return theme.accent;
  if (status === "succeeded") return theme.green;
  if (status === "failed") return theme.red;
  if (status === "skipped") return theme.muted;
  return theme.faint;
}

function progressText(task, barWidth) {
  if (task.status === "running") {
    if (task.percent === null) return "installing";
    if (barWidth === 0) return `${task.percent}%`;
    const filled = Math.round((task.percent / 100) * barWidth);
    return `[${"#".repeat(filled)}${"-".repeat(barWidth - filled)}] ${String(task.percent).padStart(3)}%`;
  }
  if (task.status === "failed") return "failed";
  if (task.status === "skipped") return "skipped";
  if (task.status === "succeeded") return "done";
  return "waiting";
}

function terminalCounts(tasks, active, width) {
  const waiting = tasks.filter((task) => task.status === "pending").length;
  const processed = tasks.length - waiting - active.length;
  const summary = `${processed}/${tasks.length} processed · ${active.length} running · ${waiting} waiting`;
  return summary.length <= width ? summary : `${processed}/${tasks.length} done  ${active.length} run  ${waiting} wait`;
}

function runningLogEntries(active, height) {
  const tails = active.map((task) => taskLogEntries(task).slice(-height));
  const visible = active.map(() => []);
  let room = height;
  // Take one line from each task before taking another from a chatty task.
  for (let depth = 1; depth <= height && room > 0; depth++) {
    for (let index = 0; index < active.length && room > 0; index++) {
      const entry = tails[index].at(-depth) ??
        (depth === 1 ? { text: "No output yet.", muted: true } : null);
      if (!entry) continue;
      visible[index].push(entry);
      room--;
    }
  }
  return visible.flatMap((entries, index) => {
    const task = active[index];
    const label = active.length > 1 ? `${index + 1} ${task.title}` : task.title;
    return entries.reverse().map((entry) => ({ ...entry, label }));
  });
}

export function InstallView({
  tasks,
  focusIndex = installTaskAnchor(tasks),
  scrollOffset,
  logLines,
  columns = 80,
  rows = 24,
  interrupted = false,
  logTab = "selected",
}) {
  const paddingX = columns >= 24 ? 2 : 0;
  const taskWidth = columns - 2 * paddingX;
  const barWidth = taskWidth >= 86 ? 10 : taskWidth >= 30 ? 8 : 0;
  const { paddingY, gap, framed, panelChrome, taskCapacity, logCapacity } = installLayout(rows, columns);
  const start = taskWindowStart(focusIndex, taskCapacity, tasks.length, scrollOffset);
  const topRows = tasks.slice(start, start + taskCapacity);
  const panelHeight = Math.min(logCapacity, Math.max(8, topRows.length));
  const logHeight = Math.max(0, panelHeight - panelChrome);
  const logWidth = taskWidth - (framed ? 4 : 0);
  const active = activeTasks(tasks);
  const current = tasks[focusIndex];
  const showingRunning = logTab === "running";
  const failed = current?.status === "failed";
  const diagnosis = failed
    ? current.error || "No error details were reported."
    : current?.status === "skipped" ? taskSkipExplanation(current, tasks) : "";
  const details = !showingRunning && logHeight > 0
    ? taskDiagnosticLines(diagnosis, logWidth, Math.min(6, logHeight))
    : [];
  const remainingLogLines = logHeight - details.length;
  const lines = remainingLogLines === 0 ? [] : showingRunning
    ? runningLogEntries(active, remainingLogLines)
    : (logLines ?? taskLogEntries(current)).slice(-remainingLogLines);
  const emptyLog = showingRunning ? "No tasks running." : current ? "No output yet." : "No task selected.";
  const narrow = taskWidth < 67;
  const hints = [];
  if (tasks.length > 1) hints.push(narrow ? "↑/↓" : "↑/↓ tasks");
  if (tasks.length > taskCapacity) hints.push(narrow ? "PgUp/Dn" : "pgup/pgdn page");
  hints.push(narrow ? "Tab" : "tab / shift+tab log");
  hints.push(narrow ? "Ctrl+C" : "ctrl+c cancel");
  const controls = hints.join(narrow ? " " : "  \u00b7  ");
  const footer = interrupted
    ? "interrupted \u2014 waiting for running tasks to stop"
    : controls.length <= taskWidth ? controls : "Tab · Ctrl+C";
  const activeTitleWidth = Math.max(7, Math.floor((taskWidth - 9) / Math.max(1, active.length)) - 2);
  const runningNames = active.map((task) => truncate(task.title, activeTitleWidth)).join(", ");

  return h(
    Box,
    { flexDirection: "column", paddingX, paddingY, width: columns },
    h(Text, { bold: true, color: theme.text, wrap: "truncate-end" }, terminalCounts(tasks, active, taskWidth)),
    h(Text, { color: active.length ? theme.accent : theme.muted, wrap: "truncate-end" }, `Running: ${runningNames || "none"}`),
    h(
      Box,
      { flexDirection: "column", width: taskWidth },
      ...topRows.map((task) => {
        const focused = task.id === current?.id;
        const indent = "  ".repeat(task.depth ?? 0);
        const progress = progressText(task, barWidth);
        const mark = `${indent}${statusMark(task.status)} `;
        const titleWidth = Math.max(
          8,
          taskWidth - mark.length - (progress ? progress.length + 2 : 0)
        );
        const title = truncate(task.title, titleWidth);
        const statusGap = Math.max(2, taskWidth - mark.length - title.length - progress.length);
        return h(
          Box,
          { key: task.id, backgroundColor: focused ? theme.focus : undefined },
          h(
            Text,
            { wrap: "truncate" },
            h(Text, { color: statusColor(task.status) }, mark),
            h(Text, { bold: focused, color: theme.text }, title),
            progress
              ? h(
                  Text,
                  { color: task.status === "running" ? theme.muted : statusColor(task.status) },
                  `${" ".repeat(statusGap)}${progress}`
                )
              : null
          )
        );
      })
    ),
    panelHeight > 0 ? h(
      Box,
      {
        flexDirection: "column",
        borderStyle: framed ? "single" : undefined,
        borderColor: theme.border,
        height: panelHeight,
        marginTop: gap,
        paddingX: framed ? 1 : 0,
        width: taskWidth,
      },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, {
          backgroundColor: showingRunning ? undefined : theme.surface,
          color: showingRunning ? theme.muted : theme.accent,
        }, "Selected"),
        " ",
        h(Text, {
          backgroundColor: showingRunning ? theme.surface : undefined,
          color: showingRunning ? theme.accent : theme.muted,
        }, "Running"),
        !showingRunning && current && logWidth > 21
          ? h(Text, { color: theme.muted }, ` · ${truncate(current.title, logWidth - 19)}`)
          : null
      ),
      logHeight > 0 ? h(
        Box,
        { flexDirection: "column", height: logHeight },
        ...details.map((detail, index) =>
          h(Text, {
            key: `detail:${index}`,
            color: failed ? theme.red : theme.muted,
            wrap: "truncate-end",
          }, detail)
        ),
        ...lines.map((entry, index) => {
          const prefix = entry.label ? `${truncate(entry.label, Math.floor(logWidth / 2))}: ` : "";
          return h(
            Text,
            { key: `log:${index}`, wrap: "truncate-end" },
            prefix ? h(Text, { color: theme.accent }, prefix) : null,
            h(Text, { color: entry.stream === "stderr" ? theme.red : entry.muted ? theme.muted : theme.text },
              truncate(entry.text, logWidth - prefix.length))
          );
        }),
        details.length === 0 && lines.length === 0
          ? h(Text, { color: theme.muted, wrap: "truncate-end" }, emptyLog)
          : null
      ) : null
    ) : null,
    h(Text, { color: theme.faint, wrap: "truncate-end" }, footer)
  );
}

export function InstallScreen({
  store,
  onCancel,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const { tasks } = state;
  const [manualFocus, setManualFocus] = useState(null);
  const [logTab, setLogTab] = useState("selected");
  const followIndex = installTaskAnchor(tasks);
  const { taskCapacity } = installLayout(rows, columns);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onCancel();
      return;
    }
    if (key.tab) {
      setLogTab((tab) => tab === "selected" ? "running" : "selected");
      return;
    }

    const page = key.pageUp || key.pageDown;
    const moveUp = key.upArrow || (key.ctrl && input === "p");
    const moveDown = key.downArrow || (key.ctrl && input === "n");
    if (tasks.length < 2 || !(moveUp || moveDown || page)) return;

    setManualFocus((previous) => {
      const index = previous?.index ?? followIndex;
      const distance = page ? Math.max(1, taskCapacity) : 1;
      const direction = moveUp || key.pageUp ? -1 : 1;
      const next = Math.max(0, Math.min(index + direction * distance, tasks.length - 1));
      if (next === index) return previous;
      const offset = taskWindowStart(index, taskCapacity, tasks.length, previous?.offset);
      return { index: next, offset: taskWindowStart(next, taskCapacity, tasks.length, offset) };
    });
  });

  return h(InstallView, {
    tasks,
    focusIndex: manualFocus?.index ?? followIndex,
    scrollOffset: manualFocus?.offset,
    columns,
    rows,
    interrupted: state.interrupted === true,
    logTab,
  });
}
