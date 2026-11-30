import { isAbsolute, join, resolve } from "node:path";
import {
  displayParents,
  resolveRequiredEntries,
  selectionConflicts,
  uncheckedChoices,
} from "./dependencies.js";
import { deepFreeze } from "./immutable.js";

const DEFAULT_INSPECT = async () => ({});
const USER_APPLICATIONS = "~/Applications/";
const SHUTTLE_APPLICATIONS = "~/Applications/Loomhand/";
export const SPOTLIGHT_SHORTCUT_ID = "spotlight-shortcut";

export function isSpotlightLauncher(id) {
  return id === "alfred-app" || id === "raycast";
}

/** Keep Review targets on the same explicit applications root the adapters use. */
function applicationTarget(target, applicationsDir) {
  if (!applicationsDir) return target;
  if (!target.startsWith(USER_APPLICATIONS) || target.startsWith(SHUTTLE_APPLICATIONS)) {
    return target;
  }
  return join(applicationsDir, target.slice(USER_APPLICATIONS.length));
}

function blocker(kind, ids, message) {
  return { kind, ids: [...ids], message };
}

function addOnce(blockers, seen, next) {
  const key = `${next.kind}:${next.ids.join("\u0000")}`;
  if (seen.has(key)) return;
  seen.add(key);
  blockers.push(next);
}

function dependencyIds(entry, entryById, candidateIds) {
  return [...new Set([...entry.dependsOn, ...(entry.after ?? [])])].filter(
    (id) => candidateIds.has(id) && entryById.has(id)
  );
}

function isManualEntry(entry) {
  return entry.installer === "manual" || entry.source === "manual";
}

/** Resolve the absolute paths a Clean & Install removes before the plan runs. */
function removedTargets(rebuild) {
  if (!rebuild || !rebuild.home) return null;
  return new Set([...(rebuild.targets ?? [])].map((target) => resolve(target)));
}

/** True when Clean & Install removes a file this entry owns, so it must be rewritten. */
function isRebuilt(entry, removed, home) {
  return entry.targets.some((target) => {
    if (typeof target !== "string" || target.length === 0) return false;
    const expanded = target.startsWith("~/")
      ? join(home, target.slice(2))
      : isAbsolute(target)
        ? target
        : join(home, target);
    return removed.has(resolve(expanded));
  });
}

/**
 * Expand an explicit selection into an ordered, reviewable installation plan.
 *
 * The only external reads are the injected `inspect(entry, context)` and
 * `review(entry, context)` functions. `review` is read-only for rebuilt rows
 * and receives the targets that will be absent. A detail section's `targets`
 * identifies paths already described in its `lines`, using the same target
 * spelling as the inspection. The plan bundles hidden requirements and
 * blocks if a visible prerequisite wasn't selected.
 *
 * @param {object} catalog result of loadCatalog()
 * @param {string[]} selectedIds exact explicit user selections (including empty)
 * @param {{
 *   inspect?: (entry: object, context: object) => Promise<object>,
 *   review?: (entry: object, context: object) => Promise<object>,
 *   rebuild?: { home: string, targets: Iterable<string> },
 * }} [options] `rebuild` lists the owned files a Clean & Install removes before
 *   this plan runs; rows that own them are rewritten instead of reused.
 */
