import { createElement as h, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { padTo, truncate, wrapLine, wrapList } from "../../shared/text.js";
import {
  DETAIL_PAGE_SIZE,
  hasRowDetails,
  paginateLines,
  reviewGroups,
  reviewRows,
  rowDetail,
  skipReasonLabel,
  summaryCounts,
  targetLines,
} from "./plan-view.js";

const COLUMN_GAP = 2;

function columnWidths(width) {
  const available = Math.max(20, width - COLUMN_GAP);
  const label = Math.max(10, Math.round(available * 0.4));
  return { label, desc: Math.max(10, available - label) };
}

function rowDescription(row) {
  if (row.decision.action === "account") return "Runs only if started in Accounts";
  if (row.kind === "config" && row.decision.action !== "skip") {
    const targets = row.decision.targets ?? [];
    const first = targets[0] ?? "";
    const more = targets.length > 1 ? ` and ${targets.length - 1} more` : "";
    return first ? `${first}${more}` : "";
  }
  if (row.decision.action === "skip") return skipReasonLabel(row);
  return "";
}

function rowContent(row, labelWidth, descWidth) {
  const labelLines = wrapLine(row.title, labelWidth);
  const description = rowDescription(row);
  const descLines = description ? wrapLine(description, descWidth) : [];
  return {
    labelLines,
    descLines,
    height: Math.max(1, labelLines.length, descLines.length),
  };
}

function rowElements(row, content, focused, width, labelWidth) {
  return Array.from({ length: content.height }, (_, index) => {
    const label = padTo(content.labelLines[index] ?? "", labelWidth);
    const desc = content.descLines[index] ?? "";
    return h(
      Box,
      {
        key: `row:${row.id}:${index}`,
        flexDirection: "row",
        width,
        backgroundColor: focused ? theme.focus : undefined,
      },
      h(
        Text,
        { color: focused ? theme.focusText : theme.text, wrap: "truncate" },
        label
      ),
      desc
        ? h(
            Text,
            {
              color:
                row.decision.action === "skip"
                  ? theme.yellow
                  : focused
                    ? theme.focusMuted
                    : theme.muted,
              wrap: "truncate",
            },
            `  ${desc}`
          )
        : null
    );
  });
}

/** Visible display items by rendered height, keeping the focused logical row. */
function visibleItems(items, focusIndex, maxLines) {
  if (items.length === 0) return [];
  const limit = Math.max(1, maxLines);
  const focus = Math.max(0, Math.min(focusIndex, items.length - 1));
  let start = focus;
  let end = focus + 1;
  let height = items[focus].height ?? 1;
  let before = focus - 1;
  let after = focus + 1;

  while (before >= 0 || after < items.length) {
    let progressed = false;
    if (before >= 0 && height + (items[before].height ?? 1) <= limit) {
      start = before;
      height += items[before].height ?? 1;
      before -= 1;
      progressed = true;
    }
    if (after < items.length && height + (items[after].height ?? 1) <= limit) {
      end = after + 1;
      height += items[after].height ?? 1;
      after += 1;
      progressed = true;
    }
    if (!progressed) break;
  }

  while (start < end && items[start].type === "row") {
    const heading = items.findIndex(
      (item, index) =>
        index < start &&
        item.type === "heading" &&
        item.group.action === items[start].group.action
    );
    if (heading === -1) break;
    const need = items[heading].height ?? 1;
    while (end - 1 > focus && height + need > limit) {
      end -= 1;
      height -= items[end].height ?? 1;
    }
    if (height + need <= limit) {
      start = heading;
      height += need;
    } else {
      break;
    }
  }

  while (start < end && items[start].type === "spacer") {
    height -= items[start].height ?? 1;
    start += 1;
  }

  return items.slice(start, end);
}

function reviewDetail(focused, detailOpen, detailPage, width) {
  if (!focused) return { lines: [], hint: null };

  if (detailOpen && hasRowDetails(focused)) {
    const page = paginateLines(targetLines(focused, width), detailPage, DETAIL_PAGE_SIZE);
    if (page.lines.length > 0) {
      return {
        lines: page.lines,
        hint: `tab/shift+tab page ${page.page + 1}/${page.total}  \u00b7  d close`,
      };
    }
  }

  return { lines: rowDetail(focused, width), hint: null };
}

export function ReviewView({
  plan,
  rebuild = null,
  dryRun = false,
  focusIndex = 0,
  columns = 80,
  rows = 24,
  detailOpen = false,
  detailPage = 0,
}) {
  const width = Math.max(30, columns);
  const lineWidth = width - 4;
  const { label: labelWidth, desc: descWidth } = columnWidths(lineWidth);
  const counts = summaryCounts(plan);
  const groups = reviewGroups(plan.rows);
  const orderedRows = groups.flatMap((group) => group.rows);
  const focusedIndex = orderedRows.length
    ? Math.max(0, Math.min(focusIndex, orderedRows.length - 1))
    : 0;
  const focused = orderedRows[focusedIndex];
  const rowContents = new Map(
    plan.rows.map((row) => [row.id, rowContent(row, labelWidth, descWidth)])
  );
  const detail = reviewDetail(focused, detailOpen, detailPage, width - 8);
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
  const blockerBlock =
    blockerLines.length > 0 ? 1 + 1 + shownBlockers.length + (moreBlockers > 0 ? 1 : 0) : 0;

  const overhead =
    2 +
    1 +
    1 +
    (rebuildLines.length > 0 ? 1 + rebuildLines.length : 0) +
    (detail.lines.length > 0 ? 1 + detail.lines.length + (detail.hint ? 1 : 0) : 0) +
    blockerBlock +
    1 +
    1;
  const maxGroupLines = Math.max(3, rows - overhead);

  const items = [];
  groups.forEach((group, index) => {
    if (index > 0) items.push({ type: "spacer", key: `spacer:${group.action}` });
    items.push({ type: "heading", group, key: `heading:${group.action}` });
    for (const row of group.rows) {
      items.push({
        type: "row",
        row,
        group,
        height: rowContents.get(row.id)?.height ?? 1,
        key: `row:${row.id}`,
      });
    }
  });
  const focusDisplayIndex = items.findIndex(
    (item) => item.type === "row" && item.row.id === focused?.id
  );
  const shownItems = visibleItems(items, focusDisplayIndex, maxGroupLines);
  const hasDetails = hasRowDetails(focused);

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(
      Text,
      { color: theme.muted },
      `${counts.selected} selected \u00b7 ${counts.rows} ${counts.rows === 1 ? "task" : "tasks"}`
    ),
    rebuildLines.length > 0
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          h(Text, { bold: true, color: theme.yellow }, rebuildLines[0]),
          ...rebuildLines.slice(1).map((line, index) =>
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
      ...shownItems.flatMap((item) => {
        if (item.type === "spacer") {
          return [h(Text, { key: item.key, color: theme.faint }, " ")];
        }
        if (item.type === "heading") {
          const color =
            item.group.action === "skip"
              ? theme.yellow
              : item.group.action === "reuse"
                ? theme.muted
                : theme.accent;
          return [h(Text, { key: item.key, bold: true, color }, item.group.label)];
        }
        return rowElements(
          item.row,
          rowContents.get(item.row.id),
          item.row.id === focused?.id,
          lineWidth,
          labelWidth
        );
      }),
      groups.length === 0
        ? h(
            Text,
            { color: theme.yellow },
            dryRun
              ? "No components selected."
              : "No components selected \u2014 apply finishes without installing anything."
          )
        : null
    ),
    detail.lines.length > 0
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          ...detail.lines.map((line, index) =>
            h(Text, { key: `detail:${index}`, color: theme.muted, wrap: "truncate" }, line)
          ),
          detail.hint
            ? h(Text, { color: theme.faint, wrap: "truncate" }, detail.hint)
            : null
        )
      : null,
    blockerLines.length > 0
      ? h(
          Box,
          { flexDirection: "column", marginTop: 1 },
          h(Text, { bold: true, color: theme.red }, "Blocked"),
          ...shownBlockers.map((line, index) =>
            h(
              Text,
              { key: `blocker:${index}`, color: theme.red, wrap: "truncate" },
              truncate(line, width - 4)
            )
          ),
          moreBlockers > 0
            ? h(Text, { color: theme.red }, `and ${moreBlockers} more blockers`)
            : null
        )
      : null,
    h(
      Text,
      { color: plan.canApply ? theme.faint : theme.yellow, marginTop: 1 },
      `${
        plan.canApply
          ? dryRun
            ? "enter confirm preview  \u00b7  esc cancel  \u00b7  ctrl-c cancel"
            : "enter apply  \u00b7  esc cancel  \u00b7  ctrl-c cancel"
          : "blocked \u2014 cannot apply  \u00b7  esc exit  \u00b7  ctrl-c exit"
      }${!detailOpen && hasDetails ? "  \u00b7  d details" : ""}`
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
  const orderedRows = reviewRows(plan.rows);
  const [focusIndex, setFocusIndex] = useState(0);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailPage, setDetailPage] = useState(0);

  const moveFocus = (next) => {
    setFocusIndex(next);
    setDetailOpen(false);
    setDetailPage(0);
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
    if (input === "d" || input === "D") {
      const focused = orderedRows[focusIndex];
      if (hasRowDetails(focused)) {
        setDetailOpen((open) => !open);
        setDetailPage(0);
      }
      return;
    }
    if (key.tab && detailOpen) {
      setDetailPage((page) => page + (key.shift ? -1 : 1));
      return;
    }
    if (key.upArrow) {
      moveFocus(Math.max(0, focusIndex - 1));
      return;
    }
    if (key.downArrow) {
      if (orderedRows.length > 0) {
        moveFocus(Math.min(orderedRows.length - 1, focusIndex + 1));
      }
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
    detailOpen,
    detailPage,
  });
}
