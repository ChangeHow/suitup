import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createElement as h, useState } from "react";
import { Box, Text, useInput } from "ink";
import { theme } from "../shared/theme.js";

// Measure cells the same way Ink does, including in narrow terminals.
const fromInk = createRequire(createRequire(import.meta.url).resolve("ink"));
const { default: stringWidth } = await import(pathToFileURL(fromInk.resolve("string-width")).href);
const { default: wrapAnsi } = await import(pathToFileURL(fromInk.resolve("wrap-ansi")).href);

export function choiceLines(text, width, options) {
  return text ? wrapAnsi(text, Math.max(1, width), { hard: true, ...options }).split("\n") : [];
}

export function choiceContentWidth(columns) {
  return columns - (columns >= 24 ? 4 : 2);
}

/**
 * Split a wide viewport into the list and the focused details panel on the
 * right. Narrow screens keep the full width and stack details below later.
 */
export function choicePanels(columns) {
  const width = choiceContentWidth(columns);
  if (columns < 72) return { width, side: false, listWidth: width, panelWidth: 0, gap: 0 };
  const panelWidth = Math.round(columns * 0.6);
  const listWidth = width - panelWidth - 1;
  if (listWidth < 24 || panelWidth < 32) {
    return { width, side: false, listWidth: width, panelWidth: 0, gap: 0 };
  }
  return { width, side: true, listWidth, panelWidth, gap: 1 };
}

/** Pad or truncate one cell-width string without splitting wide characters. */
function fitWidth(text, width) {
  const value = String(text ?? "");
  const limit = Math.max(0, width);
  const used = stringWidth(value);
  if (used <= limit) return value + " ".repeat(limit - used);
  let shown = "";
  let shownWidth = 0;
  for (const char of value) {
    const charWidth = stringWidth(char);
    if (shownWidth + charWidth > limit - 1) break;
    shown += char;
    shownWidth += charWidth;
  }
  return `${shown}\u2026${" ".repeat(Math.max(0, limit - shownWidth - 1))}`;
}

/** Truncate one title to a cell width, keeping a single ellipsis. */
function truncateWidth(text, width) {
  const value = String(text ?? "");
  const limit = Math.max(0, width);
  if (stringWidth(value) <= limit) return value;
  let shown = "";
  let shownWidth = 0;
  for (const char of value) {
    const charWidth = stringWidth(char);
    if (shownWidth + charWidth > limit - 1) break;
    shown += char;
    shownWidth += charWidth;
  }
  return `${shown}\u2026`;
}

/** Lead with Homebrew so the extra install is visible even on a narrow screen. */
export function automaticChoiceSummary(autoSelectedIds, labels, width) {
  if (!autoSelectedIds.length) return "";
  const first = autoSelectedIds.includes("homebrew") ? "homebrew" : autoSelectedIds[0];
  const others = autoSelectedIds.length - 1;
  return `${width < 26 ? "Auto" : "Auto-selected"}: ${labels.get(first) ?? first}${others ? ` +${others}` : ""}`;
}

/** Keep each entry once, in its own group and under its chosen display parent. */
export function groupChoiceRows(entries, groups, parents) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const children = new Map();
  const roots = new Map();
  for (const entry of entries) {
    const parent = byId.get(parents.get(entry.id));
    const list = parent && parent.group === entry.group ? children : roots;
    const key = list === children ? parent.id : entry.group;
    if (!list.has(key)) list.set(key, []);
    list.get(key).push(entry);
  }

  const rows = [];
  function append(entry, depth) {
    rows.push({ entry, depth, index: rows.length });
    for (const child of children.get(entry.id) ?? []) append(child, depth + 1);
  }
  for (const group of new Set([...groups.map(({ id }) => id), ...roots.keys()])) {
    for (const root of roots.get(group) ?? []) append(root, 0);
  }
  return rows;
}

/** Fit whole rows around focus. If space is tight, keep the focused title. */
function choiceWindow(entries, groups, focusIndex, maxLines) {
  if (entries.length === 0) return { items: [], start: 0, end: 0 };
  const focus = Math.max(0, Math.min(focusIndex, entries.length - 1));
  const limit = Math.max(1, maxLines);
  const group = (index) => entries[index].entry.group;
  const height = (index) => 1 + (entries[index].lines?.length ?? 0);
  const needsHeading = (index) => group(index) != null;
  const boundary = (left, right) => group(left) !== group(right);
  let start = focus;
  let end = focus + 1;
  let lines = height(focus) + Number(needsHeading(focus));
  const before = () => height(start - 1) + Number(boundary(start - 1, start) && needsHeading(start - 1));
  while (start > 0 && lines + before() <= Math.ceil(limit / 2)) {
    lines += before();
    start -= 1;
  }
  while (end < entries.length) {
    const extra = height(end) + Number(boundary(end - 1, end) && needsHeading(end));
    if (lines + extra > limit) break;
    lines += extra;
    end += 1;
  }
  while (start > 0 && lines + before() <= limit) {
    lines += before();
    start -= 1;
  }

  const labels = new Map(groups.map((group) => [group.id, group]));
  const items = [];
  let previousGroup;
  for (const item of entries.slice(start, end)) {
    const { entry } = item;
    if (entry.group !== previousGroup && entry.group != null && limit > 1) {
      const { label = entry.group, color = theme.accent2 } = labels.get(entry.group) ?? {};
      items.push({ type: "group", id: entry.group, label, color });
    }
    const available = limit - items.length - 1;
    const shown = height(item.index) > limit - Number(needsHeading(item.index))
      ? { ...item, lines: item.lines?.slice(0, Math.max(0, available)) }
      : item;
    items.push({ type: "entry", ...shown });
    previousGroup = entry.group;
  }
  return { items, start, end };
}

