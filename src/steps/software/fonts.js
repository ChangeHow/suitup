import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { FONT_PACKAGES, fontRecipeLines } from "../../setup/font-preset.js";
import { extractArchive, verifyChecksum, withTempDirectory } from "./process.js";

export { FONT_PACKAGES };

function isFontFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** User fonts are written here; shared fonts are detected read-only. */
export function fontRoots(context) {
  const shared = Array.isArray(context.sharedFontDirs) ? context.sharedFontDirs : ["/Library/Fonts"];
  return [join(context.home, "Library", "Fonts"), ...shared];
}

function hasFont(context, target) {
  return fontRoots(context).some((root) => isFontFile(join(root, target)));
}

const SPACE_MONO_FILES = [
  "SpaceMono-Bold.ttf",
  "SpaceMono-BoldItalic.ttf",
  "SpaceMono-Italic.ttf",
  "SpaceMono-Regular.ttf",
];

export function spaceMonoFontAdapter(homebrew) {
  function inspectLocation(context) {
    const [fontDirectory] = fontRoots(context);
    if (SPACE_MONO_FILES.every((file) => hasFont(context, file))) {
      return { installed: true };
    }
    for (const directory of [join(context.home, "Library"), fontDirectory]) {
      const entry = lstatSync(directory, { throwIfNoEntry: false });
      if (entry && !entry.isDirectory()) {
        return { blocked: true, blockReason: `Space Mono needs a real user font directory: ${directory}` };
      }
    }
    const occupied = SPACE_MONO_FILES.find((file) =>
      lstatSync(join(fontDirectory, file), { throwIfNoEntry: false })
    );
    if (occupied) {
      return {
        blocked: true,
        blockReason: `Space Mono Cask installs all four faces together. ${join(fontDirectory, occupied)} already exists and was kept.`,
      };
    }
    return { fontDirectory };
  }

  return {
    lane: "fonts",
    lanes: ["homebrew"],
    inspect(_entry, context) {
      const { fontDirectory, ...inspection } = inspectLocation(context);
      return inspection;
    },
    async apply(_row, context) {
      const { installed, blocked, blockReason, fontDirectory } = inspectLocation(context);
      if (installed) return;
      if (blocked) throw new Error(blockReason);
      mkdirSync(fontDirectory, { recursive: true, mode: 0o700 });
      accessSync(fontDirectory, constants.W_OK | constants.X_OK);
      await homebrew.installPackage(context, "Space Mono", [
        "--cask", `--fontdir=${fontDirectory}`, "homebrew/cask/font-space-mono",
      ]);
      const missing = SPACE_MONO_FILES.filter((file) => {
        const entry = lstatSync(join(fontDirectory, file), { throwIfNoEntry: false });
        return !entry?.isFile() || !entry.size;
      });
      if (missing.length > 0) {
        throw new Error(`Homebrew finished without installing these Space Mono fonts in ${fontDirectory}: ${missing.join(", ")}`);
      }
    },
  };
}

/** True when every known face for a package is present in a font root. */
export function fontPackageInstalled(context, packageInfo) {
  return packageInfo.files.every((file) => hasFont(context, file.target));
}

function readFontFiles(deps, context, packageInfo, files) {
  return withTempDirectory("font", async (workDirectory) => {
    const archive = join(workDirectory, packageInfo.asset);
    await deps.download(packageInfo.url, archive, {
      fetchImpl: deps.fetchImpl,
      signal: context.signal,
    });
    await verifyChecksum(archive, packageInfo.sha256);
    const destination = join(workDirectory, "extract");
    await extractArchive(archive, destination, context, deps);
    const contents = new Map();
    for (const { source } of files) {
      const path = join(destination, source);
      if (existsSync(path)) contents.set(source, readFileSync(path));
    }
    return contents;
  });
}

/**
 * Install one pinned font package into the user's font directory.
 *
 * Existing files, in either `~/Library/Fonts` or a shared font directory, are
 * reused and never overwritten. The adapter only writes font files: it never
 * edits Ghostty configuration or changes font size.
 */
export function createFontPackageAdapter(deps, packageInfo, sharedArchive) {
  return {
    lane: "fonts",
    inspect(entry, context) {
      if (context.platform !== "darwin") return { installed: false };
      return { installed: fontPackageInstalled(context, packageInfo) };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("Font presets are scoped to macOS");
      }

      const missing = packageInfo.files.filter((file) => !hasFont(context, file.target));
      if (missing.length === 0) return;

      const contents = sharedArchive
        ? await (sharedArchive.contents ??= readFontFiles(deps, context, packageInfo, sharedArchive.files))
        : await readFontFiles(deps, context, packageInfo, missing);
      const fontDirectory = join(context.home, "Library", "Fonts");
      mkdirSync(fontDirectory, { recursive: true, mode: 0o700 });

      for (const file of missing) {
        if (hasFont(context, file.target)) continue;
        if (!contents.has(file.source)) {
          throw new Error(`${packageInfo.asset} did not contain ${file.source}`);
        }
        try {
          writeFileSync(join(fontDirectory, file.target), contents.get(file.source), { flag: "wx" });
        } catch (error) {
          // A concurrent or user-provided file at this path wins.
          if (error?.code !== "EEXIST") throw error;
        }
      }

      const absent = packageInfo.files.filter((file) => !hasFont(context, file.target));
      if (absent.length > 0) {
        throw new Error(
          `Font installation finished without ${absent.map((file) => file.target).join(", ")}`
        );
      }

      const recipe = fontRecipeLines(entry).join(" or ");
      if (recipe) context.log?.("stdout", `${packageInfo.label}: ${recipe}\n`);
    },
  };
}

export function createFontAdapters(deps, packages = FONT_PACKAGES) {
  // One adapter set per setup. Keep only the terminal faces of shared ZIPs in memory.
  const byDigest = Map.groupBy(Object.entries(packages), ([, pkg]) => pkg.sha256);
  const adapters = {};
  for (const group of byDigest.values()) {
    const shared = group.length > 1 ? { files: group.flatMap(([, pkg]) => pkg.files) } : undefined;
    for (const [id, pkg] of group) {
      adapters[id] = createFontPackageAdapter(deps, pkg, shared);
    }
  }
  return adapters;
}
