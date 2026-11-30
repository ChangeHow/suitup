import { createElement as h, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { fontRecipeLines } from "../../font-preset.js";
import { SPOTLIGHT_SHORTCUT_ID } from "../../plan.js";
import { theme } from "../../shared/theme.js";
import { truncate, wrapLine, wrapList } from "../../shared/text.js";
import {
  dependencySummary,
  skipReasonDetail,
  skipReasonLabel,
  summaryCounts,
  targetLines,
} from "./plan-view.js";

const EMPTY_EXPANDED = new Set();
const INDENT = "  ";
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

function rowDescription(row) {
  if (row.decision.action === "skip") return skipReasonLabel(row);
  if (row.zshStartup === "replace") return "Back up and replace ~/.zshrc";
  // Show the actual operation when installing a repair or touching startup files.
  if (row.preview && (row.decision.action === "install" || (row.zshStartup && row.zshStartup !== "standard"))) {
    return row.preview;
  }
  return row.description || (row.extension && `Extension from ${row.extension.source.host}`) || row.preview || "";
}

function expandedLines(row, width, rowTitles, description = "") {
  const lines = [];
  const descriptionFits = wrapLine(description, width - 2).length === 1;
  if (row.decision?.action === "skip") {
    const reason = skipReasonDetail(row);
    const moreReason = !isManualSetup(row) && reason !== description;
    if (moreReason || !descriptionFits) {
      lines.push({ type: "section", text: "  Skip reason" });
      for (const part of wrapLine(reason, Math.max(8, width - 6))) {
        lines.push({ type: "detail", text: `    ${part}` });
      }
    }
  } else if (!descriptionFits && description !== row.preview) {
    for (const part of wrapLine(description, width - 2)) {
      lines.push({ type: "detail", text: `  ${part}` });
    }
  }
  if (row.decision?.reason === "rebuild") {
    lines.push({
      type: "detail",
      text: "  Clean & Install removes these files before this row runs",
    });
  }
  const dependencyLine = dependencySummary(row, rowTitles);
  if (dependencyLine) {
    for (const part of wrapLine(dependencyLine, width - 2)) {
      lines.push({ type: "detail", text: `  ${part}` });
    }
  }
  if (row.requiredDependencies) {
    const after = (row.dependencies ?? []).filter((id) => !row.requiredDependencies.includes(id));
    if (after.length > 0) {
      for (const part of wrapLine(`after ${after.map((id) => rowTitles.get(id) ?? id).join(", ")}`, width - 2)) {
        lines.push({ type: "detail", text: `  ${part}` });
      }
    }
  }
  if (row.extension) {
    for (const line of targetLines(row, width - 4)) {
      lines.push({ type: "detail", text: `    ${line}` });
    }
    return lines;
  }
  const fontRecipes = row.decision?.action === "skip" ? [] : fontRecipeLines(row);
  if (fontRecipes.length > 0) {
    lines.push({ type: "section", text: "  Font activation" });
    for (const recipe of fontRecipes) {
      lines.push({ type: "detail", text: `    ${recipe}` });
    }
    lines.push({
      type: "detail",
      text: "    Suitup does not edit your Ghostty config or font size.",
    });
  }
  for (const line of new Set([row.preview, ...(row.focus ?? [])].filter(Boolean))) {
    if (line === description && descriptionFits) continue;
    for (const part of wrapLine(line, Math.max(8, width - 4))) {
      lines.push({ type: "detail", text: `  ${part}` });
    }
  }
  for (const section of row.details ?? []) {
    lines.push({ type: "section", text: `  ${section.title}` });
    for (const line of section.lines ?? []) {
      for (const part of wrapLine(line, Math.max(8, width - 6))) {
        lines.push({ type: "detail", text: `    ${part}` });
      }
    }
  }
  const targets = row.decision?.targets ?? [];
  if (targets.length > 0) {
    lines.push({ type: "section", text: row.id === SPOTLIGHT_SHORTCUT_ID ? "  Setting" : "  Files" });
    targets.forEach((target, index) => {
      const prefix = `${index + 1}. `;
      const parts = wrapLine(String(target), Math.max(8, width - 6 - prefix.length));
      parts.forEach((part, partIndex) => {
        lines.push({
          type: "detail",
          text: `    ${partIndex === 0 ? prefix : " ".repeat(prefix.length)}${part}`,
        });
      });
    });
  }
  return lines;
}

function buildLayout(plan, expanded, { width, dryRun }) {
  const requiredIds = new Set(plan.rows.flatMap((row) => row.requiredDependencies ?? []));
  const explicitIds = new Set(plan.selectedIds);
  const bundled = new Map(plan.rows
    .filter((row) => row.implied && !explicitIds.has(row.id) && requiredIds.has(row.id))
    .map((row) => [row.id, row]));
  const visibleRows = plan.rows.filter((row) => !bundled.has(row.id) && !isManualSetup(row));
  const skippedRows = visibleRows.filter((row) => row.decision.action === "skip");
  const regularRows = visibleRows.filter((row) => row.decision.action !== "skip");
  const ordered = [...regularRows, ...skippedRows];
  const rowTitles = new Map(plan.rows.map((row) => [row.id, row.title]));
  const lines = [];
  const ranges = [];

  ordered.forEach((row, index) => {
    if (index === regularRows.length) {
      lines.push({ type: "skip-heading", key: "skip-heading", text: `Skip (${skippedRows.length})` });
    }
    const start = lines.length;
    const description = rowDescription(row).replace(/\s+/g, " ").trim();
    const details = expandedLines(row, width - INDENT.length, rowTitles, description);
    const canExpand = details.length > 0;
    const isExpanded = canExpand && expanded.has(row.id);
    lines.push({ type: "title", key: `title:${row.id}`, row, canExpand, isExpanded });
    if (description) {
      lines.push({ type: "description", key: `description:${row.id}`, row, text: `${INDENT}${INDENT}${description}` });
    }
    if (isExpanded) {
      const appendDetails = (itemLines) => {
        for (const line of itemLines) {
          lines.push({ ...line, text: `${INDENT}${line.text}`, key: `expanded:${row.id}:${lines.length}` });
        }
      };
      appendDetails(details);
      const seen = new Set([row.id]);
      const appendBundled = (item) => {
        for (const id of item.requiredDependencies ?? []) {
          const peer = bundled.get(id);
          if (!peer || seen.has(id)) continue;
          seen.add(id);
          lines.push({
            type: "section",
            key: `peer:${row.id}:${id}`,
            text: `${INDENT}${INDENT}Bundled: ${ACTIONS[peer.decision.action].label} \u00b7 ${peer.title}`,
          });
          appendDetails(expandedLines(peer, width - INDENT.length, rowTitles));
          appendBundled(peer);
        }
      };
      appendBundled(row);
    }
    ranges.push({ id: row.id, index, start, end: lines.length, canExpand });
  });

  if (ordered.length === 0 && plan.selectedIds.length === 0) {
    lines.push({
      type: "message",
      key: "empty",
      text: dryRun
        ? "No components selected."
        : "No components selected \u2014 apply finishes without installing anything.",
    });
  }

  return { lines, ranges, ordered };
}

function fixedBlocks(plan, rebuild, rows, columns, dryRun) {
  const width = Math.max(30, columns);
  const rebuildFiles = rebuild?.rebuild?.map((file) => file.target) ?? rebuild?.backup?.files ?? [];
  const rebuildFileLines = wrapList(rebuildFiles, width - 8);
  const shownFileLines = rebuildFileLines.slice(0, Math.max(2, Math.min(3, rows - 20)));
  const hiddenFileLines = rebuildFileLines.length - shownFileLines.length;
  const rebuildLines = rebuild
    ? [
        dryRun ? "Clean & Install preview" : "Clean & Install",
        `Backup: ${rebuild.backup?.directory ?? "automatic"}`,
        `Restore: ${rebuild.restore?.directory ?? rebuild.backup?.directory ?? "automatic"}`,
        ...shownFileLines,
        ...(hiddenFileLines > 0 ? [`and ${hiddenFileLines} more file lines`] : []),
      ]
    : [];
  const blockerLines = plan.blockers.map((blocker) => blocker.message);
  const shownBlockers = blockerLines.slice(0, 3);
  const moreBlockers = blockerLines.length - shownBlockers.length;
  const rebuildBlock = rebuildLines.length > 0 ? 1 + rebuildLines.length : 0;
  const blockerBlock =
    blockerLines.length > 0 ? 1 + 1 + shownBlockers.length + (moreBlockers > 0 ? 1 : 0) : 0;
  const selectedIds = new Set(plan.selectedIds);
  const manualGuides = plan.rows.filter((row) => selectedIds.has(row.id) && isManualSetup(row)).length;
  const spotlight = plan.rows.find((row) => row.id === SPOTLIGHT_SHORTCUT_ID);
  const shortcutWarning = plan.canApply && spotlight?.decision.action === "configure"
    ? wrapLine(
        `${dryRun ? "Preview: disable" : "Disable"} the Spotlight Search shortcut after launcher setup.`,
        width - 4
      )
    : [];
  // Count, footer and the separator above the footer take three fixed lines.
  const viewportLines = Math.max(
    3,
    rows - 3 - Number(manualGuides > 0) - shortcutWarning.length - rebuildBlock - blockerBlock
  );
  return { rebuildLines, shownBlockers, moreBlockers, manualGuides, shortcutWarning, viewportLines };
}

function renderLine(line, { focusedId, lineWidth }) {
  if (line.type === "blank") {
    return h(Text, { key: line.key }, " ");
  }
  if (line.type === "message") {
    return h(Text, { key: line.key, color: theme.yellow }, line.text);
  }
  if (line.type === "skip-heading") {
    return h(
      Text,
      { key: line.key, bold: true, color: theme.red, wrap: "truncate" },
      line.text,
      h(Text, { color: theme.border }, ` ${"\u2500".repeat(lineWidth - line.text.length - 1)}`)
    );
  }
  if (line.type === "section") {
    return h(Text, { key: line.key, bold: true, color: theme.accent2, wrap: "truncate" }, line.text);
  }
  if (line.type === "detail") {
    return h(Text, { key: line.key, color: theme.muted, wrap: "truncate" }, line.text);
  }

  const focused = line.row.id === focusedId;
  const action = ACTIONS[line.row.decision.action];
  return h(
    Box,
    {
      key: line.key,
      flexDirection: "row",
      width: lineWidth,
      backgroundColor: focused ? theme.focus : undefined,
    },
    line.type === "title"
      ? h(
          Text,
          { bold: true, color: theme.text, wrap: "truncate" },
          line.canExpand ? (line.isExpanded ? "- " : "+ ") : INDENT,
          h(Text, { color: action.color }, action.label),
          line.row.requiredDependencies?.length > 0
            ? h(Text, null, " \u00b7 ", h(Text, { color: theme.yellow }, "Peer install"))
            : null,
          ` \u00b7 ${line.row.title}`
        )
      : h(Text, { color: theme.focusMuted, wrap: "truncate" }, line.text)
  );
}

export function ReviewView({
  plan,
  rebuild = null,
  dryRun = false,
  focusIndex = 0,
  columns = 80,
  rows = 24,
  expanded = EMPTY_EXPANDED,
  scrollOffset = 0,
}) {
  const width = Math.max(30, columns);
  const lineWidth = width - 4;
  const expandedIds = expanded instanceof Set ? expanded : new Set(expanded ?? []);
  const fixed = fixedBlocks(plan, rebuild, rows, columns, dryRun);
  const layout = buildLayout(plan, expandedIds, { width: lineWidth, dryRun });
  const ordered = layout.ordered;
  const focusedIndex = ordered.length
    ? Math.max(0, Math.min(focusIndex, ordered.length - 1))
    : 0;
  const focused = ordered[focusedIndex];
  const focusedId = focused?.id;
  const maxOffset = Math.max(0, layout.lines.length - fixed.viewportLines);
  const offset = Math.max(0, Math.min(scrollOffset, maxOffset));
  const visible = layout.lines.slice(offset, offset + fixed.viewportLines);
  while (visible.length < fixed.viewportLines) {
    visible.push({ type: "blank", key: `blank:${visible.length}` });
  }
  const focusedExpanded = focused ? expandedIds.has(focused.id) : false;
  const focusedCanExpand = layout.ranges[focusedIndex]?.canExpand;
  const counts = summaryCounts(plan);
  const lineRange = maxOffset > 0
    ? ` \u00b7 Lines ${offset + 1}\u2013${offset + fixed.viewportLines} of ${layout.lines.length}`
    : "";
  const footer = ordered.length > 0 ? ["\u2191/\u2193 move", "tab page"] : [];
  if (focusedCanExpand) footer.push(focusedExpanded ? "d collapse" : "d expand");
  if (plan.canApply) {
    footer.push(dryRun ? "enter confirm preview" : "enter apply", "esc cancel");
  } else {
    footer.push("blocked \u2014 cannot apply", "esc exit");
  }

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, width },
    h(
      Text,
      { color: theme.focusMuted, wrap: "truncate" },
      `${counts.selected} selected \u00b7 ${counts.rows} ${counts.rows === 1 ? "task" : "tasks"}${lineRange}`
    ),
    fixed.manualGuides > 0
      ? h(Text, { color: theme.focusMuted, wrap: "truncate" },
          `Manual setup guides after ${dryRun ? "real " : ""}setup: ${fixed.manualGuides}`)
      : null,
    ...fixed.shortcutWarning.map((line, index) =>
      h(Text, { key: `spotlight-warning:${index}`, color: theme.yellow }, line)
    ),
    fixed.rebuildLines.length > 0
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          h(Text, { bold: true, color: theme.yellow }, fixed.rebuildLines[0]),
          ...fixed.rebuildLines.slice(1).map((line, index) =>
            h(
              Text,
              { key: `rebuild:${index}`, color: theme.muted, wrap: "truncate" },
              truncate(line, width - 4)
            )
          )
        )
      : null,
    h(
      Box,
      { flexDirection: "column" },
      ...visible.map((line) => renderLine(line, { focusedId, lineWidth }))
    ),
    plan.blockers.length > 0
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          h(Text, { bold: true, color: theme.red }, "Blocked"),
          ...fixed.shownBlockers.map((line, index) =>
            h(
              Text,
              { key: `blocker:${index}`, color: theme.red, wrap: "truncate" },
              truncate(line, width - 4)
            )
          ),
          fixed.moreBlockers > 0
            ? h(Text, { color: theme.red }, `and ${fixed.moreBlockers} more blockers`)
            : null
        )
      : null,
    h(
      Text,
      { color: plan.canApply ? theme.focusMuted : theme.yellow, marginTop: 1, wrap: "truncate" },
      footer.join("  \u00b7  ")
    )
  );
}

