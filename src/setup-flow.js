import { loadCatalog, platformUnavailableIds } from "./setup/catalog.js";
import { isExtensionSelection } from "./setup/extension.js";
import { createPlan } from "./setup/plan.js";
import { createRebuildPlan } from "./setup/rebuild.js";
import {
  backupRebuild,
  createBackupDirectory,
  relockRebuiltStartup,
  removeRebuildTargets,
  restoreRebuild,
  selectRebuildFiles,
} from "./setup/rebuild-files.js";
import { fontRecipeLines } from "./setup/font-preset.js";
import { GHOSTTY_THEME_ACTIVATION } from "./setup/ghostty-activation.js";
import { macOSPreferenceGuide, SPOTLIGHT_RELOAD } from "./setup/macos-preferences.js";
import { readState, writeState } from "./setup/state.js";
import { createAccountsService } from "./setup/stages/accounts/accounts.js";
import { taskDiagnosticLines, taskSkipExplanation } from "./setup/stages/install/install.js";
import { startupProtectionGuide } from "./utils/zsh-startup-lock.js";

const RETIRED_SELECTION_IDS = new Set(["oh-my-zsh", "shuttle"]);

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
      row,
      id: row.id,
      title: row.title,
      reason: result?.reason ?? row.decision.reason,
      dependencies: row.dependencies,
      status: result?.status ?? (row.decision.action === "reuse" ? "succeeded" : "unknown"),
      changed: result?.changed === true,
      error: result?.error,
      backup: result?.backup,
    };
  });
}

