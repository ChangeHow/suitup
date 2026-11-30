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
  const width = choiceContentWidth(columns);
  const paddingX = (columns - width) / 2;
  const listHeight = Math.max(1, rows - header.length - notes.length - 1);
  const panelHeight = Math.ceil(listHeight / 2);
  const bordered = panelHeight >= 6 && width >= 38;
  const detailWidth = width - (bordered ? 4 : 0);
  const details = detailFor(entries[focusIndex], detailWidth, listHeight);
  // Match Installing's vertical split. Use a border only when the terminal
  // has room for it, and return the whole viewport to the list without detail.
  const showDetails = details.length > 0 && listHeight > 1;
  const listCapacity = showDetails ? Math.floor(listHeight / 2) : listHeight;
  // A one-line pane still shows actual content, rather than just a heading.
  const detailCapacity = Math.max(1, panelHeight - (bordered ? 3 : Number(panelHeight >= 2)));
  return {
    paddingX, width, listCapacity, panelHeight, bordered,
    details: showDetails ? details : [],
    detailCapacity,
    window: choiceWindow(entries, groups, focusIndex, listCapacity),
  };
}

function renderPage(props, view) {
  const { columns, header, notes, footer, empty, focusIndex, detailPage } = props;
  const { width, paddingX, listCapacity, panelHeight, bordered, details, detailCapacity, window } = view;
  const pageCount = Math.max(1, Math.ceil(details.length / detailCapacity));
  const page = Math.min(detailPage, pageCount - 1);
  const start = page * detailCapacity;
  const lines = (items, prefix) => items.map(({ text, color, bold }, index) =>
    h(Text, { key: `${prefix}:${index}`, color, bold, wrap: "truncate-end" }, text || " ")
  );
  const list = window.items.map((item) => item.type === "group"
    ? h(Text, { key: `group:${String(item.id)}`, bold: true, color: item.color, wrap: "truncate-end" }, item.label)
    : choiceRow(item, item.index === focusIndex, width)
  );
  const controls = footer({ pages: pageCount, width });
  return h(
    Box,
    { flexDirection: "column", paddingX, width: columns },
    ...lines(header, "header"),
    h(Box, { flexDirection: "column", height: listCapacity },
      ...list,
      list.length === 0 && empty ? h(Text, { color: theme.yellow, wrap: "truncate-end" }, empty) : null
    ),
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
      : null,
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
