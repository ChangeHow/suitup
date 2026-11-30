import { homedir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import { createSoftwareAdapters } from "../steps/software/index.js";
import { createLogEvent, createStatusEvent } from "./events.js";
import { deepFreeze } from "./immutable.js";
import { macOSPreferenceGuide } from "./macos-preferences.js";

const ACTIONS = new Set(["install", "configure", "reuse", "skip", "account"]);

function normalizeContext(context = {}) {
  return Object.freeze({
    home: context.home ?? homedir(),
    env: context.env ?? process.env,
    platform: context.platform ?? process.platform,
    arch: context.arch ?? process.arch,
  });
}

function sanitizeText(value) {
  return stripVTControlCharacters(String(value ?? ""))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");
}

function sanitizeInspection(inspection) {
  const result = inspection && typeof inspection === "object" ? inspection : {};
  const next = {};
  if (typeof result.installed === "boolean") next.installed = result.installed;
  if (typeof result.configured === "boolean") next.configured = result.configured;
  if (result.configureInstalled === true) next.configureInstalled = true;
  if (["standard", "replace", "manual"].includes(result.zshStartup)) {
    next.zshStartup = result.zshStartup;
  }
  const startup = result.zshStartupSnapshot;
  if (startup && startup.kind === next.zshStartup) {
    next.zshStartupSnapshot = {
      kind: startup.kind,
      ...((startup.fingerprint === null || typeof startup.fingerprint === "string") &&
        { fingerprint: startup.fingerprint }),
      ...(typeof startup.backup === "string" && { backup: startup.backup }),
    };
  }
  if (typeof result.blocked === "boolean") next.blocked = result.blocked;
  if (typeof result.blockReason === "string") next.blockReason = sanitizeText(result.blockReason);
  if (typeof result.preview === "string") next.preview = sanitizeText(result.preview);
  if (Array.isArray(result.focus)) {
    next.focus = result.focus
      .filter((line) => typeof line === "string")
      .map((line) => sanitizeText(line));
  }
  if (Array.isArray(result.details)) {
    next.details = result.details
      .filter(
        (section) =>
          section &&
          typeof section.title === "string" &&
          Array.isArray(section.lines)
      )
      .map((section) => ({
        title: sanitizeText(section.title),
        lines: section.lines
          .filter((line) => typeof line === "string")
          .map((line) => sanitizeText(line)),
        ...(Array.isArray(section.targets) && {
          targets: section.targets.filter((target) => typeof target === "string"),
        }),
      }));
  }
  if (Array.isArray(result.targets)) {
    next.targets = result.targets.filter((target) => typeof target === "string");
  }
  if (Array.isArray(result.existingTargets)) {
    next.existingTargets = result.existingTargets.filter((target) => typeof target === "string");
  }
  if (result.zshActivationSnapshots) {
    next.zshActivationSnapshots = Object.fromEntries(
      Object.entries(result.zshActivationSnapshots)
        .filter(([, fingerprint]) => fingerprint === null || typeof fingerprint === "string"),
    );
  }
  return next;
}

function adapterLanes(adapter, row, context) {
  const primary =
    typeof adapter.lane === "function" ? adapter.lane(row, context) : adapter.lane ?? adapter.serialize;
  const secondary = typeof adapter.lanes === "function" ? adapter.lanes(row, context) : adapter.lanes;
  const values = [
    ...(Array.isArray(primary) ? primary : [primary]),
    ...(Array.isArray(secondary) ? secondary : [secondary]),
  ].filter((lane) => typeof lane === "string" && lane.length > 0);

  // Shared installed paths are a lane even when an adapter does not declare one.
  for (const target of row.decision?.targets ?? []) {
    values.push(`target:${target}`);
  }

  if (adapter.sudo === true || adapter.requiresSudo === true || row.sudo === true) {
    values.push("sudo");
  }

  return [...new Set(values)];
}

function validatePlan(plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.rows)) {
    throw new TypeError("run() requires a resolved plan with a rows array");
  }

  if (plan.canApply === false || (Array.isArray(plan.blockers) && plan.blockers.length > 0)) {
    const error = new Error("Cannot run a plan that has blockers");
    error.code = "PLAN_BLOCKED";
    error.blockers = plan.blockers ?? [];
    throw error;
  }

  const ids = new Set();
  for (const row of plan.rows) {
    if (!row || typeof row.id !== "string" || row.id.length === 0) {
      throw new TypeError("Every plan row must have a non-empty id");
    }
    if (ids.has(row.id)) {
      throw new TypeError(`Duplicate plan row: ${row.id}`);
    }
    ids.add(row.id);
    if (!row.decision || !ACTIONS.has(row.decision.action)) {
      throw new TypeError(`Plan row ${row.id} has an unknown action`);
    }
  }

  for (const row of plan.rows) {
    for (const dependency of row.dependencies ?? []) {
      if (!ids.has(dependency)) {
        throw new TypeError(`Plan row ${row.id} depends on missing row ${dependency}`);
      }
    }
  }
}