async function printOutcome({ plan, summary, rebuild, rebuildOutcome, accounts, status, reason, stdout, context }) {
  const outcomes = taskOutcomes(plan, summary);
  const succeeded = outcomes.filter((row) => row.status === "succeeded").length;
  const failed = outcomes.filter((row) => row.status === "failed");
  const isDependencySkip = (row) => ["dependency-failed", "dependency-skipped", "dependency-blocked"].includes(row.reason);
  const manualPreferences = outcomes.filter((row) => row.status === "skipped" &&
    row.reason !== "cancelled" && !isDependencySkip(row) && macOSPreferenceGuide(row.id));
  const skipped = outcomes.filter((row) => row.status === "skipped" && row.reason !== "manual-install" &&
    !manualPreferences.includes(row));
  const manualChoices = status === "cancelled" ? [] :
    outcomes.filter(({ row }) => row.selected && row.decision.reason === "manual-install");

  const part = (text, tone, keepTogether = false) => ({ text, tone, keepTogether });
  const line = (text, tone, indent = 0) => ({ parts: [part(text, tone)], indent });
  const note = (label, text, tone) => ({
    parts: [part(label, tone), part(` ${text}`, "focusMuted")],
    hanging: 2,
  });
  const bullet = (label, text, tone = "focusMuted") => note(`- ${label}`, text, tone);
  const redact = (message) => taskDiagnosticLines(message, 600, 1)[0] ?? "";
  const diagnostic = (message, tone, indent) => line(redact(message), tone, indent);
  const counts = { parts: [
    part("Tasks: "),
    part(`${succeeded} succeeded`, "green", true),
    part(", "),
    part(`${skipped.length} skipped`, skipped.length ? "yellow" : "focusMuted", true),
    part(", "),
    part(`${failed.length} failed`, failed.length ? "red" : "focusMuted", true),
    ...(manualPreferences.length ? [
      part(", "), part(`${manualPreferences.length} need${manualPreferences.length === 1 ? "s" : ""} manual setup`, "yellow", true),
    ] : []),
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
  const blocked = skipped.filter(isDependencySkip);
  if (blocked.length > 0) {
    sections.push([
      line("Skipped dependencies:", "yellow"),
      ...blocked.map((row) => bullet(`${row.title}:`, redact(taskSkipExplanation(row, outcomes)))),
    ]);
  }
  const changes = [];
  const zsh = outcomes.find(({ id }) => id === "zsh-config");
  const zshSucceeded = zsh?.status === "succeeded";
  const manualStartup = zsh?.row.zshStartup === "manual";
  const startupBackup = zsh?.row.zshStartupSnapshot?.backup;
  if (startupBackup && zshSucceeded) {
    changes.push(bullet(
      "Zsh startup backup:",
      rebuildOutcome?.restored
        ? `${startupBackup}. Your previous ~/.zshrc was restored.`
        : `${startupBackup}. To restore your previous ~/.zshrc, copy this backup over it.`,
      "focusMuted"
    ));
  }
  if (status !== "cancelled" && !(rebuild && status === "failed")) {
    const protection = outcomes.find(({ id }) => id === "zsh-startup-protection");
    if (protection?.status === "succeeded") {
      for (const line of startupProtectionGuide(context, protection.row.decision.targets)) {
        changes.push(bullet("Zsh startup protection:", line));
      }
    }
    if (manualStartup && zshSucceeded) {
      changes.push(bullet("Zsh startup:", redact(zsh.row.details[0].lines.join(" ")), "yellow"));
    }
    const zshChanges = outcomes.filter((row) => row.status === "succeeded" && row.changed &&
      ["zsh-config", "aliases", "zinit", "p10k"].includes(row.id));
    if (!manualStartup && zshSucceeded && zshChanges.length > 0) {
      changes.push(bullet("Zsh configuration:", "Open a new Zsh tab to load the updated configuration."));
    }
    const p10k = outcomes.find(({ id }) => id === "p10k");
    if (p10k?.row.decision.action === "skip" && p10k.row.preview && !isDependencySkip(p10k)) {
      changes.push(bullet("Powerlevel10k:", redact(p10k.row.preview), "yellow"));
    }
  }
  const ghosttyConfig = outcomes.find(({ id }) => id === "ghostty-config");
  const ghosttyFocus = ghosttyConfig?.status === "succeeded" ? ghosttyConfig.row.focus : undefined;
  const reportedGhosttyNotes = new Set();
  for (const outcome of outcomes) {
    if (outcome.status !== "succeeded") continue;
    if (outcome.id === "spotlight-shortcut" && outcome.changed && status !== "cancelled") {
      changes.push(bullet("Spotlight shortcut:", SPOTLIGHT_RELOAD));
    }
    const { row } = outcome;
    if (!row.selected) continue;
    if (row.id === "ghostty-theme") {
      const enabled = ghosttyFocus?.includes(GHOSTTY_THEME_ACTIVATION);
      const palette = row.decision.action === "reuse" ? "Palette kept." : "Palette saved.";
      let activation;
      if (enabled) activation = "Enabled in the Suitup-managed Ghostty configuration.";
      else if (status === "cancelled") activation = "Setup did not enable the theme.";
      else if (row.focus?.includes("existing theme file preserved")) {
        activation = "Review `~/.config/ghostty/themes/suitup` and resolve any conflict with the existing palette before adding `theme = suitup` to your active Ghostty config.";
        reportedGhosttyNotes.add("manual: resolve the existing theme file before adding theme = suitup");
      } else {
        activation = "To enable it, add `theme = suitup` to your active Ghostty config.";
        reportedGhosttyNotes.add("manual: theme = suitup");
      }
      changes.push(bullet("Ghostty theme:", `${palette} ${activation}`));
    }
    const recipes = fontRecipeLines(row);
    if (recipes.length && row.decision.action !== "skip") {
      const [command] = recipes;
      const active = ghosttyFocus?.includes(`appearance: ${command}`);
      reportedGhosttyNotes.add(`${active ? "appearance" : "manual"}: ${command}`);
      changes.push({
        parts: [
          part(`- Font preset: ${row.title}. ${active ? "Already set in Ghostty" : "To use in Ghostty"}: `, "focusMuted"),
          part(active ? command : recipes.join(" or "), "focusMuted", true),
          part(".", "focusMuted"),
        ],
        hanging: 2,
      });
    }
  }
  if (ghosttyConfig?.row.selected && ghosttyFocus?.length) {
    const detail = redact(ghosttyFocus.filter((text) => !reportedGhosttyNotes.has(text)).join("; "));
    if (detail) changes.push(bullet("Ghostty configuration:", detail));
  }
  for (const row of skipped) {
    if (row.reason === "cancelled" && row.error && macOSPreferenceGuide(row.id)) {
      changes.push(bullet(`${row.title}:`, redact(row.error), "yellow"));
    }
  }
  const dock = outcomes.find((row) => row.id === "dock-config");
  if (dock?.backup) {
    changes.push(bullet(
      "Dock preferences backup:",
      `\`${dock.backup}\`. To restore the full snapshot, run \`/usr/bin/defaults import com.apple.dock "<backup path>"\`, then sign out and back in.`,
    ));
  }
  sections.push(changes);

  if (rebuild && rebuildOutcome?.restored) {
    const label = status === "cancelled" ? "Clean & Install was interrupted;" : "Clean & Install failed;";
    sections.push([bullet(label, `restored the backup from ${rebuildOutcome.directory}.`, "yellow")]);
  } else if (rebuild && rebuildOutcome?.backedUp) {
    if (rebuildOutcome.restoreError) {
      sections.push([
        bullet("Clean & Install could not restore the backup.", `Recover the original managed files from ${rebuildOutcome.directory}.`, "red"),
        diagnostic(rebuildOutcome.restoreError, "focusMuted", 2),
      ]);
    } else {
      sections.push([bullet("Clean & Install backup:", `${rebuildOutcome.directory}.`)]);
    }
  }

  if (reason === "install" || (status === "failed" && succeeded > 0)) {
    sections.push([line(
      rebuildOutcome?.restored
        ? "Completed software installs are not rolled back."
        : "Partial installs from completed tasks remain in place.",
      "focusMuted",
    )]);
  }

  if (accounts) {
    const cancelled = accounts.status === "cancelled";
    const items = (Array.isArray(accounts.items) ? accounts.items : []).filter((item) =>
      item.kind === "extension" || (
        !cancelled &&
        (item.status === "skipped" || item.status === "needs-attention")
      )
    );
    if (items.length > 0) {
      sections.push([
        line(cancelled ? "Accounts & access: remaining actions skipped." : "Accounts & access:", "focusMuted"),
        ...items.map((item) => {
          const complete = item.status === "done";
          const label = complete ? "script exited 0" : item.scriptFailed ? "script did not complete" :
            item.status === "skipped" ? "skipped" : "needs attention";
          const guide = cancelled ? "" : accountGuide(item);
          return bullet(`${item.title}:`, `${label}.${guide ? ` ${redact(guide)}` : ""}`, complete ? "focusMuted" : "yellow");
        }),
      ]);
    } else {
      const text = accounts.status === "unavailable" ? "unavailable; install result unchanged."
        : accounts.status === "cancelled" ? "skipped." : "complete.";
      sections.push([note("Accounts & access:", text, text === "complete." ? "focusMuted" : "yellow")]);
    }
  }
  if (manualPreferences.length > 0 || manualChoices.length > 0) {
    sections.push([
      line("Manual setup guide:", "focusMuted"),
      ...manualPreferences.map((row) => {
        const detail = redact(row.error || row.reason);
        const diagnosis = /[.!?…]$/.test(detail) ? detail : `${detail}.`;
        const guide = status === "cancelled" ? "" : ` ${macOSPreferenceGuide(row.id, row.reason)}`;
        return bullet(`${row.title}:`, `${diagnosis}${guide}`, "yellow");
      }),
      ...manualChoices.map(({ title }) =>
        bullet(`${title}:`, "Follow the tool's official installation instructions.")
      ),
    ]);
  }
  const { printCompletion } = await import("./setup/shared/completion.js");
  printCompletion(stdout, context.env ?? process.env, sections, { status });
}

function accountGuide(item) {
  if (item.kind === "git") {
    const commands = [];
    if (item.git && !item.git.name) commands.push('`git config --global user.name "<your name>"`');
    if (item.git && !item.git.email) commands.push('`git config --global user.email "<your email>"`');
    return commands.length > 0
      ? `Set only the missing field${commands.length > 1 ? "s" : ""}: ${commands.join(" and ")}.`
      : "Rerun `suitup setup` and use Accounts & access to fill the missing fields.";
  }
  if (item.kind === "gh") return "Run `gh auth login --hostname github.com --web --skip-ssh-key`.";
  if (item.kind === "extension" && item.status !== "done") {
    const missing = item.detail?.startsWith("Missing: ") ? `${item.detail} ` : "";
    return `${missing}Rerun setup with the same \`--extension\` URL and review the script before retrying it in Accounts & access.`;
  }
  return "";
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
  restoreZshStartup,
  catalog = loadCatalog({ platform: context.platform, arch: context.arch }),
  accounts: accountsOverride,
  diagnose: diagnoseOverride,
  dryRun = false,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  signal,
}) {
  const saved = await readState(context);
  // The former Monaspace preset installed exactly these two families.
  const savedIds = saved?.selectedIds.flatMap((id) =>
    id === "font-monaspace" ? ["font-monaspace-argon", "font-monaspace-neon"] : [id]
  );
  const knownIds = new Set(catalog.entries.map(({ id }) => id));
  const unavailable = platformUnavailableIds(catalog);
  // Keep off-platform and unloaded extension choices in state, not in this plan.
  const dormant = [];
  const previous = saved && {
    selectedIds: savedIds.filter((id, index) => {
      if (RETIRED_SELECTION_IDS.has(id) && !knownIds.has(id)) return false;
      if (!unavailable.has(id) && (knownIds.has(id) || !isExtensionSelection(id))) return true;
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

  const run = async ({ onEvent, signal: runSignal, foreground } = {}) => {
    assertApplicable();
    const engineOptions = { onEvent, signal: runSignal ?? signal, concurrency: 2 };
    let backup = null;

    // Puts the original managed files back and records what actually happened.
    const restore = async () => {
      const errors = [];
      try {
        await restoreRebuild(backup);
      } catch (error) {
        errors.push(error.message);
      }
      try {
        const startup = plan.rows.find(({ id }) => id === "zsh-config")?.zshStartupSnapshot;
        await restoreZshStartup?.(context, startup);
      } catch (error) {
        errors.push(error.message);
      }
      rebuildOutcome = { ...rebuildOutcome, restored: errors.length === 0, restoreError: errors.join(" ") };
    };

    const prepare = async () => {
      if (engineOptions.signal?.aborted) return;
      if (rebuild) {
        backup = await backupRebuild({
          files: rebuildFiles,
          context,
          directory: rebuild.backup.directory,
        });
        rebuildOutcome = { backedUp: true, restored: false, directory: backup.directory };
        await removeRebuildTargets(backup);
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
      if (backup) relockRebuiltStartup(backup);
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

  if (session?.status === "diagnose") {
    let result;
    if (typeof diagnoseOverride === "function") {
      result = await diagnoseOverride({
        context,
        dryRun,
        stdin,
        stdout,
        stderr,
        signal,
      });
    } else {
      const [{ confirmAction }, { runDiagnose }] = await Promise.all([
        import("./setup/stages/session.js"),
        import("./setup/diagnose-command.js"),
      ]);
      result = await runDiagnose({
        context,
        fix: false,
        confirmAction,
        stdin,
        stdout,
        stderr,
        signal,
        interactive: !dryRun,
      });
    }
    return { status: result?.status ?? "diagnosed", exitCode: result?.exitCode ?? 0 };
  }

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

  await printOutcome({
    plan: session.plan,
    summary,
    rebuild: session.rebuild,
    rebuildOutcome,
    accounts: session.accounts,
    status: resultStatus,
    reason: resultStatus === "cancelled" ? "install" : null,
    stdout,
    context,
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
    restored: Boolean(rebuildOutcome?.restored),
  };
}
