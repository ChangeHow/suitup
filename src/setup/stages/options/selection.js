import { platformUnavailableIds } from "../../catalog.js";
import {
  displayParents,
  requiredChoices,
  resolveRequiredEntries,
  selectionConflicts,
  uncheckedChoices,
} from "../../dependencies.js";
import { groupChoiceRows } from "../choice-list.js";

/** Off-platform choices and hidden bundles do not appear as checkboxes. */
function selectableEntries(catalog, unavailable) {
  return catalog.entries.filter((entry) => entry.selectable !== false && !unavailable.has(entry.id));
}

/** Categories keep catalog order; children immediately follow their visible parent. */
export function selectionTree(catalog) {
  const entryById = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  const parents = displayParents(entryById);
  const entries = groupChoiceRows(selectableEntries(catalog, platformUnavailableIds(catalog)), catalog.groups, parents);
  const requirements = new Map(entries.map(({ entry }) => [entry.id, requiredChoices(entryById, entry.id)]));
  return { entryById, entries, requirements };
}

/**
 * Resolve the selection shown on first entry or reselect.
 *
 * Fresh prechecks are used only when no saved selection exists. Keep saved
 * choices (including unknown IDs for plan validation) unless off-platform.
 */
export function resolveInitialSelection({ catalog, previous = null }) {
  const unavailable = platformUnavailableIds(catalog);
  if (previous) {
    return { selectedIds: previous.selectedIds.filter((id) => !unavailable.has(id)), clean: false };
  }
  return {
    selectedIds: selectableEntries(catalog, unavailable)
      .filter((entry) => entry.defaultOnFresh)
      .map((entry) => entry.id),
    clean: false,
  };
}

function removalNotice({ entryById, requirements }, selectedIds, id) {
  const ownRequirements = requirements.get(id) ?? [];
  const dependent = selectedIds.find((other) =>
    !ownRequirements.includes(other) && requirements.get(other)?.includes(id)
  );
  return dependent ? `Required by ${entryById.get(dependent).label}. Uncheck it first.` : "";
}

export function choiceLabels(entryById, ids) {
  return ids.map((id) => entryById.get(id)?.label ?? id);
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

export function pickerStatus(entryById, selectedIds) {
  const notice = selectionRequirementNotice(entryById, selectedIds);
  if (notice) return notice;
  const effective = resolveRequiredEntries(entryById, selectedIds).ids;
  const firstConflict = selectionConflicts(entryById, effective).values().next().value;
  return firstConflict ? conflictNotice(entryById, firstConflict) : "";
}

/**
 * Clear every explicit check and every automatically added prerequisite at
 * once. It is the one action that bypasses the single-item dependency lock.
 */
export function clearAllSelection(selectedIds) {
  return {
    selectedIds: [],
    autoSelectedIds: [],
    notice: selectedIds.length > 0 ? "Cleared all selections." : "",
  };
}

/** Track picker-added prerequisites separately from deliberate and saved checks. */
export function toggleSelection(tree, selectedIds, id, autoSelectedIds = []) {
  const { entryById, requirements } = tree;
  const result = (ids, automatic, notice = "") => ({
    selectedIds: ids,
    ...(automatic.length > 0 && { autoSelectedIds: automatic }),
    notice,
  });
  if (!requirements.has(id)) return result(selectedIds, autoSelectedIds);
  if (selectedIds.includes(id)) {
    const notice = removalNotice(tree, selectedIds, id);
    if (notice) return result(selectedIds, autoSelectedIds, notice);
    const automatic = new Set(autoSelectedIds);
    const kept = selectedIds.filter((selected) => selected !== id && !automatic.has(selected));
    const needed = new Set(kept.flatMap((selected) => requirements.get(selected) ?? []));
    const pruned = autoSelectedIds.filter((selected) => !needed.has(selected));
    if (pruned.includes("homebrew")) {
      pruned.splice(pruned.indexOf("homebrew"), 1);
      pruned.unshift("homebrew");
    }
    const next = selectedIds.filter((selected) => selected !== id && (!automatic.has(selected) || needed.has(selected)));
    return result(next, autoSelectedIds.filter((selected) => needed.has(selected)),
      pruned.length ? `Auto-unchecked: ${choiceLabels(entryById, pruned).join(", ")}.` : "");
  }

  const added = requirements.get(id).filter((required) => !selectedIds.includes(required));
  const current = selectionConflicts(entryById, resolveRequiredEntries(entryById, selectedIds).ids);
  const next = [...selectedIds, id, ...added];
  const conflicts = selectionConflicts(entryById, resolveRequiredEntries(entryById, next).ids);
  for (const [key, pair] of conflicts) {
    if (!current.has(key)) {
      return result(selectedIds, autoSelectedIds, conflictNotice(entryById, pair));
    }
  }
  return result(next, [...autoSelectedIds, ...added],
    added.length ? `Auto-selected ${added.length} prerequisite${added.length === 1 ? "" : "s"}.` : "");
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
    {
      id: "diagnose",
      label: "Diagnose Zsh",
      description: "Measure startup and reload speed, then audit Suitup health.",
    },
  ];
}