function choiceIndent(depth, width) {
  return Math.min(1 + 2 * depth, Math.floor(width / 3));
}

/** Both stages show the same title and brief catalog description. */
export function choiceItem(item, width, title, requirement = "") {
  const bodyWidth = width - choiceIndent(item.depth, width) - 2;
  const description = (item.entry.description ?? "").trim().replace(/\s+/g, " ");
  const descriptionLines = choiceLines(description, bodyWidth);
  return {
    ...item, title, requirement,
    longDescription: descriptionLines.length > 2 ? description : "",
    longRequirement: choiceLines(requirement, bodyWidth).length > 1,
    lines: [
      ...(requirement ? [{ text: `  ${requirement}`, color: theme.yellow }] : []),
      ...descriptionLines.slice(0, 2).map((text) => ({ text: `  ${text}` })),
    ],
  };
}

function choiceRow(item, focused, width) {
  const indent = choiceIndent(item.depth, width);
  const rowWidth = width - indent;
  const titleWidth = stringWidth(item.title.map(({ text }) => text).join(""));
  return h(
    Box,
    {
      key: item.entry.id,
      flexDirection: "column",
      marginLeft: indent,
      width: rowWidth,
      backgroundColor: focused ? theme.focus : undefined,
    },
    h(Text, { color: focused ? theme.focusText : theme.text, wrap: "truncate-end" },
      ...item.title.map(({ text, color }, index) =>
        h(Text, { key: index, color }, text)
      ),
      focused ? " ".repeat(Math.max(0, rowWidth - titleWidth)) : null
    ),
    ...(item.lines ?? []).map(({ text, color }, index) =>
      h(Text, { key: index, color: color ?? (focused ? theme.focusMuted : theme.muted), wrap: "truncate-end" }, text)
    )
  );
}

function layout({ columns, rows, entries, groups, header, notes, detailFor, focusIndex }) {
  const { width, side, listWidth, panelWidth, gap } = choicePanels(columns);
  const paddingX = (columns - width) / 2;
  const bodyHeight = Math.max(1, rows - header.length - notes.length - 1);

  if (side && bodyHeight >= 4) {
    // The side panel is always reserved, so moving focus never resizes the list.
    const details = detailFor(entries[focusIndex], panelWidth - 4, bodyHeight, { side: true });
    return {
      paddingX, width, side, listWidth, panelWidth, gap, bodyHeight,
      listCapacity: bodyHeight,
      detailCapacity: Math.max(1, bodyHeight - 2),
      details,
      window: choiceWindow(entries, groups, focusIndex, bodyHeight),
    };
  }

  const listHeight = bodyHeight;
  const panelHeight = Math.ceil(listHeight / 2);
  const bordered = panelHeight >= 6 && width >= 38;
  const detailWidth = width - (bordered ? 4 : 0);
  const details = detailFor(entries[focusIndex], detailWidth, listHeight, { side: false });
  // Narrow screens keep the stacked split. Use a border only when the
  // terminal has room for it, and return the whole viewport to the list
  // without detail.
  const showDetails = details.length > 0 && listHeight > 1;
  const listCapacity = showDetails ? Math.floor(listHeight / 2) : listHeight;
  // A one-line pane still shows actual content, rather than just a heading.
  const detailCapacity = Math.max(1, panelHeight - (bordered ? 3 : Number(panelHeight >= 2)));
  return {
    paddingX, width, side: false, listWidth: width, panelWidth: 0, gap: 0, bodyHeight,
    listCapacity, panelHeight, bordered,
    details: showDetails ? details : [],
    detailCapacity,
    window: choiceWindow(entries, groups, focusIndex, listCapacity),
  };
}

