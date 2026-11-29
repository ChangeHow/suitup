import { createElement as h, useEffect, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { padTo, truncate } from "../../shared/text.js";
import { isSelected, selectableEntries, toggleSelection, visibleSelection } from "./selection.js";

export function SelectionView({
  catalog,
  selectedIds,
  focusIndex,
  clean = false,
  dryRun = false,
  noManagedFiles = false,
  columns = 80,
  rows = 24,
}) {
  const width = Math.max(24, columns);
  // The title, subtitle, footer and two padding lines use eight rows.
  const visibleLines = Math.max(4, rows - 8);
  const { items } = visibleSelection(catalog, focusIndex, visibleLines);
  const childIndent = 1;
  const rowWidth = Math.max(12, width - 3);
  const labelOffset = 2;
  const count = selectedIds.length;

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
        const checked = isSelected(selectedIds, entry.id);
        const first = `${checked ? "\u25a0" : "\u25a1"} ${entry.label}`;
        const second = `${" ".repeat(labelOffset)}${truncate(entry.description, rowWidth - labelOffset)}`;

        return h(
          Box,
          {
            key: entry.id,
            flexDirection: "column",
            marginLeft: childIndent,
            width: rowWidth,
            backgroundColor: focused ? theme.focus : undefined,
          },
          h(
            Text,
            { color: focused ? theme.focusText : theme.text, wrap: "truncate" },
            focused ? padTo(first, rowWidth) : first
          ),
          h(
            Text,
            { color: focused ? theme.focusMuted : theme.muted, wrap: "truncate" },
            focused ? padTo(second, rowWidth) : second
          )
        );
      })
    ),
    h(
      Box,
      { marginTop: 1, flexDirection: "column" },
      h(
        Text,
        { color: count === 0 ? theme.yellow : theme.green },
        count === 0 ? "Nothing selected \u00b7 enter continues with an empty setup" : `${count} selected`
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
  const [selectedIds, setSelectedIds] = useState(initialSelectedIds);
  const [focusIndex, setFocusIndex] = useState(0);
  const entries = selectableEntries(catalog);

  useEffect(() => {
    setSelectedIds(initialSelectedIds);
  }, [initialSelectedIds]);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onDone(null);
      return;
    }

    if (key.upArrow) {
      setFocusIndex((index) => Math.max(0, index - 1));
      return;
    }

    if (key.downArrow) {
      setFocusIndex((index) => Math.max(0, Math.min(entries.length - 1, index + 1)));
      return;
    }

    if (input === " ") {
      setSelectedIds((ids) => {
        const entry = entries[focusIndex];
        return entry ? toggleSelection(ids, entry.id) : ids;
      });
      return;
    }

    if (key.return) {
      onDone({ selectedIds: [...selectedIds], clean });
    }
  });

  return h(SelectionView, {
    catalog,
    selectedIds,
    focusIndex,
    clean,
    dryRun,
    noManagedFiles,
    columns,
    rows,
  });
}
