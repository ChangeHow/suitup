import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { loadCatalog } from "./setup/catalog.js";
import { isExtensionSelection } from "./setup/extension.js";
import { createPlan } from "./setup/plan.js";
import { createRebuildPlan } from "./setup/rebuild.js";
import {
  backupRebuild,
  createBackupDirectory,
  removeRebuildTargets,
  restoreRebuild,
  selectRebuildFiles,
} from "./setup/rebuild-files.js";
import { fontPresetLine, fontRecipeLines } from "./setup/font-preset.js";
import { readState, writeState } from "./setup/state.js";
import { createAccountsService } from "./setup/stages/accounts/accounts.js";
import { taskDiagnosticLines, taskSkipExplanation } from "./setup/stages/install/install.js";

function isCancelledResult(result) {
  return result === "cancelled" || result?.cancelled === true || result?.status === "cancelled";
}

function isSuccessfulSummary(summary) {
  if (!summary || typeof summary !== "object") return true;
  if (summary.cancelled === true || summary.status === "cancelled") return false;
  if (summary.status === "failed") return false;
  if (summary.status === "succeeded") return true;
  if (summary.ok === false || summary.failed === true) return false;
  if (Array.isArray(summary.failed) && summary.failed.length > 0) return false;
  if ((summary.failedCount ?? 0) > 0 || (summary.failures?.length ?? 0) > 0) return false;
  for (const key of ["rows", "results", "tasks"]) {
    if (Array.isArray(summary[key]) && summary[key].some((row) => row?.status === "failed")) {
      return false;
    }
  }
  return true;
}

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findExecutable(command, env = {}) {
  if (typeof command !== "string" || command.length === 0) return null;
  if (isAbsolute(command)) return isExecutable(command) ? command : null;

  for (const directory of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const candidate = join(directory, command);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

function p10kSucceeded(summary, plan) {
  for (const key of ["tasks", "rows", "results"]) {
    if (!Array.isArray(summary?.[key])) continue;
    const row = summary[key].find((item) => item?.id === "p10k");
    if (row) return row.status === "succeeded" || row.reused === true;
  }

  const planned = plan?.rows?.find((row) => row.id === "p10k");
  return planned?.decision?.action === "reuse";
}

function taskOutcomes(plan, summary) {
  const byId = new Map();
  for (const key of ["tasks", "rows", "results"]) {
    if (!Array.isArray(summary?.[key])) continue;
    for (const row of summary[key]) {
      if (row?.id) byId.set(row.id, row);
    }
  }

  return plan.rows.map((row) => {
    const result = byId.get(row.id);
    return {
      id: row.id,
      title: row.title,
      action: row.decision.action,
      reason: result?.reason ?? row.decision.reason,
      dependencies: row.dependencies,
      status: result?.status ?? (row.decision.action === "reuse" ? "succeeded" : "unknown"),
      changed: result?.changed === true,
      error: result?.error,
    };
  });
}

function needsManualZshStartup(plan) {
  const startup = plan.rows.find((row) => row.id === "zsh-config")?.zshStartup;
  return startup === "manual" || startup === "legacy";
}

async function printOutcome({ plan, summary, rebuild, rebuildOutcome, accounts, p10k, p10kManual, status, reason, stdout, env }) {
  const outcomes = taskOutcomes(plan, summary);
  const succeeded = outcomes.filter((row) => row.status === "succeeded").length;
  const failed = outcomes.filter((row) => row.status === "failed");
  const skipped = outcomes.filter((row) => row.status === "skipped");
  const manual = plan.rows.filter((row) => row.decision.reason === "manual-install");

  const part = (text, tone, keepTogether = false) => ({ text, tone, keepTogether });
  const line = (text, tone, indent = 0) => ({ parts: [part(text, tone)], indent });
  const note = (label, text, tone) => ({
    parts: [part(label, tone), part(` ${text}`, "focusMuted")],
    hanging: 2,
  });
  const diagnostic = (message, tone, indent) => line(taskDiagnosticLines(message, 600, 1)[0] ?? "", tone, indent);
  const counts = { parts: [
    part("Tasks: "),
    part(`${succeeded} succeeded`, "green", true),
    part(", "),
    part(`${skipped.length} skipped`, skipped.length ? "yellow" : "focusMuted", true),
    part(", "),
    part(`${failed.length} failed`, failed.length ? "red" : "focusMuted", true),
    part("."),
  ] };
  const sections = [[counts]];

  if (failed.length > 0) {
    const errors = [line("Installation errors:", "red")];
    for (const row of failed) {
      errors.push(
        diagnostic(`failed: ${row.title}`, "red", 2),
        diagnostic(row.error || "No error details were reported.", "focusMuted", 4),
      );
    }
    sections.push(errors);
  }
  if (summary?.error) {
    sections.push([line("Setup error:", "red"), diagnostic(summary.error, "focusMuted", 2)]);
  }
  const blocked = skipped.filter((row) => row.reason === "dependency-failed" || row.reason === "dependency-skipped");
  if (blocked.length > 0) {
    sections.push([
      line("Skipped dependencies:", "yellow"),
      ...blocked.map((row) => diagnostic(`${row.title}: ${taskSkipExplanation(row, outcomes)}`, "focusMuted", 2)),
    ]);
  }
  if (manual.length > 0) {
    sections.push([note(
      "Manual install required:",
      `${manual.map((row) => row.title).join(", ")}. Suitup did not install these.`,
      "yellow",
    )]);
  }

  const changes = [];
  const manualStartup = needsManualZshStartup(plan);
  const manualZsh = manualStartup && outcomes.some((row) =>
    row.id === "zsh-config" && row.status === "succeeded"
  );
  if (manualZsh) {
    const startup = plan.rows.find((row) => row.id === "zsh-config").details[0];
    changes.push(note("Zsh startup:", startup.lines.join(" "), "yellow"));
  }
  if (p10kManual) {
    changes.push(note(
      "Powerlevel10k:",
      `${manualZsh ? "After setting up the Zsh startup hook, open" : "Open"} a new Zsh tab and run \`p10k configure\`.`,
      "focusMuted"
    ));
  } else if (
    (!p10k || p10k.ran) && !manualStartup &&
    status !== "cancelled" && !(rebuild && status === "failed") &&
    outcomes.some((row) => (row.id === "zsh-config" || row.id === "aliases") &&
      row.status === "succeeded" && row.changed)
  ) {
    changes.push(note("Zsh configuration:", "Open a new Zsh tab to load the updated configuration.", "focusMuted"));
  }
  for (const outcome of outcomes) {
    if (outcome.status !== "succeeded") continue;
    const row = plan.rows.find((candidate) => candidate.id === outcome.id);
    if (!row?.selected) continue;
    if (row.id === "ghostty-config" && Array.isArray(row.focus) && row.focus.length > 0) {
      changes.push(note("Ghostty configuration:", row.focus.join("; "), "focusMuted"));
    }
    const recipe = row.decision.action !== "skip" ? fontPresetLine(row) : null;
    if (recipe) {
      const [command] = fontRecipeLines(row);
      const commandStart = recipe.indexOf(command);
      changes.push({
        parts: [
          part(recipe.slice(0, commandStart), "focusMuted"),
          part(command, "focusMuted", true),
          part(recipe.slice(commandStart + command.length), "focusMuted"),
        ],
        hanging: 2,
      });
    }
  }
  sections.push(changes);

  if (rebuild && rebuildOutcome?.restored) {
    sections.push([note("Clean & Install failed;", `restored the backup from ${rebuildOutcome.directory}.`, "yellow")]);
  } else if (rebuild && rebuildOutcome?.backedUp) {
    if (rebuildOutcome.restoreError) {
      sections.push([
        note("Clean & Install could not restore the backup.", `The original managed files are still in ${rebuildOutcome.directory}.`, "red"),
        diagnostic(rebuildOutcome.restoreError, "focusMuted", 2),
      ]);
    } else {
      sections.push([note("Clean & Install backup:", `${rebuildOutcome.directory}.`, "focusMuted")]);
    }
  }

  if (reason === "install") {
    sections.push([line("Partial installs from completed tasks remain in place.", "focusMuted")]);
  }

  if (accounts) {
    const { text, warning } = accountsOutcomeNote(accounts);
    sections.push([note("Accounts & access:", text, warning ? "yellow" : "focusMuted")]);
  }
  const { printCompletion } = await import("./setup/shared/completion.js");
  printCompletion(stdout, env, sections, { status });
}

/** Optional follow-ups never change the installation status or exit code. */
function accountsOutcomeNote(outcome) {
  if (outcome.status === "unavailable") {
    return { text: "unavailable; install result unchanged.", warning: true };
  }

  const items = Array.isArray(outcome.items) ? outcome.items : [];
  const reported = items.filter((item) => item.kind === "extension" || (
    outcome.status !== "cancelled" &&
    (item.status === "needs-attention" || item.status === "skipped" || item.kind === "shuttle")
  ));
  const notes = reported.map((item) => {
    if (item.kind === "shuttle") return "Shuttle permissions manual follow-up";
    if (item.status === "done") return `${item.title} script exited 0`;
    return `${item.title} ${item.status === "skipped" ? "skipped" : "needs attention"}`;
  });
  if (outcome.status === "cancelled" && notes.length === 0) return { text: "skipped.", warning: true };
  return {
    text: notes.length ? `${notes.join("; ")}.` : "complete.",
    warning: outcome.status === "cancelled" || reported.some((item) => item.kind === "shuttle" || item.status !== "done"),
  };
}

async function askForP10k({
  context,
  selectedIds,
  p10kConfigureResource,
  runP10kWizard,
  confirmAction,
  stdin,
  stdout,
}) {
  if (typeof p10kConfigureResource !== "function") return null;
  if (typeof runP10kWizard !== "function") return null;

  const resource = await p10kConfigureResource({
    home: context.home,
    env: context.env,
    selectedIds,
    interactive: true,
  });
  if (
    !resource ||
    typeof resource.command !== "string" ||
    !Array.isArray(resource.args) ||
    !findExecutable(resource.command, context.env)
  ) {
    return null;
  }

  const configureNow = await confirmAction({
    title: "Powerlevel10k",
    description: [
      "Powerlevel10k is installed, and ~/.p10k.zsh does not exist yet.",
      "",
      "Now runs the real `p10k configure` wizard in zsh.",
      "Later keeps your current prompt and lets you run it yourself.",
    ].join("\n"),
    confirmLabel: "Now",
    stdin,
    stdout,
  });

  if (!configureNow) {
    stdout.write("Powerlevel10k: later. Open a new Zsh tab and run `p10k configure` when you are ready.\n");
    return { ran: false };
  }

  try {
    await runP10kWizard({ resource, context, stdin, stdout });
    return { ran: true };
  } catch (error) {
    stdout.write(`Powerlevel10k: could not start p10k configure: ${error.message}\n`);
    return { ran: false, error: error.message };
  }
}

/**
 * Run the interactive setup flow.
 *
 * All I/O and execution dependencies are injected. Nothing is persisted until
 * the review step returns `apply`; a cancelled selection or review leaves the
 * previous choices and user files untouched.
 */
export async function runSetupFlow({
  context,
  engine,
  ui,
  managedZshFiles,
  p10kConfigureResource,
  runP10kWizard,
  catalog = loadCatalog({ platform: context.platform, arch: context.arch }),
  accounts: accountsOverride,
  dryRun = false,
  stdin = process.stdin,
  stdout = process.stdout,
  signal,
}) {
  const saved = await readState(context);
  const availableIds = new Set(catalog.entries.map(({ id }) => id));
  // Unloaded extension choices are dormant. Keep their IDs in state without
  // letting a normal setup try to resolve them or contact their publisher.
  const dormant = [];
  const previous = saved && {
    selectedIds: saved.selectedIds.filter((id, index) => {
      if (!isExtensionSelection(id) || availableIds.has(id)) return true;
      dormant.push({ id, index });
      return false;
    }),
  };
  let plan = null;
  let rebuild = null;
  let rebuildFiles = [];
  let rebuildOutcome = null;

  const rawManaged = (await managedZshFiles(context)) ?? [];
  const rebuildable = await selectRebuildFiles(rawManaged, context);
  const backupDirectory =
    rebuildable.length > 0 ? createBackupDirectory(context) : null;
  const hasManagedFiles =
    rebuildable.length > 0
      ? { files: rebuildable.map((file) => file.target), backupDirectory }
      : false;

  const assertApplicable = () => {
    if (!plan?.canApply) throw new Error("Cannot apply a blocked or unresolved setup plan.");
  };

  const run = async ({ onEvent, signal: runSignal, foreground, onTasksStart } = {}) => {
    assertApplicable();
    const engineOptions = { onEvent, signal: runSignal ?? signal, concurrency: 2 };
    let backup = null;

    // Puts the original managed files back and records what actually happened.
    const restore = async () => {
      try {
        await restoreRebuild(backup);
        rebuildOutcome = { ...rebuildOutcome, restored: true };
      } catch (error) {
        rebuildOutcome = { ...rebuildOutcome, restored: false, restoreError: error.message };
      }
    };

    const prepare = async () => {
      if (engineOptions.signal?.aborted) return;
      onTasksStart?.();
      if (rebuild) {
        backup = await backupRebuild({
          files: rebuildFiles,
          context,
          directory: rebuild.backup.directory,
        });
        rebuildOutcome = { backedUp: true, restored: false, directory: backup.directory };
        await removeRebuildTargets(rebuildFiles);
      }
    };

    try {
      if (foreground) {
        engineOptions.foreground = foreground;
        engineOptions.beforeTasks = prepare;
      } else {
        await prepare();
      }

      const summary = await engine.run(plan, engineOptions);

      // An interrupted run ends with skipped rows only, but its rebuilt files
      // must not stay: the user asked for the original ones.
      if (backup && (engineOptions.signal?.aborted || !isSuccessfulSummary(summary))) {
        await restore();
        return { ...summary, restored: rebuildOutcome.restored };
      }
      return summary;
    } catch (error) {
      if (rebuild && backup) await restore();
      throw error;
    }
  };

  const session = await ui.runSetupSession({
    catalog,
    previous,
    hasManagedFiles,
    dryRun,
    stdin,
    stdout,
    signal,
    resolvePlan: async ({ selectedIds: ids, clean }) => {
      const selectedIds = [...ids];
      rebuildFiles = clean ? rebuildable : [];
      rebuild =
        rebuildFiles.length > 0
          ? createRebuildPlan({
              files: rebuildFiles,
              backupDirectory: backupDirectory ?? createBackupDirectory(context),
            })
          : null;

      // Decisions describe the state the engine will find: a file that Clean &
      // Install removes first is rewritten, whatever its current state is.
      plan = await createPlan(catalog, selectedIds, {
        inspect: engine.inspect,
        review: engine.review,
        rebuild: rebuild && { home: context.home, targets: rebuild.backup.files },
        applicationsDir: context.env.SUITUP_APPLICATIONS_DIR ?? null,
      });
      return { plan, rebuild };
    },
    ...(dryRun ? {} : {
      // Save only after the user explicitly confirms the resolved plan.
      async persistSelection() {
        assertApplicable();
        const persisted = [...plan.selectedIds];
        for (const { id, index } of dormant) persisted.splice(index, 0, id);
        await writeState(persisted, context);
      },
      run,
      hasForegroundHomebrew: engine.hasForegroundHomebrew,
      accounts: accountsOverride ?? createAccountsService({ context }),
    }),
  });

  if (dryRun) {
    const outcomes = {
      previewed: "Review confirmed.",
      blocked: "Plan blocked.",
      cancelled: "Cancelled.",
    };
    const outcome = Object.hasOwn(outcomes, session?.status) && outcomes[session.status];
    if (!outcome) throw new TypeError("Dry-run ended without a preview, blocker or cancellation.");
    stdout.write(`Suitup dry-run: ${outcome} No changes applied.\n`);
    return session;
  }

  if (session?.status === "cancelled" && session.reason !== "install") {
    return { status: "cancelled", reason: session.reason };
  }

  if (session?.status === "blocked") {
    return { status: "blocked", plan: session.plan, rebuild: session.rebuild };
  }

  if (session?.status !== "install" && session?.status !== "cancelled") {
    throw new TypeError(`runSetupSession returned an unknown status: ${session?.status}`);
  }

  const summary = session.summary;
  const resultStatus = isCancelledResult(summary)
    ? "cancelled"
    : isSuccessfulSummary(summary)
      ? "applied"
      : "failed";

  // Optional follow-ups happen before the final summary, so the summary is
  // the last thing written and the process can exit without another key.
  const p10kCanConfigure = resultStatus !== "cancelled" &&
    !(session.rebuild && resultStatus === "failed") &&
    session.selectedIds.includes("p10k") &&
    p10kSucceeded(summary, session.plan) &&
    !existsSync(join(context.home, ".p10k.zsh"));
  const p10k = p10kCanConfigure && resultStatus === "applied" && !needsManualZshStartup(session.plan)
    ? await askForP10k({
        context,
        selectedIds: session.selectedIds,
        p10kConfigureResource,
        runP10kWizard,
        confirmAction: ui.confirmAction,
        stdin,
        stdout,
      })
    : null;

  await printOutcome({
    plan: session.plan,
    summary,
    rebuild: session.rebuild,
    rebuildOutcome,
    accounts: session.accounts,
    p10k,
    p10kManual: p10kCanConfigure && (p10k === null || p10k.error),
    status: resultStatus,
    reason: resultStatus === "cancelled" ? "install" : null,
    stdout,
    env: context.env ?? process.env,
  });

  if (isCancelledResult(summary)) {
    return {
      status: "cancelled",
      reason: "install",
      plan: session.plan,
      rebuild: session.rebuild,
      selectedIds: session.selectedIds,
      summary,
      restored: Boolean(rebuildOutcome?.restored),
    };
  }

  return {
    status: isSuccessfulSummary(summary) ? "applied" : "failed",
    plan: session.plan,
    rebuild: session.rebuild,
    selectedIds: session.selectedIds,
    summary,
    accounts: session.accounts,
    p10k,
    restored: Boolean(rebuildOutcome?.restored),
  };
}
