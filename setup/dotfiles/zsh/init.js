import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { ZSH_DOTFILES_DIR } from "../../../src/constants.js";
import { isPathOwnedZshConfig, isSuitupOwnedFile } from "../../../src/utils/config-diff.js";
import { DISPATCHER, dispatcherContent, dispatcherState, inspectActivationFile, inspectStartup, restoreStartup, startupReview, writeActivationFile, writeDispatcher, writeStartup, zshFileSnapshot } from "./startup.js";

const SOURCE_ROOT = ZSH_DOTFILES_DIR;
const ZINIT_URL = "https://github.com/zdharma-continuum/zinit.git";
const P10K_PLUGIN = "romkatv---powerlevel10k";
// Exact shipped v3 files from before Powerlevel10k moved to the prompt stage.
const LEGACY_P10K_PROMPT = "c6f06420c96001aec79d5d1f437290e312475986d58fc7ebc847293beadc1f7a";
const V2_P10K_PROMPT = "e28023be28a54d96d42051fc373a8a899f0958c252802a19b238755de9c921c7";
const V3_P10K_PROMPT = "4f2a0f54b0cc9ea27ae303191c620118b42933b5f3ffbf9daea0d3ca4cda69af";
const LEGACY_ZINIT_PLUGINS = "950a43818a77a942ca8774e57337a30a68d66817b486830acf1a22b0be80d83b";
const LEGACY_MANAGER_TEMPLATE = "5eaeea408403d742c8e10a7b311d11c5f7773d58c0609477ac088012cbcfee20";
const LEGACY_ZINIT_MARKER = "62bd8a0ddf016c24d9f6a03cd8194d122563045310507dfd83e32e0972793fa4";
const ANCILLARY_STARTUP = [".zprofile", ".zshenv"];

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

  for (const resource of [...declared, ...extraZshConfigResources(context)]) {
    if (resource.source && resource.target && !resources.has(resource.target)) {
      if (context.selectedIds?.includes("p10k") && resource.target === p10kPromptTarget(context)) continue;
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
    normalized.endsWith("/.config/zsh/local/aliases.zsh")
  ) {
    return "create";
  }

  return "replace";
}

function inspectManagedTarget(target, home, removed) {
  try {
    const snapshot = zshFileSnapshot(home, target, removed);
    if (!snapshot) return { state: "missing", fingerprint: null };
    const existing = snapshot.bytes.toString("utf8");
    const owned = isPathOwnedZshConfig(relative(home, target)) || isSuitupOwnedFile(existing);
    return { state: owned ? "managed" : "personal", existing, fingerprint: snapshot.fingerprint };
  } catch {
    return { state: "unsafe" };
  }
}

function inspectManagedFile({ source, target, mode, home }, removed = []) {
  if (!existsSync(source)) return { reason: "missing-source" };
  const shipped = readIfExists(source);
  const { state, existing, fingerprint } = inspectManagedTarget(target, home, removed);
  if (state === "unsafe") return { reason: "unsafe" };
  if (state === "missing") return { reason: "created", content: shipped, fingerprint };
  if (existing === shipped) return { reason: "unchanged" };
  if (mode === "create") return { reason: "preserved" };
  if (state === "personal") return { reason: "unmanaged" };
  return { reason: "replaced", content: shipped, fingerprint };
}

