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

function installLayout(rows) {
  const paddingY = rows >= 14 ? 1 : 0;
  const gap = paddingY;
  // Reserve two overview rows and the footer, then split the two panes.
  const available = rows - 3 - 2 * paddingY - gap;
  const taskCapacity = Math.max(1, Math.floor(available / 2));
  return { paddingY, gap, taskCapacity, logCapacity: available - taskCapacity };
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

export function InstallView({
  tasks,
  focusIndex = installTaskAnchor(tasks),
  scrollOffset,
  logLines,
  columns = 80,
  rows = 24,
  interrupted = false,
}) {
  const width = Math.max(30, columns);
  const taskWidth = Math.max(20, width - 4);
  const barWidth = width >= 90 ? 10 : 8;
  const { paddingY, gap, taskCapacity, logCapacity } = installLayout(rows);
  const start = taskWindowStart(focusIndex, taskCapacity, tasks.length, scrollOffset);
  const topRows = tasks.slice(start, start + taskCapacity);
  const panelHeight = Math.max(4, Math.min(logCapacity, Math.max(8, topRows.length)));
  const logHeight = panelHeight - 3;
  const active = activeTasks(tasks);
  const current = tasks[focusIndex];
  const tabs = current ? [current, ...active.filter((task) => task.id !== current.id)] : [];
  const failed = current?.status === "failed";
  const diagnosis = failed
    ? current.error || "No error details were reported."
    : current?.status === "skipped" ? taskSkipExplanation(current, tasks) : "";
  const details = taskDiagnosticLines(diagnosis, taskWidth - 4, Math.min(6, logHeight));
  const remainingLogLines = logHeight - details.length;
  const lines = remainingLogLines > 0 ? (logLines ?? taskLogEntries(current)).slice(-remainingLogLines) : [];
  const narrow = taskWidth < 67;
  const hints = [];
  if (tasks.length > 1) hints.push(narrow ? "↑/↓" : "↑/↓ tasks");
  if (tasks.length > taskCapacity) hints.push(narrow ? "PgUp/Dn" : "pgup/pgdn page");
  if (tabs.length > 1) hints.push(narrow ? "Tab" : "tab / shift+tab log");
  hints.push(narrow ? "Ctrl+C" : "ctrl+c cancel");
  const footer = interrupted
    ? "interrupted \u2014 waiting for running tasks to stop"
    : hints.join(narrow ? " " : "  \u00b7  ");
  const activeTitleWidth = Math.max(7, Math.floor((taskWidth - 9) / Math.max(1, active.length)) - 2);
  const runningNames = active.map((task) => truncate(task.title, activeTitleWidth)).join(", ");

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY, width },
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
        const gap = progress
          ? Math.max(2, taskWidth - mark.length - title.length - progress.length)
          : 0;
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
                  `${" ".repeat(gap)}${progress}`
                )
              : null
          )
        );
      })
    ),
    h(
      Box,
      {
        flexDirection: "column",
        borderStyle: "single",
        borderColor: theme.border,
        height: panelHeight,
        marginTop: gap,
        paddingX: 1,
        width: taskWidth,
      },
      h(
        Text,
        { wrap: "truncate-end" },
        h(Text, { color: theme.muted }, "Log: "),
        ...tabs.map((task) => {
          const selected = task.id === current.id;
          return h(
            Text,
            {
              key: `tab:${task.id}`,
              backgroundColor: selected ? theme.surface : undefined,
              color: selected ? theme.accent : theme.muted,
            },
            selected ? truncate(task.title, taskWidth - 9) : `  ${truncate(task.title, 24)}`
          );
        })
      ),
      h(
        Box,
        { flexDirection: "column", height: logHeight },
        ...details.map((detail, index) =>
          h(Text, {
            key: `detail:${index}`,
            color: failed ? theme.red : theme.muted,
            wrap: "truncate-end",
          }, detail)
        ),
        ...lines.map((entry, index) =>
          h(
            Text,
            {
              key: `log:${index}`,
              color: entry.stream === "stderr" ? theme.red : theme.text,
              wrap: "truncate",
            },
            truncate(entry.text, width - 8)
          )
        )
      )
    ),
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
  const followIndex = installTaskAnchor(tasks);
  const { taskCapacity } = installLayout(rows);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onCancel();
      return;
    }

    const page = key.pageUp || key.pageDown;
    if (tasks.length < 2 || !(key.tab || key.upArrow || key.downArrow || page)) return;

    setManualFocus((previous) => {
      const index = previous?.index ?? followIndex;
      let next;
      if (key.tab) {
        const active = activeTasks(tasks);
        if (active.length === 0) return previous;
        const current = active.findIndex((task) => task.id === tasks[index].id);
        const direction = key.shift ? -1 : 1;
        const start = current === -1 && key.shift ? 0 : current;
        const target = active[(start + direction + active.length) % active.length];
        next = tasks.indexOf(target);
      } else {
        const distance = page ? taskCapacity : 1;
        const direction = key.upArrow || key.pageUp ? -1 : 1;
        next = Math.max(0, Math.min(index + direction * distance, tasks.length - 1));
      }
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
  });
}
