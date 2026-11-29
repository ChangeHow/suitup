/** Required selections shared by the picker and the plan. `after` only orders work. */
export function resolveRequiredEntries(entryById, selectedIds) {
  const ids = new Set();
  const missing = new Map();
  const queue = [...new Set(selectedIds)];

  for (const id of queue) {
    const entry = entryById.get(id);
    if (!entry || ids.has(id)) continue;
    ids.add(id);
    for (const dependency of new Set(entry.dependsOn)) {
      if (entryById.has(dependency)) {
        if (!ids.has(dependency)) queue.push(dependency);
      } else {
        if (!missing.has(id)) missing.set(id, []);
        missing.get(id).push(dependency);
      }
    }
  }
  return { ids, missing };
}

export function selectionConflicts(entryById, ids) {
  const pairs = new Map();
  for (const [id, entry] of entryById) {
    if (!ids.has(id)) continue;
    for (const conflict of entry.conflicts ?? []) {
      if (conflict === id || !ids.has(conflict)) continue;
      const key = [id, conflict].sort().join("\u0000");
      if (!pairs.has(key)) pairs.set(key, [id, conflict]);
    }
  }
  return pairs;
}

/**
 * Display each entry once and keep its catalog category. The first visible,
 * same-group required parent gets the nested row. All other edges remain in
 * the plan. Cyclic rows are roots so even a blocked catalog can be displayed.
 */
export function displayParents(entryById) {
  const parents = new Map();
  for (const [id, entry] of entryById) {
    if (entry.selectable === false) continue;
    const parent = (entry.dependsOn ?? []).find((dependency) => {
      const candidate = entryById.get(dependency);
      return candidate && candidate.selectable !== false && candidate.group === entry.group;
    });
    if (parent) parents.set(id, parent);
  }

  const cyclic = new Set();
  for (const id of parents.keys()) {
    const trail = new Set();
    let current = id;
    while (parents.has(current) && !trail.has(current)) {
      trail.add(current);
      current = parents.get(current);
    }
    if (current !== id) continue;
    for (const member of trail) cyclic.add(member);
  }
  for (const id of cyclic) parents.delete(id);
  return parents;
}
