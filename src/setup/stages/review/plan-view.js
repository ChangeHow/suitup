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

/** Group the same resolved rows by action; empty groups are omitted. */
export function reviewGroups(rows) {
  return REVIEW_GROUPS.map((group) => ({
    ...group,
    rows: rows.filter((row) => row.decision?.action === group.action),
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

/** Lines of a focused row's reason/dependency/file detail, ready for display. */
export function rowDetail(row, width = 76) {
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
  if (row.dependencies.length > 0) {
    lines.push(`depends on ${row.dependencies.join(", ")}`);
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
  return lines.map((line) => (line.length > width ? `${line.slice(0, width - 1)}\u2026` : line));
}

function contentLines(content, width) {
  return content.split("\n").flatMap((line) => {
    const letters = Array.from(line.replaceAll("\t", "    "));
    const lines = [];
    for (let offset = 0; offset < letters.length; offset += width) {
      lines.push(letters.slice(offset, offset + width).join(""));
    }
    // Ink needs a space to reserve a row for a blank line.
    return lines.length ? lines : [" "];
  });
}

/** Full, wrapped target paths for the focused row's detail view. */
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
  return targets.flatMap((target, index) => {
    const prefix = `${index + 1}. `;
    return wrapLine(String(target), Math.max(8, width - prefix.length)).map((line, lineIndex) =>
      lineIndex === 0 ? `${prefix}${line}` : `${" ".repeat(prefix.length)}${line}`
    );
  });
}

export function hasRowDetails(row) {
  return Boolean(row?.extension) || (row?.decision.targets?.length ?? 0) > 0;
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
