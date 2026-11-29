import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { ZSH_DOTFILES_DIR } from "../../../src/constants.js";
import { isSuitupManagedConfig, mergeLineAdditions } from "../../../src/utils/config-diff.js";
import { appendStartup, DISPATCHER, dispatcherContent, dispatcherState, inspectStartup, startupReview, writeDispatcher } from "./startup.js";

const SOURCE_ROOT = ZSH_DOTFILES_DIR;
const ZINIT_URL = "https://github.com/zdharma-continuum/zinit.git";
const OMZ_URL = "https://github.com/ohmyzsh/ohmyzsh.git";
const P10K_URL = "https://github.com/romkatv/powerlevel10k.git";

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
  ["shared/omz.zsh", ".config/zsh/shared/omz.zsh"],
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
    .filter((target) => startup === "standard" || startup === "append" || target !== join(home, ".zshrc"));
  if (integration) targets.unshift(join(home, DISPATCHER));
  const prefix = rebuilding ? "rebuild" : configured ? "already present" : "adds/defaults; preserved";
  return {
    zshStartup: startup,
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

function omzPaths(context) {
  const home = contextEnv(context).ZSH || join(contextHome(context), ".oh-my-zsh");
  const custom = contextEnv(context).ZSH_CUSTOM || join(home, "custom");
  return { home, custom };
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

function omzConfigTarget(entry, context) {
  return namedResource(entry, context, {
    targetSuffix: ".config/zsh/shared/omz.zsh",
    source: "shared/omz.zsh",
    defaultTarget: ".config/zsh/shared/omz.zsh",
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
  const marker = readIfExists(markerTarget(context));
  const selected = marker.match(/SUITUP_PLUGIN_MANAGER="(zinit|oh-my-zsh)"/)?.[1];
  const zinit = zinitPaths(context);
  const omz = omzPaths(context);

  if (selected === "zinit" && existsSync(join(zinit.home, "zinit.zsh"))) {
    return "zinit";
  }
  if (selected === "oh-my-zsh" && existsSync(join(omz.home, "oh-my-zsh.sh"))) {
    return "oh-my-zsh";
  }
  if (existsSync(join(zinit.home, "zinit.zsh"))) {
    return "zinit";
  }
  if (existsSync(join(omz.home, "oh-my-zsh.sh"))) {
    return "oh-my-zsh";
  }
  return "none";
}

function writePluginManagerSelection(context, manager) {
  writeFileWithDirs(
    markerTarget(context),
    [
      "# ============================================================================",
      "# Plugin manager selection",
      "# Generated by suitup",
      "# ============================================================================",
      `SUITUP_PLUGIN_MANAGER="${manager}"`,
      "",
    ].join("\n")
  );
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

function p10kInstalled(context) {
  const zinit = zinitPaths(context);
  const omz = omzPaths(context);
  const candidates = [
    join(zinit.plugins, "romkatv---powerlevel10k"),
    join(omz.custom, "themes", "powerlevel10k"),
    join(standalonePluginsDir(context), "powerlevel10k"),
  ];

  return candidates.some((dir) => existsSync(join(dir, "powerlevel10k.zsh-theme")));
}

function p10kPromptConfigured(context) {
  const content = readIfExists(p10kPromptTarget(context));
  return content.includes("Powerlevel10k preset") || content.includes("powerlevel10k");
}

function ensureP10kPrompt(context, log) {
  const shipped = readIfExists(shippedSource("shared/prompt.zsh"));
  const target = p10kPromptTarget(context);

  if (!existsSync(target)) {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", "shared/prompt.zsh written (Powerlevel10k preset)");
    return { changed: true, reason: "created" };
  }

  const existing = readIfExists(target);
  if (existing === shipped || existing.includes("Powerlevel10k preset")) {
    emit(log, "stdout", "shared/prompt.zsh already uses the Powerlevel10k preset");
    return { changed: false, reason: "unchanged" };
  }

  const basicPrompt = readIfExists(shippedSource("shared/prompt-basic.zsh"));
  if (
    existing === basicPrompt ||
    (isSuitupManagedConfig(existing) && existing.includes("basic preset"))
  ) {
    writeFileWithDirs(target, shipped);
    emit(log, "stdout", "shared/prompt.zsh updated to the Powerlevel10k preset");
    return { changed: true, reason: "updated" };
  }

  emit(log, "stdout", "shared/prompt.zsh has user customizations; left unchanged");
  return { changed: false, reason: "preserved" };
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
    const needsDispatcher = startup !== "standard";
    const inspection = inspectManagedResources(
      needsDispatcher ? resources.filter(({ target }) => target !== startupPath) : resources
    );
    const configured = inspection.configured && startup !== "append" &&
      (!needsDispatcher || dispatcherState(home, dispatcherContent(shippedText("zshrc.template"))) === "current");
    return { configured, ...zshConfigReview(resources, home, startup, configured) };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const home = contextHome(context);
    const env = contextEnv(context);
    const actualStartup = inspectStartup(home, env);
    const startup = entry.zshStartup ?? actualStartup;
    if (startup !== actualStartup && !(startup === "append" && actualStartup === "linked")) {
      throw new Error("Zsh startup changed after Review; rerun setup to review the new configuration");
    }
    const resources = zshConfigResources(entry, context);
    const results = [];
    if (startup !== "standard") results.push(writeDispatcher(home, dispatcherContent(shippedText("zshrc.template"))));

    for (const resource of resources) {
      if (startup !== "standard" && resource.target === join(home, ".zshrc")) continue;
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

    if (startup === "append") {
      const changed = appendStartup(home);
      results.push({ target: join(home, ".zshrc"), changed });
      if (changed) emit(log, "stdout", "Added the Zsh startup block to ~/.zshrc; existing content preserved");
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

    await ensureClone({ target: paths.home, url: ZINIT_URL, context, log, label: "Zinit" });

    if (!existsSync(join(paths.home, "zinit.zsh"))) {
      throw new Error(`Existing Zinit clone at ${paths.home} is not usable; left untouched`);
    }

    const configuration = applyManagedFile({
      ...pluginsTarget(entry, context),
      mode: "merge",
      label: "shared/plugins.zsh",
      log,
    });
    writePluginManagerSelection(context, "zinit");
    emit(log, "stdout", "Plugin manager set to Zinit");
    return configuration;
  },
};

const ohMyZshAdapter = {
  lane: ZSH_LANE,
  inspect(entry, context = {}) {
    const manager = detectPluginManager(context);
    const clone = existsSync(join(omzPaths(context).home, "oh-my-zsh.sh"));
    const config = readIfExists(omzConfigTarget(entry, context).target);
    const configured = manager === "oh-my-zsh" && config.includes("Generated by suitup");
    return { installed: clone && configured, configured };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const paths = omzPaths(context);

    await ensureClone({ target: paths.home, url: OMZ_URL, context, log, label: "Oh My Zsh" });

    if (!existsSync(join(paths.home, "oh-my-zsh.sh"))) {
      throw new Error(`Existing Oh My Zsh clone at ${paths.home} is not usable; left untouched`);
    }

    const configuration = applyManagedFile({
      ...omzConfigTarget(entry, context),
      mode: "replace",
      label: "shared/omz.zsh",
      log,
    });
    writePluginManagerSelection(context, "oh-my-zsh");
    emit(log, "stdout", "Plugin manager set to Oh My Zsh");
    return configuration;
  },
};

const p10kAdapter = {
  lane: ZSH_LANE,
  inspect(_entry, context = {}) {
    const installed = p10kInstalled(context) && p10kPromptConfigured(context);
    return { installed, configured: p10kPromptConfigured(context) };
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const manager = detectPluginManager(context);
    let target;

    if (manager === "zinit") {
      target = join(zinitPaths(context).plugins, "romkatv---powerlevel10k");
    } else if (manager === "oh-my-zsh") {
      target = join(omzPaths(context).custom, "themes", "powerlevel10k");
    } else {
      target = join(standalonePluginsDir(context), "powerlevel10k");
    }

    await ensureClone({ target, url: P10K_URL, context, log, label: "Powerlevel10k" });
    if (!existsSync(join(target, "powerlevel10k.zsh-theme"))) {
      throw new Error(`Powerlevel10k theme is missing at ${target}; the existing directory was left untouched`);
    }
    ensureP10kPrompt(context, log);

    if (manager === "zinit") {
      applyManagedFile({
        ...pluginsTarget(entry, context),
        mode: "merge",
        label: "shared/plugins.zsh (Powerlevel10k)",
        log,
      });
    } else if (manager === "oh-my-zsh") {
      applyManagedFile({
        ...omzConfigTarget(entry, context),
        mode: "replace",
        label: "shared/omz.zsh",
        log,
      });
    }

    emit(log, "stdout", "Powerlevel10k installed; run `p10k configure` to create ~/.p10k.zsh");
    return { changed: true, reason: "configured" };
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
  "oh-my-zsh": ohMyZshAdapter,
  "zsh-autosuggestions": zshAutosuggestionsAdapter,
  "zsh-syntax-highlighting": zshSyntaxHighlightingAdapter,
});

/**
 * Read-only ownership map for rebuild and clean flows. Personal files
 * (local/machine.zsh, local/aliases.zsh, local/secrets.zsh, ~/.p10k.zsh) are
 * intentionally excluded so rebuild never scans or replaces user data.
 */
export function managedZshFiles(context = {}) {
  const home = contextHome(context);
  return MANAGED_FILES.map(([source, target]) => {
    const installedPath = join(home, target);
    const mode = targetMode(installedPath);
    return {
      source: shippedSource(source),
      target: installedPath,
      mode: mode === "create" ? "replace" : mode,
    };
  });
}

/**
 * A user-directed Powerlevel10k configuration step, or null when it does not
 * apply. It never runs the wizard itself; the UI owns that decision.
 */
export function p10kConfigureResource({
  home,
  env = process.env,
  selectedIds = [],
  interactive = false,
} = {}) {
  const base = home || env.HOME;
  if (!base || !interactive || !Array.isArray(selectedIds) || !selectedIds.includes("p10k")) {
    return null;
  }

  const target = join(base, ".p10k.zsh");
  if (existsSync(target)) {
    return null;
  }

  return Object.freeze({
    id: "p10k-configure",
    label: "Configure Powerlevel10k",
    description: "Run the Powerlevel10k wizard to create ~/.p10k.zsh.",
    command: "zsh",
    args: Object.freeze(["-ic", "p10k configure"]),
    cwd: base,
    target,
    interactive: true,
  });
}
