import { createElement as h, useState, useSyncExternalStore } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { truncate } from "../../shared/text.js";
import { activeTasks, taskLogEntries, visibleTasks } from "./install.js";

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
  activeIds,
  selectedId,
  logLines,
  columns = 80,
  rows = 24,
  interrupted = false,
}) {
  const width = Math.max(30, columns);
  const taskWidth = Math.max(20, width - 4);
  const barWidth = width >= 90 ? 10 : 8;
  const topRows = visibleTasks(tasks, 5);
  const panelHeight = Math.max(8, rows - topRows.length - 3);
  const logHeight = Math.max(3, panelHeight - 5);
  const active = tasks.filter((task) => activeIds.includes(task.id));
  const current = tasks.find((task) => task.id === selectedId) ?? active[0] ?? null;
  const lines = (logLines ?? taskLogEntries(current)).slice(-logHeight);
  const hint = interrupted
    ? "interrupted \u2014 waiting for running tasks to stop"
    : active.length > 1
      ? "tab / shift+tab log  \u00b7  ctrl+c cancel"
      : "ctrl+c cancel";

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(
      Box,
      { flexDirection: "column", width: taskWidth },
      ...topRows.map((task) => {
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
          Text,
          { key: task.id, wrap: "truncate" },
          h(Text, { color: statusColor(task.status) }, mark),
          h(Text, { color: theme.text }, title),
          progress
            ? h(
                Text,
                { color: task.status === "running" ? theme.muted : statusColor(task.status) },
                `${" ".repeat(gap)}${progress}`
              )
            : null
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
        Box,
        { flexDirection: "row", height: 1 },
        ...active.map((task) => {
          const selected = task.id === selectedId;
          return h(
            Text,
            {
              key: `tab:${task.id}`,
              backgroundColor: selected ? theme.surface : undefined,
              color: selected ? theme.accent : theme.muted,
            },
            `${truncate(task.title, 24)}  `
          );
        })
      ),
      h(Text, { color: theme.faint }, hint),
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
  const [selectedId, setSelectedId] = useState(null);
  const active = activeTasks(state.tasks);
  const effectiveId =
    active.find((task) => task.id === selectedId)?.id ?? active[0]?.id ?? null;

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onCancel();
      return;
    }

    if (active.length < 2) return;

    const currentIndex = Math.max(0, active.findIndex((task) => task.id === effectiveId));
    if (key.tab) {
      const direction = key.shift ? -1 : 1;
      const next = (currentIndex + direction + active.length) % active.length;
      setSelectedId(active[next].id);
    }
  });

  return h(InstallView, {
    tasks: state.tasks,
    activeIds: active.map((task) => task.id),
    selectedId: effectiveId,
    columns,
    rows,
    interrupted: state.interrupted === true,
  });
}
