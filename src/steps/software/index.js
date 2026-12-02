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
import { createRequire } from "node:module";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { createFontAdapters, spaceMonoFontAdapter } from "./fonts.js";
import { SETUP_DIR } from "../../constants.js";
import { downloadFile, runProcess as runProcessDefault } from "./process.js";

const FNM_INSTALL_URL = "https://fnm.vercel.app/install";
const BUN_VERSION = "1.4.5";
const PNPM_VERSION = "11.21.0";
const COMMITIZEN_VERSION = "4.3.1";
const CONVENTIONAL_CHANGELOG_VERSION = "3.3.0";
const VSCODE_APP = "Visual Studio Code.app";
const GHOSTTY_APP = "Ghostty.app";
const ALTTAB_APP = "AltTab.app";
const ALTTAB_ZIP_URL =
  "https://github.com/lwouis/alt-tab-macos/releases/download/v11.10.2/AltTab-11.10.2.zip";
const PAPER_APP = "pap.er.app";
const PAPER_DMG_FILE = "pap.er_v5.6.5_71_f9947c843c7e65.dmg";
const PAPER_DMG_URL = `https://updates.paperapp.net/app/${PAPER_DMG_FILE}`;
const OPENCHAMBER_APP = "OpenChamber.app";
const OPENCHAMBER_DOWNLOAD_BASE = "https://downloads.openchamber.dev/desktop/stable/";
const CHROME_APP = "Google Chrome.app";
const CHROME_DMG_URL = "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg";
const OBSIDIAN_APP = "Obsidian.app";
const OBSIDIAN_RELEASE_URL =
  "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/desktop-releases.json";
const ALFRED_VERSION = "6.0.3";
const ALFRED_BUILD = "3225";
const ALFRED_DMG_URL = `https://cachefly.alfredapp.com/Alfred_${ALFRED_VERSION}_${ALFRED_BUILD}.dmg`;
const ALFRED_APP = "Alfred 6.app";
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
const SHUTTLE_APP = "Shuttle.app";
const GITHUB_CLI_VERSION = "2.106.0";
const OPENCODE_PACKAGE = "@opencode/cli";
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