/** The right-hand details box, with the focused choice as its top-border title. */
function detailPanel({ title, lines, width, height, page, pageCount }) {
  const label = truncateWidth(pageCount > 1 ? `${title} · ${page + 1}/${pageCount}` : title, width - 6);
  const rule = Math.max(0, width - 5 - stringWidth(label));
  const body = Math.max(0, height - 2);
  const shown = lines.length > 0 ? lines : [{ text: "No additional details.", color: theme.muted }];
  return h(
    Box,
    { flexDirection: "column", width, height, flexShrink: 0 },
    h(
      Text,
      { key: "panel:top", wrap: "truncate-end" },
      h(Text, { color: theme.border }, "╭─ "),
      h(Text, { color: theme.accent2, bold: true }, label),
      h(Text, { color: theme.border }, ` ${"─".repeat(rule)}╮`)
    ),
    ...Array.from({ length: body }, (_, index) => {
      const line = shown[index];
      return h(
        Text,
        { key: `panel:${index}`, wrap: "truncate-end" },
        h(Text, { color: theme.border }, "│ "),
        h(Text, { color: line?.color ?? theme.muted, bold: line?.bold },
          fitWidth(line?.text ?? "", width - 4)),
        h(Text, { color: theme.border }, " │")
      );
    }),
    h(
      Text,
      { key: "panel:bottom", color: theme.border, wrap: "truncate-end" },
      `╰${"─".repeat(Math.max(0, width - 2))}╯`
    )
  );
}

function renderPage(props, view) {
  const { columns, rows, header, notes, footer, empty, focusIndex, detailPage } = props;
  const {
    width, paddingX, side, listWidth, panelWidth, gap, bodyHeight,
    listCapacity, panelHeight, bordered, details, detailCapacity, window,
  } = view;
  const pageCount = Math.max(1, Math.ceil(details.length / detailCapacity));
  const page = Math.min(detailPage, pageCount - 1);
  const start = page * detailCapacity;
  const lines = (items, prefix) => items.map(({ text, color, bold }, index) =>
    h(Text, { key: `${prefix}:${index}`, color, bold, wrap: "truncate-end" }, text || " ")
  );
  const list = window.items.map((item) => item.type === "group"
    ? h(Text, { key: `group:${String(item.id)}`, bold: true, color: item.color, wrap: "truncate-end" }, item.label)
    : choiceRow(item, item.index === focusIndex, listWidth)
  );
  const controls = footer({ pages: pageCount, width });
  const listBox = h(
    Box,
    { flexDirection: "column", height: listCapacity, width: listWidth, flexShrink: 0 },
    ...list,
    list.length === 0 && empty ? h(Text, { color: theme.yellow, wrap: "truncate-end" }, empty) : null
  );
  let body;
  if (side) {
    body = h(
      Box,
      { flexDirection: "row", height: bodyHeight, width },
      listBox,
      h(Box, { width: gap }),
      detailPanel({
        title: props.entries[focusIndex]?.entry.label ?? props.entries[focusIndex]?.entry.title ?? "Details",
        lines: details.slice(start, start + detailCapacity),
        width: panelWidth,
        height: bodyHeight,
        page,
        pageCount,
      })
    );
  } else {
    body = h(
      Box,
      { flexDirection: "column" },
      listBox,
      details.length > 0
        ? h(Box, {
            flexDirection: "column", height: panelHeight,
            ...(bordered && { borderStyle: "single", borderColor: theme.border, paddingX: 1 }),
          },
          panelHeight >= 2
            ? h(Text, { color: theme.accent2, wrap: "truncate-end" },
                pageCount > 1 ? `Details · ${page + 1}/${pageCount}` : "Details")
            : null,
          ...lines(details.slice(start, start + detailCapacity), "detail")
        )
        : null
    );
  }
  return h(
    Box,
    { flexDirection: "column", paddingX, width: columns, height: rows },
    ...lines(header, "header"),
    body,
    ...lines(notes, "note"),
    h(Text, { color: theme.focusMuted, wrap: "truncate-end" }, controls)
  );
}

export function InteractiveChoiceListPage({ onInput, onFocusChange, ...props }) {
  const [focusIndex, setFocus] = useState(0);
  const [detailPage, setDetailPage] = useState(0);
  const pageProps = { ...props, focusIndex, detailPage };
  const view = layout(pageProps);

  useInput((input, key) => {
    const { entries } = props;
    const { window, details, detailCapacity } = view;
    if (key.leftArrow || key.rightArrow) {
      const lastPage = Math.max(0, Math.ceil(details.length / detailCapacity) - 1);
      const direction = key.rightArrow ? 1 : -1;
      setDetailPage((page) => Math.max(0, Math.min(Math.min(page, lastPage) + direction, lastPage)));
      return;
    }
    if (key.upArrow || key.downArrow || key.tab || key.pageUp || key.pageDown) {
      let next;
      if (key.pageUp || (key.tab && key.shift)) next = window.start - 1;
      else if (key.pageDown || key.tab) next = window.end;
      else next = focusIndex + (key.upArrow ? -1 : 1);
      next = Math.max(0, Math.min(next, entries.length - 1));
      if (next !== focusIndex) {
        setFocus(next);
        setDetailPage(0);
        onFocusChange?.();
      }
      return;
    }
    onInput(input, key, entries[focusIndex]?.entry);
  });

  return renderPage(pageProps, view);
}
