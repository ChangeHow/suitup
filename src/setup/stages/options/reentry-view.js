import { createElement as h, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { theme } from "../../shared/theme.js";
import { padTo, truncate, wrapLine } from "../../shared/text.js";

export function ChoiceView({ title, subtitle, choices, focusIndex, columns = 80, footer }) {
  const width = Math.max(24, columns);
  const rowWidth = Math.max(12, width - 4);

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width },
    h(Text, { bold: true, color: theme.accent }, title),
    h(Text, { color: theme.muted }, subtitle),
    h(
      Box,
      { flexDirection: "column", marginTop: 1 },
      ...choices.map((choice, index) => {
        const focused = index === focusIndex;
        const line = `${choice.label}${choice.hint ? `  ${choice.hint}` : ""}`;
        const description = choice.description ? truncate(choice.description, rowWidth) : "";
        return h(
          Box,
          {
            key: choice.id,
            flexDirection: "column",
            width: rowWidth,
            backgroundColor: focused ? theme.focus : undefined,
          },
          h(
            Text,
            { color: focused ? theme.focusText : theme.text, wrap: "truncate" },
            focused ? padTo(line, rowWidth) : line
          ),
          description
            ? h(
                Text,
                { color: focused ? theme.focusMuted : theme.muted, wrap: "truncate" },
                focused ? padTo(description, rowWidth) : description
              )
            : null
        );
      })
    ),
    h(
      Text,
      { color: theme.faint, marginTop: 1 },
      footer ?? "\u2191/\u2193 move  \u00b7  enter select  \u00b7  ctrl-c cancel"
    )
  );
}

export function ReentryApp({
  previous,
  hasManagedFiles = false,
  choices,
  onDone,
  columns: columnsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const [focusIndex, setFocusIndex] = useState(0);

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onDone(null);
      return;
    }
    if (key.upArrow || (key.ctrl && input === "p")) {
      setFocusIndex((index) => Math.max(0, index - 1));
      return;
    }
    if (key.downArrow || (key.ctrl && input === "n")) {
      setFocusIndex((index) => Math.min(choices.length - 1, index + 1));
      return;
    }
    if (key.return) {
      const choice = choices[focusIndex];
      onDone(choice ? choice.id : null);
    }
  });

  return h(ChoiceView, {
    title: "Suitup",
    subtitle: hasManagedFiles ? "Suitup-managed configuration found." : "Choose how to continue.",
    choices,
    focusIndex,
    columns,
  });
}

/** Rows a confirm dialog needs around its text: title, two gaps, actions, key hints. */
const CONFIRM_FRAME = 6;
const PALETTE_COLUMNS = 8;
const PREVIEW_RULE = "\u2500".repeat(18);

function themeColor(value) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : undefined;
}

function previewPalette(preview) {
  const colors = Array.isArray(preview?.palette) ? preview.palette : [];
  return colors.map(themeColor).filter(Boolean).slice(0, 16);
}

/** Rows a theme preview occupies, so the paged preset never pushes it off screen. */
function previewRowCount(preview) {
  if (!preview) return 0;
  const background = themeColor(preview.background);
  const foreground = themeColor(preview.foreground);
  const selectionBackground = themeColor(preview.selectionBackground);
  const selectionForeground = themeColor(preview.selectionForeground);
  const palette = previewPalette(preview);
  return (
    2 +
    (background || foreground ? 1 : 0) +
    (selectionBackground || selectionForeground ? 1 : 0) +
    Math.ceil(palette.length / PALETTE_COLUMNS)
  );
}

/**
 * The theme's own colours, drawn from the preset that will be written: a short
 * foreground sample, the selection colours, the split divider, and the palette
 * as swatches. Text labels stay readable when the terminal has no colours.
 */
function ThemePreview({ preview }) {
  const background = themeColor(preview?.background);
  const foreground = themeColor(preview?.foreground);
  const selectionBackground = themeColor(preview?.selectionBackground);
  const selectionForeground = themeColor(preview?.selectionForeground);
  const splitDivider = themeColor(preview?.splitDivider);
  const palette = previewPalette(preview);
  const rows = [
    h(Text, { key: "preview-title", color: theme.accent2 }, "Appearance preview"),
    splitDivider
      ? h(Text, { key: "preview-rule", color: splitDivider }, `Split divider ${"─".repeat(6)}`)
      : h(Text, { key: "preview-rule", color: theme.faint }, PREVIEW_RULE),
  ];

  if (background || foreground) {
    rows.push(
      h(
        Box,
        { key: "preview-sample", backgroundColor: background },
        h(Text, { color: foreground }, "Suitup preset  Aa Bb Cc 123")
      )
    );
  }
  if (selectionBackground || selectionForeground) {
    rows.push(
      h(
        Box,
        { key: "preview-selection", backgroundColor: selectionBackground },
        h(Text, { color: selectionForeground }, "Selected text")
      )
    );
  }

  for (let start = 0; start < palette.length; start += PALETTE_COLUMNS) {
    const swatches = palette.slice(start, start + PALETTE_COLUMNS).flatMap((color, index) =>
      index === 0
        ? [h(Text, { key: `swatch:${start}:${index}`, backgroundColor: color }, "  ")]
        : [
            h(Text, { key: `gap:${start}:${index}` }, " "),
            h(Text, { key: `swatch:${start}:${index}`, backgroundColor: color }, "  "),
          ]
    );
    rows.push(
      h(
        Box,
        { key: `preview-palette:${start}`, flexDirection: "row" },
        h(Text, { color: theme.muted }, start === 0 ? "Palette " : "        "),
        ...swatches
      )
    );
  }

  return h(Box, { flexDirection: "column" }, ...rows);
}

