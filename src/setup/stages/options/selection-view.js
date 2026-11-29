import { createElement as h, useEffect, useMemo, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { resolveRequiredEntries } from "../../dependencies.js";
import { isSpotlightLauncher, SPOTLIGHT_SHORTCUT_ID } from "../../plan.js";
import { wrapLine } from "../../shared/text.js";
import { theme } from "../../shared/theme.js";
import {
  LABEL_OFFSET,
  padSelectionLine,
  pickerStatus,
  selectionTree,
  toggleSelection,
  visibleSelection,
} from "./selection.js";

export function SelectionView({
  catalog,
  tree = selectionTree(catalog),
  selectedIds,
  focusIndex,
  notice = "",
  clean = false,
  dryRun = false,
  noManagedFiles = false,
  columns = 80,
  rows = 24,
}) {
  const width = Math.max(24, columns);
  const status = notice || pickerStatus(tree, selectedIds, tree.entries[focusIndex]?.entry);
  const launchers = selectedIds.filter(isSpotlightLauncher)
    .map((id) => tree.entryById.get(id)?.label).filter(Boolean);
  const shortcutWarning = launchers.length > 0 && tree.entryById.get(SPOTLIGHT_SHORTCUT_ID)?.available
    ? wrapLine(`${launchers.join(" + ")}: plan to disable the Spotlight Search shortcut.`, width - 4)
    : [];
  // Reserve title, subtitle, footer, padding and any guidance.
  const visibleLines = rows - (status ? 9 : 8) - shortcutWarning.length;
  const { items } = visibleSelection(catalog, focusIndex, visibleLines, width, tree);
  const effective = resolveRequiredEntries(tree.entryById, selectedIds).ids;
  const checkedRows = tree.entries.filter(({ entry }) => effective.has(entry.id));
  const count = checkedRows.length;
  const impliedCount = checkedRows.filter(({ entry }) => !selectedIds.includes(entry.id)).length;

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(Text, { bold: true, color: theme.accent }, clean ? "Suitup \u00b7 Clean & Install" : "Suitup"),
    h(
      Text,
      { color: theme.muted },
      dryRun && noManagedFiles
        ? "No Suitup-managed files to rebuild. Select components to preview."
        : clean ? "Select what Suitup should install after the rebuild" : "Select the components to set up"
    ),
    h(
      Box,
      { flexDirection: "column", marginTop: 1 },
      ...items.map((item) => {
        if (item.type === "group") {
          return h(Text, { key: `group:${item.id}`, bold: true, color: theme.accent2 }, item.label);
        }

        const entry = item.entry;
        const focused = item.index === focusIndex;
        const checked = effective.has(entry.id);
        const rowWidth = item.width;
        const first = `${checked ? "\u25a0" : "\u25a1"} ${entry.label}`;
        const pad = (line) => focused ? padSelectionLine(line, rowWidth) : line;

        return h(
          Box,
          {
            key: entry.id,
            flexDirection: "column",
            marginLeft: item.indent,
            width: rowWidth,
            backgroundColor: focused ? theme.focus : undefined,
          },
          h(
            Text,
            { color: focused ? theme.focusText : theme.text, wrap: "truncate" },
            pad(first)
          ),
          ...item.description.map((line, index) =>
            h(Text, { key: index, color: focused ? theme.focusMuted : theme.muted },
              pad(`${" ".repeat(LABEL_OFFSET)}${line}`)
            )
          )
        );
      })
    ),
    h(
      Box,
      { marginTop: 1, flexDirection: "column" },
      status ? h(Text, { color: theme.yellow, wrap: "truncate" }, status) : null,
      ...shortcutWarning.map((line, index) =>
        h(Text, { key: `spotlight-warning:${index}`, color: theme.yellow }, line)
      ),
      h(
        Text,
        { color: count === 0 ? theme.yellow : theme.green },
        count === 0
          ? "Nothing selected \u00b7 enter continues with an empty setup"
          : `${count} selected${impliedCount ? ` \u00b7 ${impliedCount} required` : ""}`
      ),
      h(
        Text,
        { color: theme.faint },
        "\u2191/\u2193 move  \u00b7  space toggle  \u00b7  enter continue  \u00b7  ctrl-c cancel"
      )
    )
  );
}

export function SelectionApp({
  catalog,
  initialSelectedIds,
  clean = false,
  dryRun = false,
  noManagedFiles = false,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const [selection, setSelection] = useState({ selectedIds: initialSelectedIds, notice: "" });
  const [focusIndex, setFocusIndex] = useState(0);
  const tree = useMemo(() => selectionTree(catalog), [catalog]);
  const { selectedIds, notice } = selection;

  useEffect(() => {
    setSelection({ selectedIds: initialSelectedIds, notice: "" });
  }, [initialSelectedIds]);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onDone(null);
      return;
    }

    if (key.upArrow || key.downArrow) {
      const movement = key.upArrow ? -1 : 1;
      setFocusIndex((index) => Math.max(0, Math.min(tree.entries.length - 1, index + movement)));
      setSelection((current) => current.notice ? { ...current, notice: "" } : current);
      return;
    }

    if (input === " ") {
      const item = tree.entries[focusIndex];
      if (item) setSelection((current) => toggleSelection(tree, current.selectedIds, item.entry.id));
      return;
    }

    if (key.return) {
      onDone({ selectedIds: [...selectedIds], clean });
    }
  });

  return h(SelectionView, {
    catalog,
    tree,
    selectedIds,
    focusIndex,
    notice,
    clean,
    dryRun,
    noManagedFiles,
    columns,
    rows,
  });
}
