import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { createFontAdapters } from "./fonts.js";
import { SETUP_DIR } from "../../constants.js";
import { downloadFile, runProcess as runProcessDefault } from "./process.js";

const FNM_INSTALL_URL = "https://fnm.vercel.app/install";
const BUN_VERSION = "1.4.5";
const PNPM_VERSION = "11.21.0";
const COMMITIZEN_VERSION = "4.3.1";
const CONVENTIONAL_CHANGELOG_VERSION = "3.3.0";
const VSCODE_APP = "Visual Studio Code.app";
const ALTTAB_APP = "AltTab.app";
const ALTTAB_ZIP_URL =
  "https://github.com/lwouis/alt-tab-macos/releases/download/v11.10.2/AltTab-11.10.2.zip";
const PAPER_APP = "pap.er.app";
const PAPER_DMG_FILE = "pap.er_v5.6.5_71_f9947c843c7e65.dmg";
const PAPER_DMG_URL = `https://updates.paperapp.net/app/${PAPER_DMG_FILE}`;
const OPENCHAMBER_APP = "OpenChamber.app";
const OPENCHAMBER_RELEASE_URL = "https://api.github.com/repos/openchamber/openchamber/releases/latest";
const CHROME_APP = "Google Chrome.app";
const CHROME_DMG_URL = "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg";
const OBSIDIAN_APP = "Obsidian.app";
const OBSIDIAN_RELEASE_URL =
  "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json";
const ALFRED_VERSION = "6.0.3";
const ALFRED_BUILD = "3225";
const ALFRED_DMG_URL = `https://cachefly.alfredapp.com/Alfred_${ALFRED_VERSION}_${ALFRED_BUILD}.dmg`;
const RAYCAST_APP = "Raycast.app";
const RAYCAST_ARM64_DMG_URL =
  "https://x.raycast-releases.com/download/web?platform=macos&architecture=arm64";
const RAYCAST_V1_DMG_URL = "https://releases.raycast.com/download";
const IINA_APP = "IINA.app";
const IINA_DMG_URL = "https://dl.iina.io/IINA.v1.5.1.dmg";
const KEKA_APP = "Keka.app";
const KEKA_DMG_URL = "https://d.keka.io/";
const MOLE_INSTALL_URL = "https://raw.githubusercontent.com/tw93/mole/main/install.sh";
const MOLE_COMMAND = "mo";
const SHUTTLE_VERSION = "v0.1.62";
const SHUTTLE_ASSET_VERSION = "0.1.62";
const SHUTTLE_APP = "Shuttle.app";
const GITHUB_CLI_VERSION = "2.106.0";
const OPENCODE_PACKAGE = "opencode-ai";
const CODEX_PACKAGE = "@openai/codex";

const DIRECT_TOOL_RELEASES = Object.freeze({
  bat: {
    repo: "sharkdp/bat",
    tag: "v0.27.0",
    binary: "bat",
    asset: (context) => `bat-v0.27.0-${appleTarget(context)}.tar.gz`,
  },
  fzf: {
    repo: "junegunn/fzf",
    tag: "v0.75.0",
    binary: "fzf",
    asset: (context) => `fzf-0.75.0-darwin_${macArch(context) === "arm64" ? "arm64" : "amd64"}.tar.gz`,
    checksum: () => "fzf_0.75.0_checksums.txt",
  },
  fd: {
    repo: "sharkdp/fd",
    tag: "v10.5.2",
    binary: "fd",
    asset: (context) => `fd-v10.5.2-${appleTarget(context)}.tar.gz`,
  },
  atuin: {
    repo: "atuinsh/atuin",
    tag: "v18.25.1",
    binary: "atuin",
    asset: (context) => `atuin-${appleTarget(context)}.tar.gz`,
    checksum: (asset) => `${asset}.sha256`,
  },
  zoxide: {
    repo: "ajeetdsouza/zoxide",
    tag: "v0.10.0",
    binary: "zoxide",
    asset: (context) => `zoxide-0.10.0-${appleTarget(context)}.tar.gz`,
  },
  ripgrep: {
    repo: "BurntSushi/ripgrep",
    tag: "16.0.0",
    binary: "rg",
    asset: (context) => `ripgrep-16.0.0-${appleTarget(context)}.tar.gz`,
    checksum: (asset) => `${asset}.sha256`,
  },
});

function macArch(context) {
  if (context.platform !== "darwin") {
    throw new Error(`Direct tool archives are scoped to macOS, not ${context.platform}`);
  }
  if (context.arch === "arm64" || context.arch === "x64") return context.arch;
  throw new Error(`Unsupported macOS architecture: ${context.arch}`);
}

function appleTarget(context) {
  return macArch(context) === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
}

function pathExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function isExecutable(path) {
  try {
    return statSync(path).isFile() && (statSync(path).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function isSymlinkTo(path, target) {
  try {
    if (!lstatSync(path).isSymbolicLink()) return false;
    const link = readlinkSync(path);
    return resolve(dirname(path), link) === resolve(target);
  } catch {
    return false;
  }
}

function pathEntries(context) {
  return (context.env.PATH || "").split(delimiter).filter(Boolean);
}

function withPath(context, extra = []) {
  return [...new Set([...extra.filter(Boolean), ...pathEntries(context)])].join(delimiter);
}

function findCommand(context, name, candidates = []) {
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }

  for (const directory of pathEntries(context)) {
    const candidate = join(directory, name);
    if (isExecutable(candidate)) return candidate;
  }

  return null;
}

function ensureShim(linkPath, target, { log = () => {}, keepOnConflict = false } = {}) {
  if (resolve(linkPath) === resolve(target)) return false;

  if (pathExists(linkPath)) {
    if (isSymlinkTo(linkPath, target)) return false;
    if (keepOnConflict) {
      log("stderr", `Kept existing ${linkPath}; not overwriting it.\n`);
      return false;
    }
    throw new Error(`Refusing to overwrite existing file: ${linkPath}`);
  }

  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(target, linkPath);
  return true;
}

function xdgDataHome(context) {
  return context.env.XDG_DATA_HOME || join(context.home, ".local", "share");
}

function xdgCacheHome(context) {
  return context.env.XDG_CACHE_HOME || join(context.home, ".cache");
}

function localBin(context) {
  return join(context.home, ".local", "bin");
}

function npmPrefix(context) {
  return join(context.home, ".local");
}

function npmBin(context) {
  return join(npmPrefix(context), "bin");
}

function npmCache(context) {
  return join(xdgCacheHome(context), "suitup", "npm");
}

function pnpmHome(context) {
  return context.env.PNPM_HOME || join(xdgDataHome(context), "pnpm");
}

function fnmDir(context) {
  return context.env.FNM_DIR || join(xdgDataHome(context), "fnm");
}

function fnmDefaultBin(context) {
  return join(fnmDir(context), "aliases", "default", "bin");
}

function bunInstall(context) {
  return context.env.BUN_INSTALL || join(context.home, ".bun");
}

function npmEnvironment(context) {
  const prefix = npmPrefix(context);
  const cache = npmCache(context);
  const npmrc = join(cache, "npmrc");
  mkdirSync(cache, { recursive: true });
  if (!existsSync(npmrc)) {
    writeFileSync(npmrc, "fund=false\naudit=false\n", { mode: 0o600 });
  }

  return {
    ...context.env,
    npm_config_prefix: prefix,
    NPM_CONFIG_PREFIX: prefix,
    npm_config_cache: cache,
    NPM_CONFIG_CACHE: cache,
    npm_config_userconfig: npmrc,
    NPM_CONFIG_USERCONFIG: npmrc,
    PNPM_HOME: pnpmHome(context),
    PATH: withPath(context, [fnmDefaultBin(context), npmBin(context)]),
  };
}

function npmCommand(context) {
  return (
    findCommand(context, "npm", [
      join(fnmDefaultBin(context), "npm"),
      join(npmBin(context), "npm"),
    ]) || "npm"
  );
}

async function npmInstall(packages, context, deps) {
  const environment = npmEnvironment(context);
  await deps.runProcess(
    npmCommand(context),
    ["install", "--global", ...packages, "--no-fund", "--no-audit", "--loglevel=error"],
    { env: environment, signal: context.signal, log: context.log }
  );
}

function applicationsDirs(context) {
  if (context.env.SUITUP_APPLICATIONS_DIR) {
    return [context.env.SUITUP_APPLICATIONS_DIR];
  }
  const shared = Array.isArray(context.sharedApplicationsDirs)
    ? context.sharedApplicationsDirs
    : ["/Applications"];
  return [join(context.home, "Applications"), ...shared];
}

function applicationsRoot(context) {
  const root = context.env.SUITUP_APPLICATIONS_DIR || join(context.home, "Applications");
  mkdirSync(root, { recursive: true });
  return root;
}

function findApp(context, name) {
  for (const root of applicationsDirs(context)) {
    const candidate = join(root, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function findAppMatching(context, predicate) {
  for (const root of applicationsDirs(context)) {
    let entries;
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    const entry = entries.find(predicate);
    if (entry) return join(root, entry);
  }
  return null;
}

function sameRealPath(left, right) {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return false;
  }
}

function appBinary(appPath) {
  return join(appPath, "Contents", "Resources", "app", "bin", "code");
}

async function extractZip(archive, destination, context, deps) {
  mkdirSync(destination, { recursive: true });
  if (context.platform === "darwin") {
    await deps.runProcess("/usr/bin/ditto", ["-x", "-k", archive, destination], {
      env: context.env,
      signal: context.signal,
      log: context.log,
    });
    return;
  }

  await deps.runProcess("unzip", ["-q", "-o", archive, "-d", destination], {
    env: context.env,
    signal: context.signal,
    log: context.log,
  });
}

function appFromDirectory(directory) {
  const entry = readdirSync(directory).find((name) => name.endsWith(".app"));
  return entry ? join(directory, entry) : null;
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function parseChecksum(text, asset) {
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length === 1 && /^[a-f0-9]{64}$/i.test(parts[0])) return parts[0].toLowerCase();
    if (
      parts.length >= 2 &&
      parts[parts.length - 1].replace(/^\*/, "") === asset &&
      /^[a-f0-9]{64}$/i.test(parts[0])
    ) {
      return parts[0].toLowerCase();
    }
  }
  return null;
}

function findFileNamed(directory, name) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const candidate = join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = findFileNamed(candidate, name);
      if (found) return found;
    } else if (entry.name === name && isExecutable(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function extractTarGz(archive, destination, context, deps) {
  mkdirSync(destination, { recursive: true });
  await deps.runProcess("tar", ["-xzf", archive, "-C", destination], {
    env: context.env,
    signal: context.signal,
    log: context.log,
  });
}

function directToolAdapter(id, deps) {
  const release = DIRECT_TOOL_RELEASES[id];

  return {
    lane: "local-bin",
    inspect(entry, context) {
      return {
        installed: Boolean(
          findCommand(context, release.binary, [join(localBin(context), release.binary)])
        ),
      };
    },
    async apply(entry, context) {
      const existing = findCommand(context, release.binary, [
        join(localBin(context), release.binary),
      ]);
      if (existing) {
        context.log("stdout", `${release.binary} is already available at ${existing}\n`);
        return;
      }

      const asset = release.asset(context);
      const base = `https://github.com/${release.repo}/releases/download/${release.tag}`;
      const workDirectory = mkdtempSync(join(tmpdir(), `suitup-${id}-`));
      const archive = join(workDirectory, asset);

      try {
        await deps.download(`${base}/${asset}`, archive, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });

        if (release.checksum) {
          const checksumName = release.checksum(asset);
          const checksumFile = join(workDirectory, checksumName);
          await deps.download(`${base}/${checksumName}`, checksumFile, {
            fetchImpl: deps.fetchImpl,
            signal: context.signal,
          });
          const expected = parseChecksum(readFileSync(checksumFile, "utf8"), asset);
          if (!expected) {
            throw new Error(`No SHA-256 checksum found for ${asset}`);
          }
          const actual = sha256File(archive);
          if (actual !== expected) {
            throw new Error(`Checksum mismatch for ${asset}`);
          }
        }

        const extractDirectory = join(workDirectory, "extract");
        await extractTarGz(archive, extractDirectory, context, deps);

        const source = findFileNamed(extractDirectory, release.binary);
        if (!source) {
          throw new Error(`${asset} did not contain the ${release.binary} binary`);
        }

        const target = join(localBin(context), release.binary);
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target);
        chmodSync(target, 0o755);
        if (!isExecutable(target)) {
          throw new Error(`${release.binary} installation finished without an executable binary`);
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

async function installDmgApp({ dmg, context, deps }) {
  const mount = mkdtempSync(join(tmpdir(), "suitup-mount-"));
  try {
    await deps.runProcess(
      "/usr/bin/hdiutil",
      ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmg],
      { env: context.env, signal: context.signal, log: context.log }
    );

    const source = appFromDirectory(mount);
    if (!source) throw new Error("The downloaded disk image does not contain an app bundle");

    const target = join(applicationsRoot(context), source.split("/").pop());
    if (existsSync(target)) throw new Error(`App is already installed: ${target}`);
    cpSync(source, target, { recursive: true });
    if (!existsSync(target)) {
      throw new Error(`App installation finished without creating ${target}`);
    }
    return target;
  } finally {
    await deps
      .runProcess("/usr/bin/hdiutil", ["detach", mount, "-force"], {
        env: context.env,
        signal: context.signal,
        log: context.log,
      })
      .catch(() => {});
    rmSync(mount, { recursive: true, force: true });
  }
}

/**
 * Read the macOS product version through the system tool. Keeping the call
 * read-only lets inspection decide compatibility without writing anything.
 */
async function macosMajorVersion(context, deps) {
  try {
    const result = await deps.runProcess("/usr/bin/sw_vers", ["-productVersion"], {
      env: context.env,
      signal: context.signal,
    });
    const match = String(result?.stdout ?? "").match(/^(\d+)(?:\.|$)/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

async function macosVersionParts(context, deps) {
  try {
    const result = await deps.runProcess("/usr/bin/sw_vers", ["-productVersion"], {
      env: context.env,
      signal: context.signal,
    });
    const match = String(result?.stdout ?? "").match(/^(\d+)(?:\.(\d+))?/m);
    return match ? { major: Number(match[1]), minor: Number(match[2] ?? 0) } : null;
  } catch {
    return null;
  }
}

/**
 * Install one app from an official macOS disk image. `locate` also runs during
 * inspection, so an existing install in either Applications directory is
 * reused instead of copied a second time.
 */
function dmgAppAdapter(deps, { locate, resolveDmg, resolveBlock }) {
  return {
    lane: "applications",
    async inspect(entry, context) {
      if (locate(context)) return { installed: true };
      const blockReason = resolveBlock ? await resolveBlock(context) : null;
      return blockReason ? { installed: false, blocked: true, blockReason } : { installed: false };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("This app installer is scoped to macOS");
      }
      if (locate(context)) return;

      const blockReason = resolveBlock ? await resolveBlock(context) : null;
      if (blockReason) throw new Error(blockReason);

      const { url, filename } = await resolveDmg(context);
      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-dmg-"));
      const dmg = join(workDirectory, filename);
      try {
        await deps.download(url, dmg, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await installDmgApp({ dmg, context, deps });
        if (!locate(context)) {
          throw new Error("App installation finished without creating the expected app bundle");
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function defaultFetchJson(url, { fetchImpl = globalThis.fetch, signal } = {}) {
  return Promise.resolve()
    .then(() => fetchImpl(url, {
      redirect: "follow",
      signal,
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "suitup",
      },
    }))
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`Request failed (${response.status} ${response.statusText}): ${url}`);
      }
      return response.json();
    });
}

function homebrewAdapter(deps) {
  return {
    lane: "homebrew",
    inspect(entry, context) {
      const prefix =
        context.env.HOMEBREW_PREFIX ||
        (context.platform === "darwin"
          ? context.arch === "arm64"
            ? "/opt/homebrew"
            : "/usr/local"
          : "/home/linuxbrew/.linuxbrew");
      return {
        installed: isExecutable(join(prefix, "bin", "brew")) || Boolean(findCommand(context, "brew")),
      };
    },
    async apply(entry, context) {
      const installDirectory = mkdtempSync(join(tmpdir(), "suitup-homebrew-"));
      const script = join(installDirectory, "install.sh");
      try {
        await deps.download(
          "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh",
          script,
          { fetchImpl: deps.fetchImpl, signal: context.signal }
        );
        await deps.runProcess("/bin/bash", [script], {
          env: {
            ...context.env,
            NONINTERACTIVE: "1",
            HOMEBREW_NO_ANALYTICS: "1",
            HOMEBREW_NO_ENV_HINTS: "1",
          },
          signal: context.signal,
          log: context.log,
        });
      } finally {
        rmSync(installDirectory, { recursive: true, force: true });
      }

      const prefix =
        context.env.HOMEBREW_PREFIX ||
        (context.platform === "darwin"
          ? context.arch === "arm64"
            ? "/opt/homebrew"
            : "/usr/local"
          : "/home/linuxbrew/.linuxbrew");
      if (!isExecutable(join(prefix, "bin", "brew")) && !findCommand(context, "brew")) {
        throw new Error("Homebrew installation finished without creating the brew command");
      }
    },
  };
}

function fnmNodeAdapter(deps) {
  function hasDefaultRuntime(context) {
    const bin = fnmDefaultBin(context);
    return isExecutable(join(bin, "node")) && isExecutable(join(bin, "npm"));
  }

  async function ensureFnm(context) {
    const candidates = [join(localBin(context), "fnm"), join(fnmDir(context), "fnm")];
    let fnm = findCommand(context, "fnm", candidates);
    if (fnm) return fnm;

    const workDirectory = mkdtempSync(join(tmpdir(), "suitup-fnm-"));
    const script = join(workDirectory, "install");
    try {
      await deps.download(FNM_INSTALL_URL, script, {
        fetchImpl: deps.fetchImpl,
        signal: context.signal,
      });
      await deps.runProcess(
        "/bin/bash",
        [script, "--install-dir", fnmDir(context), "--skip-shell"],
        {
          env: {
            ...context.env,
            PATH: withPath(context, [localBin(context), fnmDir(context)]),
            FNM_DIR: fnmDir(context),
          },
          signal: context.signal,
          log: context.log,
        }
      );
    } finally {
      rmSync(workDirectory, { recursive: true, force: true });
    }

    fnm = candidates.find(isExecutable) || findCommand(context, "fnm") || null;
    if (!fnm) throw new Error("fnm installation finished without creating the fnm command");
    if (fnm !== join(localBin(context), "fnm")) {
      ensureShim(join(localBin(context), "fnm"), fnm, {
        log: context.log,
        keepOnConflict: true,
      });
    }
    return fnm;
  }

  return {
    lane: "local-bin",
    inspect(entry, context) {
      const fnm = findCommand(context, "fnm", [
        join(localBin(context), "fnm"),
        join(fnmDir(context), "fnm"),
      ]);
      return {
        installed: Boolean(fnm) && hasDefaultRuntime(context),
      };
    },
    async apply(entry, context) {
      const fnm = await ensureFnm(context);
      if (hasDefaultRuntime(context)) return;
      const environment = {
        ...context.env,
        FNM_DIR: fnmDir(context),
        PATH: withPath(context, [fnmDir(context), fnmDefaultBin(context), localBin(context)]),
      };

      const installed = await deps.runProcess(fnm, ["install", "--lts"], {
        env: environment,
        signal: context.signal,
        log: context.log,
      });
      const version = installed.stdout.match(/v(\d+\.\d+\.\d+)/)?.[1];
      if (!version) {
        throw new Error("fnm did not report the installed Node.js LTS version");
      }

      await deps.runProcess(fnm, ["default", version], {
        env: environment,
        signal: context.signal,
        log: context.log,
      });

      if (!hasDefaultRuntime(context)) {
        throw new Error("fnm did not provide both node and npm in its default runtime");
      }
    },
  };
}

function bunAdapter(deps) {
  function assetName(context) {
    const operatingSystem =
      context.platform === "darwin" ? "darwin" : context.platform === "linux" ? "linux" : null;
    const architecture =
      context.arch === "arm64" ? "aarch64" : context.arch === "x64" ? "x64" : null;
    if (!operatingSystem || !architecture) {
      throw new Error(`Bun does not provide a verified installer for ${context.platform}/${context.arch}`);
    }
    return `bun-${operatingSystem}-${architecture}`;
  }

  return {
    lane: "local-bin",
    inspect(entry, context) {
      return {
        installed:
          isExecutable(join(bunInstall(context), "bin", "bun")) ||
          Boolean(findCommand(context, "bun", [join(localBin(context), "bun")])),
      };
    },
    async apply(entry, context) {
      const asset = assetName(context);
      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-bun-"));
      const archive = join(workDirectory, `${asset}.zip`);
      try {
        await deps.download(
          `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/${asset}.zip`,
          archive,
          { fetchImpl: deps.fetchImpl, signal: context.signal }
        );
        await extractZip(archive, workDirectory, context, deps);

        const source = join(workDirectory, asset, "bun");
        if (!existsSync(source)) {
          throw new Error("The Bun archive did not contain the expected binary");
        }

        const target = join(bunInstall(context), "bin", "bun");
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target);
        chmodSync(target, 0o755);
        if (!isExecutable(target)) {
          throw new Error("Bun installation finished without an executable binary");
        }
        ensureShim(join(localBin(context), "bun"), target, {
          log: context.log,
          keepOnConflict: true,
        });
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function pnpmAdapter(deps) {
  return {
    lane: ["npm-prefix", "local-bin"],
    inspect(entry, context) {
      return {
        installed:
          isExecutable(join(npmBin(context), "pnpm")) ||
          isExecutable(join(localBin(context), "pnpm")) ||
          Boolean(findCommand(context, "pnpm", [join(localBin(context), "pnpm")])),
      };
    },
    async apply(entry, context) {
      await npmInstall([`pnpm@${PNPM_VERSION}`], context, deps);

      const target = join(npmBin(context), "pnpm");
      if (!isExecutable(target)) {
        throw new Error("pnpm installation finished without creating the pnpm binary");
      }
      ensureShim(join(localBin(context), "pnpm"), target, {
        log: context.log,
        keepOnConflict: true,
      });
    },
  };
}

function commitizenAdapter(deps) {
  const packages = [`commitizen@${COMMITIZEN_VERSION}`, `cz-conventional-changelog@${CONVENTIONAL_CHANGELOG_VERSION}`];

  return {
    lane: ["npm-prefix", "local-bin"],
    inspect(entry, context) {
      return {
        installed:
          isExecutable(join(npmBin(context), "cz")) ||
          isExecutable(join(npmBin(context), "git-cz")),
      };
    },
    async apply(entry, context) {
      await npmInstall(packages, context, deps);

      const cz = join(npmBin(context), "cz");
      const gitCz = join(npmBin(context), "git-cz");
      if (!isExecutable(cz) && !isExecutable(gitCz)) {
        throw new Error("Commitizen installation finished without creating its commands");
      }

      for (const [name, target] of [
        ["cz", cz],
        ["git-cz", gitCz],
      ]) {
        if (isExecutable(target)) {
          ensureShim(join(localBin(context), name), target, {
            log: context.log,
            keepOnConflict: true,
          });
        }
      }
    },
  };
}

function plistEntries(source) {
  const text = readFileSync(source, "utf8");
  const pattern =
    /<key>([^<]+)<\/key>\s*(?:<string>([^<]*)<\/string>|<true\s*\/>|<false\s*\/>|<integer>([^<]*)<\/integer>)/g;
  const entries = [];
  let match;
  while ((match = pattern.exec(text))) {
    const value =
      match[2] !== undefined
        ? match[2]
        : match[0].includes("<true")
          ? "true"
          : match[0].includes("<false")
            ? "false"
            : match[3];
    entries.push({ key: match[1], value });
  }
  return entries;
}

function gitCzConfigAdapter() {
  const source = join(SETUP_DIR, "dotfiles", "commitizen", ".czrc");

  return {
    inspect(entry, context) {
      const target = join(context.home, ".czrc");
      if (pathExists(target)) {
        return {
          configured: true,
          preview: "existing ~/.czrc preserved",
          focus: ["existing ~/.czrc preserved"],
          details: [],
        };
      }
      if (!existsSync(source)) return { configured: false };
      let config = {};
      try {
        config = JSON.parse(readFileSync(source, "utf8"));
      } catch {
        return { configured: false };
      }
      const lines = Object.entries(config).map(([key, value]) => `${key} = ${value}`);
      return {
        configured: false,
        preview: `cz: ${lines.join(" \u00b7 ")}`,
        focus: lines,
        details: [{ title: "git-cz", lines }],
      };
    },
    async apply(entry, context) {
      const target = join(context.home, ".czrc");
      if (existsSync(target)) {
        context.log("stdout", "Kept the existing ~/.czrc; Commitizen settings were not overwritten.\n");
        return;
      }
      if (!existsSync(source)) {
        throw new Error(`Missing shipped Commitizen configuration: ${source}`);
      }
      copyFileSync(source, target);
    },
  };
}

function vscodeAppAdapter(deps) {
  return {
    lane: "applications",
    inspect(entry, context) {
      return { installed: Boolean(findApp(context, VSCODE_APP)) };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The VS Code desktop app installer is currently scoped to macOS");
      }
      if (findApp(context, VSCODE_APP)) return;

      const architecture = context.arch === "arm64" ? "darwin-arm64" : "darwin";
      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-vscode-"));
      const archive = join(workDirectory, "vscode.zip");
      try {
        await deps.download(
          `https://update.code.visualstudio.com/latest/${architecture}/stable`,
          archive,
          { fetchImpl: deps.fetchImpl, signal: context.signal }
        );
        const root = applicationsRoot(context);
        await extractZip(archive, root, context, deps);
        if (!findApp(context, VSCODE_APP)) {
          throw new Error("VS Code installation finished without creating the app bundle");
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function alttabAppAdapter(deps) {
  async function bundleState(app, context) {
    const contents = join(app, "Contents");
    const plist = join(contents, "Info.plist");
    try {
      if (!statSync(plist, { throwIfNoEntry: false })?.isFile()) return "incomplete";
      accessSync(plist, constants.R_OK);
      const { stdout } = await deps.runProcess(
        "/usr/bin/plutil",
        ["-extract", "CFBundleExecutable", "raw", "-expect", "string", "-o", "-", plist],
        { env: context.env, signal: context.signal }
      );
      const name = stdout.replace(/\n$/, "");
      if (!name || name.includes("/")) return "incomplete";
      const executable = statSync(join(contents, "MacOS", name), { throwIfNoEntry: false });
      return executable?.isFile() && executable.size > 0 && (executable.mode & 0o111)
        ? "valid"
        : "incomplete";
    } catch (error) {
      if (error.exitCode === 1 && !error.signal) return "incomplete";
      return "unknown";
    }
  }

  function occupiedMessage(target) {
    return `Cannot safely replace AltTab at ${target}. Move the existing entry aside or repair it, then rerun setup.`;
  }

  function sameEntry(left, right) {
    return Boolean(left && right && left.dev === right.dev && left.ino === right.ino &&
      left.ctimeMs === right.ctimeMs);
  }

  async function inspectInstallation(context) {
    const [userRoot, ...sharedRoots] = applicationsDirs(context);
    const target = join(userRoot, ALTTAB_APP);
    const entry = lstatSync(target, { throwIfNoEntry: false });
    const state = entry && await bundleState(target, context);
    if (state === "valid") return { installed: target };
    for (const root of sharedRoots) {
      const app = join(root, ALTTAB_APP);
      if (await bundleState(app, context) === "valid") return { installed: app };
    }
    if (resolve(userRoot) === "/Applications" ||
        (existsSync(userRoot) && realpathSync(userRoot) === "/Applications")) {
      return { target, blocked: "AltTab cannot be installed into shared /Applications. Use a user Applications directory." };
    }
    if (!entry) return { target };
    if (state === "incomplete" && entry.isDirectory()) {
      // A failed extraction could leave an empty bundle. Otherwise require
      // the standard app layout before treating the directory as AltTab.
      const contents = lstatSync(join(target, "Contents"), { throwIfNoEntry: false });
      const entries = readdirSync(target);
      if (entries.length === 0 ||
          (contents?.isDirectory() && entries.every((name) => name === "Contents" || name === ".DS_Store"))) {
        return { target, incomplete: entry };
      }
    }
    return { target, blocked: occupiedMessage(target) };
  }

  return {
    lane: "applications",
    async inspect(_entry, context) {
      const { target, installed, incomplete, blocked } = await inspectInstallation(context);
      if (installed) return { installed: true, targets: [installed] };
      if (blocked) return { installed: false, blocked: true, blockReason: blocked };
      if (incomplete) return { installed: false, preview: `Reinstall incomplete AltTab at ${target}` };
      return { installed: false };
    },
    async apply(_entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The AltTab app installer is currently scoped to macOS");
      }
      const initial = await inspectInstallation(context);
      if (initial.installed) return;
      if (initial.blocked) throw new Error(initial.blocked);

      const root = applicationsRoot(context);
      const target = join(root, ALTTAB_APP);
      const workDirectory = mkdtempSync(join(root, ".suitup-alttab-"));
      const backup = join(workDirectory, "previous-AltTab.app");
      let keepBackup = false;
      try {
        const archive = join(workDirectory, "AltTab-11.10.2.zip");
        await deps.download(ALTTAB_ZIP_URL, archive, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        const extracted = join(workDirectory, "extracted");
        await extractZip(archive, extracted, context, deps);
        const staged = join(extracted, ALTTAB_APP);
        if (!lstatSync(staged, { throwIfNoEntry: false })?.isDirectory() ||
            await bundleState(staged, context) !== "valid") {
          throw new Error("The AltTab ZIP contains a missing or incomplete AltTab.app bundle.");
        }

        const current = await inspectInstallation(context);
        if (current.installed) return;
        if (current.blocked) throw new Error(current.blocked);
        context.signal?.throwIfAborted();
        const existing = lstatSync(target, { throwIfNoEntry: false });
        const replace = sameEntry(initial.incomplete, current.incomplete) && sameEntry(current.incomplete, existing);
        if (existing && !replace) throw new Error(occupiedMessage(target));
        if (replace) renameSync(target, backup);
        try {
          if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(occupiedMessage(target));
          renameSync(staged, target);
        } catch (error) {
          if (!replace) {
            if (await bundleState(target, context) === "valid") return;
            throw error;
          }
          try {
            if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(occupiedMessage(target));
            renameSync(backup, target);
          } catch {
            keepBackup = true;
            throw new Error(
              `Could not reinstall AltTab at ${target}. The original was preserved at ${backup}. ` +
              "Move it back when the destination is clear.",
              { cause: error }
            );
          }
          throw new Error(
            `Could not reinstall AltTab at ${target}. The original was restored. ${error.message}`,
            { cause: error }
          );
        }
      } finally {
        if (!keepBackup) rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function alttabPreferencesPath(context) {
  return join(
    context.home,
    "Library",
    "Preferences",
    "com.lwouis.alt-tab-macos.plist"
  );
}

function alttabPreferencesAdapter() {
  const source = join(
    SETUP_DIR,
    "dotfiles",
    "alttab",
    "com.lwouis.alt-tab-macos.plist"
  );

  return {
    lane: "preferences",
    inspect(entry, context) {
      const configured = pathExists(alttabPreferencesPath(context));
      if (configured) {
        return {
          configured,
          preview: "existing AltTab preferences preserved",
          focus: ["existing AltTab preferences preserved"],
          details: [],
        };
      }
      if (!existsSync(source)) return { configured };
      const entries = plistEntries(source);
      const preview = entries
        .slice(0, 4)
        .map((entry) => `${entry.key}=${entry.value}`)
        .join(" \u00b7 ");
      const more = entries.length > 4 ? ` \u00b7 +${entries.length - 4} more` : "";
      return {
        configured,
        preview: `AltTab: ${preview}${more}`,
        focus: entries.slice(0, 4).map((entry) => `${entry.key} = ${entry.value}`),
        details: [
          {
            title: "AltTab preferences",
            lines: entries.map((entry) => `${entry.key} = ${entry.value}`),
          },
        ],
      };
    },
    async apply(entry, context) {
      const target = alttabPreferencesPath(context);
      if (existsSync(target)) {
        // Existing preferences are user-owned. Keep every key and value.
        context.log(
          "stdout",
          `Kept existing AltTab preferences at ${target}; not overwritten.\n`
        );
        return;
      }
      if (!existsSync(source)) {
        throw new Error(`Missing shipped AltTab preferences: ${source}`);
      }

      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, readFileSync(source, "utf8"), { mode: 0o600 });
    },
  };
}

function vscodeCodeAdapter() {
  return {
    lane: "local-bin",
    inspect(entry, context) {
      const app = findApp(context, VSCODE_APP);
      if (!app) return { configured: false };
      const binary = appBinary(app);
      const link = join(localBin(context), "code");
      if (!isSymlinkTo(link, binary)) return { configured: false };

      const existing = findCommand(context, "code");
      return { configured: !existing || sameRealPath(existing, binary) };
    },
    async apply(entry, context) {
      const app = findApp(context, VSCODE_APP);
      if (!app) throw new Error("VS Code must be installed before its code command can be configured");
      const binary = appBinary(app);
      if (!existsSync(binary)) {
        throw new Error(`The VS Code command was not found inside ${app}`);
      }

      const link = join(localBin(context), "code");
      const existing = findCommand(context, "code");
      if (existing && existing !== link && !sameRealPath(existing, binary)) {
        throw new Error(`A different code command already exists at ${existing}; left unchanged`);
      }
      if (pathExists(link) && !isSymlinkTo(link, binary)) {
        throw new Error(`A different code command already exists at ${link}; left unchanged`);
      }

      ensureShim(link, binary);
    },
  };
}

function openchamberAdapter(deps) {
  return {
    lane: "applications",
    inspect(entry, context) {
      return { installed: Boolean(findApp(context, OPENCHAMBER_APP)) };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The OpenChamber desktop installer is currently scoped to macOS");
      }
      if (findApp(context, OPENCHAMBER_APP)) return;

      const release = await deps.fetchJson(OPENCHAMBER_RELEASE_URL, {
        fetchImpl: deps.fetchImpl,
        signal: context.signal,
      });
      const installers = (release.assets ?? []).filter((asset) =>
        asset.name.toLowerCase().endsWith(".dmg")
      );
      const architecture =
        context.arch === "arm64" ? /(arm64|aarch64|universal|all)/i : /(x64|x86_64|amd64|universal|all)/i;
      const asset =
        installers.find((candidate) => architecture.test(candidate.name)) ??
        (installers.length === 1 ? installers[0] : null);
      if (!asset) {
        throw new Error("The latest OpenChamber release has no matching macOS disk image");
      }

      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-openchamber-"));
      const dmg = join(workDirectory, "OpenChamber.dmg");
      try {
        await deps.download(asset.browser_download_url, dmg, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await installDmgApp({ dmg, context, deps });
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function ghosttyAppAdapter(deps) {
  return {
    lane: "applications",
    inspect(entry, context) {
      const app = findApp(context, "Ghostty.app");
      return app ? { installed: true, targets: [app] } : { installed: false };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The Ghostty desktop app installer is currently scoped to macOS");
      }
      if (findApp(context, "Ghostty.app")) return;

      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-ghostty-"));
      const dmg = join(workDirectory, "Ghostty.dmg");
      try {
        await deps.download("https://release.files.ghostty.org/stable/Ghostty.dmg", dmg, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await installDmgApp({ dmg, context, deps });
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function chromeAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, CHROME_APP),
    resolveDmg: () => ({ url: CHROME_DMG_URL, filename: "GoogleChrome.dmg" }),
  });
}

function obsidianAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, OBSIDIAN_APP),
    async resolveDmg(context) {
      const release = await deps.fetchJson(OBSIDIAN_RELEASE_URL, {
        fetchImpl: deps.fetchImpl,
        signal: context.signal,
      });
      const version = release?.latestVersion;
      if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
        throw new Error("The Obsidian release feed did not report a usable version");
      }
      return {
        url: `https://github.com/obsidianmd/obsidian-releases/releases/download/v${version}/Obsidian-${version}.dmg`,
        filename: "Obsidian.dmg",
      };
    },
  });
}

function alfredAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    locate: (context) => findAppMatching(context, (name) => /^Alfred(?: \d+)?\.app$/.test(name)),
    resolveDmg: () => ({ url: ALFRED_DMG_URL, filename: "Alfred.dmg" }),
  });
}

function raycastAppAdapter(deps) {
  async function resolveBlock(context) {
    const major = await macosMajorVersion(context, deps);
    if (major === null) {
      return "Raycast requires macOS 13 or later; Suitup could not determine this Mac's macOS version";
    }
    if (major < 13) return "Raycast requires macOS 13 or later";
    return null;
  }

  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, RAYCAST_APP),
    resolveBlock,
    async resolveDmg(context) {
      const major = await macosMajorVersion(context, deps);
      if (major === null) {
        throw new Error("Suitup could not determine this Mac's macOS version");
      }
      if (context.arch === "arm64") {
        return {
          url: major >= 26 ? RAYCAST_ARM64_DMG_URL : RAYCAST_V1_DMG_URL,
          filename: "Raycast.dmg",
        };
      }
      if (context.arch === "x64") {
        return { url: RAYCAST_V1_DMG_URL, filename: "Raycast.dmg" };
      }
      throw new Error(`Raycast does not provide a verified installer for ${context.arch}`);
    },
  });
}

function iinaAppAdapter(deps) {
  async function resolveBlock(context) {
    const major = await macosMajorVersion(context, deps);
    if (major === null) {
      return "IINA requires macOS 12 or later on Apple Silicon and macOS 11 or later on Intel; Suitup could not determine this Mac's macOS version";
    }
    if (context.arch === "arm64" && major < 12) {
      return "IINA requires macOS 12 or later on Apple Silicon";
    }
    if (context.arch === "x64" && major < 11) {
      return "IINA requires macOS 11 or later on Intel";
    }
    return null;
  }

  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, IINA_APP),
    resolveBlock,
    resolveDmg: () => ({ url: IINA_DMG_URL, filename: "IINA.dmg" }),
  });
}

function kekaAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, KEKA_APP),
    resolveDmg: () => ({ url: KEKA_DMG_URL, filename: "Keka.dmg" }),
  });
}

function paperAppAdapter(deps) {
  async function resolveBlock(context) {
    const major = await macosMajorVersion(context, deps);
    if (major !== null && major < 11) {
      return "Pap.er 5.x requires macOS 11 or later";
    }
    return null;
  }

  return dmgAppAdapter(deps, {
    locate: (context) => findApp(context, PAPER_APP),
    resolveBlock,
    resolveDmg: () => ({ url: PAPER_DMG_URL, filename: PAPER_DMG_FILE }),
  });
}

function moleAdapter(deps) {
  return {
    lane: "local-bin",
    inspect(entry, context) {
      return {
        installed: Boolean(
          findCommand(context, MOLE_COMMAND, [join(localBin(context), MOLE_COMMAND)])
        ),
      };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The Mole installer is scoped to macOS");
      }
      const existing = findCommand(context, MOLE_COMMAND, [
        join(localBin(context), MOLE_COMMAND),
      ]);
      if (existing) {
        context.log("stdout", `${MOLE_COMMAND} is already available at ${existing}\n`);
        return;
      }

      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-mole-"));
      const script = join(workDirectory, "install.sh");
      try {
        mkdirSync(localBin(context), { recursive: true });
        await deps.download(MOLE_INSTALL_URL, script, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await deps.runProcess("/bin/bash", [script, "--prefix", localBin(context)], {
          env: {
            ...context.env,
            PATH: withPath(context, [localBin(context)]),
          },
          signal: context.signal,
          log: context.log,
        });
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }

      if (!findCommand(context, MOLE_COMMAND, [join(localBin(context), MOLE_COMMAND)])) {
        throw new Error("Mole installation finished without creating the mo command");
      }
    },
  };
}

function shuttleAppPath(context) {
  const directory =
    context.env.SHUTTLE_APP_DIR || join(context.home, "Applications", "Loomhand");
  return join(directory, SHUTTLE_APP);
}

function shuttleBinPath(context) {
  const prefix = context.env.SHUTTLE_PREFIX || join(context.home, ".local");
  return join(prefix, "bin", "shuttle");
}

function shuttleArchiveUrl(context) {
  const arch = context.arch === "arm64" ? "arm64" : "x64";
  return {
    asset: `shuttle-${SHUTTLE_VERSION}-macos-${arch}.tar.gz`,
    base: `https://github.com/loomhand/shuttle/releases/download/${SHUTTLE_VERSION}`,
  };
}

function shuttleAdapter(deps) {
  return {
    lane: "applications",
    async inspect(entry, context) {
      const app = shuttleAppPath(context);
      const bin = shuttleBinPath(context);
      if (existsSync(app) && existsSync(bin)) return { installed: true };

      if (!existsSync(app)) {
        const version = await macosVersionParts(context, deps);
        if (version && (version.major < 13 || (version.major === 13 && version.minor < 5))) {
          return {
            installed: false,
            blocked: true,
            blockReason: "Shuttle requires macOS 13.5 or later",
          };
        }
      }
      return { installed: false };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The Shuttle installer is currently scoped to macOS");
      }

      const app = shuttleAppPath(context);
      const bin = shuttleBinPath(context);
      if (existsSync(app)) {
        ensureShim(bin, join(app, "Contents", "MacOS", "shuttle"));
        return;
      }

      const version = await macosVersionParts(context, deps);
      if (version && (version.major < 13 || (version.major === 13 && version.minor < 5))) {
        throw new Error("Shuttle requires macOS 13.5 or later");
      }

      const { asset, base } = shuttleArchiveUrl(context);
      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-shuttle-"));
      const archive = join(workDirectory, asset);
      const checksums = join(workDirectory, "SHA256SUMS");
      try {
        await deps.download(`${base}/${asset}`, archive, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await deps.download(`${base}/SHA256SUMS`, checksums, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        const expected = parseChecksum(readFileSync(checksums, "utf8"), asset);
        if (!expected) throw new Error(`No SHA-256 checksum found for ${asset}`);
        if (sha256File(archive) !== expected) {
          throw new Error(`Checksum mismatch for ${asset}`);
        }

        const extractDirectory = join(workDirectory, "extract");
        await extractTarGz(archive, extractDirectory, context, deps);
        const source = appFromDirectory(extractDirectory);
        if (!source) {
          throw new Error(`${asset} did not contain ${SHUTTLE_APP}`);
        }

        mkdirSync(dirname(app), { recursive: true });
        cpSync(source, app, { recursive: true });
        ensureShim(bin, join(app, "Contents", "MacOS", "shuttle"));
        if (!existsSync(app) || !existsSync(bin)) {
          throw new Error("Shuttle installation finished without creating its app and command");
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function githubCliArchive(context) {
  const arch = context.arch === "arm64" ? "arm64" : "amd64";
  return {
    asset: `gh_${GITHUB_CLI_VERSION}_macOS_${arch}.zip`,
    checksums: `gh_${GITHUB_CLI_VERSION}_checksums.txt`,
    base: `https://github.com/cli/cli/releases/download/v${GITHUB_CLI_VERSION}`,
  };
}

function githubCliAdapter(deps) {
  return {
    lane: "local-bin",
    inspect(entry, context) {
      return {
        installed: Boolean(
          findCommand(context, "gh", [join(localBin(context), "gh")])
        ),
      };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") {
        throw new Error("The GitHub CLI installer is currently scoped to macOS");
      }
      const existing = findCommand(context, "gh", [join(localBin(context), "gh")]);
      if (existing) {
        context.log("stdout", `gh is already available at ${existing}\n`);
        return;
      }

      const { asset, checksums, base } = githubCliArchive(context);
      const workDirectory = mkdtempSync(join(tmpdir(), "suitup-gh-"));
      const archive = join(workDirectory, asset);
      const checksumFile = join(workDirectory, checksums);
      try {
        await deps.download(`${base}/${asset}`, archive, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        await deps.download(`${base}/${checksums}`, checksumFile, {
          fetchImpl: deps.fetchImpl,
          signal: context.signal,
        });
        const expected = parseChecksum(readFileSync(checksumFile, "utf8"), asset);
        if (!expected) throw new Error(`No SHA-256 checksum found for ${asset}`);
        if (sha256File(archive) !== expected) {
          throw new Error(`Checksum mismatch for ${asset}`);
        }

        const extractDirectory = join(workDirectory, "extract");
        await extractZip(archive, extractDirectory, context, deps);
        const source = findFileNamed(extractDirectory, "gh");
        if (!source) {
          throw new Error(`${asset} did not contain the gh binary`);
        }
        const target = join(localBin(context), "gh");
        mkdirSync(dirname(target), { recursive: true });
        cpSync(source, target);
        chmodSync(target, 0o755);
        if (!isExecutable(target)) {
          throw new Error("GitHub CLI installation finished without an executable gh");
        }
      } finally {
        rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function npmPackageAdapter({ packageName, command, deps }) {
  return {
    lane: ["npm-prefix", "local-bin"],
    inspect(entry, context) {
      return {
        installed:
          isExecutable(join(npmBin(context), command)) ||
          isExecutable(join(localBin(context), command)) ||
          Boolean(findCommand(context, command, [join(localBin(context), command)])),
      };
    },
    async apply(entry, context) {
      await npmInstall([packageName], context, deps);
      const target = join(npmBin(context), command);
      if (!isExecutable(target)) {
        throw new Error(`${packageName} installation finished without creating ${command}`);
      }
      ensureShim(join(localBin(context), command), target, {
        log: context.log,
        keepOnConflict: true,
      });
    },
  };
}

function manualAdapter() {
  return {
    supported: false,
    blockReason: "manual-install",
    inspect() {
      return { installed: false };
    },
    async apply(entry) {
      throw new Error(
        `${entry.title ?? entry.id} does not have a verified automatic installer; install it manually`
      );
    },
  };
}

/**
 * Build the software adapters keyed by the opaque installer keys used in
 * setup/catalog.yaml. Zsh and Ghostty config adapters are injected separately
 * by their owning modules and override these built-ins by key.
 */
export function createSoftwareAdapters({
  runProcess = runProcessDefault,
  download = downloadFile,
  fetchImpl = globalThis.fetch,
  fetchJson,
} = {}) {
  const deps = {
    runProcess,
    download,
    fetchImpl,
    fetchJson: fetchJson ?? ((url, options) => defaultFetchJson(url, { fetchImpl, ...options })),
  };

  return {
    ...createFontAdapters(deps),
    homebrew: homebrewAdapter(deps),
    "fnm-node": fnmNodeAdapter(deps),
    bun: bunAdapter(deps),
    bat: directToolAdapter("bat", deps),
    fzf: directToolAdapter("fzf", deps),
    fd: directToolAdapter("fd", deps),
    atuin: directToolAdapter("atuin", deps),
    zoxide: directToolAdapter("zoxide", deps),
    ripgrep: directToolAdapter("ripgrep", deps),
    mole: moleAdapter(deps),
    shuttle: shuttleAdapter(deps),
    "github-cli": githubCliAdapter(deps),
    pnpm: pnpmAdapter(deps),
    commitizen: commitizenAdapter(deps),
    "git-cz-config": gitCzConfigAdapter(),
    "vscode-app": vscodeAppAdapter(deps),
    "vscode-code": vscodeCodeAdapter(),
    "alttab-app": alttabAppAdapter(deps),
    "alttab-preferences": alttabPreferencesAdapter(),
    "chrome-app": chromeAppAdapter(deps),
    "obsidian-app": obsidianAppAdapter(deps),
    "alfred-app": alfredAppAdapter(deps),
    "raycast-app": raycastAppAdapter(deps),
    "iina-app": iinaAppAdapter(deps),
    "keka-app": kekaAppAdapter(deps),
    "paper-app": paperAppAdapter(deps),
    "openchamber-desktop": openchamberAdapter(deps),
    "ghostty-app": ghosttyAppAdapter(deps),
    "opencode-tui": npmPackageAdapter({
      packageName: OPENCODE_PACKAGE,
      command: "opencode",
      deps,
    }),
    codex: npmPackageAdapter({ packageName: CODEX_PACKAGE, command: "codex", deps }),
    manual: manualAdapter(),
  };
}
