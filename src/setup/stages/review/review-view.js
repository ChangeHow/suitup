import { createElement as h } from "react";
import { useWindowSize } from "ink";
import { requiredChoices } from "../../dependencies.js";
import { fontRecipeLines } from "../../font-preset.js";
import { isSpotlightLauncher, SPOTLIGHT_SHORTCUT_ID } from "../../plan.js";
import { theme } from "../../shared/theme.js";
import {
  InteractiveChoiceListPage,
  automaticChoiceSummary,
  choiceItem,
  choiceLines,
  choicePanels,
  groupChoiceRows,
} from "../choice-list.js";
import { skipReasonDetail } from "./plan-view.js";

const ACTIONS = {
  install: { label: "Install", color: theme.green },
  configure: { label: "Configure", color: theme.accent },
  reuse: { label: "Reuse", color: theme.accent2 },
  account: { label: "Optional account", color: theme.accent2 },
  skip: { label: "Skip", color: theme.red },
};

function isManualSetup(row) {
  return row.decision.action === "skip" && row.decision.reason === "manual-install";
}

function reviewDetails(choice, width, { rowsById, requirements, bundled, selected, autoSelected }) {
  const { entry: row, longDescription } = choice;
  const lines = [];
  const text = (value, color = theme.muted, bold = false) => {
    for (const part of choiceLines(value, width)) lines.push({ text: part, color, bold });
  };
  const literal = (value, prefix = "") => {
    const parts = choiceLines(value.replaceAll("\t", "    ") || " ", width - prefix.length,
      { trim: false, wordWrap: false });
    parts.forEach((part, index) => lines.push({
      text: `${index === 0 ? prefix : " ".repeat(prefix.length)}${part}`,
      color: theme.muted,
    }));
  };
  const actionLabel = (item) => `Action: ${ACTIONS[item.decision.action].label}`;
  const titles = (ids) => ids.map((id) => rowsById.get(id)?.title ?? id).join(", ");
  const append = (item) => {
    if (item.decision.action === "skip") text(skipReasonDetail(item), theme.yellow);
    const required = (requirements.get(item.id) ?? []).filter((id) => !bundled.has(id));
    if (required.length) text(`Requires: ${titles(required)}`, theme.yellow);
    if (autoSelected.has(item.id)) {
      const dependents = [...rowsById.values()].filter((other) =>
        selected.has(other.id) && requirements.get(other.id)?.includes(item.id)
      );
      text(dependents.length
        ? `Auto-selected for: ${dependents.map(({ title }) => title).join(", ")}`
        : "Auto-selected prerequisite", theme.yellow);
    }
    if (item.requiredDependencies) {
      const after = (item.dependencies ?? []).filter((id) => !item.requiredDependencies.includes(id));
      if (after.length) text(`After: ${titles(after)}`);
    }
    if (item.decision.reason === "rebuild") text("Clean & Install removes these files before this task runs");
    const summary = item.decision.action === "skip" ? [] : [item.preview, ...(item.focus ?? [])];
    for (const line of new Set(summary.map((value) => value?.trim()).filter(Boolean))) {
      if (line !== item.title.trim() && line !== item.description?.trim()) text(line);
    }
    if (item.extension) {
      const { source, files, account } = item.extension;
      text(`Extension: ${source.namespace} from ${source.host}`);
      text(`SHA-256: ${source.sha256}`);
      for (const file of files) {
        text(`${file.operation === "create" ? "Create" : "Keep existing"}: ${file.target}`);
        if (file.operation === "create") literal(file.content);
      }
      if (account) {
        text(`Requires: ${account.requires.join(", ") || "no extra executables"}`);
        text("Runs as you only if started in Accounts & access.");
        literal(account.script);
      }
      return;
    }
    const fontRecipes = item.decision.action === "skip" ? [] : fontRecipeLines(item);
    if (fontRecipes.length > 0) {
      text("Font activation", theme.accent2, true);
      for (const recipe of fontRecipes) text(recipe);
      text("Suitup does not edit your Ghostty config or font size.");
    }
    const describedTargets = new Set();
    for (const section of item.details ?? []) {
      if (section.lines.length === 0) continue;
      text(section.title, theme.accent2, true);
      for (const line of section.lines) text(line);
      for (const target of section.targets ?? []) describedTargets.add(target);
    }
    const remainingTargets = (item.decision.targets ?? []).filter((target) => !describedTargets.has(target));
    if (remainingTargets.length) {
      text(item.id === SPOTLIGHT_SHORTCUT_ID ? "Setting" : "Files", theme.accent2, true);
      remainingTargets.forEach((target, index) => literal(String(target), `${index + 1}. `));
    }
  };
  const appendRelated = (title, item) => {
    text(title, theme.accent2, true);
    text(actionLabel(item), ACTIONS[item.decision.action].color);
    append(item);
  };

  append(row);
  const spotlight = rowsById.get(SPOTLIGHT_SHORTCUT_ID);
  if (spotlight && isSpotlightLauncher(row.id)) appendRelated(`Also: ${spotlight.title}`, spotlight);
  if (longDescription) text(longDescription);
  const seen = new Set([row.id]);
  const appendBundled = (item) => {
    for (const id of item.requiredDependencies ?? []) {
      const peer = bundled.get(id);
      if (!peer || seen.has(id)) continue;
      seen.add(id);
      appendRelated(`Bundled: ${peer.title}`, peer);
      appendBundled(peer);
    }
  };
  appendBundled(row);
  // An ordinary action label alone does not need a detail pane.
  if (lines.length || row.decision.action === "account") {
    lines.unshift(...choiceLines(actionLabel(row), width).map((text) => ({
      text, color: ACTIONS[row.decision.action].color,
    })));
  }
  return lines;
}

