import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  displayParents,
  requiredChoices,
  resolveRequiredEntries,
  selectionConflicts,
  uncheckedChoices,
} from "../../dependencies.js";

// Use the same cell widths and wrapping as the pinned Ink renderer itself.
const fromInk = createRequire(createRequire(import.meta.url).resolve("ink"));
const { default: stringWidth } = await import(pathToFileURL(fromInk.resolve("string-width")).href);
const { default: wrapAnsi } = await import(pathToFileURL(fromInk.resolve("wrap-ansi")).href);

export const LABEL_OFFSET = 2;

export function padSelectionLine(line, width) {
  return line + " ".repeat(Math.max(0, width - stringWidth(line)));
}

/** Catalog entries that may appear as checkboxes. Hidden bundle dependencies stay in plans. */
export function selectableEntries(catalog) {
  return catalog.entries.filter((entry) => entry.selectable !== false);
}

/** Categories keep catalog order; children immediately follow their visible parent. */
export function selectionTree(catalog) {
  const entryById = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  const parents = displayParents(entryById);
  const children = new Map();
  const roots = new Map();
  for (const entry of selectableEntries(catalog)) {
    const parent = parents.get(entry.id);
    const list = parent ? children : roots;
    const key = parent ?? entry.group;
    if (!list.has(key)) list.set(key, []);
    list.get(key).push(entry);
  }

  const entries = [];
  function append(entry, depth) {
    entries.push({ entry, depth, index: entries.length });
    for (const child of children.get(entry.id) ?? []) append(child, depth + 1);
  }
  for (const group of new Set([...catalog.groups.map(({ id }) => id), ...roots.keys()])) {
    for (const root of roots.get(group) ?? []) append(root, 0);
  }

  return { entryById, parents, entries };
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

function removalNotice(entryById, selectedIds, id) {
  const ownRequirements = requiredChoices(entryById, id);
  const dependent = selectedIds.find((other) =>
    !ownRequirements.includes(other) && requiredChoices(entryById, other).includes(id)
  );
  return dependent ? `Required by ${entryById.get(dependent).label}. Uncheck it first.` : "";
}

function choiceLabels(entryById, ids) {
  return ids.map((id) => entryById.get(id).label);
}

function conflictNotice(entryById, ids) {
  return `${choiceLabels(entryById, ids).join(" conflicts with ")}. Uncheck one choice.`;
}

export function selectionRequirementNotice(entryById, selectedIds) {
  const explicit = new Set(selectedIds);
  for (const id of explicit) {
    const missing = uncheckedChoices(entryById, explicit, id);
    if (missing.length) {
      return `${entryById.get(id).label}: select ${choiceLabels(entryById, missing).join(", ")} first, or uncheck it.`;
    }
  }
  return "";
}

export function pickerStatus({ entryById }, selectedIds, entry) {
  const notice = selectionRequirementNotice(entryById, selectedIds);
  if (notice) return notice;

  if (entry) {
    if (selectedIds.includes(entry.id)) {
      const blocked = removalNotice(entryById, selectedIds, entry.id);
      if (blocked) return blocked;
    } else {
      const missing = uncheckedChoices(entryById, new Set(selectedIds), entry.id);
      if (missing.length) return `Select ${choiceLabels(entryById, missing).join(", ")} first.`;
    }
  }

  const effective = resolveRequiredEntries(entryById, selectedIds).ids;
  const firstConflict = selectionConflicts(entryById, effective).values().next().value;
  return firstConflict ? conflictNotice(entryById, firstConflict) : "";
}

/** A toggle updates only the focused checkbox. */
export function toggleSelection({ entryById }, selectedIds, id) {
  if (selectedIds.includes(id)) {
    const notice = removalNotice(entryById, selectedIds, id);
    if (notice) return { selectedIds, notice };
    return { selectedIds: selectedIds.filter((selected) => selected !== id), notice: "" };
  }

  const missing = uncheckedChoices(entryById, new Set(selectedIds), id);
  if (missing.length) {
    return { selectedIds, notice: `Select ${choiceLabels(entryById, missing).join(", ")} first.` };
  }

  const current = selectionConflicts(entryById, resolveRequiredEntries(entryById, selectedIds).ids);
  const next = [...selectedIds, id];
  const conflicts = selectionConflicts(entryById, resolveRequiredEntries(entryById, next).ids);
  for (const [key, pair] of conflicts) {
    if (!current.has(key)) {
      return { selectedIds, notice: conflictNotice(entryById, pair) };
    }
  }
  return { selectedIds: next, notice: "" };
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

/** Fit whole options around the focus, accounting for wrapped text and headings. */
export function visibleSelection(catalog, focusIndex, maxLines, columns = 80, tree = selectionTree(catalog)) {
  const entries = tree.entries.map((item) => {
    const indent = Math.min(1 + 2 * item.depth, columns - 16);
    const width = columns - 4 - indent;
    const summary = String(item.entry.description ?? "").trim().replace(/\s+/g, " ");
    const description = summary
      ? wrapAnsi(summary, width - LABEL_OFFSET, { hard: true }).split("\n").slice(0, 2)
      : [];
    return { type: "entry", ...item, indent, width, description };
  });
  if (entries.length === 0) return { items: [], start: 0, end: 0 };

  const focus = Math.max(0, Math.min(focusIndex, entries.length - 1));
  const group = (index) => entries[index].entry.group;
  const height = (index) => 1 + entries[index].description.length;
  const limit = Math.max(4, maxLines);
  let start = focus;
  let end = focus + 1;
  let lines = 1 + height(focus);

  const before = () => height(start - 1) + Number(group(start - 1) !== group(start));
  while (start > 0 && lines + before() <= Math.ceil(limit / 2)) {
    lines += before();
    start -= 1;
  }
  while (end < entries.length) {
    const extra = height(end) + Number(group(end - 1) !== group(end));
    if (lines + extra > limit) break;
    lines += extra;
    end += 1;
  }
  while (start > 0 && lines + before() <= limit) {
    lines += before();
    start -= 1;
  }

  const groupLabels = new Map(catalog.groups.map((group) => [group.id, group.label]));
  const items = [];
  let previousGroup = null;

  for (const item of entries.slice(start, end)) {
    const { entry } = item;
    if (entry.group !== previousGroup) {
      items.push({
        type: "group",
        id: entry.group,
        label: groupLabels.get(entry.group) ?? entry.group,
      });
      previousGroup = entry.group;
    }
    items.push(item);
  }

  return { items, start, end };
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