function applyManagedFile({ source, target, mode, label, log, home }) {
  const { reason, content, fingerprint } = inspectManagedFile({ source, target, mode, home });
  if (content !== undefined) {
    writeActivationFile(home, target, content, fingerprint);
    emit(log, "stdout", `${label} ${reason === "created" ? "written" : "updated"}`);
    return { changed: true, reason: reason === "created" ? reason : "updated" };
  }

  switch (reason) {
    case "missing-source":
      emit(log, "stderr", `Skipped ${label}: shipped source is missing (${source})`);
      break;
    case "unsafe":
      emit(log, "stderr", `Skipped ${label}: target is not a singly linked file owned by this user, ` +
        "or its parent is not a directory.");
      break;
    case "unmanaged":
      emit(log, "stderr", `${label} exists without a Suitup generated-file header; left unchanged. ` +
        "Back it up and rerun setup, or move custom lines into local/ files and adopt the Suitup file.");
      break;
    case "preserved":
      emit(log, "stdout", `${label} left unchanged (user-owned file exists)`);
      break;
    case "unchanged":
      emit(log, "stdout", `${label} is already up to date`);
      break;
  }
  return { changed: false, reason: reason === "unsafe" ? "preserved" : reason };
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

function zshConfigSummary(createdSources) {
  const createdText = (file) => createdSources.has(shippedSource(file)) ? shippedText(file) : "";
  const env = [
    ...parseExports(createdText("core/env.zsh")),
    ...parseExports(createdText("core/options.zsh")),
  ];
  const pathExports = parseExports(createdText("core/paths.zsh"));
  const setopts = parseSetopts(createdText("core/options.zsh"));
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

function homePath(target, home) {
  return target.startsWith(`${home}/`) ? `~${target.slice(home.length)}` : target;
}

function fileReview(files, home) {
  const labels = {
    created: "Create",
    replaced: "Replace",
    backup: "Back up to",
    unchanged: "Keep unchanged",
    preserved: "Keep existing",
    unsafe: "Keep (unsafe to modify)",
    unmanaged: "Keep (not Suitup-managed)",
    "missing-source": "Skip (missing shipped file)",
  };
  const targets = files.map(({ target }) => homePath(target, home));
  return {
    details: [{
      title: "Zsh files",
      targets,
      lines: files.map(({ target, reason }, index) => `${labels[reason]}: ${reason === "backup" ? target : targets[index]}`),
    }],
    targets,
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

function inspectAliases(entry, context = {}) {
  const resource = aliasesTarget(entry, context);
  const { reason, content } = inspectManagedFile(
    { ...resource, mode: "replace", home: contextHome(context) },
    context.removedTargets
  );
  const review = fileReview([{ target: resource.target, reason }], contextHome(context));
  const created = reason === "created" ? aliasesSummary() : null;
  return {
    ...review,
    configured: content === undefined && reason !== "missing-source",
    preview: created ? `${context.removedTargets ? "rebuild" : "create"}: ${created.summary}` :
      reason === "unchanged" ? "Shared aliases already present" : null,
    focus: created?.focus,
    details: [...(created?.details ?? []), ...review.details],
  };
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

function declaredPluginManager(text) {
  return text.match(/^[ \t]*SUITUP_PLUGIN_MANAGER="(zinit|oh-my-zsh)"[ \t]*(?:#.*)?$/m)?.[1];
}

function pluginManagerSelection(context) {
  const target = markerTarget(context);
  if (context.removedTargets?.includes(target)) return undefined;
  return declaredPluginManager(readIfExists(target));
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
  const checkout = join(zinitPaths(context).plugins, spec.zinitDir);
  const clone = existsSync(join(checkout, `${name}.zsh`));
  const occupied = existsSync(checkout);
  const loader = pluginLoaderTarget(entry, context, name);
  const removed = context.removedTargets;
  const home = contextHome(context);
  const loaderInspection = inspectManagedFile({ ...loader, mode: "replace", home }, removed);
  const declarationLive = !removed?.includes(loader.target) && zinitPluginLoaderEnabled(name, loader.target);
  // A stale Suitup-owned loader is refreshed even when it still declares the
  // plugin; an unowned or current loader can stay as it is.
  const needsRefresh = loaderInspection.reason === "created" || loaderInspection.reason === "replaced";
  const configured = declarationLive && !needsRefresh;
  const reconfigure = clone && declarationLive && needsRefresh;
  const installed = clone && (configured || reconfigure);
  const files = [{ target: checkout, reason: occupied ? "preserved" : "created" }];
  if (configured) {
    files.push({ target: loader.target, reason: "unchanged" });
  } else if (clone || !occupied) {
    files.push({ target: loader.target, reason: loaderInspection.reason });
  } else if (!removed?.includes(loader.target) && lstatSync(loader.target, { throwIfNoEntry: false })) {
    files.push({ target: loader.target, reason: "preserved" });
  }
  return {
    installed,
    configured,
    ...(reconfigure && { configureInstalled: true }),
    ...fileReview(files, home),
  };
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
    home: contextHome(context),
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

function ownedOrLegacy(text, hashes) {
  return isSuitupOwnedFile(text) || hashes.includes(digest(text));
}

/** A whole generated prompt, or a recognized pre-header Suitup prompt. */
function isManagedPrompt(text) {
  return ownedOrLegacy(text, [LEGACY_P10K_PROMPT, V2_P10K_PROMPT, V3_P10K_PROMPT]);
}

function isManagedPlugins(text) {
  return ownedOrLegacy(text, [LEGACY_ZINIT_PLUGINS]);
}

/**
 * A plugin-manager file is only replaced when Suitup owns the whole file. An
 * explicit manager selection is behavior, so it always stays in place.
 */
function isManagedManager(text, selectedIds) {
  const hash = digest(text);
  if (hash === LEGACY_ZINIT_MARKER && selectedIds?.includes("zinit")) return true;
  if (declaredPluginManager(text)) return false;
  return isSuitupOwnedFile(text) || hash === LEGACY_MANAGER_TEMPLATE;
}

function activationFile(context, target, source, isManaged = () => false) {
  const template = readFileSync(source, "utf8");
  return {
    target,
    template,
    ...inspectActivationFile(contextHome(context), target, template, isManaged, context.removedTargets),
  };
}

function needsActivationWrite(file) {
  return file.state === "missing" || file.state === "outdated";
}

function activationReason(state) {
  return { missing: "created", current: "unchanged", outdated: "replaced", preserved: "preserved" }[state];
}

function activationSnapshots(files) {
  return Object.fromEntries(files.filter(needsActivationWrite).map(({ target, fingerprint }) => [target, fingerprint]));
}

function checkActivationReview(file, entry) {
  const reviewed = entry.zshActivationSnapshots;
  if (reviewed && (needsActivationWrite(file) || Object.hasOwn(reviewed, file.target)) &&
      (!Object.hasOwn(reviewed, file.target) || reviewed[file.target] !== file.fingerprint)) {
    throw new Error(`${file.target} changed after Review; rerun setup to review it again.`);
  }
}

function applyActivationFile(file, entry, context) {
  checkActivationReview(file, entry);
  if (!needsActivationWrite(file)) return false;
  writeActivationFile(contextHome(context), file.target, file.template, file.fingerprint);
  emit(applyLog(context), "stdout", `${file.target} ${file.state === "missing" ? "written" : "replaced"}`);
  return true;
}

function managerFile(context) {
  return activationFile(
    context,
    markerTarget(context),
    shippedSource("shared/plugin-manager.zsh"),
    (text) => isManagedManager(text, context.selectedIds)
  );
}

function promptFile(context) {
  return activationFile(context, p10kPromptTarget(context), shippedSource("shared/prompt.zsh"), isManagedPrompt);
}

function p10kFiles(context) {
  return { prompt: promptFile(context), early: zinitLoaderFile(null, context) };
}

function zinitLoaderFile(entry, context) {
  const { target, source } = pluginsTarget(entry, context);
  return activationFile(context, target, source, isManagedPlugins);
}

function hasP10kTheme(checkout) {
  const theme = join(checkout, "powerlevel10k.zsh-theme");
  try {
    if (!statSync(theme).isFile()) return false;
    accessSync(theme, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function inspectP10k(context) {
  const checkout = p10kCheckout(context);
  const home = contextHome(context);
  const { prompt, early } = p10kFiles(context);
  const manager = managerFile(context);
  const installed = hasP10kTheme(checkout);
  // The selected Zinit row refreshes shared/plugins.zsh; Direct P10k use still
  // retires an older early declaration when Zinit is not in the reviewed plan.
  const files = !context.selectedIds?.includes("zinit") && early.state === "outdated"
    ? [prompt, early]
    : [prompt];
  const writes = files.filter(needsActivationWrite);
  const blocked = prompt.state === "preserved" || manager.state === "preserved";
  const preserve = prompt.state === "preserved" ? "shared/prompt.zsh" : "shared/plugin-manager.zsh";
  const occupied = Boolean(lstatSync(checkout, { throwIfNoEntry: false }));
  const canWrite = !blocked && (installed || !occupied);
  const operations = [
    ...(occupied || canWrite ? [{ target: checkout, reason: occupied ? "preserved" : "created" }] : []),
    ...files.filter(({ state }) => canWrite || state !== "missing").map(({ target, state }) => ({
      target, reason: canWrite ? activationReason(state) : "preserved",
    })),
  ];
  return {
    ...fileReview(operations, home),
    installed,
    configured: !blocked && writes.length === 0,
    configureInstalled: installed && writes.length > 0,
    ...(blocked && {
      blocked,
      blockReason: `Personal or unsafe ${preserve}; activate P10k manually`,
    }),
    preview: blocked ? `Suitup kept ${preserve}. To use Powerlevel10k, configure it in your own Zsh startup after Zinit.` :
      !canWrite ? "The existing theme checkout is not usable and will not be replaced." :
      installed && writes.length > 0 ? "Reuse the theme checkout; update its managed startup files." : null,
    zshActivationSnapshots: activationSnapshots(files),
  };
}

function isZshDefaultShell(env) {
  return /(^|\/)zsh$/.test(env.SHELL || "");
}

const ZSH_LANE = "zsh-shared";

function inspectZshConfig(entry, context = {}) {
  const home = contextHome(context);
  const removed = context.removedTargets;
  const template = shippedText("zshrc.template");
  const startup = inspectStartup(home, contextEnv(context), removed, template);
  const integration = startupReview(startup);
  const startupPath = join(home, ".zshrc");
  const manager = managerFile(context);
  const prompt = promptFile(context);
  const files = [];
  let dispatcherBlocked = false;
  if (startup.kind === "manual") {
    const target = join(home, DISPATCHER);
    let state;
    try {
      state = dispatcherState(home, dispatcherContent(template), removed);
    } catch {
      state = "conflict";
    }
    dispatcherBlocked = state === "conflict";
    files.push({ target, reason: dispatcherBlocked ? "unsafe" : activationReason(state) });
  } else {
    if (startup.backup) files.push({ target: startup.backup, reason: "backup" });
    files.push({
      target: startupPath,
      reason: startup.current ? "unchanged" : startup.fingerprint ? "replaced" : "created",
    });
  }
  if (!dispatcherBlocked) {
    for (const resource of zshConfigResources(entry, context)) {
      const { target, source } = resource;
      if (target === startupPath) continue;
      let reason;
      if (target === manager.target) {
        reason = activationReason(manager.state);
      } else if (target === prompt.target) {
        reason = activationReason(prompt.state);
      } else {
        ({ reason } = inspectManagedFile({
          source, target, mode: targetMode(target), home,
        }, removed));
      }
      files.push({ source, target, reason });
    }
  }
  const review = fileReview(files, home);
  const settings = zshConfigSummary(new Set(files.filter(({ reason }) => reason === "created").map(({ source }) => source)));
  const configured = !dispatcherBlocked &&
    files.every(({ reason }) => !["created", "replaced", "backup", "missing-source"].includes(reason));
  const prefix = removed ? "rebuild" : "create defaults";
  const activationFiles = context.selectedIds?.includes("p10k") ? [manager] : [manager, prompt];
  return {
    ...review,
    configured,
    zshStartup: startup.kind,
    zshStartupSnapshot: startup,
    zshActivationSnapshots: activationSnapshots(activationFiles),
    preview: dispatcherBlocked ? "Cannot write the Zsh dispatcher; setup stops before writing these files." :
      integration?.summary ?? (settings.summary ? `${prefix}: ${settings.summary}` : null),
    focus: settings.focus,
    details: [
      ...(integration && !dispatcherBlocked ? [{ title: "Zsh startup", lines: integration.lines }] : []),
      ...review.details,
      ...settings.details,
    ],
  };
}

const zshConfigAdapter = {
  lane: ZSH_LANE,
  review: inspectZshConfig,
  inspect: inspectZshConfig,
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
    const manager = managerFile(context);
    const prompt = promptFile(context);
    checkActivationReview(manager, entry);
    if (startup.kind === "manual") results.push(writeDispatcher(home, dispatcherContent(template)));

    for (const resource of resources) {
      if (resource.target === join(home, ".zshrc")) continue;
      if (resource.target === manager.target) {
        results.push({ target: resource.target, changed: applyActivationFile(manager, entry, context) });
        continue;
      }
      if (resource.target === prompt.target) {
        results.push({ target: prompt.target, changed: applyActivationFile(prompt, entry, context) });
        continue;
      }
      const label = resource.target.startsWith(home)
        ? `~${resource.target.slice(home.length)}`
        : resource.target;
      results.push({
        ...applyManagedFile({
          ...resource,
          mode: targetMode(resource.target),
          home,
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
  review: inspectAliases,
  inspect: inspectAliases,
  async apply(entry, context = {}) {
    const log = applyLog(context);
    return applyManagedFile({
      ...aliasesTarget(entry, context),
      mode: "replace",
      home: contextHome(context),
      label: "shared/aliases.zsh",
      log,
    });
  },
};

function inspectZinit(entry, context = {}) {
  const manager = detectPluginManager(context);
  const checkout = zinitPaths(context).home;
  const clone = existsSync(join(checkout, "zinit.zsh"));
  const loader = zinitLoaderFile(entry, context);
  const active = manager === "zinit";
  const configured = active && (loader.state === "current" || loader.state === "preserved");
  const installed = clone && active && loader.state !== "missing";
  const occupied = existsSync(checkout);
  const canWrite = !legacyOmzSelected(context) && (clone || !occupied);
  const files = [];
  if (occupied || canWrite) files.push({ target: checkout, reason: occupied ? "preserved" : "created" });
  if (loader.state !== "missing" || canWrite) {
    files.push({
      target: loader.target,
      reason: loader.state === "missing" ? "created" :
        loader.state === "current" ? "unchanged" :
        loader.state === "outdated" ? "replaced" : "preserved",
    });
  }
  return {
    installed,
    configured,
    ...(active && clone && loader.state === "outdated" && { configureInstalled: true }),
    ...fileReview(files, contextHome(context)),
    zshActivationSnapshots: activationSnapshots([loader]),
  };
}

const zinitAdapter = {
  lane: ZSH_LANE,
  review: inspectZinit,
  inspect: inspectZinit,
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

    const loader = zinitLoaderFile(entry, context);
    const configured = applyActivationFile(loader, entry, context);
    return { changed: checkout === "cloned" || configured };
  },
};

const p10kAdapter = {
  lane: ZSH_LANE,
  review(_entry, context) {
    return inspectP10k(context);
  },
  inspect(_entry, context = {}) {
    return inspectP10k(context);
  },
  async apply(entry, context = {}) {
    const log = applyLog(context);
    const paths = zinitPaths(context);
    if (detectPluginManager(context) !== "zinit") {
      throw new Error("Powerlevel10k requires Zinit to be the active plugin manager");
    }
    const { prompt, early } = p10kFiles(context);
    const moveEarlyPrompt = !context.selectedIds?.includes("zinit") &&
      (early.state === "outdated" || Object.hasOwn(entry.zshActivationSnapshots ?? {}, early.target));
    checkActivationReview(prompt, entry);
    if (moveEarlyPrompt) checkActivationReview(early, entry);
    if (prompt.state === "preserved" || managerFile(context).state === "preserved") {
      throw new Error("The personal or unsafe Zsh activation file was kept. Activate Powerlevel10k manually.");
    }
    const target = p10kCheckout(context);
    const reused = hasP10kTheme(target);
    if (!reused) {
      if (entry.decision?.action === "configure" || lstatSync(target, { throwIfNoEntry: false })) {
        throw new Error(`Powerlevel10k theme is missing or unreadable at ${target}; no checkout was replaced.`);
      }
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
    if (!hasP10kTheme(target)) {
      throw new Error(`Powerlevel10k theme is missing or unreadable at ${target}; the existing directory was left untouched.`);
    }
    const promptChanged = applyActivationFile(prompt, entry, context);
    const movedPrompt = moveEarlyPrompt && applyActivationFile(early, entry, context);
    emit(log, "stdout", `Powerlevel10k ${reused ? "reused" : "installed"} as a Zinit theme`);
    return { changed: !reused || promptChanged || movedPrompt };
  },
};

const zshAutosuggestionsAdapter = {
  lane: ZSH_LANE,
  inspect(entry, context = {}) {
    return pluginInspect("zsh-autosuggestions", entry, context);
  },
  review(entry, context) {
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
  review(entry, context) {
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
    if (ANCILLARY_STARTUP.includes(target)) {
      try {
        const { state } = inspectManagedTarget(join(home, target), home);
        return state === "missing" || state === "managed";
      } catch {
        return false;
      }
    }
    if (target.endsWith("/plugin-manager.zsh")) return managerFile(context).state !== "preserved";
    if (target.endsWith("/prompt.zsh")) return p10kFiles(context).prompt.state !== "preserved";
    if (target.endsWith("/shared/plugins.zsh")) return zinitLoaderFile(null, context).state !== "preserved";
    return true;
  }).map(([source, target]) => ({
    source: shippedSource(source),
    target: join(home, target),
    mode: "replace",
  }));
}

export function restoreZshStartup(context, snapshot) {
  restoreStartup(contextHome(context), snapshot, shippedText("zshrc.template"));
}