export async function createPlan(
  catalog,
  selectedIds,
  { inspect = DEFAULT_INSPECT, review = null, rebuild = null, applicationsDir = null } = {}
) {
  if (!Array.isArray(selectedIds)) {
    throw new TypeError("selectedIds must be an array");
  }

  const explicitIds = selectedIds.filter((id) => id !== SPOTLIGHT_SHORTCUT_ID);
  const explicit = new Set(explicitIds);
  const entryById = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  const orderById = new Map(catalog.entries.map((entry) => [entry.id, entry.order]));
  const removed = removedTargets(rebuild);
  const blockers = [];
  const blockerKeys = new Set();
  const { ids: candidateIds, missing, unchecked } = resolveRequiredEntries(entryById, explicitIds);
  const spotlight = entryById.get(SPOTLIGHT_SHORTCUT_ID);
  if (spotlight?.available && explicitIds.some((id) => isSpotlightLauncher(id) && entryById.has(id))) {
    candidateIds.add(SPOTLIGHT_SHORTCUT_ID);
  } else {
    candidateIds.delete(SPOTLIGHT_SHORTCUT_ID);
  }
  const visibleParents = displayParents(entryById);
  for (const id of explicit) {
    if (!entryById.has(id)) {
      addOnce(blockers, blockerKeys, blocker("missing", [id], `Unknown selection: ${id}`));
    }
  }
  for (const [id, dependencies] of missing) {
    for (const dependency of dependencies) {
      addOnce(
        blockers,
        blockerKeys,
        blocker("missing", [id, dependency], `${id} requires missing entry ${dependency}`)
      );
    }
  }
  if (unchecked.size) {
    for (const id of explicit) {
      const prerequisites = uncheckedChoices(entryById, explicit, id);
      if (!prerequisites.length) continue;
      const labels = prerequisites.map((dependency) => entryById.get(dependency).label);
      blockers.push(blocker(
        "unselected-dependency",
        [id, ...prerequisites],
        `${entryById.get(id).label}: select ${labels.join(", ")} first.`
      ));
    }
  }

  const byCatalogOrder = (left, right) => orderById.get(left) - orderById.get(right);
  const dependenciesWithin = new Map(
    [...candidateIds].map((id) => [
      id,
      dependencyIds(entryById.get(id), entryById, candidateIds),
    ])
  );

  // Find actual cycle members. Entries that merely depend on a cycle are
  // handled by the blocked-dependency pass below.
  const state = new Map();
  const stack = [];
  const cycleKeys = new Set();
  const cycleIds = new Set();
  const cycles = [];

  function visit(id) {
    state.set(id, 1);
    stack.push(id);

    for (const dependency of dependenciesWithin.get(id)) {
      if (!state.has(dependency)) {
        visit(dependency);
      } else if (state.get(dependency) === 1) {
        const cycle = stack.slice(stack.indexOf(dependency));
        const key = [...cycle].sort().join("\u0000");
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          for (const cycleId of cycle) cycleIds.add(cycleId);
          cycles.push(cycle);
        }
      }
    }

    stack.pop();
    state.set(id, 2);
  }

  for (const id of [...candidateIds].sort(byCatalogOrder)) {
    if (!state.has(id)) visit(id);
  }

  for (const cycle of cycles) {
    addOnce(
      blockers,
      blockerKeys,
      blocker("cycle", cycle, `Dependency cycle: ${cycle.join(" -> ")}`)
    );
  }

  const conflictPairs = selectionConflicts(entryById, candidateIds);
  const conflictIds = new Set();
  for (const pair of conflictPairs.values()) {
    for (const id of pair) conflictIds.add(id);
    addOnce(
      blockers,
      blockerKeys,
      blocker("conflict", pair, `Conflicting selections: ${pair.join(" and ")}`)
    );
  }

  const unavailableIds = new Set(
    [...candidateIds].filter((id) => entryById.get(id).available === false)
  );
  for (const id of [...unavailableIds].sort(byCatalogOrder)) {
    addOnce(
      blockers,
      blockerKeys,
      blocker("unsupported-platform", [id], `${id} is not available on ${catalog.platform}`)
    );
  }

  const manualIds = new Set(
    [...candidateIds].filter((id) => isManualEntry(entryById.get(id)))
  );
  const blockedIds = new Set([
    ...cycleIds,
    ...conflictIds,
    ...unavailableIds,
    ...missing.keys(),
    ...unchecked,
    ...manualIds,
  ]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of candidateIds) {
      if (blockedIds.has(id)) continue;
      const blockedDependency = dependenciesWithin.get(id).some((dependency) =>
        blockedIds.has(dependency)
      );
      if (blockedDependency) {
        blockedIds.add(id);
        changed = true;
      }
    }
  }

  // Kahn ordering with catalog order as the tie-break. Anything left after the
  // acyclic pass is a cycle member or depends on one, and keeps catalog order.
  const indegree = new Map();
  const dependents = new Map();
  for (const id of candidateIds) {
    const dependencies = dependenciesWithin.get(id);
    indegree.set(id, dependencies.length);
    for (const dependency of dependencies) {
      if (!dependents.has(dependency)) dependents.set(dependency, []);
      dependents.get(dependency).push(id);
    }
  }

  const ready = [...candidateIds].filter((id) => indegree.get(id) === 0).sort(byCatalogOrder);
  const ordered = [];
  while (ready.length > 0) {
    const id = ready.shift();
    ordered.push(id);
    for (const dependent of dependents.get(id) ?? []) {
      indegree.set(dependent, indegree.get(dependent) - 1);
      if (indegree.get(dependent) === 0) {
        ready.push(dependent);
        ready.sort(byCatalogOrder);
      }
    }
  }

  const remaining = [...candidateIds].filter((id) => !ordered.includes(id)).sort(byCatalogOrder);
  ordered.push(...remaining);

  const rows = [];
  for (const id of ordered) {
    const entry = entryById.get(id);
    const selected = explicit.has(id);
    let action = "reuse";
    let reason = "already-configured";
    let inspection = {};

    if (entry.available === false) {
      action = "skip";
      reason = "unsupported-platform";
    } else if (cycleIds.has(id)) {
      action = "skip";
      reason = "cycle";
    } else if (conflictIds.has(id)) {
      action = "skip";
      reason = "conflict";
    } else if (missing.has(id) || unchecked.has(id)) {
      action = "skip";
      reason = "missing-dependency";
    } else if (manualIds.has(id)) {
      action = "skip";
      reason = "manual-install";
    } else if (blockedIds.has(id) || (
      id === SPOTLIGHT_SHORTCUT_ID && rows.some((row) =>
        dependenciesWithin.get(id).includes(row.id) && row.decision.action === "skip"
      )
    )) {
      action = "skip";
      reason = "dependency-blocked";
    } else if (entry.kind === "account") {
      action = "account";
      reason = "accounts-only";
    } else if (removed && isRebuilt(entry, removed, rebuild.home)) {
      // The file is gone before this row runs, so the current state is irrelevant.
      // Review may describe startup integration with a file that will remain.
      if (typeof review === "function") {
        inspection =
          (await review(entry, { catalog, selected, selectedIds: explicitIds, removedTargets: [...removed] })) ?? {};
      }
      if (inspection.blocked === true) {
        action = "skip";
        reason = inspection.blockReason ?? "blocked";
      } else {
        action = entry.kind === "software" && !inspection.configureInstalled ? "install" : "configure";
        reason = "rebuild";
      }
    } else {
      inspection = (await inspect(entry, { catalog, selected, selectedIds: explicitIds })) ?? {};
      if (entry.kind === "software") {
        if (inspection.blocked === true) {
          action = "skip";
          reason = inspection.blockReason ?? "blocked";
        } else if (inspection.installed === true) {
          action = inspection.configureInstalled ? "configure" : "reuse";
          reason = action === "configure" ? "not-configured" : "already-installed";
        } else {
          action = "install";
          reason = "not-installed";
        }
      } else if (inspection.configured === true) {
        action = "reuse";
        reason = "already-configured";
      } else if (inspection.blocked === true) {
        action = "skip";
        reason = inspection.blockReason ?? "blocked";
      } else {
        action = "configure";
        reason = "not-configured";
      }
    }

    const row = {
      id,
      title: entry.label,
      description: entry.description,
      group: entry.group,
      order: entry.order,
      displayParentId: visibleParents.get(id) ?? null,
      requiredDependencies: [...new Set(entry.dependsOn)],
      dependencies: [...new Set([
        ...entry.dependsOn,
        ...(entry.after ?? []).filter((dependency) => dependenciesWithin.get(id)?.includes(dependency)),
      ])],
      selected,
      implied: !selected,
      installer: entry.installer,
      kind: entry.kind,
      fontFamily: entry.fontFamily ?? null,
      fontFamilies: [...(entry.fontFamilies ?? [])],
      preview: typeof inspection.preview === "string" ? inspection.preview : null,
      focus: Array.isArray(inspection.focus)
        ? inspection.focus.filter((line) => typeof line === "string")
        : [],
      details: Array.isArray(inspection.details)
        ? inspection.details
            .filter(
              (section) =>
                section &&
                typeof section.title === "string" &&
                Array.isArray(section.lines)
            )
            .map((section) => ({
              title: section.title,
              lines: section.lines.filter((line) => typeof line === "string"),
              ...(Array.isArray(section.targets) && {
                targets: section.targets.filter((target) => typeof target === "string"),
              }),
            }))
        : [],
      ...(inspection.zshStartup && { zshStartup: inspection.zshStartup }),
      ...(inspection.zshStartupSnapshot && { zshStartupSnapshot: inspection.zshStartupSnapshot }),
      ...(inspection.zshActivationSnapshots && { zshActivationSnapshots: inspection.zshActivationSnapshots }),
      decision: {
        action,
        reason,
        targets: (action === "reuse" || action === "install" || inspection.zshStartup || inspection.zshActivationSnapshots) && Array.isArray(inspection.targets)
          ? [...inspection.targets]
          : entry.targets.map((target) => applicationTarget(target, applicationsDir)),
      },
    };
    if (entry.extension) {
      const existing = new Set(inspection.existingTargets ?? []);
      row.extension = {
        ...entry.extension,
        files: entry.resources.map((file) => ({
          ...file,
          operation: existing.has(file.target) ? "keep" : "create",
        })),
      };
    }
    rows.push(row);
  }

  return deepFreeze({
    selectedIds: explicitIds,
    rows,
    blockers,
    canApply: blockers.length === 0,
  });
}
