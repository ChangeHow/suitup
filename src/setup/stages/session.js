import { createElement } from "react";
import { render } from "ink";
import { runInk, topLeftAlternateScreen } from "../shared/terminal.js";
import { ConfirmApp } from "./options/reentry-view.js";
import { ReviewApp } from "./review/review-view.js";
import { InstallScreen } from "./install/install-view.js";
import { createInstallSession } from "./install/install-session.js";
import { OptionsStep, SetupSessionApp } from "./session-view.js";

/**
 * Select setup choices as a standalone first step. Fresh defaults apply only
 * on first entry; a saved history is preserved exactly, including an empty
 * selection.
 */
export async function chooseSetup({
  catalog,
  previous = null,
  hasManagedFiles = false,
  stdin,
  stdout,
}) {
  if (!catalog || !Array.isArray(catalog.entries)) {
    throw new TypeError("chooseSetup requires a resolved catalog");
  }

  return runInk(
    OptionsStep,
    { catalog, previous, hasManagedFiles },
    { stdin, stdout }
  );
}

/**
 * Review one already-resolved plan. Escape cancels the run, so a blocked plan
 * offers only an explicit exit instead of a hidden back step.
 */
export async function reviewPlan({ plan, rebuild = null, stdin, stdout }) {
  if (!plan || !Array.isArray(plan.rows)) {
    throw new TypeError("reviewPlan requires a resolved plan");
  }
  const result = await runInk(ReviewApp, { plan, rebuild }, { stdin, stdout });
  return result ?? "cancel";
}

/**
 * Run the whole setup session in one alternate-screen viewport. The header
 * stays fixed while the body is replaced: options (including re-entry and the
 * Clean & Install confirmation), review, then install. The primary screen is
 * restored before this returns, so only the caller's final summary remains.
 */
export async function runSetupSession({
  catalog,
  previous = null,
  hasManagedFiles = false,
  resolvePlan,
  dryRun = false,
  persistSelection,
  run,
  hasForegroundHomebrew,
  accounts,
  onInstallStart,
  stdin,
  stdout,
  signal,
}) {
  if (!catalog || !Array.isArray(catalog.entries)) {
    throw new TypeError("runSetupSession requires a resolved catalog");
  }
  if (typeof resolvePlan !== "function") {
    throw new TypeError("runSetupSession requires a resolvePlan function");
  }
  if (!dryRun && typeof persistSelection !== "function") {
    throw new TypeError("runSetupSession requires a persistSelection function");
  }
  if (!dryRun && typeof run !== "function") {
    throw new TypeError("runSetupSession requires a run function");
  }

  const result = await runInk(
    SetupSessionApp,
    {
      catalog,
      previous,
      hasManagedFiles,
      resolvePlan,
      dryRun,
      persistSelection,
      run,
      hasForegroundHomebrew,
      accounts,
      onInstallStart,
      signal,
    },
    { stdin, stdout, alternateScreen: true }
  );
  if (result?.error) throw result.error;
  return result;
}

/**
 * Show the install view on its own alternate screen. The engine receives the
 * events and a signal that aborts on Ctrl-C. The primary screen is restored
 * before return, and only after the run has settled.
 */
export async function showInstall({ plan, run, stdin, stdout, signal }) {
  if (!plan || !Array.isArray(plan.rows)) {
    throw new TypeError("showInstall requires a resolved plan");
  }
  if (typeof run !== "function") {
    throw new TypeError("showInstall requires a run function");
  }

  const session = createInstallSession({ plan, run, signal });
  const instance = render(
    createElement(InstallScreen, { store: session.store, onCancel: session.requestCancel }),
    {
      stdin,
      stdout: topLeftAlternateScreen(stdout),
      exitOnCtrlC: false,
      patchConsole: false,
      alternateScreen: true,
    }
  );

  // Resolves only after the run has settled, including a Clean & Install
  // restore performed inside it.
  const summary = await session.done;
  instance.unmount();
  await instance.waitUntilExit();
  return summary;
}

/**
 * Normal-screen confirmation used for P10k and Ghostty follow-up actions.
 * `details` is long material the dialog pages through while
 * the description stays visible; such a dialog is drawn from the top of the
 * screen so nothing of it is scrolled away under the previous screen.
 */
export async function confirmAction({
  title,
  description,
  details = [],
  preview = null,
  confirmLabel,
  cancelLabel,
  stdin,
  stdout,
}) {
  if (details.length > 0) stdout.write("\u001b[H\u001b[J");
  const result = await runInk(
    ConfirmApp,
    {
      title,
      description,
      details,
      preview,
      confirmLabel,
      cancelLabel: cancelLabel ?? (confirmLabel === "Now" ? "Later" : "Cancel"),
    },
    { stdin, stdout }
  );
  return result === true;
}
