import { createElement as h, useState, useSyncExternalStore } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { truncate } from "../../shared/text.js";
import { activeTasks, installTaskAnchor, taskLogEntries } from "./install.js";

function taskViewportSize(rows) {
  // Reserve the rest of the body for padding and the log panel.
  return Math.max(1, Math.min(5, rows - 11));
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
  return "";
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
  const viewportSize = taskViewportSize(rows);
  const start = taskWindowStart(focusIndex, viewportSize, tasks.length, scrollOffset);
  const topRows = tasks.slice(start, start + viewportSize);
  const panelHeight = Math.max(6, rows - topRows.length - 3);
  const logHeight = panelHeight - 5;
  const active = activeTasks(tasks);
  const current = tasks[focusIndex];
  const tabs = current ? [current, ...active.filter((task) => task.id !== current.id)] : [];
  const lines = (logLines ?? taskLogEntries(current)).slice(-logHeight);
  const hints = [];
  if (tasks.length > 1) hints.push("↑/↓ tasks");
  if (tasks.length > viewportSize) hints.push("pgup/pgdn page");
  if (tabs.length > 1) hints.push("tab / shift+tab log");
  hints.push("ctrl+c cancel");
  const footer = interrupted
    ? "interrupted \u2014 waiting for running tasks to stop"
    : hints.join("  \u00b7  ");

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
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
        marginTop: 1,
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
      h(Text, { color: theme.faint, wrap: "truncate-end" }, footer),
      h(
        Box,
        { flexDirection: "column", height: logHeight, marginTop: 1 },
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
    )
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
  const viewportSize = taskViewportSize(rows);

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
        const distance = page ? viewportSize : 1;
        const direction = key.upArrow || key.pageUp ? -1 : 1;
        next = Math.max(0, Math.min(index + direction * distance, tasks.length - 1));
      }
      if (next === index) return previous;
      const offset = taskWindowStart(index, viewportSize, tasks.length, previous?.offset);
      return { index: next, offset: taskWindowStart(next, viewportSize, tasks.length, offset) };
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
