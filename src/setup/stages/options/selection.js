/** Catalog entries that may appear as checkboxes. Hidden bundle dependencies stay in plans. */
export function selectableEntries(catalog) {
  return catalog.entries.filter((entry) => entry.selectable !== false);
}

/**
 * Resolve the selection shown on first entry or reselect.
 *
 * Fresh prechecks are used only when no saved selection exists. A saved list
 * is preserved exactly, including an empty list.
 */
export function resolveInitialSelection({ catalog, previous = null }) {
  if (previous) {
    return { selectedIds: [...previous.selectedIds], clean: false };
  }
  return {
    selectedIds: selectableEntries(catalog)
      .filter((entry) => entry.defaultOnFresh)
      .map((entry) => entry.id),
    clean: false,
  };
}

/** Toggle one entry while keeping the existing selection order stable. */
export function toggleSelection(selectedIds, id) {
  const index = selectedIds.indexOf(id);
  if (index === -1) return [...selectedIds, id];
  return [...selectedIds.slice(0, index), ...selectedIds.slice(index + 1)];
}

/** True when the entry row is checked. */
export function isSelected(selectedIds, id) {
  return selectedIds.includes(id);
}

/** Recognized managed files can be passed as a boolean or an explicit list. */
export function managedFiles(value) {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === "string" ? item : item?.path ?? item?.target ?? String(item)));
  }
  if (value && typeof value === "object" && Array.isArray(value.files)) {
    return value.files.map((item) =>
      typeof item === "string" ? item : item?.path ?? item?.target ?? String(item)
    );
  }
  return [];
}

export function hasManagedFiles(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object" && Array.isArray(value.files)) {
    return value.files.length > 0;
  }
  return Boolean(value);
}

/**
 * The selection viewport, centered on the focused entry. Group headings are
 * included only when their first visible entry is on screen.
 */
export function visibleSelection(catalog, focusIndex, maxLines) {
  const entries = selectableEntries(catalog);
  if (entries.length === 0) return { items: [], start: 0, end: 0 };

  const focus = Math.max(0, Math.min(focusIndex, entries.length - 1));
  const limit = Math.max(4, maxLines);
  const maxEntries = Math.max(2, Math.floor((limit - 3) / 2));
  let start = Math.max(0, Math.min(focus - Math.floor(maxEntries / 2), entries.length - maxEntries));
  let end = Math.min(entries.length, start + maxEntries);

  while (start < focus && lineCount(catalog, entries, start, end) > limit) {
    start += 1;
  }
  while (end > focus + 1 && lineCount(catalog, entries, start, end) > limit) {
    end -= 1;
  }
  while (start > 0 && lineCount(catalog, entries, start - 1, end) <= limit) {
    start -= 1;
  }
  while (end < entries.length && lineCount(catalog, entries, start, end + 1) <= limit) {
    end += 1;
  }

  return { items: selectionItems(catalog, entries, start, end), start, end };
}

function selectionItems(catalog, entries, start, end) {
  const groupLabels = new Map(catalog.groups.map((group) => [group.id, group.label]));
  const items = [];
  let previousGroup = null;

  for (let index = start; index < end; index += 1) {
    const entry = entries[index];
    if (entry.group !== previousGroup) {
      items.push({
        type: "group",
        id: entry.group,
        label: groupLabels.get(entry.group) ?? entry.group,
      });
      previousGroup = entry.group;
    }
    items.push({ type: "entry", entry, index });
  }

  return items;
}

function lineCount(catalog, entries, start, end) {
  return selectionItems(catalog, entries, start, end).reduce(
    (total, item) => total + (item.type === "group" ? 1 : 2),
    0
  );
}

/** Choose the rows shown by the re-entry menu. */
export function reentryChoices({ previous = null, hasManagedFiles: managed = false } = {}) {
  if (!managed) return [];
  return [
    ...(previous ? [{ id: "previous", label: "Previous selections", description: "Review the last saved selection." }] : []),
    { id: "reselect", label: "Reselect", description: "Choose setup components again." },
    {
      id: "clean",
      label: "Clean & Install\u2026",
      description: "Back up and rebuild Suitup-managed files.",
    },
  ];
}
