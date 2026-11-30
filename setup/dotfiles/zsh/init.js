import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { ZSH_DOTFILES_DIR } from "../../../src/constants.js";
import { isSuitupManagedConfig, mergeLineAdditions } from "../../../src/utils/config-diff.js";
import { DISPATCHER, dispatcherContent, dispatcherState, inspectStartup, restoreStartup, startupReview, writeDispatcher, writeStartup } from "./startup.js";

const SOURCE_ROOT = ZSH_DOTFILES_DIR;
const ZINIT_URL = "https://github.com/zdharma-continuum/zinit.git";
const P10K_PLUGIN = "romkatv---powerlevel10k";
// Exact shipped v3 files from before Powerlevel10k moved to the prompt stage.
const LEGACY_P10K_PROMPT = "c6f06420c96001aec79d5d1f437290e312475986d58fc7ebc847293beadc1f7a";
const V2_P10K_PROMPT = "e28023be28a54d96d42051fc373a8a899f0958c252802a19b238755de9c921c7";
const LEGACY_ZINIT_PLUGINS = "950a43818a77a942ca8774e57337a30a68d66817b486830acf1a22b0be80d83b";

const DEFAULT_ZSH_CONFIG_FILES = [
  ["zshrc.template", ".zshrc"],
  ["zprofile.template", ".zprofile"],
  ["zshenv.template", ".zshenv"],
  ["core/perf.zsh", ".config/zsh/core/perf.zsh"],
  ["core/env.zsh", ".config/zsh/core/env.zsh"],
  ["core/paths.zsh", ".config/zsh/core/paths.zsh"],
  ["core/options.zsh", ".config/zsh/core/options.zsh"],
  ["shared/tools.zsh", ".config/zsh/shared/tools.zsh"],
  ["shared/tools/_loader.zsh", ".config/zsh/shared/tools/_loader.zsh"],
  ["shared/tools/fzf.zsh", ".config/zsh/shared/tools/fzf.zsh"],
  ["shared/tools/runtime.zsh", ".config/zsh/shared/tools/runtime.zsh"],
  ["shared/tools/atuin.zsh", ".config/zsh/shared/tools/atuin.zsh"],
  ["shared/tools/bun.zsh", ".config/zsh/shared/tools/bun.zsh"],
  ["shared/completion.zsh", ".config/zsh/shared/completion.zsh"],
  ["shared/highlighting.zsh", ".config/zsh/shared/highlighting.zsh"],
  ["shared/prompt.zsh", ".config/zsh/shared/prompt.zsh"],
  ["shared/plugin-manager.zsh", ".config/zsh/shared/plugin-manager.zsh"],
  ["local/machine.zsh", ".config/zsh/local/machine.zsh"],
  ["local/aliases.zsh", ".config/zsh/local/aliases.zsh"],
];

/** Files whose installed path is known to belong to Suitup. Personal local files stay out. */
const MANAGED_FILES = [
  ...DEFAULT_ZSH_CONFIG_FILES.filter(([, target]) => !target.includes("/local/")),
  ["zshrc.template", DISPATCHER],
  ["shared/plugins.zsh", ".config/zsh/shared/plugins.zsh"],
  ["shared/aliases.zsh", ".config/zsh/shared/aliases.zsh"],
  ["shared/plugins-standalone.zsh", ".config/zsh/shared/plugins-standalone.zsh"],
  ["shared/syntax-highlighting.zsh", ".config/zsh/shared/syntax-highlighting.zsh"],
];

function contextEnv(context) {
  return context?.env ?? process.env;
}

function contextHome(context) {
  const home = context?.home ?? contextEnv(context).HOME;
  if (!home) {
    throw new TypeError("Zsh adapter context requires home");
  }
  return home;
}

function expandTarget(target, home) {
  if (target === "~") return home;
  if (target.startsWith("~/")) return join(home, target.slice(2));
  return isAbsolute(target) ? target : join(home, target);
}

function configDir(context) {
  return join(contextHome(context), ".config", "zsh");
}

function dataDir(context) {
  return contextEnv(context).XDG_DATA_HOME || join(contextHome(context), ".local", "share");
}

function readIfExists(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
}