function textLines(value, width) {
  const raw = Array.isArray(value) ? value : String(value ?? "").split("\n");
  return raw.flatMap((line) => wrapLine(line, width));
}

/**
 * Lay out a confirm dialog at one terminal size.
 *
 * The text either fits in one column, or the dialog pages through `details`
 * while `description` (what the action does) stays above it. A page always
 * leaves room for the title, the actions and the key hints, so however long
 * the details are they never push those off the screen.
 */
function confirmLayout({ description, details = [], columns, rows, preview = null }) {
  const width = Math.max(24, columns) - 4;
  const summary = textLines(description, width);
  const material = textLines(details, width);
  const available = Math.max(4, rows - CONFIRM_FRAME - previewRowCount(preview));
  const paged = material.length > 0 && summary.length + material.length > available;
  return {
    summary,
    material,
    available,
    paged,
    // one of the available rows reports how much of the details is hidden
    pageSize: Math.max(1, available - summary.length - 1),
  };
}

/** First detail line shown for a page; the last page ends on the last line. */
function pageStart(length, page, pageSize) {
  return Math.max(0, Math.min(page, length - pageSize));
}

function moreLines(above, below) {
  const lines = (count) => `${count} line${count === 1 ? "" : "s"}`;
  const parts = [
    above > 0 ? `${lines(above)} above` : null,
    below > 0 ? `${below} more line${below === 1 ? "" : "s"} below` : null,
  ].filter(Boolean);
  return `\u2026 ${parts.join("  \u00b7  ")}  \u00b7  tab/shift+tab scroll`;
}

export function ConfirmView({
  title,
  description,
  details = [],
  preview = null,
  confirmLabel,
  cancelLabel = "Cancel",
  focusIndex = 0,
  page = 0,
  columns = 80,
  rows = 24,
}) {
  const width = Math.max(24, columns);
  const { summary, material, available, paged, pageSize } = confirmLayout({
    description,
    details,
    columns,
    rows,
    preview,
  });
  const columnWidth = Math.max(10, Math.floor((width - 8) / 2));
  const full = [...summary, ...material];
  // A long description without paged details keeps the two-column fallback.
  const columnLines = full
    .flatMap((line) => wrapLine(line, columnWidth))
    .filter((line) => line.length > 0);
  const split =
    !preview && !paged && full.length > available && columnLines.length <= available * 2;

  let lines = null;
  let detailLines = [];
  let more = null;
  if (paged) {
    const start = pageStart(material.length, page, pageSize);
    detailLines = material.slice(start, start + pageSize);
    more = moreLines(start, material.length - (start + detailLines.length));
  } else if (split) {
    const half = Math.ceil(columnLines.length / 2);
    lines = Array.from({ length: half }, (_, index) => {
      const left = columnLines[index] ?? "";
      const right = columnLines[index + half] ?? "";
      return `${left}${" ".repeat(Math.max(2, columnWidth - left.length + 2))}${right}`;
    });
  } else {
    detailLines = material;
  }
  const choices = [
    { id: "cancel", label: cancelLabel },
    { id: "confirm", label: confirmLabel },
  ];

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, width },
    h(Text, { bold: true, color: theme.accent }, title),
    h(
      Box,
      { flexDirection: "column", marginTop: 1 },
      ...(lines
        ? lines.map((line, index) =>
            h(
              Text,
              { key: `line:${index}`, color: index === 0 ? theme.text : theme.muted, wrap: "wrap" },
              line
            )
          )
        : [
            ...summary.map((line, index) =>
              h(
                Text,
                { key: `summary:${index}`, color: index === 0 ? theme.text : theme.muted, wrap: "wrap" },
                line
              )
            ),
            preview ? h(ThemePreview, { key: "theme-preview", preview }) : null,
            ...detailLines.map((line, index) =>
              h(Text, { key: `detail:${index}`, color: theme.muted, wrap: "wrap" }, line)
            ),
            more ? h(Text, { key: "more", color: theme.yellow }, more) : null,
          ].filter(Boolean))
    ),
    h(
      Box,
      { marginTop: 1 },
      ...choices.map((choice, index) => {
        const focused = index === focusIndex;
        return h(
          Text,
          { key: choice.id, backgroundColor: focused ? theme.surface : undefined, color: theme.text },
          ` ${choice.label}  `
        );
      })
    ),
    h(
      Text,
      { color: theme.faint },
      "\u2191/\u2193 move  \u00b7  enter select  \u00b7  esc cancel  \u00b7  ctrl-c cancel"
    )
  );
}

export function ConfirmApp({
  title,
  description,
  details = [],
  preview = null,
  confirmLabel,
  cancelLabel,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const [focusIndex, setFocusIndex] = useState(0);
  const [page, setPage] = useState(0);
  const { paged, pageSize, material } = confirmLayout({ description, details, columns, rows, preview });

  useInput((input, key) => {
    if ((key.ctrl && input === "c") || key.escape) {
      onDone(false);
      return;
    }
    if (
      key.upArrow || key.downArrow || key.leftArrow || key.rightArrow ||
      (key.ctrl && (input === "n" || input === "p"))
    ) {
      setFocusIndex((index) => (index === 0 ? 1 : 0));
      return;
    }
    if (key.tab && paged) {
      // One overlapping line keeps a path split across the page edge readable.
      const step = Math.max(1, pageSize - 1);
      setPage((current) =>
        Math.max(0, Math.min(current + (key.shift ? -step : step), material.length - pageSize))
      );
      return;
    }
    if (key.return) {
      onDone(focusIndex === 1);
    }
  });

  return h(ConfirmView, {
    title,
    description,
    details,
    preview,
    confirmLabel,
    cancelLabel,
    focusIndex,
    page,
    columns,
    rows,
  });
}
