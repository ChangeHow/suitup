import { createElement as h, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { fontRecipeLines } from "../../font-preset.js";
import { SPOTLIGHT_SHORTCUT_ID } from "../../plan.js";
import { theme } from "../../shared/theme.js";
import { padTo, truncate, wrapLine, wrapList } from "../../shared/text.js";
import {
  dependencySummary,
  hasRowDetails,
  reviewGroups,
  rowDetail,
  skipReasonDetail,
  skipReasonLabel,
  summaryCounts,
  targetLines,
} from "./plan-view.js";

const COLUMN_GAP = 2;
const EMPTY_EXPANDED = new Set();

function columnWidths(width) {
  const available = Math.max(20, width - COLUMN_GAP);
  const label = Math.max(10, Math.round(available * 0.4));
  return { label, desc: Math.max(10, available - label) };
}

function dependencySuffix(row) {
  const required = new Set(
    Array.isArray(row.requiredDependencies) ? row.requiredDependencies : []
  );
  const dependencies = (row.dependencies ?? []).filter((id) => !required.has(id));
  return dependencies.length > 0 ? ` \u00b7 after ${dependencies.join(", ")}` : "";
}

function actionCue(row, groupAction) {
  const action = row.decision?.action;
  return action && groupAction && action !== groupAction ? action : "";
}

function rowDescription(row, groupAction = null, rowTitles = null) {
  let description = "";
  if (row.decision.action === "skip") {
    description = skipReasonLabel(row);
  } else if (row.extension) {
    description = rowDetail(row, 76, rowTitles).join(" \u00b7 ");
  } else if (typeof row.preview === "string" && row.preview.length > 0) {
    description = `${row.preview}${dependencySuffix(row)}`;
  } else if (row.kind === "config") {
    const targets = row.decision.targets ?? [];
    const first = targets[0] ?? "";
    const more = targets.length > 1 ? ` and ${targets.length - 1} more` : "";
    description = first ? `${first}${more}${dependencySuffix(row)}` : "";
  } else {
    const fontRecipes = fontRecipeLines(row);
    if (fontRecipes.length > 0) {
      description = `${fontRecipes.join(" or ")}${dependencySuffix(row)}`;
    }
  }
  const outsideBranch = (row.requiredDependencies ?? []).filter((id) => {
    const title = rowTitles?.get(id);
    return id !== row.displayParentId && title && title !== row.title;
  });
  const requires = outsideBranch.length > 0 && row.decision.action !== "skip"
    ? `requires ${outsideBranch.map((id) => rowTitles.get(id)).join(", ")}`
    : "";
  return [actionCue(row, groupAction), description, requires].filter(Boolean).join(" \u00b7 ");
}

function rowContent(row, labelWidth, descWidth, expanded, { groupAction = null, rowTitles = null } = {}) {
  const description = rowDescription(row, groupAction, rowTitles);
  const descLines = description ? wrapLine(description, descWidth) : [];
  const marker = row.kind === "config" || row.extension ? (expanded ? "- " : "+ ") : "";
  const depth = Math.min(Math.max(0, row.depth), Math.floor((labelWidth - marker.length - 4) / 2));
  const prefix = `${"  ".repeat(depth)}${marker}`;
  const labelLines = wrapLine(row.title, Math.max(1, labelWidth - prefix.length)).map(
    (line, index) =>
      index === 0 ? `${prefix}${line}` : `${" ".repeat(prefix.length)}${line}`
  );
  return {
    labelLines,
    descLines,
    height: Math.max(1, labelLines.length, descLines.length),
  };
}

function expandedLines(row, width, rowTitles = null) {
  const lines = [];
  if (row.decision?.action === "skip") {
    lines.push({ type: "section", text: "  Skipped" });
    for (const part of wrapLine(skipReasonDetail(row), Math.max(8, width - 6))) {
      lines.push({ type: "detail", text: `    ${part}` });
    }
  }
  if (row.decision?.reason === "rebuild") {
    lines.push({
      type: "detail",
      text: "  Clean & Install removes these files before this row runs",
    });
  }
  if (row.implied && row.id !== SPOTLIGHT_SHORTCUT_ID) {
    lines.push({ type: "detail", text: "  included as a dependency" });
  }
  const dependencyLine = dependencySummary(row, rowTitles);
  if (dependencyLine) {
    for (const part of wrapLine(dependencyLine, width - 2)) {
      lines.push({ type: "detail", text: `  ${part}` });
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
  for (const line of row.focus ?? []) {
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

function buildLayout(plan, expanded, { width, labelWidth, descWidth, dryRun }) {
  const groups = reviewGroups(plan.rows);
  const ordered = groups.flatMap((group) => group.rows);
  const indexById = new Map(ordered.map((row, index) => [row.id, index]));
  const rowTitles = new Map(plan.rows.map((row) => [row.id, row.title]));
  const lines = [];
  const ranges = [];

  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      lines.push({ type: "blank", key: `spacer:${group.action}` });
    }
    lines.push({ type: "heading", key: `heading:${group.action}`, text: group.label, action: group.action });
    for (const row of group.rows) {
      const content = rowContent(row, labelWidth, descWidth, expanded.has(row.id), {
        groupAction: group.action,
        rowTitles,
      });
      const start = lines.length;
      for (let index = 0; index < content.height; index += 1) {
        lines.push({
          type: "row",
          key: `row:${row.id}:${index}`,
          row,
          label: content.labelLines[index] ?? "",
          desc: content.descLines[index] ?? "",
        });
      }
      if (expanded.has(row.id)) {
        for (const line of expandedLines(row, width, rowTitles)) {
          lines.push({ ...line, key: `expanded:${row.id}:${lines.length}` });
        }
        lines.push({ type: "blank", key: `expanded-end:${row.id}` });
      }
      ranges.push({
        id: row.id,
        index: indexById.get(row.id),
        start,
        end: lines.length,
      });
    }
  });

  if (groups.length === 0) {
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
  const spotlight = plan.rows.find((row) => row.id === SPOTLIGHT_SHORTCUT_ID);
  const shortcutWarning = plan.canApply && spotlight?.decision.action === "configure"
    ? wrapLine(
        `${dryRun ? "Preview: disable" : "Disable"} the Spotlight Search shortcut after launcher setup.`,
        width - 4
      )
    : [];
  const contentHeight = Math.max(1, rows - 2);
  const viewportLines = Math.max(
    3,
    contentHeight - 1 - shortcutWarning.length - rebuildBlock - 1 - blockerBlock - 2
  );
  return { rebuildLines, shownBlockers, moreBlockers, shortcutWarning, viewportLines };
}

function headingColor(action) {
  return action === "skip" ? theme.yellow : action === "reuse" ? theme.muted : theme.accent;
}

function renderLine(line, index, { focusedId, lineWidth, labelWidth }) {
  if (line.type === "blank") {
    return h(Text, { key: line.key ?? `blank:${index}`, color: theme.faint }, " ");
  }
  if (line.type === "heading") {
    return h(Text, { key: line.key, bold: true, color: headingColor(line.action) }, line.text);
  }
  if (line.type === "message") {
    return h(Text, { key: line.key, color: theme.yellow }, line.text);
  }
  if (line.type === "section") {
    return h(Text, { key: line.key, bold: true, color: theme.accent2 }, line.text);
  }
  if (line.type === "detail") {
    return h(Text, { key: line.key, color: theme.muted, wrap: "truncate" }, line.text);
  }

  const focused = line.row.id === focusedId;
  return h(
    Box,
    {
      key: line.key,
      flexDirection: "row",
      width: lineWidth,
      backgroundColor: focused ? theme.focus : undefined,
    },
    h(
      Text,
      { color: focused ? theme.focusText : theme.text, wrap: "truncate" },
      padTo(line.label, labelWidth)
    ),
    line.desc
      ? h(
          Text,
          {
            color: focused ? theme.focusMuted : theme.muted,
            wrap: "truncate",
          },
          `  ${line.desc}`
        )
      : null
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
  const { label: labelWidth, desc: descWidth } = columnWidths(lineWidth);
  const expandedIds = expanded instanceof Set ? expanded : new Set(expanded ?? []);
  const fixed = fixedBlocks(plan, rebuild, rows, columns, dryRun);
  const layout = buildLayout(plan, expandedIds, { width: lineWidth, labelWidth, descWidth, dryRun });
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
  const focusedCanExpand = hasRowDetails(focused);
  const counts = summaryCounts(plan);
  const footer = ["\u2191/\u2193 move", "tab page"];
  if (focusedCanExpand) footer.push(focusedExpanded ? "d collapse" : "d expand");
  if (plan.canApply) {
    footer.push(dryRun ? "enter confirm preview" : "enter apply", "esc cancel");
  } else {
    footer.push("blocked \u2014 cannot apply", "esc exit");
  }

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(
      Text,
      { color: theme.muted },
      `${counts.selected} selected \u00b7 ${counts.rows} ${counts.rows === 1 ? "task" : "tasks"}`
    ),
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
      { flexDirection: "column", marginTop: 1 },
      ...visible.map((line, index) =>
        renderLine(line, index, {
          focusedId,
          lineWidth,
          labelWidth,
        })
      )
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
      { color: plan.canApply ? theme.faint : theme.yellow, marginTop: 1 },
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
  const { label: labelWidth, desc: descWidth } = columnWidths(lineWidth);
  const fixed = fixedBlocks(plan, rebuild, rows, columns, dryRun);
  const layoutOptions = { width: lineWidth, labelWidth, descWidth, dryRun };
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
    if (!hasRowDetails(focused)) return;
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
      Math.min(offset + delta * fixed.viewportLines, maxOffset)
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