function emit(log, stream, text) {
  if (typeof log === "function" && text) {
    log(stream, text);
  }
}

function applyLog(context) {
  return typeof context?.log === "function" ? context.log : () => {};
}

function writeFileWithDirs(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function shippedSource(relativePath) {
  return join(SOURCE_ROOT, relativePath);
}

function defaultZshConfigResources(context) {
  const home = contextHome(context);
  return DEFAULT_ZSH_CONFIG_FILES.map(([source, target]) => ({
    source: shippedSource(source),
    target: join(home, target),
  }));
}

/** Startup files that are part of the zsh-config ownership even when catalog metadata lags. */
function extraZshConfigResources(context) {
  const home = contextHome(context);
  return [
    { source: shippedSource("zprofile.template"), target: join(home, ".zprofile") },
    {
      source: shippedSource("shared/plugin-manager.zsh"),
      target: join(configDir(context), "shared", "plugin-manager.zsh"),
    },
  ];
}

function zshConfigResources(entry, context) {
  const declared =
    Array.isArray(entry?.resources) && entry.resources.length > 0
      ? entry.resources.map((resource) => ({
          source: resource.source,
          target: expandTarget(resource.target, contextHome(context)),
        }))
      : defaultZshConfigResources(context);
  const resources = new Map();
  const home = contextHome(context);
  const ancillaryStartup = [join(home, ".zprofile"), join(home, ".zshenv")];

  for (const resource of [...declared, ...extraZshConfigResources(context)]) {
    if (resource.source && resource.target && !resources.has(resource.target)) {
      if (ancillaryStartup.includes(resource.target) && !context.removedTargets?.includes(resource.target)) {
        const info = lstatSync(resource.target, { throwIfNoEntry: false });
        if (info && (!info.isFile() || info.nlink !== 1 || !isSuitupManagedConfig(readIfExists(resource.target)))) continue;
      }
      resources.set(resource.target, resource);
    }
  }

  return [...resources.values()];
}

function namedResource(entry, context, { targetSuffix, source, defaultTarget }) {
  const home = contextHome(context);
  const declared = (Array.isArray(entry?.resources) ? entry.resources : []).find((resource) =>
    String(resource.target).endsWith(targetSuffix)
  );

  if (declared) {
    return { source: declared.source, target: expandTarget(declared.target, home) };
  }

  return { source: shippedSource(source), target: join(home, defaultTarget) };
}

function targetMode(target) {
  const normalized = target.replace(/\\/g, "/");

  if (
    normalized.endsWith("/.config/zsh/local/machine.zsh") ||
    normalized.endsWith("/.config/zsh/local/aliases.zsh") ||
    normalized.endsWith("/.config/zsh/shared/prompt.zsh") ||
    normalized.endsWith("/.config/zsh/shared/plugin-manager.zsh")
  ) {
    return "create";
  }

  return "merge";
}

function applyManagedFile({ source, target, mode, label, log }) {
  if (!existsSync(source)) {
    emit(log, "stderr", `Skipped ${label}: shipped source is missing (${source})`);
    return { changed: false, reason: "missing-source" };
  }

  const shipped = readIfExists(source);

  if (!existsSync(target)) {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", `${label} written`);
    return { changed: true, reason: "created" };
  }

  const existing = readIfExists(target);

  if (existing === shipped) {
    emit(log, "stdout", `${label} is already up to date`);
    return { changed: false, reason: "unchanged" };
  }

  if (mode === "create") {
    emit(log, "stdout", `${label} left unchanged (user-owned file exists)`);
    return { changed: false, reason: "preserved" };
  }

  if (!isSuitupManagedConfig(existing)) {
    emit(
      log,
      "stderr",
      `${label} exists without a Suitup marker; left unchanged. Back it up and rerun setup, ` +
        "or merge the Suitup file manually to adopt it."
    );
    return { changed: false, reason: "unmanaged" };
  }

  if (mode === "replace") {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", `${label} updated`);
    return { changed: true, reason: "updated" };
  }

  const merged = mergeLineAdditions(existing, shipped);
  if (merged === existing) {
    emit(log, "stdout", `${label} has no safe line additions`);
    return { changed: false, reason: "no-safe-additions" };
  }

  writeFileWithDirs(target, merged);
  emit(log, "stdout", `${label} updated`);
  return { changed: true, reason: "updated" };
}

function shippedText(relativePath) {
  return readIfExists(shippedSource(relativePath));
}

function parseExports(text) {
  const values = [];
  for (const line of String(text).split("\n")) {
    const match = /^\s*export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) values.push({ key: match[1], value: match[2].trim() });
  }
  return values;
}