function isExecutable(path, { nonEmpty = false } = {}) {
  try {
    const entry = statSync(path);
    return entry.isFile() && (entry.mode & 0o111) !== 0 && (!nonEmpty || entry.size > 0);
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

function findCommand(context, name, candidates = [], usable = isExecutable) {
  for (const candidate of candidates) {
    if (usable(candidate)) return candidate;
  }

  for (const directory of pathEntries(context)) {
    const candidate = join(directory, name);
    if (usable(candidate)) return candidate;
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

function npmEnvironment(context, prefix = npmPrefix(context)) {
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

async function npmInstall(packages, context, deps, prefix) {
  const environment = npmEnvironment(context, prefix);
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

function bundleCandidates(directory, name, matchesName) {
  if (!matchesName) return [join(directory, name)];
  try {
    const otherNames = readdirSync(directory).filter((entry) => entry !== name && matchesName(entry));
    return [name, ...otherNames].map((entry) => join(directory, entry));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [join(directory, name)];
  }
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

async function stageDmgApp({ dmg, destination, name, matchesName, context, deps }) {
  const mount = mkdtempSync(join(tmpdir(), "suitup-mount-"));
  try {
    await deps.runProcess(
      "/usr/bin/hdiutil",
      ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmg],
      { env: context.env, signal: context.signal, log: context.log }
    );

    const source = bundleCandidates(mount, name, matchesName)
      .find((path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory());
    if (!source) throw new Error(`The downloaded disk image does not contain ${name}.`);
    mkdirSync(destination);
    cpSync(source, join(destination, basename(source)), { recursive: true, verbatimSymlinks: true });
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
 * Stage the expected bundle from the vendor's disk image. The shared app
 * installer owns inspection, validation and publication.
 */
function dmgAppAdapter(deps, { name, matchesName, resolveDmg, resolveBlock }) {
  return managedApp(deps, {
    name,
    matchesName,
    resolveBlock,
    async prepare(context, workDirectory, destination) {
      const { url, filename } = await resolveDmg(context);
      const dmg = join(workDirectory, filename);
      await deps.download(url, dmg, { fetchImpl: deps.fetchImpl, signal: context.signal });
      await stageDmgApp({ dmg, destination, name, matchesName, context, deps });
    },
  });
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
  const installerUrl = "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh";
  const downloadTimeoutSeconds = 30;
  const manualRetry = "Install Homebrew manually from https://brew.sh in a normal terminal, then rerun suitup setup.";

  function inspectBrew(context) {
    const prefix = context.env.HOMEBREW_PREFIX ||
      (context.platform === "darwin"
        ? context.arch === "arm64" ? "/opt/homebrew" : "/usr/local"
        : "/home/linuxbrew/.linuxbrew");
    const prefixCommand = resolve(prefix, "bin", "brew");
    if (context.platform !== "darwin") {
      return { command: findCommand(context, "brew", [prefixCommand]) };
    }
    const candidates = new Set([
      prefixCommand,
      ...pathEntries(context).map((directory) => resolve(directory, "brew")),
    ]);
    let incomplete;
    let blockReason;
    for (const command of candidates) {
      try {
        const entry = lstatSync(command, { throwIfNoEntry: false });
        if (!entry) continue;
        const launcher = statSync(command, { throwIfNoEntry: false });
        const recognizedLauncher = launcher?.isFile() && launcher.size <= 65_536 &&
          readFileSync(command, "utf8").includes("Homebrew/brew.sh");
        if (recognizedLauncher && (launcher.mode & 0o111) !== 0) {
          accessSync(command, constants.R_OK | constants.X_OK);
          const library = join(dirname(dirname(realpathSync(command))), "Library", "Homebrew");
          // `brew --version` can rewrite Homebrew's Git version cache. Keep
          // Review read-only by checking the launcher and its core files.
          const core = ["brew.sh", "brew.rb"].map((file) => join(library, file));
          if (core.every((file) => {
            const stat = statSync(file, { throwIfNoEntry: false });
            if (!stat?.isFile() || !stat.size) return false;
            accessSync(file, constants.R_OK);
            return true;
          })) return { command };
        }
        const missingLegacyTarget = !launcher && entry.isSymbolicLink() &&
          resolve(dirname(command), readlinkSync(command)) === resolve(prefix, "Homebrew", "bin", "brew");
        if (command === prefixCommand && !recognizedLauncher && !missingLegacyTarget) {
          blockReason ??= `Unrecognized file at the Homebrew installation path: ${command}`;
        } else {
          incomplete ??= command;
        }
      } catch (error) {
        if (error.code === "ENOENT") incomplete ??= command;
        else if (command === prefixCommand || error.code !== "ENOTDIR") {
          blockReason ??= `Could not inspect the existing Homebrew at ${command}`;
        }
      }
    }
    return { incomplete, blockReason };
  }

  return {
    lane: "homebrew",
    binDirectory(context) {
      const { command } = inspectBrew(context);
      return command ? dirname(command) : null;
    },
    async installPackage(context, label, args) {
      const { command } = inspectBrew(context);
      if (!command) throw new Error(`Homebrew is unavailable. Repair Homebrew before installing ${label}.`);
      const env = {
        ...context.env,
        HOMEBREW_NO_INSTALL_UPGRADE: "1",
        HOMEBREW_NO_INSTALL_CLEANUP: "1",
      };
      delete env.HOMEBREW_CASK_OPTS;
      try {
        await deps.runProcess(command, ["install", ...args], { env, signal: context.signal, log: context.log });
      } catch (error) {
        if (context.signal?.aborted) throw error;
        throw new Error(`Homebrew could not install ${label}. Check the Homebrew output and retry.`, { cause: error });
      }
    },
    inspect(entry, context) {
      const { command, incomplete, blockReason } = inspectBrew(context);
      if (command) {
        return {
          installed: true,
          ...(context.platform === "darwin" && { preview: `Found Homebrew launcher and core files at ${command}` }),
        };
      }
      if (blockReason) return { blocked: true, blockReason };
      const prompt = "May ask for macOS administrator authorization after you apply. Homebrew then installs without its own confirmation.";
      const preview = incomplete ? `Incomplete Homebrew at ${incomplete}. ${prompt}` : prompt;
      return context.platform === "darwin" ? { installed: false, preview } : { installed: false };
    },
    async apply(entry, context) {
      function reuseExisting() {
        const { command, blockReason } = inspectBrew(context);
        if (command) return true;
        if (blockReason) throw new Error(blockReason);
        return false;
      }
      if (reuseExisting()) return { reused: true };
      const { suspendTerminal } = context;
      const env = {
        ...context.env,
        NONINTERACTIVE: "1",
        HOMEBREW_NO_ANALYTICS: "1",
        HOMEBREW_NO_ENV_HINTS: "1",
      };
      delete env.INTERACTIVE;
      if (context.platform === "darwin") {
        // The installer uses sudo -A for privileged commands when askpass is
        // set. Use cached credentials if available, but never prompt via askpass.
        env.SUDO_ASKPASS = "/usr/bin/false";
      }
      const installDirectory = mkdtempSync(join(tmpdir(), "suitup-homebrew-"));
      const script = join(installDirectory, "install.sh");
      try {
        const timeout = AbortSignal.timeout(downloadTimeoutSeconds * 1000);
        const downloadSignal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
        try {
          await deps.download(installerUrl, script, { fetchImpl: deps.fetchImpl, signal: downloadSignal });
        } catch (error) {
          if (downloadSignal.aborted && downloadSignal.reason === timeout.reason) {
            throw new Error(
              `Homebrew installer download timed out after ${downloadTimeoutSeconds} seconds (${installerUrl})`,
              { cause: error }
            );
          }
          throw error;
        }
        // A separate setup session could have installed it during the download.
        if (reuseExisting()) return { reused: true };
        if (suspendTerminal) {
          try {
            await suspendTerminal(() => deps.runProcess("/usr/bin/sudo", ["-v"], {
              env: context.env,
              signal: context.signal,
              foreground: true,
            }));
          } catch (error) {
            if (context.signal?.aborted || error?.signal === "SIGINT" || error?.exitCode === 130) throw error;
            throw new Error(`Homebrew authorization failed. ${manualRetry}`, { cause: error });
          }
          context.signal?.throwIfAborted();
          if (reuseExisting()) return { reused: true };
        }
        try {
          await deps.runProcess("/bin/bash", [script], { env, signal: context.signal, log: context.log });
        } catch (error) {
          if (context.signal?.aborted || error?.signal === "SIGINT" || error?.exitCode === 130) throw error;
          const failure = new Error(
            `Homebrew installation failed. ${manualRetry} The installer output may explain why it failed, including whether sudo authorization was reusable.`,
            { cause: error }
          );
          failure.exitCode = error?.exitCode;
          throw failure;
        }
      } finally {
        rmSync(installDirectory, { recursive: true, force: true });
      }

      if (!reuseExisting()) {
        throw new Error(`Homebrew installation finished without creating its launcher and core files. ${manualRetry}`);
      }
    },
  };
}

function brewFormulaAdapter(homebrew, name) {
  const usable = (path) => isExecutable(path, { nonEmpty: true });

  function installedCommand(context) {
    const onPath = findCommand(context, name, [], usable);
    if (onPath) return onPath;
    const directory = homebrew.binDirectory(context);
    if (directory) {
      const candidate = join(directory, name);
      if (usable(candidate)) return candidate;
    }
    return null;
  }

  return {
    lane: "homebrew",
    inspect(_entry, context) {
      const command = installedCommand(context);
      return command ? { installed: true, targets: [command] } : {
        installed: false,
        preview: `Installs ${name} into Homebrew's bin directory.`,
      };
    },
    async apply(_row, context) {
      if (installedCommand(context)) return;
      await homebrew.installPackage(context, name, ["--formula", `homebrew/core/${name}`]);
      if (!installedCommand(context)) {
        throw new Error(`Homebrew finished without providing an executable ${name}. Check the Homebrew output and retry.`);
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

  function isCommitizen(cz, gitCz) {
    if (!cz || !gitCz || !isExecutable(cz, { nonEmpty: true }) || !sameRealPath(cz, gitCz)) return false;
    try {
      // Commitizen publishes both aliases for the same npm bin. Other packages
      // (including the standalone git-cz) can publish the same command names.
      const command = realpathSync(cz);
      const root = dirname(dirname(command));
      const manifest = join(root, "package.json");
      const { name, bin } = JSON.parse(readFileSync(manifest, "utf8"));
      if (
        name !== "commitizen" ||
        !sameRealPath(command, resolve(root, bin.cz)) ||
        !sameRealPath(command, resolve(root, bin["git-cz"]))
      ) return false;
      createRequire(manifest).resolve("cz-conventional-changelog");
      return true;
    } catch {
      return false;
    }
  }

  function inspect(entry, context) {
    const bin = npmBin(context);
    const commands = ["cz", "git-cz"];
    const [cz, gitCz] = commands.map((name) => findCommand(context, name) ?? join(bin, name));
    if (isCommitizen(cz, gitCz)) return { installed: true };

    const ownedEntry = join(npmPrefix(context), "lib", "node_modules", "commitizen", "bin", "git-cz");
    for (const name of commands) {
      const target = join(bin, name);
      if (pathExists(target) && !sameRealPath(target, ownedEntry)) {
        return {
          installed: false,
          blocked: true,
          blockReason: `Commitizen needs ${target}, which is occupied. Move the existing entry yourself or deselect Commitizen.`,
        };
      }
      // Only earlier directories can still win once npm creates the target.
      // If the managed bin is absent from PATH, every PATH match takes priority.
      for (const directory of pathEntries(context)) {
        if (resolve(directory) === resolve(bin) || sameRealPath(directory, bin)) break;
        const command = join(directory, name);
        if (isExecutable(command) && !sameRealPath(command, ownedEntry)) {
          return {
            installed: false,
            blocked: true,
            blockReason: `${command} would shadow Commitizen. Put ${bin} first in PATH and rerun setup, or deselect Commitizen.`,
          };
        }
      }
    }
    return { installed: false };
  }

  return {
    lane: ["npm-prefix", "local-bin"],
    inspect,
    async apply(entry, context) {
      const before = inspect(entry, context);
      if (before.installed) return;
      if (before.blocked) throw new Error(before.blockReason);
      await npmInstall(packages, context, deps);
      const after = inspect(entry, context);
      if (after.blocked) throw new Error(after.blockReason);
      if (!after.installed) {
        throw new Error("Commitizen installation did not provide both commands and the conventional changelog adapter");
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
      if (!existsSync(source)) {
        throw new Error(`Missing shipped Commitizen configuration: ${source}`);
      }
      try {
        copyFileSync(source, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        context.log("stdout", "Kept the existing ~/.czrc; Commitizen settings were not overwritten.\n");
      }
    },
  };
}

function zipAppAdapter(deps, name, urlFor) {
  return managedApp(deps, {
    name,
    async prepare(context, workDirectory, destination) {
      const archive = join(workDirectory, "app.zip");
      await deps.download(urlFor(context), archive, { fetchImpl: deps.fetchImpl, signal: context.signal });
      await extractZip(archive, destination, context, deps);
    },
  });
}

function managedApp(deps, {
  name, prepare, installAtTarget, resolveBlock, matchesName, roots = applicationsDirs, executableName, bundleId, lanes,
}) {
  const label = name.slice(0, -".app".length);

  async function plistValue(path, key, context) {
    try {
      const { stdout } = await deps.runProcess(
        "/usr/bin/plutil",
        ["-extract", key, "xml1", "-o", "-", path],
        { env: context.env, signal: context.signal }
      );
      // XML output also works on macOS 11, before plutil supported raw output.
      const value = stdout.match(/<plist\b[^>]*>\s*<string>([^<]*)<\/string>\s*<\/plist>/)?.[1];
      const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };
      return value?.replace(/&(amp|lt|gt);/g, (entity) => entities[entity]) ?? "";
    } catch (error) {
      if (error.exitCode === 1 && !error.signal) return "";
      throw error;
    }
  }

  async function bundleInfo(app, context, staged = false) {
    const contents = join(app, "Contents");
    const plist = join(contents, "Info.plist");
    try {
      if (!statSync(plist, { throwIfNoEntry: false })?.isFile()) return {};
      accessSync(plist, constants.R_OK);
      const id = await plistValue(plist, "CFBundleIdentifier", context);
      if (!id || /\s/.test(id)) return {};
      if (bundleId && id !== bundleId) return { unreadable: true };
      const binary = await plistValue(plist, "CFBundleExecutable", context);
      if (!binary || basename(binary) !== binary || (executableName && binary !== executableName)) {
        return { id };
      }
      const executable = join(contents, "MacOS", binary);
      const stat = statSync(executable, { throwIfNoEntry: false });
      if (!stat?.isFile() || !stat.size || !(stat.mode & 0o111)) return { id };
      if (staged) {
        const root = `${realpathSync(app)}/`;
        if (!realpathSync(executable).startsWith(root) || !realpathSync(plist).startsWith(root)) return { id };
      }
      return { id, executable };
    } catch {
      return { unreadable: true };
    }
  }

  function occupiedMessage(target, reason = "the existing entry is not a recognized bundle") {
    return `Cannot safely replace ${label} at ${target}: ${reason}. Move the existing entry aside or repair it, then rerun setup.`;
  }

  function sameEntry(left, right) {
    return Boolean(left && right && left.dev === right.dev && left.ino === right.ino
      && left.ctimeMs === right.ctimeMs);
  }

  function inSharedApplications(path) {
    const shared = "/Applications";
    const resolved = resolve(path);
    if (resolved === shared || resolved.startsWith(`${shared}/`)) return true;
    try {
      const physical = realpathSync(resolved);
      return physical === shared || physical.startsWith(`${shared}/`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname(resolved);
      return parent !== resolved && inSharedApplications(parent);
    }
  }

  async function inspectLocation(context) {
    const [userRoot, ...sharedRoots] = roots(context);
    const target = join(userRoot, name);
    const entry = lstatSync(target, { throwIfNoEntry: false });
    const info = entry ? await bundleInfo(target, context) : {};
    if (info.executable) return { installed: target, executable: info.executable };
    for (const root of [userRoot, ...sharedRoots]) {
      for (const app of bundleCandidates(root, name, matchesName)) {
        if (app === target) continue;
        const { executable } = await bundleInfo(app, context);
        if (executable) return { installed: app, executable };
      }
    }
    if (inSharedApplications(userRoot)) {
      return { target, blocked: `${label} cannot be installed into shared /Applications. Use a user Applications directory.` };
    }
    if (!entry) return { target };
    if (!info.unreadable && entry.isDirectory()) {
      const contents = lstatSync(join(target, "Contents"), { throwIfNoEntry: false });
      const entries = readdirSync(target);
      if (entries.length === 0 ||
          (info.id && contents?.isDirectory() && entries.every((item) => item === "Contents" || item === ".DS_Store"))) {
        const condition = info.id ? " after checking its bundle ID" : "";
        return {
          target,
          incomplete: entry,
          id: info.id,
          preview: `Reinstall incomplete ${label} at ${target}${condition}`,
        };
      }
    }
    return { target, blocked: occupiedMessage(target) };
  }

  async function inspection(context) {
    const location = await inspectLocation(context);
    if (location.installed || location.blocked) return location;
    const blocked = await resolveBlock?.(context);
    return blocked ? { ...location, blocked } : location;
  }

  return {
    lane: "applications",
    lanes,
    inspectLocation: inspection,
    async inspect(_entry, context) {
      const { installed, blocked, preview } = await inspection(context);
      if (installed) return { installed: true, targets: [installed] };
      if (blocked) return { installed: false, blocked: true, blockReason: blocked };
      if (preview) return { installed: false, preview };
      return { installed: false };
    },
    async apply(_entry, context) {
      if (context.platform !== "darwin") {
        throw new Error(`The ${label} installer is scoped to macOS`);
      }
      const initial = await inspection(context);
      if (initial.installed) return initial;
      if (initial.blocked) throw new Error(initial.blocked);

      const target = initial.target;
      const root = dirname(target);
      mkdirSync(root, { recursive: true });
      const workDirectory = mkdtempSync(join(root, ".suitup-app-"));
      const backup = join(workDirectory, `previous-${name}`);
      let keepBackup = false;
      try {
        let staged;
        let candidate;
        if (prepare) {
          const extracted = join(workDirectory, "extracted");
          await prepare(context, workDirectory, extracted);
          staged = bundleCandidates(extracted, name, matchesName)
            .find((app) => lstatSync(app, { throwIfNoEntry: false })?.isDirectory());
          candidate = staged && await bundleInfo(staged, context, true);
          if (!candidate?.executable) {
            throw new Error(`The downloaded package contains a missing or incomplete ${name} bundle.`);
          }
        }

        const current = await inspectLocation(context);
        if (current.installed) return current;
        if (current.blocked) throw new Error(current.blocked);
        context.signal?.throwIfAborted();
        const existing = lstatSync(target, { throwIfNoEntry: false });
        const replace = sameEntry(initial.incomplete, current.incomplete) && sameEntry(current.incomplete, existing);
        if (existing && !replace) throw new Error(occupiedMessage(target));
        if (replace && current.id && current.id !== (candidate?.id ?? bundleId)) {
          throw new Error(occupiedMessage(target, "its bundle identifier does not match the downloaded app"));
        }
        if (replace) renameSync(target, backup);
        try {
          if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(occupiedMessage(target));
          if (installAtTarget) {
            await installAtTarget(context, root);
            const installed = lstatSync(target, { throwIfNoEntry: false })?.isDirectory()
              && await bundleInfo(target, context, true);
            if (!installed?.executable) {
              throw new Error(`Homebrew did not create a valid ${name} at ${target}. Check the cask and retry.`);
            }
            return { installed: target, executable: installed.executable };
          }
          renameSync(staged, target);
        } catch (error) {
          if (!replace) {
            if (installAtTarget) throw error;
            const { executable } = await bundleInfo(target, context);
            if (executable) return { installed: target, executable };
            throw error;
          }
          try {
            if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(occupiedMessage(target));
            renameSync(backup, target);
          } catch {
            keepBackup = true;
            throw new Error(
              `Could not reinstall ${label} at ${target}. The original was preserved at ${backup}. ` +
              "Move it back when the destination is clear.",
              { cause: error }
            );
          }
          throw new Error(
            `Could not reinstall ${label} at ${target}. The original was restored. ${error.message}`,
            { cause: error }
          );
        }
        return { installed: target, executable: join(target, "Contents", "MacOS", basename(candidate.executable)) };
      } finally {
        if (!keepBackup) rmSync(workDirectory, { recursive: true, force: true });
      }
    },
  };
}

function brewAppAdapter(deps, homebrew, cask, { executableName, bundleId }) {
  return managedApp(deps, {
    name: `${executableName}.app`,
    executableName,
    bundleId,
    lanes: ["homebrew"],
    async installAtTarget(context, appdir) {
      accessSync(appdir, constants.W_OK | constants.X_OK);
      await homebrew.installPackage(context, executableName, ["--cask", `--appdir=${appdir}`, `homebrew/cask/${cask}`]);
    },
  });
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

function vscodeCodeAdapter(desktop) {
  return {
    lane: "local-bin",
    async inspect(entry, context) {
      const { installed: app } = await desktop.inspectLocation(context);
      if (!app) return { configured: false };
      const binary = appBinary(app);
      const link = join(localBin(context), "code");
      if (!isSymlinkTo(link, binary)) return { configured: false };

      const existing = findCommand(context, "code");
      return { configured: !existing || sameRealPath(existing, binary) };
    },
    async apply(entry, context) {
      const { installed: app } = await desktop.inspectLocation(context);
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
  return dmgAppAdapter(deps, {
    name: OPENCHAMBER_APP,
    async resolveDmg(context) {
      const architecture = macArch(context);
      const manifestUrl = `${OPENCHAMBER_DOWNLOAD_BASE}latest-mac.yml`;
      const response = await deps.fetchImpl(manifestUrl, {
        signal: context.signal,
        headers: { "user-agent": "suitup" },
      });
      if (!response.ok) {
        throw new Error(`Could not read the OpenChamber stable macOS manifest (HTTP ${response.status}): ${manifestUrl}`);
      }
      const manifest = parseYaml(await response.text(), { maxAliasCount: 0 });
      const version = manifest?.version;
      if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
        throw new Error(`The OpenChamber stable macOS manifest has no valid version: ${manifestUrl}`);
      }
      const filename = `OpenChamber-${version}-mac-${architecture}.dmg`;
      if (!Array.isArray(manifest.files) || !manifest.files.some((file) => file?.url === filename)) {
        throw new Error(`OpenChamber ${version} has no macOS ${architecture} disk image in its stable manifest`);
      }
      return { url: `${OPENCHAMBER_DOWNLOAD_BASE}${filename}`, filename };
    },
  });
}

function ghosttyAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: GHOSTTY_APP,
    async resolveBlock(context) {
      const major = await macosMajorVersion(context, deps);
      return major !== null && major < 13 ? "Ghostty requires macOS 13 or later" : null;
    },
    async resolveDmg(context) {
      const appcastUrl = "https://release.files.ghostty.org/appcast.xml";
      const response = await deps.fetchImpl(appcastUrl, {
        signal: context.signal,
        headers: { "user-agent": "suitup" },
      });
      if (!response.ok) {
        throw new Error(`Could not read the Ghostty stable appcast (HTTP ${response.status}): ${appcastUrl}`);
      }
      const appcast = await response.text();
      // The feed includes old releases. Accept only stable DMG enclosures from Ghostty.
      const releases = [...appcast.matchAll(
        /<enclosure\b[^>]*\surl=["'](https:\/\/release\.files\.ghostty\.org\/\d+\.\d+\.\d+\/Ghostty\.dmg)["']/g
      )].map((match) => match[1]);
      releases.sort((left, right) => right.localeCompare(left, "en", { numeric: true }));
      const [url] = releases;
      if (!url) throw new Error(`No stable Ghostty DMG found in the official appcast: ${appcastUrl}`);
      return { url, filename: "Ghostty.dmg" };
    },
  });
}

function chromeAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: CHROME_APP,
    resolveDmg: () => ({ url: CHROME_DMG_URL, filename: "GoogleChrome.dmg" }),
  });
}

function obsidianAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: OBSIDIAN_APP,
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
    name: ALFRED_APP,
    matchesName: (name) => /^Alfred(?: \d+)?\.app$/.test(name),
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
    name: RAYCAST_APP,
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
    name: IINA_APP,
    resolveBlock,
    resolveDmg: () => ({ url: IINA_DMG_URL, filename: "IINA.dmg" }),
  });
}

function kekaAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: KEKA_APP,
    resolveDmg: () => ({ url: KEKA_DMG_URL, filename: "Keka.dmg" }),
  });
}

function snipasteAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: "Snipaste.app",
    resolveDmg: () => ({ url: "https://dl.snipaste.com/mac", filename: "Snipaste.dmg" }),
  });
}

function bitwardenAppAdapter(deps) {
  return dmgAppAdapter(deps, {
    name: "Bitwarden.app",
    resolveDmg: () => ({
      url: "https://vault.bitwarden.com/download/?app=desktop&platform=macos&variant=dmg",
      filename: "Bitwarden.dmg",
    }),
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
    name: PAPER_APP,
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

function shuttleRoots(context) {
  const directory =
    context.env.SHUTTLE_APP_DIR || join(context.home, "Applications", "Loomhand");
  const shared = context.env.SHUTTLE_APP_DIR ? [] : applicationsDirs(context).slice(1);
  return [directory, ...shared.flatMap((root) => [join(root, "Loomhand"), root])];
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
  const desktop = managedApp(deps, {
    name: SHUTTLE_APP,
    roots: shuttleRoots,
    executableName: "shuttle",
    async resolveBlock(context) {
      const version = await macosVersionParts(context, deps);
      if (version && (version.major < 13 || (version.major === 13 && version.minor < 5))) {
        return "Shuttle requires macOS 13.5 or later";
      }
      return null;
    },
    async prepare(context, workDirectory, destination) {
      const { asset, base } = shuttleArchiveUrl(context);
      const archive = join(workDirectory, asset);
      const checksums = join(workDirectory, "SHA256SUMS");
      for (const [file, path] of [[asset, archive], ["SHA256SUMS", checksums]]) {
        await deps.download(`${base}/${file}`, path, { fetchImpl: deps.fetchImpl, signal: context.signal });
      }
      const expected = parseChecksum(readFileSync(checksums, "utf8"), asset);
      if (!expected) throw new Error(`No SHA-256 checksum found for ${asset}`);
      if (sha256File(archive) !== expected) {
        throw new Error(`Checksum mismatch for ${asset}`);
      }
      await extractTarGz(archive, destination, context, deps);
    },
  });

  function launcher(context, executable) {
    const bin = shuttleBinPath(context);
    if (!pathExists(bin)) return { bin };
    if (executable && isSymlinkTo(bin, executable) && isExecutable(bin)) return { bin, ready: true };
    const owned = shuttleRoots(context).some((root) =>
      isSymlinkTo(bin, join(root, SHUTTLE_APP, "Contents", "MacOS", "shuttle"))
    );
    return owned ? { bin, replace: true } : { bin, blocked: `A different shuttle command exists at ${bin}; left unchanged.` };
  }

  return {
    lane: "applications",
    async inspect(_entry, context) {
      const { installed, target, executable, blocked, preview } = await desktop.inspectLocation(context);
      const link = launcher(context, executable);
      if (blocked || link.blocked) return { installed: false, blocked: true, blockReason: blocked || link.blocked };
      if (link.ready) return { installed: true, targets: [installed, link.bin] };
      const targets = [installed || target, link.bin];
      if (installed) return { installed: false, targets, preview: `Repair Shuttle command link at ${link.bin}` };
      if (preview) return { installed: false, targets, preview };
      return { installed: false, targets };
    },
    async apply(entry, context) {
      if (context.platform !== "darwin") throw new Error("The Shuttle installer is scoped to macOS");
      const initial = launcher(context);
      if (initial.blocked) throw new Error(initial.blocked);
      const { executable } = await desktop.apply(entry, context);
      const link = launcher(context, executable);
      if (link.blocked) throw new Error(link.blocked);
      if (link.ready) return;

      if (!isExecutable(executable)) throw new Error(`Shuttle's executable is missing at ${executable}`);
      if (link.replace) rmSync(link.bin);
      ensureShim(link.bin, executable);
      if (!launcher(context, executable).ready) {
        throw new Error(`Shuttle's command link does not point to its executable: ${link.bin}`);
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

function openCodeAdapter(deps) {
  function openCodePrefix(context) {
    return join(npmPrefix(context), "share", "suitup-opencode");
  }

  function isLegacyLink(context, launcher) {
    const root = join(npmPrefix(context), "lib", "node_modules", "opencode-ai");
    try {
      const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.opencode;
      if (manifest.name !== "opencode-ai" || typeof bin !== "string") return false;
      const executable = resolve(root, bin);
      return executable.startsWith(`${root}/`) && isSymlinkTo(launcher, executable);
    } catch {
      return false;
    }
  }

  async function isSupportedVersion(executable, context) {
    if (!isExecutable(executable)) return false;
    const timeout = AbortSignal.timeout(3000);
    const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
    try {
      const { code, stdout } = await deps.runProcess(executable, ["--version"], {
        env: { ...context.env, PATH: withPath(context, [fnmDefaultBin(context)]) },
        signal,
      });
      const version = stdout.trim().match(/^(?:opencode )?v?(\d+)\.\d+\.\d+(?:[-+][\w.+-]+)?$/);
      return code === 0 && version !== null && Number(version[1]) >= 2;
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return false;
    }
  }

  async function inspect(_entry, context) {
    const bin = npmBin(context);
    const launcher = join(bin, "opencode");
    const active = findCommand(context, "opencode") ?? launcher;
    if (await isSupportedVersion(active, context)) return { installed: true };

    const legacyLink = isLegacyLink(context, launcher);
    if (pathExists(launcher) && !legacyLink && !isSymlinkTo(launcher, join(openCodePrefix(context), "bin", "opencode"))) {
      return {
        installed: false,
        blocked: true,
        blockReason: `${launcher} is occupied by an unrecognized OpenCode launcher. Move it yourself before installing OpenCode.`,
      };
    }
    for (const directory of pathEntries(context)) {
      if (resolve(directory) === resolve(bin) || sameRealPath(directory, bin)) break;
      const command = join(directory, "opencode");
      if (isExecutable(command)) {
        return {
          installed: false,
          blocked: true,
          blockReason: `${command} would shadow the new OpenCode installation. Put ${bin} first in PATH or update the existing installation yourself.`,
        };
      }
    }
    return legacyLink
      ? { installed: false, preview: `Upgrade the OpenCode launcher at ${launcher}` }
      : { installed: false };
  }

  return {
    lane: ["npm-prefix", "local-bin"],
    inspect,
    async apply(entry, context) {
      const before = await inspect(entry, context);
      if (before.installed) return;
      if (before.blocked) throw new Error(before.blockReason);

      // A separate npm prefix avoids the V1 package's opencode link collision.
      const prefix = openCodePrefix(context);
      await npmInstall([OPENCODE_PACKAGE], context, deps, prefix);
      const executable = join(prefix, "bin", "opencode");
      if (!(await isSupportedVersion(executable, context))) {
        throw new Error(`${OPENCODE_PACKAGE} did not provide a working OpenCode executable`);
      }

      const bin = npmBin(context);
      const launcher = join(bin, "opencode");
      if (!isLegacyLink(context, launcher)) {
        ensureShim(launcher, executable);
        return;
      }
      const staging = mkdtempSync(join(bin, ".suitup-opencode-"));
      try {
        const link = join(staging, "opencode");
        symlinkSync(executable, link);
        renameSync(link, launcher);
      } finally {
        rmSync(staging, { recursive: true, force: true });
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
  const vscode = zipAppAdapter(deps, VSCODE_APP, (context) => {
    const architecture = context.arch === "arm64" ? "darwin-arm64" : "darwin";
    return `https://update.code.visualstudio.com/latest/${architecture}/stable`;
  });
  const homebrew = homebrewAdapter(deps);

  return {
    ...createFontAdapters(deps),
    "font-space-mono": spaceMonoFontAdapter(homebrew),
    homebrew,
    "fnm-node": fnmNodeAdapter(deps),
    bun: bunAdapter(deps),
    bat: directToolAdapter("bat", deps),
    eza: brewFormulaAdapter(homebrew, "eza"),
    htop: brewFormulaAdapter(homebrew, "htop"),
    tree: brewFormulaAdapter(homebrew, "tree"),
    jq: brewFormulaAdapter(homebrew, "jq"),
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
    "vscode-app": vscode,
    "vscode-code": vscodeCodeAdapter(vscode),
    "alttab-app": zipAppAdapter(deps, ALTTAB_APP, () => ALTTAB_ZIP_URL),
    "itsycal-app": brewAppAdapter(deps, homebrew, "itsycal", {
      executableName: "Itsycal",
      bundleId: "com.mowglii.ItsycalApp",
    }),
    "postman-app": brewAppAdapter(deps, homebrew, "postman", {
      executableName: "Postman",
      bundleId: "com.postmanlabs.mac",
    }),
    "alttab-preferences": alttabPreferencesAdapter(),
    "chrome-app": chromeAppAdapter(deps),
    "obsidian-app": obsidianAppAdapter(deps),
    "alfred-app": alfredAppAdapter(deps),
    "raycast-app": raycastAppAdapter(deps),
    "iina-app": iinaAppAdapter(deps),
    "keka-app": kekaAppAdapter(deps),
    "snipaste-app": snipasteAppAdapter(deps),
    "bitwarden-app": bitwardenAppAdapter(deps),
    "paper-app": paperAppAdapter(deps),
    "openchamber-desktop": openchamberAdapter(deps),
    "ghostty-app": ghosttyAppAdapter(deps),
    "opencode-tui": openCodeAdapter(deps),
    codex: npmPackageAdapter({ packageName: CODEX_PACKAGE, command: "codex", deps }),
    manual: manualAdapter(),
  };
}
