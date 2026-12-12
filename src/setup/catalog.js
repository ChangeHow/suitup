import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { CATALOG_PATH, SETUP_DIR } from "../constants.js";
import { FONT_PACKAGES } from "./font-preset.js";
import { deepFreeze } from "./immutable.js";

function asArray(value) {
  return Array.isArray(value) ? [...value] : [];
}

function normalizeGroup(group, index) {
  return {
    id: group.id,
    label: group.label ?? group.id,
    description: group.description ?? "",
    selectable: group.selectable !== false,
    order: index,
  };
}

function normalizeEntry(entry, index, platform) {
  const font = FONT_PACKAGES[entry.installer];
  const resources = asArray(entry.resources).map((resource) => ({
    source: resolve(SETUP_DIR, resource.from),
    target: resource.to,
  }));
  const platforms = asArray(entry.platforms);
  const targets = font
    ? font.files.map(({ target }) => `~/Library/Fonts/${target}`)
    : [...new Set([...asArray(entry.targets), ...resources.map((resource) => resource.target)])];

  return {
    id: entry.id,
    label: entry.label ?? font?.label ?? entry.id,
    description: entry.description ?? "",
    group: entry.group,
    source: entry.source,
    installer: entry.installer ?? null,
    kind: entry.kind ?? (entry.installer ? "software" : "config"),
    dependsOn: asArray(entry.dependsOn),
    after: asArray(entry.after),
    conflicts: asArray(entry.conflicts),
    platforms,
    available: platforms.length === 0 || platforms.includes(platform),
    selectable: entry.selectable !== false,
    defaultOnFresh: entry.defaultOnFresh === true,
    targets,
    resources,
    fontFamily: entry.fontFamily ?? font?.label ?? null,
    fontFamilies: asArray(entry.fontFamilies),
    order: index,
  };
}

/** A choice cannot run if any of its required entries is off-platform. */
export function platformUnavailableIds(catalog) {
  const unavailable = new Set(catalog.entries.filter((entry) => entry.available === false).map(({ id }) => id));
  let previousSize;
  do {
    previousSize = unavailable.size;
    for (const { id, dependsOn } of catalog.entries) {
      if (dependsOn?.some((dependency) => unavailable.has(dependency))) unavailable.add(id);
    }
  } while (unavailable.size !== previousSize);
  return unavailable;
}

/**
 * Load the shipped catalog in declaration order.
 *
 * Entries are not reordered by dependencies. `available` is derived from the
 * requested platform; a missing `platforms` list means every platform.
 *
 * @param {{ platform?: NodeJS.Platform, arch?: string }} [options]
 */
export function loadCatalog({ platform = process.platform, arch = process.arch, extension = null } = {}) {
  const document = parse(readFileSync(CATALOG_PATH, "utf8"));

  if (!document || typeof document !== "object" || !Array.isArray(document.groups) || !Array.isArray(document.entries)) {
    throw new Error(`Invalid suitup catalog: ${CATALOG_PATH}`);
  }

  const groups = document.groups.map(normalizeGroup);
  const entries = document.entries.map((entry, index) => normalizeEntry(entry, index, platform));
  if (extension) {
    const group = `extension:${extension.namespace}`;
    const ids = new Set(entries.map((entry) => entry.id));
    if (groups.some(({ id }) => id === group) || extension.entries.some(({ id }) => ids.has(id))) {
      throw new Error("Setup extension IDs overlap the built-in catalog.");
    }
    groups.push(normalizeGroup({ id: group, label: `Extension: ${extension.label}` }, groups.length));
    for (const entry of extension.entries) entries.push({ ...entry, order: entries.length });
  }

  return deepFreeze({
    version: document.version ?? 1,
    platform,
    arch,
    groups,
    entries,
  });
}
