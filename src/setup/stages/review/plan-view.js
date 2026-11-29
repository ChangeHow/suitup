import { fontRecipeLines } from "../../font-preset.js";
import { wrapLine } from "../../shared/text.js";

/** Add dependency depth to plan rows without changing their resolved order. */
export function rowsWithDepth(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depth = new Map();

  const visit = (row, seen = new Set()) => {
    if (depth.has(row.id)) return depth.get(row.id);
    if (seen.has(row.id)) return 0;
    seen.add(row.id);
    let value = 0;
    for (const dependency of row.dependencies) {
      const parent = byId.get(dependency);
      if (parent) value = Math.max(value, visit(parent, seen) + 1);
    }
    depth.set(row.id, value);
    return value;
  };

  return rows.map((row) => ({ ...row, depth: visit(row) }));
}

export const REVIEW_GROUPS = Object.freeze([
  { action: "configure", label: "Configuration" },
  { action: "install", label: "Install" },
  { action: "reuse", label: "Reuse" },
  { action: "account", label: "Optional account actions" },
  { action: "skip", label: "Skipped" },
]);

/**
 * Group roots by action and keep each child directly after its display parent.
 * `displayParentId` is optional so existing plans without it stay flat.
 */
export function reviewGroups(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const parentById = new Map();
  const children = new Map();

  for (const row of rows) {
    const parentId =
      typeof row.displayParentId === "string" &&
      row.displayParentId !== row.id &&
      byId.has(row.displayParentId)
        ? row.displayParentId
        : null;
    parentById.set(row.id, parentId);
    if (parentId) {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(row);
    }
  }

  const entries = [];
  const visited = new Set();
  const walk = (row, depth, rootAction) => {
    if (visited.has(row.id)) return;
    visited.add(row.id);
    entries.push({ row, depth, rootAction });
    for (const child of children.get(row.id) ?? []) {
      walk(child, depth + 1, rootAction);
    }
  };

  for (const row of rows) {
    if (parentById.get(row.id) === null) walk(row, 0, row.decision?.action);
  }
  // A malformed parent cycle has no root; show each remaining row once.
  for (const row of rows) {
    if (!visited.has(row.id)) walk(row, 0, row.decision?.action);
  }

  return REVIEW_GROUPS.map((group) => ({
    ...group,
    rows: entries
      .filter((entry) => entry.rootAction === group.action)
      .map((entry) => ({ ...entry.row, depth: entry.depth })),
  })).filter((group) => group.rows.length > 0);
}

/** The focus order of grouped review rows. */
export function reviewRows(rows) {
  return reviewGroups(rows).flatMap((group) => group.rows);
}

export function visibleRows(rows, focusIndex, maxRows) {
  if (rows.length === 0) return [];
  const limit = Math.max(1, maxRows);
  if (rows.length <= limit) return rows;
  const focus = Math.max(0, Math.min(focusIndex, rows.length - 1));
  const start = Math.max(0, Math.min(focus - Math.floor(limit / 2), rows.length - limit));
  return rows.slice(start, start + limit);
}

const SKIP_REASON_DETAILS = Object.freeze({
  "manual-install": "manual install required \u2014 Suitup does not install this",
  "unsupported-platform": "not available on this platform",
  "missing-dependency": "a required entry is missing",
  conflict: "conflicts with another selection",
  cycle: "part of a dependency cycle",
  "dependency-blocked": "blocked by a skipped dependency",
});

const SKIP_ROW_REASONS = Object.freeze({
  "manual-install": "manual install required",
  "unsupported-platform": "not available on this platform",
  "missing-dependency": "missing dependency",
  conflict: "conflicts with another selection",
  cycle: "dependency cycle",
  "dependency-blocked": "blocked by a skipped dependency",
});

/** Short reason shown directly in a Skipped row. */
export function skipReasonLabel(row) {
  return SKIP_ROW_REASONS[row.decision?.reason] ?? row.decision?.reason ?? "skipped";
}

/** Full skip explanation shown in an expanded row. */
export function skipReasonDetail(row) {
  return SKIP_REASON_DETAILS[row.decision?.reason] ?? row.decision?.reason ?? "skipped";
}

function dependencyTitle(id, rowTitles) {
  if (rowTitles instanceof Map) return rowTitles.get(id) ?? id;
  return rowTitles?.[id] ?? id;
}

/** Planned dependency line; row titles win when the caller supplies the plan rows. */
export function dependencySummary(row, rowTitles = null) {
  const required = Array.isArray(row.requiredDependencies) ? row.requiredDependencies : null;
  const ids = required ?? (Array.isArray(row.dependencies) ? row.dependencies : []);
  if (ids.length === 0) return null;
  const label = required ? "requires" : "depends on";
  return `${label} ${ids.map((id) => dependencyTitle(id, rowTitles)).join(", ")}`;
}