export function ReviewApp({
  plan,
  rebuild = null,
  dryRun = false,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const [focusIndex, setFocusIndex] = useState(0);
  const [expanded, setExpanded] = useState(() => new Set());
  const [scrollOffset, setScrollOffset] = useState(0);
  const width = Math.max(30, columns);
  const lineWidth = width - 4;
  const fixed = fixedBlocks(plan, rebuild, rows, columns, dryRun);
  const layoutOptions = { width: lineWidth, dryRun };
  const layout = buildLayout(plan, expanded, layoutOptions);
  const ordered = layout.ordered;
  const focusedIndex = ordered.length
    ? Math.max(0, Math.min(focusIndex, ordered.length - 1))
    : 0;
  const focused = ordered[focusedIndex];
  const maxOffset = Math.max(0, layout.lines.length - fixed.viewportLines);
  const offset = Math.max(0, Math.min(scrollOffset, maxOffset));

  const ensureVisible = (nextLayout, rowId, currentOffset) => {
    const range = nextLayout.ranges.find((candidate) => candidate.id === rowId);
    if (!range) return currentOffset;
    if (range.end - range.start > fixed.viewportLines) return range.start;
    if (range.start < currentOffset) return range.start;
    if (range.end > currentOffset + fixed.viewportLines) {
      return range.end - fixed.viewportLines;
    }
    return currentOffset;
  };

  const moveFocus = (delta) => {
    if (ordered.length === 0) return;
    const next = Math.max(0, Math.min(focusedIndex + delta, ordered.length - 1));
    const nextOffset = ensureVisible(layout, ordered[next].id, offset);
    setFocusIndex(next);
    setScrollOffset(Math.max(0, Math.min(nextOffset, maxOffset)));
  };

  const toggleExpand = () => {
    if (!layout.ranges[focusedIndex]?.canExpand) return;
    const next = new Set(expanded);
    if (next.has(focused.id)) next.delete(focused.id);
    else next.add(focused.id);
    const nextLayout = buildLayout(plan, next, layoutOptions);
    const nextMax = Math.max(0, nextLayout.lines.length - fixed.viewportLines);
    const nextOffset = ensureVisible(nextLayout, focused.id, offset);
    setExpanded(next);
    setScrollOffset(Math.max(0, Math.min(nextOffset, nextMax)));
  };

  const page = (delta) => {
    const nextOffset = Math.max(
      0,
      Math.min(offset + delta * (fixed.viewportLines - 1), maxOffset)
    );
    setScrollOffset(nextOffset);
    const target =
      layout.ranges.find((range) => range.end > nextOffset) ??
      layout.ranges[layout.ranges.length - 1];
    if (target) setFocusIndex(target.index);
  };

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onDone("cancel");
      return;
    }
    if (key.escape) {
      onDone("cancel");
      return;
    }
    if (!key.ctrl && (input === "d" || input === "D")) {
      toggleExpand();
      return;
    }
    if ((key.tab && !key.shift) || key.pageDown) {
      page(1);
      return;
    }
    if ((key.tab && key.shift) || key.pageUp) {
      page(-1);
      return;
    }
    if (key.upArrow) {
      moveFocus(-1);
      return;
    }
    if (key.downArrow) {
      moveFocus(1);
      return;
    }
    if (key.return && plan.canApply) {
      onDone("apply");
    }
  });

  return h(ReviewView, {
    plan,
    rebuild,
    dryRun,
    focusIndex,
    columns,
    rows,
    expanded,
    scrollOffset: offset,
  });
}
