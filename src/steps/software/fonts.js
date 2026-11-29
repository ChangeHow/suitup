import { createHash } from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAPLE_FILES = Object.freeze(
  [
    "MapleMono-NF-CN-Regular.ttf",
    "MapleMono-NF-CN-Bold.ttf",
    "MapleMono-NF-CN-Italic.ttf",
    "MapleMono-NF-CN-BoldItalic.ttf",
  ].map((name) => Object.freeze({ source: name, target: name }))
);

const MONASPACE_FAMILIES = Object.freeze(["Neon", "Argon"]);
const MONASPACE_FACES = Object.freeze(["Regular", "Bold", "Italic", "BoldItalic"]);
const MONASPACE_FILES = Object.freeze(
  MONASPACE_FAMILIES.flatMap((family) =>
    MONASPACE_FACES.map((face) =>
      Object.freeze({
        source: `Static Fonts/Monaspace ${family}/Monaspace${family}-${face}.otf`,
        target: `Monaspace${family}-${face}.otf`,
      })
    )
  )
);

/**
 * Verified official font packages.
 *
 * The ZIP names, face paths, and SHA-256 values are the published upstream
 * release metadata (also used by the Homebrew font casks). Only the terminal
 * faces are installed; no package is downloaded unless its row is selected
 * and none of its files are already present.
 */
export const FONT_PACKAGES = Object.freeze({
  "font-maple-mono-nf-cn": Object.freeze({
    label: "Maple Mono NF CN",
    version: "7.9",
    asset: "MapleMono-NF-CN-unhinted.zip",
    url: "https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMono-NF-CN-unhinted.zip",
    // MapleMono-NF-CN-unhinted.sha256, published by the same release.
    sha256: "ab88522932cf4015dffeaef6dedc59a22a5fefecdcc6e583d9fcd997da5b7cac",
    files: MAPLE_FILES,
  }),
  "font-monaspace": Object.freeze({
    label: "Monaspace Neon / Argon",
    version: "1.400",
    asset: "monaspace-static-v1.400.zip",
    url: "https://github.com/githubnext/monaspace/releases/download/v1.400/monaspace-static-v1.400.zip",
    // GitHub release asset digest for this ZIP (also in the Homebrew cask).
    sha256: "ab66d71be751495f679727332a3345597943bd4d7beebca03f5cde04bf994de7",
    files: MONASPACE_FILES,
  }),
});

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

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

/** True when every known face for a package is present in a font root. */
export function fontPackageInstalled(context, packageInfo) {
  return packageInfo.files.every((file) => hasFont(context, file.target));
}

async function extractZip(archive, destination, context, deps) {
  mkdirSync(destination, { recursive: true });
  await deps.runProcess("/usr/bin/ditto", ["-x", "-k", archive, destination], {
    env: context.env,
    signal: context.signal,
    log: context.log,
  });
}

/**
 * Install one pinned font package into the user's font directory.
 *
 * Existing files, in either `~/Library/Fonts` or a shared font directory, are
 * reused and never overwritten. The adapter only writes font files: it never
 * edits Ghostty configuration or changes font size.
 */
export function createFontPackageAdapter(deps, packageInfo) {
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

      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-font-"));
      try {
        const archive = join(workDirectory, packageInfo.asset);
        await deps.download(packageInfo.url, archive, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });

        const actual = sha256File(archive);
        if (actual !== packageInfo.sha256) {
          throw new Error(`Checksum mismatch for ${packageInfo.asset}`);
        }

        const extractDirectory = join(workDirectory, "extract");
        await extractZip(archive, extractDirectory, context, deps);

        const fontDirectory = join(context.home, "Library", "Fonts");
        mkdirSync(fontDirectory, { recursive: true, mode: 0o700 });

        for (const file of missing) {
          if (hasFont(context, file.target)) continue;
          const source = join(extractDirectory, file.source);
          if (!existsSync(source)) {
            throw new Error(`${packageInfo.asset} did not contain ${file.source}`);
          }
          const target = join(fontDirectory, file.target);
          try {
            copyFileSync(source, target, constants.COPYFILE_EXCL);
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

        const families =
          Array.isArray(entry?.fontFamilies) && entry.fontFamilies.length > 0
            ? entry.fontFamilies
            : entry?.fontFamily
              ? [entry.fontFamily]
              : [];
        if (families.length > 0) {
          context.log?.(
            "stdout",
            `${packageInfo.label}: add ${families
              .map((family) => `font-family = "${family}"`)
              .join(" or ")} to the Ghostty config that sets your font (Suitup does not edit it).\n`
          );
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

export function createFontAdapters(deps) {
  return {
    "font-maple-mono-nf-cn": createFontPackageAdapter(
      deps,
      FONT_PACKAGES["font-maple-mono-nf-cn"]
    ),
    "font-monaspace": createFontPackageAdapter(deps, FONT_PACKAGES["font-monaspace"]),
  };
}