function reviewPage({
  plan,
  groups = [],
  rebuild = null,
  autoSelectedIds = [],
  dryRun = false,
  columns = 80,
  rows = 24,
}) {
  const { width, listWidth } = choicePanels(columns);
  const rowsById = new Map(plan.rows.map((row) => [row.id, row]));
  const selected = new Set(plan.selectedIds);
  const autoSelected = new Set(autoSelectedIds.filter((id) => selected.has(id) && rowsById.has(id)));
  const requiredIds = new Set(plan.rows.flatMap((row) => row.requiredDependencies ?? []));
  const bundled = new Map(plan.rows
    .filter((row) => row.implied && !selected.has(row.id) && requiredIds.has(row.id))
    .map((row) => [row.id, row]));
  // Follow the reviewed graph, without adding or mutating any plan row.
  const graph = new Map(plan.rows.map((row) => [row.id, {
    id: row.id,
    dependsOn: row.requiredDependencies ?? row.dependencies ?? [],
    selectable: !bundled.has(row.id),
  }]));
  const requirements = new Map(plan.rows.map((row) => [row.id, [...new Set([
    ...(graph.get(row.id).dependsOn),
    ...requiredChoices(graph, row.id),
  ])]]));
  const visible = plan.rows.filter(({ id }) => selected.has(id))
    .sort((left, right) => (left.order ?? Infinity) - (right.order ?? Infinity));
  const parents = new Map(visible.map((row) => [row.id, row.displayParentId]));
  const entries = groupChoiceRows(visible, groups, parents)
    .map((item) => choiceItem(item, listWidth, [{ text: item.entry.title }]));

  const { length: count } = plan.selectedIds;
  const { length: tasks } = plan.rows;
  const { length: blockers } = plan.blockers;
  const header = [{ color: theme.focusMuted, text: `${count} selected \u00b7 ${tasks} ${tasks === 1 ? "task" : "tasks"}` }];
  const labels = new Map(plan.rows.map(({ id, title }) => [id, title]));
  const automaticSummary = automaticChoiceSummary([...autoSelected], labels, width);
  if (automaticSummary) header.push({ text: automaticSummary, color: theme.yellow });
  const manualGuides = plan.rows.filter((row) => selected.has(row.id) && isManualSetup(row)).length;
  if (manualGuides > 0) {
    header.push({ color: theme.focusMuted, text: width >= 42
      ? `Manual setup guides after ${dryRun ? "real " : ""}setup: ${manualGuides}`
      : `Manual guides: ${manualGuides}` });
  }
  const spotlight = rowsById.get(SPOTLIGHT_SHORTCUT_ID);
  if (plan.canApply && spotlight?.decision.action === "configure") {
    const message = width < 40
      ? "Disable Spotlight shortcut."
      : `${dryRun ? "Preview: disable" : "Disable"} the Spotlight Search shortcut after launcher setup.`;
    header.push(...choiceLines(message, width).map((text) => ({ text, color: theme.yellow })));
  }
  const fixedRoom = Math.max(0, rows - header.length - 4);
  const notes = [];
  if (rebuild && fixedRoom > 0) {
    const files = rebuild.rebuild?.map(({ target }) => target) ?? rebuild.backup?.files ?? [];
    const backup = rebuild.backup?.directory ?? "automatic";
    const restore = rebuild.restore?.directory ?? backup;
    const rebuildLines = [
      { color: theme.yellow, bold: true, text: `Clean & Install${dryRun ? " preview" : ""} \u00b7 ${files.length} files` },
      { color: theme.muted, text: `Backup: ${backup}` },
      { color: theme.muted, text: `Restore: ${restore}` },
      ...files.slice(0, Math.max(0, Math.min(3, rows - 16))).map((text) => ({ color: theme.muted, text })),
    ];
    header.push(...rebuildLines.slice(0, Math.max(1, fixedRoom - Number(blockers > 0))));
  }
  if (blockers > 0) {
    const room = Math.max(1, Math.min(4, rows - header.length - 4));
    const shown = plan.blockers.slice(0, room === 1 || blockers <= room ? room : room - 1);
    notes.push(...shown.map(({ message }) => ({ color: theme.red, text: message })));
    if (room > 1 && shown.length < blockers) {
      notes.push({ color: theme.red, text: `and ${blockers - shown.length} more blockers` });
    }
  }

  return {
    columns, rows, entries, groups, header, notes,
    empty: count === 0 ? "No components selected." : "",
    detailFor(item, detailWidth) {
      return item ? reviewDetails(item, detailWidth, { rowsById, requirements, bundled, selected, autoSelected }) : [];
    },
    footer({ pages, width: footerWidth }) {
      const apply = dryRun ? "enter confirm preview" : "enter apply";
      const details = pages > 1;
      if (footerWidth < 42) {
        const decision = plan.canApply ? (dryRun ? "↵ preview Esc" : "↵ apply Esc") : "Blocked · Esc";
        return `${decision}${entries.length ? ` ↑↓ Tab${details ? " ←→" : ""}` : ""}`;
      }
      const action = plan.canApply ? `${apply} · esc cancel` : "blocked \u2014 cannot apply · esc exit";
      if (entries.length === 0) return action;
      const full = `${action} · ↑/↓ move · tab page${details ? " · ←/→ details" : ""}`;
      return full.length <= footerWidth
        ? full
        : `${action} · ↑↓ Tab${details ? " ←→" : ""}`;
    },
  };
}

export function ReviewApp({ onDone, columns: columnsOverride, rows: rowsOverride, ...props }) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;

  return h(InteractiveChoiceListPage, {
    ...reviewPage({ ...props, columns, rows }),
    onInput(input, key) {
      if (key.escape || (key.ctrl && input === "c")) onDone("cancel");
      else if (key.return && props.plan.canApply) onDone("apply");
    },
  });
}