/**
 * Build the setup engine. Software adapters are built in; the Zsh and Ghostty
 * workers inject their own adapters and can override a built-in key.
 *
 * @param {{
 *   context?: { home?: string, env?: NodeJS.ProcessEnv, platform?: string, arch?: string },
 *   adapters?: Record<string, { inspect?: Function, apply?: Function, lane?: unknown }>,
 * }} [options]
 */
export function createEngine({ context: baseContext = {}, adapters: injectedAdapters = {} } = {}) {
  const context = normalizeContext(baseContext);
  const software = createSoftwareAdapters();
  const adapters = {
    ...software,
    ...injectedAdapters,
  };

  function foregroundHomebrew(plan) {
    if (context.platform !== "darwin" || !plan.canApply || adapters.homebrew !== software.homebrew) {
      return undefined;
    }
    return plan.rows.find((row) =>
      row.id === "homebrew" && row.installer === "homebrew" && !row.extension &&
      row.decision.action === "install" && !row.dependencies?.length
    );
  }

  /**
   * Read-only inspection used by createPlan(). Adapters receive the common
   * context and may only report state; they never write in this phase.
   */
  async function inspect(entry, options = {}) {
    if (!entry || typeof entry !== "object") {
      throw new TypeError("inspect() requires a catalog entry");
    }

    const adapter = adapters[entry.installer];
    if (!adapter || typeof adapter.inspect !== "function") return {};
    return sanitizeInspection(
      await adapter.inspect(entry, {
        ...context,
        selectedIds: Array.isArray(options.selectedIds) ? [...options.selectedIds] : [],
      })
    );
  }

  /**
   * Read rebuild display metadata and resolve any preserved startup hook.
   *
   * Used for Clean & Install rebuild rows, whose current files are about to be
   * removed; adapters must treat those files as absent.
   */
  async function review(entry, options = {}) {
    if (!entry || typeof entry !== "object") {
      throw new TypeError("review() requires a catalog entry");
    }

    const adapter = adapters[entry.installer];
    if (!adapter || typeof adapter.review !== "function") return {};
    return sanitizeInspection(
      await adapter.review(entry, {
        ...context,
        selectedIds: Array.isArray(options.selectedIds) ? [...options.selectedIds] : [],
        removedTargets: options.removedTargets ?? [],
      })
    );
  }

  /**
   * Execute exactly the rows already reviewed in the plan.
   *
   * @param {object} plan resolved result of createPlan()
   * @param {{
   *   onEvent?: (event: object) => void,
   *   signal?: AbortSignal,
   *   concurrency?: number,
   *   foreground?: { suspendTerminal: Function, requestCancel: Function },
   *   beforeTasks?: () => Promise<void>,
   * }} [options]
   */
  async function run(plan, { onEvent = () => {}, signal, concurrency = 2, foreground, beforeTasks } = {}) {
    validatePlan(plan);
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new TypeError("concurrency must be a positive integer");
    }

    const rows = plan.rows;
    const pending = new Set(rows.map((row) => row.id));
    const running = new Set();
    const activeLanes = new Map();
    const statusById = new Map();
    const results = new Map();

    for (const row of rows) {
      statusById.set(row.id, "pending");
      results.set(row.id, {
        id: row.id,
        title: row.title,
        group: row.group,
        installer: row.installer,
        kind: row.kind,
        decision: row.decision,
        status: "pending",
      });
    }

    const emitStatus = (taskId, status, details = {}) => {
      onEvent(createStatusEvent({ taskId, status, ...details }));
    };

    for (const row of rows) {
      emitStatus(row.id, "pending");
    }

    const finish = () => deepFreeze({ rows: rows.map((row) => results.get(row.id)) });

    const markSkipped = (id, reason, details = {}) => {
      if (statusById.get(id) !== "pending") return;
      const result = results.get(id);
      pending.delete(id);
      statusById.set(id, "skipped");
      Object.assign(result, details, { status: "skipped", reason });
      emitStatus(id, "skipped", { ...details, reason });
    };

    const markSucceeded = (id, details = {}) => {
      if (statusById.get(id) !== "pending") return;
      const result = results.get(id);
      pending.delete(id);
      statusById.set(id, "succeeded");
      Object.assign(result, details, { status: "succeeded" });
      emitStatus(id, "succeeded", details);
    };

    const markFailed = (id, error) => {
      if (statusById.get(id) !== "pending") return;
      const result = results.get(id);
      pending.delete(id);
      statusById.set(id, "failed");
      const message = sanitizeText(error?.message ?? error ?? "Unknown error").slice(0, 2000);
      result.status = "failed";
      result.error = message;
      if (error?.exitCode !== undefined) result.exitCode = error.exitCode;
      emitStatus(id, "failed", {
        error: message,
        ...(error?.exitCode === undefined ? {} : { exitCode: error.exitCode }),
      });
    };

    const apply = async (row, adapter, terminal) => {
      try {
        const result = await adapter.apply(row, {
          ...context,
          signal,
          selectedIds: [...plan.selectedIds],
          log: (stream, text) =>
            onEvent(createLogEvent({ taskId: row.id, stream, text: sanitizeText(text) })),
          ...(terminal && { suspendTerminal: terminal.suspendTerminal }),
        });
        markSucceeded(row.id, {
          ...(adapter === software.homebrew && result?.reused && { reused: true }),
          ...(result?.changed === true && { changed: true }),
          ...(row.id === "dock-config" && result?.backup && { backup: sanitizeText(result.backup) }),
        });
      } catch (error) {
        if (terminal && (error?.signal === "SIGINT" || error?.exitCode === 130)) terminal.requestCancel();
        const backup = row.id === "dock-config" && error?.backup;
        const manualPreference = macOSPreferenceGuide(row.id);
        if (signal?.aborted && !(manualPreference && (backup || error?.partial))) {
          markSkipped(row.id, "cancelled");
        } else if (manualPreference) {
          const reason = signal?.aborted ? "cancelled" : error?.preferenceReason ?? "Manual setup required";
          markSkipped(row.id, reason, {
            error: sanitizeText(error?.message ?? error ?? "Unknown error").slice(0, 2000),
            ...(backup && { backup: sanitizeText(backup) }),
          });
        } else markFailed(row.id, error);
      }
    };

    const first = foreground && foregroundHomebrew(plan);
    if (first && !signal?.aborted) {
      // This trusted catalog row has no dependencies. Finish it in the same
      // result store before starting any other work or rebuilding zsh files.
      emitStatus(first.id, "running");
      await apply(first, software.homebrew, foreground);
    }

    if (signal?.aborted) {
      for (const row of rows) markSkipped(row.id, "cancelled");
      return finish();
    }

    await beforeTasks?.();

    return new Promise((resolve) => {
      let pumping = false;

      const start = (row, adapter, lanes) => {
        pending.delete(row.id);
        running.add(row.id);
        for (const lane of lanes) {
          activeLanes.set(lane, (activeLanes.get(lane) ?? 0) + 1);
        }
        emitStatus(row.id, "running");

        Promise.resolve()
          .then(() => apply(row, adapter))
          .finally(() => {
            running.delete(row.id);
            for (const lane of lanes) {
              const count = activeLanes.get(lane) ?? 0;
              if (count <= 1) activeLanes.delete(lane);
              else activeLanes.set(lane, count - 1);
            }
            pump();
          });
      };

      const pump = () => {
        if (pumping) return;
        pumping = true;
        try {
          if (signal?.aborted) {
            for (const row of rows) {
              if (pending.has(row.id)) markSkipped(row.id, "cancelled");
            }
          }

          while (running.size < concurrency) {
            let progressed = false;

            for (const row of rows) {
              if (running.size >= concurrency) break;
              if (!pending.has(row.id)) continue;

              const dependencies = row.dependencies ?? [];
              const blocked = dependencies.find(
                (dependency) => statusById.get(dependency) === "failed"
              );
              const skipped = dependencies.find(
                (dependency) => statusById.get(dependency) === "skipped"
              );
              if (blocked) {
                markSkipped(row.id, "dependency-failed");
                progressed = true;
                continue;
              }
              if (skipped) {
                markSkipped(row.id, "dependency-skipped");
                progressed = true;
                continue;
              }
              if (dependencies.some((dependency) => statusById.get(dependency) !== "succeeded")) {
                continue;
              }

              if (row.decision.action === "skip") {
                markSkipped(row.id, row.decision.reason ?? "skipped");
                progressed = true;
                continue;
              }
              if (row.decision.action === "account") {
                markSkipped(row.id, row.decision.reason);
                progressed = true;
                continue;
              }
              if (row.decision.action === "reuse") {
                markSucceeded(row.id, { reused: true });
                progressed = true;
                continue;
              }

              const adapter = adapters[row.installer];
              if (!adapter || typeof adapter.apply !== "function") {
                markFailed(
                  row.id,
                  new Error(`No adapter is registered for installer "${row.installer}"`)
                );
                progressed = true;
                continue;
              }
              if (adapter.supported === false) {
                markSkipped(row.id, adapter.blockReason ?? "unsupported");
                progressed = true;
                continue;
              }

              const lanes = adapterLanes(adapter, row, context);
              if (lanes.some((lane) => activeLanes.has(lane))) continue;

              start(row, adapter, lanes);
              progressed = true;
            }

            if (!progressed) break;
          }
        } finally {
          pumping = false;
        }

        if (pending.size === 0 && running.size === 0) {
          resolve(finish());
          return;
        }

        if (running.size === 0 && pending.size > 0) {
          // A malformed or externally constrained plan can leave rows whose
          // dependencies never become ready. Do not execute them.
          for (const row of rows) {
            if (pending.has(row.id)) markSkipped(row.id, "dependency-blocked");
          }
          resolve(finish());
        }
      };

      pump();
    });
  }

  return { inspect, review, run, hasForegroundHomebrew: (plan) => Boolean(foregroundHomebrew(plan)) };
}