function parseSetopts(text) {
  const values = [];
  for (const line of String(text).split("\n")) {
    const match = /^\s*(setopt|unsetopt)\s+([A-Z_]+)\s*$/.exec(line);
    if (match) values.push({ verb: match[1], option: match[2] });
  }
  return values;
}

function parseAliases(text) {
  const values = [];
  for (const line of String(text).split("\n")) {
    const match = /^\s*alias\s+([A-Za-z0-9_-]+)=(.*)$/.exec(line);
    if (match) values.push({ name: match[1], value: match[2].trim() });
  }
  return values;
}

function zshConfigSummary() {
  const env = [
    ...parseExports(shippedText("core/env.zsh")),
    ...parseExports(shippedText("core/options.zsh")),
  ];
  const pathExports = parseExports(shippedText("core/paths.zsh"));
  const setopts = parseSetopts(shippedText("core/options.zsh"));
  const history = env.filter(
    (entry) => entry.key.startsWith("HIST") || entry.key === "SAVEHIST"
  );
  const environment = env.filter(
    (entry) => !entry.key.startsWith("HIST") && entry.key !== "SAVEHIST"
  );
  const historyOptions = setopts.filter((entry) => entry.option.startsWith("HIST"));
  const options = setopts.filter((entry) => !entry.option.startsWith("HIST"));

  const envKeys = environment.slice(0, 2).map((entry) => entry.key);
  const envValues = environment
    .slice(0, 2)
    .map((entry) => `${entry.key}=${entry.value}`);
  const historyValues = history
    .filter((entry) => entry.key === "HISTSIZE" || entry.key === "SAVEHIST")
    .map((entry) => `${entry.key}=${entry.value}`);
  const optionPreview = options.slice(0, 2).map((entry) => entry.option);
  const pathNames = [...new Set(pathExports.map((entry) => entry.key))].slice(0, 3);
  const summary = [
    envKeys.length > 0 ? `env: ${envKeys.join(", ")}` : null,
    historyValues.length > 0 ? `history: ${historyValues[0]}` : null,
    optionPreview.length > 0 ? `options: ${optionPreview.join(" \u00b7 ")}` : null,
    pathNames.length > 0 ? `PATH: ${pathNames.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" \u00b7 ");

  const focus = [
    ...(envValues.length > 0 ? [`environment: ${envValues.join(" \u00b7 ")}`] : []),
    ...(historyValues.length > 0 ? [`history: ${historyValues.join(" \u00b7 ")}`] : []),
    ...(optionPreview.length > 0 ? [`options: ${optionPreview.join(" \u00b7 ")}`] : []),
    ...(pathNames.length > 0 ? [`PATH: ${pathNames.join(", ")}`] : []),
  ];
  const details = [];
  if (environment.length > 0) {
    details.push({
      title: "Environment",
      lines: environment.map((entry) => `${entry.key} = ${entry.value}`),
    });
  }
  if (history.length > 0) {
    details.push({
      title: "History",
      lines: history.map((entry) => `${entry.key} = ${entry.value}`),
    });
  }
  if (historyOptions.length > 0) {
    details.push({
      title: "History options",
      lines: historyOptions.map((entry) => `${entry.verb} ${entry.option}`),
    });
  }
  if (options.length > 0) {
    details.push({
      title: "Options",
      lines: options.map((entry) => `${entry.verb} ${entry.option}`),
    });
  }
  if (pathExports.length > 0) {
    details.push({
      title: "PATH",
      lines: pathExports.map((entry) => `${entry.key} = ${entry.value}`),
    });
  }
  if (
    options.some((entry) => entry.option === "CORRECT" && entry.verb === "setopt") &&
    options.some((entry) => entry.option === "CORRECT" && entry.verb === "unsetopt")
  ) {
    details.push({
      title: "Note",
      lines: ["CORRECT is enabled on macOS and disabled on Linux"],
    });
  }

  return { summary, focus, details };
}

function zshConfigReview(resources, home, startup, configured, rebuilding = false) {
  const review = zshConfigSummary();
  const integration = startupReview(startup);
  const targets = resources
    .map(({ target }) => target)
    .filter((target) => startup.kind !== "manual" || target !== join(home, ".zshrc"));
  if (startup.kind === "manual") targets.unshift(join(home, DISPATCHER));
  if (startup.backup) targets.push(startup.backup);
  const prefix = rebuilding ? "rebuild" : configured ? "already present" : "adds/defaults; preserved";
  return {
    zshStartup: startup.kind,
    zshStartupSnapshot: startup,
    preview: integration ? integration.summary : `${prefix}: ${review.summary}`,
    focus: integration ? [integration.summary, ...review.focus] : review.focus,
    details: integration ? [{ title: "Zsh startup", lines: integration.lines }, ...review.details] : review.details,
    targets: targets.map((target) => target.startsWith(`${home}/`) ? `~${target.slice(home.length)}` : target),
  };
}

function aliasesSummary() {
  const aliases = parseAliases(shippedText("shared/aliases.zsh"));
  const shortAliases = aliases.filter((entry) => entry.value.length <= 40);
  const useful = shortAliases.filter(
    (entry) => entry.name !== "reload-zsh" && !entry.name.startsWith("edit-")
  );
  const selected = useful.length > 0 ? useful : shortAliases.length > 0 ? shortAliases : aliases;
  const shown = selected.slice(0, 3);
  const preview = shown
    .map((entry) => `${entry.name} \u2192 ${entry.value}`)
    .join(" \u00b7 ");
  const more = aliases.length > shown.length ? ` \u00b7 +${aliases.length - shown.length} more` : "";
  return {
    summary: `aliases: ${preview}${more}`,
    focus: selected.slice(0, 4).map((entry) => `${entry.name} \u2192 ${entry.value}`),
    details: [
      {
        title: "Aliases",
        lines: aliases.map((entry) => `alias ${entry.name}=${entry.value}`),
      },
    ],
  };
}

function aliasesReview(configured) {
  const review = aliasesSummary();
  return {
    preview: `${configured ? "already present" : "adds; existing file preserved"}: ${review.summary}`,
    focus: review.focus,
    details: review.details,
  };
}

function aliasesRebuildReview() {
  const review = aliasesSummary();
  return {
    preview: `rebuild: ${review.summary}`,
    focus: review.focus,
    details: review.details,
  };
}

function inspectManagedResources(resources) {
  let configured = true;

  for (const { source, target } of resources) {
    if (!existsSync(target)) {
      configured = false;
      continue;
    }

    if (targetMode(target) === "create") {
      continue;
    }

    const existing = readIfExists(target);
    if (existing !== readIfExists(source) && !isSuitupManagedConfig(existing)) {
      configured = false;
    }
  }

  return { configured };
}

function zinitPaths(context) {
  const root = join(dataDir(context), "zinit");
  return {
    home: join(root, "zinit.git"),
    plugins: join(root, "plugins"),
  };
}

function standalonePluginsDir(context) {
  return join(dataDir(context), "suitup", "zsh-plugins");
}

function markerTarget(context) {
  return join(configDir(context), "shared", "plugin-manager.zsh");
}

function pluginsTarget(entry, context) {
  return namedResource(entry, context, {
    targetSuffix: ".config/zsh/shared/plugins.zsh",
    source: "shared/plugins.zsh",
    defaultTarget: ".config/zsh/shared/plugins.zsh",
  });
}

function aliasesTarget(entry, context) {
  return namedResource(entry, context, {
    targetSuffix: ".config/zsh/shared/aliases.zsh",
    source: "shared/aliases.zsh",
    defaultTarget: ".config/zsh/shared/aliases.zsh",
  });
}

function pluginLoaderTarget(entry, context, name) {
  const source =
    name === "zsh-autosuggestions" ? "shared/plugins-standalone.zsh" : "shared/syntax-highlighting.zsh";
  return namedResource(entry, context, {
    targetSuffix: source.replace("shared/", ".config/zsh/shared/"),
    source,
    defaultTarget: source.replace("shared/", ".config/zsh/shared/"),
  });
}

function detectPluginManager(context) {
  const selected = pluginManagerSelection(context);
  const zinit = zinitPaths(context);
  const omz = join(contextEnv(context).ZSH || join(contextHome(context), ".oh-my-zsh"), "oh-my-zsh.sh");

  if (selected === "zinit" && existsSync(join(zinit.home, "zinit.zsh"))) {
    return "zinit";
  }
  if (selected === "oh-my-zsh" && existsSync(omz)) {
    return "oh-my-zsh";
  }
  if (existsSync(join(zinit.home, "zinit.zsh"))) {
    return "zinit";
  }
  if (existsSync(omz)) {
    return "oh-my-zsh";
  }
  return "none";
}

function legacyOmzSelected(context) {
  return pluginManagerSelection(context) === "oh-my-zsh";
}

function pluginManagerSelection(context) {
  const marker = readIfExists(markerTarget(context));
  return marker.match(/^[ \t]*SUITUP_PLUGIN_MANAGER="(zinit|oh-my-zsh)"[ \t]*(?:#.*)?$/m)?.[1];
}

function runCommand(command, args, { env, cwd, signal, log } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(`${command} aborted`));
      return;
    }

    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      reject(error);
      return;
    }

    let settled = false;
    const buffers = { stdout: "", stderr: "" };

    const flush = (stream) => {
      if (buffers[stream]) {
        emit(log, stream, buffers[stream]);
        buffers[stream] = "";
      }
    };

    const collect = (stream) => (chunk) => {
      buffers[stream] += chunk.toString();
      const lines = buffers[stream].split(/\r?\n/);
      buffers[stream] = lines.pop() ?? "";
      for (const line of lines) {
        emit(log, stream, line);
      }
    };

    const abort = () => {
      child.kill("SIGTERM");
    };

    signal?.addEventListener?.("abort", abort, { once: true });

    const finish = (error) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.("abort", abort);
      flush("stdout");
      flush("stderr");
      if (error) reject(error);
      else resolve();
    };

    child.stdout?.on("data", collect("stdout"));
    child.stderr?.on("data", collect("stderr"));
    child.on("error", finish);
    child.on("close", (code) => {
      if (code === 0) {
        finish();
      } else {
        finish(new Error(`${command} ${args.join(" ")} exited with code ${code}`));
      }
    });
  });
}

async function ensureClone({ target, url, context, log, label }) {
  if (existsSync(target)) {
    emit(log, "stdout", `${label} already exists; keeping the existing clone`);
    return "reused";
  }

  mkdirSync(dirname(target), { recursive: true });
  emit(log, "stdout", `Cloning ${label}...`);
  await runCommand("git", ["clone", "--depth", "1", url, target], {
    env: contextEnv(context),
    cwd: contextHome(context),
    signal: context.signal,
    log,
  });

  if (!existsSync(target)) {
    throw new Error(`${label} clone did not create ${target}`);
  }

  emit(log, "stdout", `${label} installed`);
  return "cloned";
}

function pluginSpec(name) {
  if (name === "zsh-autosuggestions") {
    return {
      name,
      url: "https://github.com/zsh-users/zsh-autosuggestions.git",
      zinitDir: "zsh-users---zsh-autosuggestions",
    };
  }
  return {
    name,
    url: "https://github.com/zsh-users/zsh-syntax-highlighting.git",
    zinitDir: "zsh-users---zsh-syntax-highlighting",
  };
}

function zinitPluginLoaderEnabled(name, target) {
  const declaration = new RegExp(`^\\s*zinit\\s+(?:light|load)\\s+['"]?zsh-users/${name}(?:['"]|\\s|$)`, "m");
  return declaration.test(readIfExists(target));
}

function reportLegacyStandaloneClone(name, context, log) {
  const clone = join(standalonePluginsDir(context), name);
  if (!existsSync(clone)) return;
  emit(
    log,
    "stdout",
    `Kept existing standalone ${name} clone at ${clone}; the selected plugin manager loads its own copy`
  );
}

function pluginInspect(name, entry, context) {
  const spec = pluginSpec(name);
  const clone = existsSync(join(zinitPaths(context).plugins, spec.zinitDir, `${name}.zsh`));
  const configured = zinitPluginLoaderEnabled(name, pluginLoaderTarget(entry, context, name).target);
  return { installed: clone && configured, configured };
}

async function pluginApply(name, entry, context) {
  const log = applyLog(context);
  if (detectPluginManager(context) !== "zinit") {
    throw new Error(`${name} requires Zinit to be the active plugin manager`);
  }

  const spec = pluginSpec(name);
  const target = join(zinitPaths(context).plugins, spec.zinitDir);
  await ensureClone({
    target,
    url: spec.url,
    context,
    log,
    label: spec.name,
  });
  if (!existsSync(join(target, `${name}.zsh`))) {
    throw new Error(`Existing ${name} clone at ${target} is not usable; left untouched`);
  }
  reportLegacyStandaloneClone(name, context, log);
  const loader = pluginLoaderTarget(entry, context, name);
  const configuration = applyManagedFile({
    ...loader,
    mode: "replace",
    label: `shared/${name} loader`,
    log,
  });
  if (!zinitPluginLoaderEnabled(name, loader.target)) {
    throw new Error(`Could not enable ${name} under Zinit; adopt ${loader.target} or load the plugin there manually`);
  }
  return configuration;
}

function p10kPromptTarget(context) {
  return join(configDir(context), "shared", "prompt.zsh");
}

function p10kCheckout(context) {
  return join(zinitPaths(context).plugins, P10K_PLUGIN);
}

function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}

function shippedPrompt(text) {
  return text === shippedText("shared/prompt.zsh") ||
    text === shippedText("shared/prompt-basic.zsh") ||
    [LEGACY_P10K_PROMPT, V2_P10K_PROMPT].includes(digest(text));
}

function ensureP10kPrompt(context, log) {
  const shipped = readIfExists(shippedSource("shared/prompt.zsh"));
  const target = p10kPromptTarget(context);
  const info = lstatSync(target, { throwIfNoEntry: false });

  if (!info) {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", "shared/prompt.zsh written (Powerlevel10k preset)");
    return { changed: true, reason: "created" };
  }

  const existing = info.isFile() && info.nlink === 1 ? readIfExists(target) : null;
  if (existing === shipped) {
    emit(log, "stdout", "shared/prompt.zsh already uses the Powerlevel10k preset");
    return { changed: false, reason: "unchanged" };
  }

  if (existing !== null && shippedPrompt(existing)) {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", "shared/prompt.zsh updated to the Powerlevel10k preset");
    return { changed: true, reason: "updated" };
  }

  emit(log, "stdout", "shared/prompt.zsh has user customizations; left unchanged");
  return { changed: false, reason: "preserved" };
}

function retireShippedEarlyPrompt(context) {
  const { target, source } = pluginsTarget(null, context);
  const info = lstatSync(target, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1 || digest(readIfExists(target)) !== LEGACY_ZINIT_PLUGINS) return false;
  writeFileWithDirs(target, readIfExists(source));
  return true;
}

function isZshDefaultShell(env) {
  return /(^|\/)zsh$/.test(env.SHELL || "");
}

const ZSH_LANE = "zsh-shared";

const zshConfigAdapter = {
  lane: ZSH_LANE,
  review(entry, context) {
    const home = contextHome(context);
    const startup = inspectStartup(home, contextEnv(context), context.removedTargets);
    return zshConfigReview(zshConfigResources(entry, context), home, startup, false, true);
  },
  inspect(entry, context = {}) {
    const home = contextHome(context);
    const resources = zshConfigResources(entry, context);
    const startup = inspectStartup(home, contextEnv(context));
    const startupPath = join(home, ".zshrc");
    const needsDispatcher = startup.kind === "manual";
    const inspection = inspectManagedResources(
      needsDispatcher ? resources.filter(({ target }) => target !== startupPath) : resources
    );
    const configured = inspection.configured && startup.kind !== "replace" &&
      (!needsDispatcher || dispatcherState(home, dispatcherContent(shippedText("zshrc.template"))) === "current");
    return { configured, ...zshConfigReview(resources, home, startup, configured) };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const home = contextHome(context);
    const env = contextEnv(context);
    const actualStartup = inspectStartup(home, env);
    const startup = entry.zshStartupSnapshot ?? actualStartup;
    if (startup.kind !== actualStartup.kind || startup.fingerprint !== actualStartup.fingerprint ||
        (entry.zshStartup && entry.zshStartup !== startup.kind)) {
      throw new Error("Zsh startup changed after Review; rerun setup to review the new configuration");
    }
    const resources = zshConfigResources(entry, context);
    const results = [];
    const template = shippedText("zshrc.template");
    if (startup.kind === "manual") results.push(writeDispatcher(home, dispatcherContent(template)));

    for (const resource of resources) {
      if (resource.target === join(home, ".zshrc")) continue;
      const label = resource.target.startsWith(home)
        ? `~${resource.target.slice(home.length)}`
        : resource.target;
      results.push({
        ...applyManagedFile({
          ...resource,
          mode: targetMode(resource.target),
          label,
          log,
        }),
        target: resource.target,
      });
    }

    if (startup.kind !== "manual") {
      const changed = writeStartup(home, startup, template);
      results.push({ target: join(home, ".zshrc"), changed });
      if (changed && startup.backup) emit(log, "stdout", `Replaced ~/.zshrc after verifying its backup: ${startup.backup}`);
    }
    if (env.SHELL && !isZshDefaultShell(env)) {
      emit(
        log,
        "stderr",
        `Default shell is ${env.SHELL}; Suitup leaves it unchanged. Run \`chsh -s "$(command -v zsh)"\` ` +
          "to adopt the configured Zsh startup files."
      );
    }

    return { changed: results.some((result) => result.changed), results };
  },
};

const aliasesAdapter = {
  lane: ZSH_LANE,
  review() {
    return aliasesRebuildReview();
  },
  inspect(entry, context = {}) {
    const inspection = inspectManagedResources([aliasesTarget(entry, context)]);
    return { ...inspection, ...aliasesReview(inspection.configured) };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    return applyManagedFile({
      ...aliasesTarget(entry, context),
      mode: "merge",
      label: "shared/aliases.zsh",
      log,
    });
  },
};

const zinitAdapter = {
  lane: ZSH_LANE,
  inspect(entry, context = {}) {
    const manager = detectPluginManager(context);
    const clone = existsSync(join(zinitPaths(context).home, "zinit.zsh"));
    const plugins = readIfExists(pluginsTarget(entry, context).target);
    const configured = manager === "zinit" && plugins.includes("zinit");
    return { installed: clone && configured, configured };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const paths = zinitPaths(context);
    if (legacyOmzSelected(context)) {
      throw new Error("An existing Suitup marker still selects Oh My Zsh. To use Zinit, switch the plugin manager in your Zsh startup first.");
    }

    const checkout = await ensureClone({ target: paths.home, url: ZINIT_URL, context, log, label: "Zinit" });

    if (!existsSync(join(paths.home, "zinit.zsh"))) {
      throw new Error(`Existing Zinit clone at ${paths.home} is not usable; left untouched`);
    }

    const loader = pluginsTarget(entry, context);
    if (digest(readIfExists(loader.target)) === LEGACY_ZINIT_PLUGINS) return { changed: checkout === "cloned" };
    const configuration = applyManagedFile({
      ...loader,
      mode: "merge",
      label: "shared/plugins.zsh",
      log,
    });
    return { ...configuration, changed: checkout === "cloned" || configuration.changed };
  },
};

const p10kAdapter = {
  lane: ZSH_LANE,
  inspect(_entry, context = {}) {
    const configured = readIfExists(p10kPromptTarget(context)) === shippedText("shared/prompt.zsh") &&
      digest(readIfExists(pluginsTarget(null, context).target)) !== LEGACY_ZINIT_PLUGINS;
    const checkout = p10kCheckout(context);
    const home = contextHome(context);
    return {
      installed: configured && existsSync(join(checkout, "powerlevel10k.zsh-theme")),
      configured,
      targets: [
        checkout.startsWith(`${home}/`) ? `~${checkout.slice(home.length)}` : checkout,
        "~/.config/zsh/shared/prompt.zsh",
        "~/.config/zsh/shared/plugins.zsh",
      ],
    };
  },
  async apply(_entry, context = {}) {
    const log = applyLog(context);
    const paths = zinitPaths(context);
    if (detectPluginManager(context) !== "zinit") {
      throw new Error("Powerlevel10k requires Zinit to be the active plugin manager");
    }
    const target = p10kCheckout(context);
    const reused = Boolean(lstatSync(target, { throwIfNoEntry: false }));
    if (!reused) {
      await runCommand("zsh", ["-fc", [
        'builtin source "$1" || exit',
        '[[ $ZINIT[PLUGINS_DIR] == "$2" ]] || exit 1',
        "zinit ice depth'1' cloneonly",
        "zinit light romkatv/powerlevel10k",
      ].join("\n"), "suitup-p10k", join(paths.home, "zinit.zsh"), paths.plugins], {
        cwd: contextHome(context),
        env: contextEnv(context),
        signal: context.signal,
        log,
      });
    }
    if (!existsSync(join(target, "powerlevel10k.zsh-theme"))) {
      throw new Error(`Powerlevel10k theme is missing at ${target}; the existing directory was left untouched`);
    }
    const prompt = ensureP10kPrompt(context, log);
    const movedPrompt = prompt.reason !== "preserved" && retireShippedEarlyPrompt(context);
    emit(log, "stdout", `Powerlevel10k ${reused ? "reused" : "installed"} as a Zinit theme`);
    return {
      changed: !reused || prompt.changed || movedPrompt,
      reason: prompt.reason === "preserved" ? "prompt-preserved" : prompt.reason,
    };
  },
};

const zshAutosuggestionsAdapter = {
  lane: ZSH_LANE,
  inspect(entry, context = {}) {
    return pluginInspect("zsh-autosuggestions", entry, context);
  },
  apply(entry, context = {}) {
    return pluginApply("zsh-autosuggestions", entry, context);
  },
};

const zshSyntaxHighlightingAdapter = {
  lane: ZSH_LANE,
  inspect(entry, context = {}) {
    return pluginInspect("zsh-syntax-highlighting", entry, context);
  },
  apply(entry, context = {}) {
    return pluginApply("zsh-syntax-highlighting", entry, context);
  },
};

/**
 * Installer adapters keyed by the catalog installer ID.
 * Each adapter reads system state through inspect() and mutates it through
 * apply(). apply() reports progress with log(stream, text).
 */
export const zshAdapters = Object.freeze({
  "zsh-config": zshConfigAdapter,
  aliases: aliasesAdapter,
  p10k: p10kAdapter,
  zinit: zinitAdapter,
  "zsh-autosuggestions": zshAutosuggestionsAdapter,
  "zsh-syntax-highlighting": zshSyntaxHighlightingAdapter,
});

/**
 * Read-only ownership map for rebuild and clean flows. Personal files
 * (local overrides and both Powerlevel10k config paths) are
 * intentionally excluded so rebuild never scans or replaces user data.
 */
export function managedZshFiles(context = {}) {
  const home = contextHome(context);
  const startup = inspectStartup(home, contextEnv(context));
  return MANAGED_FILES.filter(([, target]) => {
    if (target === ".zshrc") return startup.kind === "standard";
    if (target.endsWith("/plugin-manager.zsh")) return !legacyOmzSelected(context);
    if (target.endsWith("/prompt.zsh")) return shippedPrompt(readIfExists(join(home, target)));
    return true;
  }).map(([source, target]) => {
    const installedPath = join(home, target);
    const mode = targetMode(installedPath);
    return {
      source: shippedSource(source),
      target: installedPath,
      mode: mode === "create" ? "replace" : mode,
    };
  });
}

export function restoreZshStartup(context, snapshot) {
  restoreStartup(contextHome(context), snapshot, shippedText("zshrc.template"));
}