/** Lines of a focused row's reason/dependency/file detail, ready for display. */
export function rowDetail(row, width = 76, rowTitles = null) {
  const lines = [];
  if (row.extension) {
    const { source, account, files } = row.extension;
    lines.push(`Extension: ${source.namespace} from ${source.host}`);
    if (files.length) {
      const keep = files.filter((file) => file.operation === "keep").length;
      lines.push(`Files: ${files.length - keep} to create, ${keep} existing to keep`);
    }
    if (account) {
      lines.push(`Accounts only (explicit): requires ${account.requires.join(", ") || "no extra executables"}`);
    }
    return lines.map((line) => (line.length > width ? `${line.slice(0, width - 1)}\u2026` : line));
  }
  if (row.decision?.action === "skip" && row.decision.reason) {
    lines.push(SKIP_REASON_DETAILS[row.decision.reason] ?? row.decision.reason);
  }
  if (row.decision?.reason === "rebuild") {
    lines.push("Clean & Install removes these files before this row runs");
  }
  if (row.implied) {
    lines.push("included as a dependency");
  }
  const dependencyLine = dependencySummary(row, rowTitles);
  if (dependencyLine) lines.push(dependencyLine);
  if (Array.isArray(row.focus) && row.focus.length > 0) {
    lines.push(...row.focus);
  }
  if (row.decision?.action === "install" && row.installer && row.installer !== "manual") {
    lines.push(`installer: ${row.installer}`);
  }
  if (row.decision.targets.length > 0) {
    const files = row.decision.targets;
    const preview = files.slice(0, 3).join(", ");
    const suffix = files.length > 3 ? ` and ${files.length - 3} more` : "";
    lines.push(`${files.length === 1 ? "file" : "files"} (${files.length}): ${preview}${suffix}`);
  }
  const fontLines = fontDetailLines(row);
  if (fontLines.length > 0) lines.push(...fontLines);
  return lines.map((line) => (line.length > width ? `${line.slice(0, width - 1)}\u2026` : line));
}

function contentLines(content, width) {
  return content.split("\n").flatMap((line) => {
    const lines = [];
    let text = "";
    let columns = 0;
    for (const character of line.replaceAll("\t", "    ")) {
      // Allow two cells for wide characters so no content is clipped.
      const cells = character.codePointAt(0) < 128 ? 1 : 2;
      if (text && columns + cells > width) {
        lines.push(text);
        text = "";
        columns = 0;
      }
      text += character;
      columns += cells;
    }
    // Ink needs a space to reserve a row for a blank line.
    lines.push(text || " ");
    return lines;
  });
}

function fontDetailLines(row) {
  if (row.decision?.action === "skip") return [];
  const recipes = fontRecipeLines(row);
  return recipes.length > 0
    ? [...recipes, "Suitup does not edit your Ghostty config or font size."]
    : [];
}

function detailSectionLines(row, width) {
  if (!Array.isArray(row.details)) return [];
  return row.details.flatMap((section) => [
    section.title,
    ...section.lines.flatMap((line) =>
      wrapLine(String(line), Math.max(8, width - 2)).map((part) => `  ${part}`)
    ),
  ]);
}

/** Full, wrapped planned settings and files for the focused row. */
export function targetLines(row, width = 76) {
  if (row.extension) {
    const { source, account, files } = row.extension;
    const lines = [
      ...wrapLine(`Extension: ${source.namespace} from ${source.host}`, width),
      ...wrapLine(`SHA-256: ${source.sha256}`, width),
    ];
    for (const file of files) {
      lines.push(...wrapLine(`${file.operation === "create" ? "Create" : "Keep existing"}: ${file.target}`, width));
      if (file.operation === "create") {
        for (const line of contentLines(file.content, width)) lines.push(line);
      }
    }
    if (account) {
      lines.push(
        ...wrapLine(`Requires: ${account.requires.join(", ") || "no extra executables"}`, width),
        ...wrapLine("Runs as you only if started in Accounts & access.", width)
      );
      for (const line of contentLines(account.script, width)) lines.push(line);
    }
    return lines;
  }
  const targets = row.decision?.targets ?? [];
  const paths = targets.flatMap((target, index) => {
    const prefix = `${index + 1}. `;
    return wrapLine(String(target), Math.max(8, width - prefix.length)).map((line, lineIndex) =>
      lineIndex === 0 ? `${prefix}${line}` : `${" ".repeat(prefix.length)}${line}`
    );
  });
  const sections = detailSectionLines(row, width);
  const body = sections.length > 0 ? [...sections, "", ...paths] : paths;
  return [...body, ...fontDetailLines(row)];
}

export function hasRowDetails(row) {
  return (
    Boolean(row?.extension) ||
    (row?.decision?.targets?.length ?? 0) > 0 ||
    (row?.focus?.length ?? 0) > 0 ||
    (row?.details?.length ?? 0) > 0
  );
}

export const DETAIL_PAGE_SIZE = 4;

/** One page of detail lines, clamped and wrapped by the caller. */
export function paginateLines(lines, page, pageSize = DETAIL_PAGE_SIZE) {
  const total = Math.max(1, Math.ceil(lines.length / pageSize));
  const index = ((page % total) + total) % total;
  return {
    lines: lines.slice(index * pageSize, index * pageSize + pageSize),
    page: index,
    total,
  };
}

export function summaryCounts(plan) {
  const selected = plan.selectedIds.length;
  const rows = plan.rows.length;
  const blockers = plan.blockers.length;
  return { selected, rows, blockers };
}
