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

const SKIP_REASON_DETAILS = Object.freeze({
  "manual-install": "manual install required \u2014 Suitup does not install this",
  "unsupported-platform": "not available on this platform",
  "missing-dependency": "a required entry is missing",
  conflict: "conflicts with another selection",
  cycle: "part of a dependency cycle",
  "dependency-blocked": "blocked by a skipped dependency",
});

/** Full skip explanation shown in the focused details. */
export function skipReasonDetail(row) {
  return SKIP_REASON_DETAILS[row.decision?.reason] ?? row.decision?.reason ?? "skipped";
}
