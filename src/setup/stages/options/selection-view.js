import { createElement as h, useMemo, useState } from "react";
import { useWindowSize } from "ink";
import { choiceDetail } from "../../choice-details.js";
import { isSpotlightLauncher, SPOTLIGHT_SHORTCUT_ID } from "../../plan.js";
import { theme } from "../../shared/theme.js";
import {
  InteractiveChoiceListPage,
  automaticChoiceSummary,
  choiceItem,
  choiceLines,
  choicePanels,
} from "../choice-list.js";
import {
  clearAllSelection,
  choiceLabels,
  pickerStatus,
  selectionRequirementNotice,
  selectionTree,
  toggleSelection,
} from "./selection.js";

function selectionPage({
  catalog,
  tree,
  selectedIds,
  autoSelectedIds = [],
  notice = "",
  clean = false,
  dryRun = false,
  noManagedFiles = false,
  columns = 80,
  rows = 24,
}) {
  const { width, listWidth } = choicePanels(columns);
  const explicit = new Set(selectedIds);
  const automatic = new Set(autoSelectedIds);
  const labels = new Map(catalog.entries.map(({ id, label }) => [id, label]));
  const entries = tree.entries.map((item) => {
    const { id, label } = item.entry;
    const required = choiceLabels(tree.entryById, tree.requirements.get(id));
    const requirement = required.length ? `Requires: ${required.join(", ")}` : "";
    return choiceItem(item, listWidth, [
      { text: `${explicit.has(id) ? "\u25a0" : "\u25a1"} ${label}` },
      ...(automatic.has(id) ? [{ text: " \u00b7 auto", color: theme.yellow }] : []),
    ], requirement);
  });
  const status = notice || pickerStatus(tree.entryById, selectedIds);
  const launchers = choiceLabels(tree.entryById, selectedIds.filter(isSpotlightLauncher));
  const count = entries.filter(({ entry }) => explicit.has(entry.id)).length;
  const automaticSummary = automaticChoiceSummary(autoSelectedIds, labels, width);
  const warning = (text) => ({ text, color: theme.yellow });
  const header = [
    { text: clean ? "Suitup \u00b7 Clean & Install" : "Suitup", bold: true, color: theme.accent },
    ...(rows >= 12 ? [{ color: theme.muted, text: dryRun && noManagedFiles
      ? "No Suitup-managed files to rebuild. Select components to preview."
      : clean ? "Select what Suitup should install after the rebuild" : "Select the components to set up" }] : []),
  ];
  const fixedNotes = [
    ...(launchers.length && tree.entryById.get(SPOTLIGHT_SHORTCUT_ID)?.available
      ? choiceLines(width < 38 ? "Disable Spotlight shortcut." :
        `${launchers.join(" + ")}: plan to disable the Spotlight Search shortcut.`, width).map(warning)
      : []),
    ...(automaticSummary ? [warning(automaticSummary)] : []),
    {
      text: count === 0 ? "Nothing selected \u00b7 enter continues with an empty setup" : `${count} selected`,
      color: count === 0 ? theme.yellow : theme.green,
    },
  ];
  const statusRoom = Math.max(0, rows - header.length - fixedNotes.length - 2);
  const notes = [
    ...choiceLines(status, width).slice(0, Math.min(statusRoom, rows >= 18 ? 3 : 2)).map(warning),
    ...fixedNotes,
  ];

  return {
    columns, rows, entries, groups: catalog.groups, header, notes,
    empty: "No components available.",
    detailFor(item, detailWidth, listHeight, { side = false } = {}) {
      if (!item) return [];
      const id = item.entry.id;
      const dependents = selectedIds.filter((other) => tree.requirements.get(other)?.includes(id));
      const description = (item.entry.description ?? "").trim().replace(/\s+/g, " ");
      const detail = choiceDetail(item.entry);
      const details = [];
      const push = (text, color = theme.text) => {
        for (const part of choiceLines(text, detailWidth)) details.push({ text: part, color });
      };
      const separate = () => {
        if (side && detailWidth >= 40) details.push({ text: "" });
      };

      // The list already keeps the requirement visible. Repeat it only when a
      // narrow list is too cramped to show it in full.
      if (!side && item.requirement && (item.longRequirement || listHeight < 3)) {
        push(item.requirement, theme.yellow);
      }
      if (automatic.has(id)) {
        push(`Auto-selected for: ${choiceLabels(tree.entryById, dependents).join(", ")}`, theme.yellow);
      } else if (explicit.has(id) && dependents.length > 0) {
        push(`Required by ${choiceLabels(tree.entryById, dependents).join(", ")}. Uncheck dependents first.`, theme.yellow);
      }
      if (description) push(description, theme.muted);
      if (detail) {
        if (description) separate();
        detail.paragraphs.forEach((paragraph, index) => {
          if (index > 0) separate();
          push(paragraph);
        });
        if (detail.home || detail.docs) {
          separate();
          if (detail.home) push(`Home: ${detail.home}`, theme.accent2);
          if (detail.docs) push(`Docs: ${detail.docs}`, theme.accent2);
        }
      }
      return details;
    },
    footer({ pages, width: footerWidth }) {
      const details = pages > 1;
      if (footerWidth < 38) return `↑↓ Tab${details ? " ←→" : ""} space c ↵ ^C`;
      if (footerWidth < 84) return `↑↓ Tab${details ? " ←→" : ""} · space toggle · c clear · enter · ctrl-c cancel`;
      return `↑/↓ move · tab page${details ? " · ←/→" : ""} · space toggle · c clear · enter continue · ctrl-c cancel`;
    },
  };
}

export function SelectionApp({
  initialSelectedIds,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
  ...props
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const [selection, setSelection] = useState({ selectedIds: initialSelectedIds, notice: "" });
  const tree = useMemo(() => selectionTree(props.catalog), [props.catalog]);
  const { selectedIds, autoSelectedIds = [] } = selection;

  return h(InteractiveChoiceListPage, {
    ...selectionPage({ ...props, ...selection, tree, columns, rows }),
    onFocusChange() {
      setSelection((current) => current.notice ? { ...current, notice: "" } : current);
    },
    onInput(input, key, entry) {
      if (key.ctrl && input === "c") {
        onDone(null);
      } else if (input === " " && entry) {
        setSelection((current) => toggleSelection(tree, current.selectedIds, entry.id, current.autoSelectedIds));
      } else if (input === "c" && !key.meta) {
        setSelection((current) => clearAllSelection(current.selectedIds));
      } else if (key.return) {
        const reason = selectionRequirementNotice(tree.entryById, selectedIds);
        if (reason) {
          setSelection((current) => ({ ...current, notice: reason }));
          return;
        }
        onDone({
          selectedIds: [...selectedIds],
          ...(autoSelectedIds.length > 0 && { autoSelectedIds: [...autoSelectedIds] }),
          clean: props.clean ?? false,
        });
      }
    },
  });
}
