import { createElement as h, useEffect, useRef, useState } from "react";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { theme } from "../shared/theme.js";
import { SelectionApp } from "./options/selection-view.js";
import { ReentryApp, ConfirmApp } from "./options/reentry-view.js";
import { ReviewApp } from "./review/review-view.js";
import { InstallScreen } from "./install/install-view.js";
import { createInstallSession } from "./install/install-session.js";
import { AccountsApp } from "./accounts/accounts-view.js";
import { cleanConfirmation } from "./options/clean-confirm.js";
import { reentryChoices, resolveInitialSelection, selectionRequirementNotice } from "./options/selection.js";

/** Fixed, read-only stage labels. Header rows stay reserved while the body changes. */
export const WIZARD_STAGES = Object.freeze([
  "Setup options",
  "Review configuration",
  "Installing",
]);

export const ACCOUNT_STAGE = "Accounts & access";

/** The header line plus the blank line that separates it from the body. */
export const HEADER_ROWS = 2;

export function stageStatus(index, stage) {
  if (index === stage) return "current";
  return index < stage ? "done" : "upcoming";
}

export function StepHeader({ stage = 0, showAccounts = false, dryRun = false, columns = 80 }) {
  const labels = dryRun
    ? WIZARD_STAGES.slice(0, 2)
    : showAccounts ? [...WIZARD_STAGES, ACCOUNT_STAGE] : WIZARD_STAGES;
  const current = Math.max(0, Math.min(stage, labels.length - 1));
  const preview = dryRun ? "Dry-run  ·  " : "";
  const parts = dryRun && preview.length + labels[current].length <= columns - 4
    ? [h(Text, { key: "dry-run", color: theme.yellow }, preview)]
    : [];
  const compact = preview.length + labels.join("  \u203a  ").length > columns - 4;

  labels.forEach((label, index) => {
    if (compact && index !== current) return;
    if (!compact && index > 0) {
      parts.push(h(Text, { key: `separator:${index}`, color: theme.faint }, "  \u203a  "));
    }
    const status = stageStatus(index, current);
    parts.push(
      h(
        Text,
        {
          key: label,
          bold: status === "current",
          color: status === "current" ? theme.accent : theme.muted,
        },
        label
      )
    );
  });

  return h(
    Box,
    { paddingX: 2, marginBottom: 1 },
    h(Text, { wrap: "truncate-end" }, ...parts)
  );
}

function selectionView(catalog, previous, clean = false) {
  const initial = resolveInitialSelection({ catalog, previous });
  return { kind: "selection", selectedIds: initial.selectedIds, clean: initial.clean || clean };
}

/**
 * The body of the first stage: re-entry, selection, and the Clean & Install
 * confirmation all stay inside this step rather than becoming new stages.
 */
export function OptionsStep({
  catalog,
  previous = null,
  hasManagedFiles = false,
  dryRun = false,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const columns = columnsOverride ?? size.columns;
  const rows = rowsOverride ?? size.rows;
  const [view, setView] = useState(() =>
    hasManagedFiles
      ? { kind: "reentry" }
      : selectionView(catalog, previous)
  );

  if (view.kind === "reentry") {
    return h(ReentryApp, {
      previous,
      hasManagedFiles: true,
      choices: reentryChoices({ previous, hasManagedFiles: true }),
      columns,
      onDone: (choice) => {
        if (!choice) {
          onDone(null);
          return;
        }
        if (choice === "previous") {
          const entryById = new Map(catalog.entries.map((entry) => [entry.id, entry]));
          if (selectionRequirementNotice(entryById, previous.selectedIds)) {
            setView(selectionView(catalog, previous));
          } else {
            onDone({ selectedIds: [...previous.selectedIds], clean: false });
          }
          return;
        }
        if (choice === "reselect") {
          setView(selectionView(catalog, previous));
          return;
        }
        if (choice === "clean") {
          setView({ kind: "clean" });
          return;
        }
        if (choice === "diagnose") {
          onDone({ action: "diagnose" });
        }
      },
    });
  }

  if (view.kind === "clean") {
    return h(ConfirmApp, {
      title: "Clean & Install",
      ...cleanConfirmation(hasManagedFiles, { dryRun }),
      confirmLabel: dryRun ? "Preview rebuild" : "Clean & Install",
      columns,
      rows,
      onDone: (confirmed) => {
        if (!confirmed) {
          setView({ kind: "reentry" });
          return;
        }
        setView(selectionView(catalog, previous, true));
      },
    });
  }

  return h(SelectionApp, {
    catalog,
    initialSelectedIds: view.selectedIds,
    clean: view.clean,
    dryRun,
    noManagedFiles: !hasManagedFiles,
    columns,
    rows,
    onDone: (result) => {
      if (!result) {
        onDone(null);
        return;
      }
      onDone(result);
    },
  });
}

function BusyView({ message, onCancel, columns = 80 }) {
  useInput((input, key) => {
    if (key.ctrl && input === "c") onCancel?.();
  });

  return h(
    Box,
    { flexDirection: "column", paddingX: 2, paddingY: 1, width: Math.max(24, columns) },
    h(Text, { color: theme.muted }, message)
  );
}

/**
 * One Ink viewport for the whole setup run.
 *
 * The header never changes shape; only the body is replaced. There is no path
 * back to an earlier stage: review's Escape cancels the run, and a blocked
 * plan exits with its blockers instead of reopening the picker.
 */
export function SetupSessionApp({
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
  signal,
  onDone,
  columns: columnsOverride,
  rows: rowsOverride,
}) {
  const size = useWindowSize();
  const { suspendTerminal } = useApp();
  const columns = columnsOverride ?? size.columns;
  const rows = Math.max(1, (rowsOverride ?? size.rows) - HEADER_ROWS);
  const [phase, setPhase] = useState("options");
  const [selection, setSelection] = useState(null);
  const [resolved, setResolved] = useState(null);
  const [install, setInstall] = useState(null);
  const [installSummary, setInstallSummary] = useState(null);
  const [accountsPlan, setAccountsPlan] = useState(null);
  const finished = useRef(false);
  const applied = useRef(false);

  const finish = (result) => {
    if (finished.current) return;
    finished.current = true;
    onDone(result);
  };

  const startPlan = async (choice) => {
    setSelection(choice);
    setPhase("resolving");
    try {
      const next = await resolvePlan(choice);
      if (finished.current) return;
      setResolved(next);
      setPhase("review");
    } catch (error) {
      finish({ error });
    }
  };

  const apply = async () => {
    if (applied.current) return;
    applied.current = true;
    setPhase("saving");
    try {
      await persistSelection({
        selectedIds: selection.selectedIds,
        plan: resolved.plan,
        rebuild: resolved.rebuild,
      });
    } catch (error) {
      finish({ error });
      return;
    }
    if (finished.current) return;

    onInstallStart?.();
    const foreground = hasForegroundHomebrew?.(resolved.plan);
    setInstall(
      createInstallSession({
        plan: resolved.plan,
        run,
        signal,
        ...(foreground && { suspendTerminal }),
      })
    );
    setPhase("installing");
  };

  useEffect(() => {
    if (!install) return undefined;
    let active = true;
    install.done.then(async (summary) => {
      if (!active) return;
      const cancelled =
        summary?.cancelled === true || summary?.status === "cancelled";
      if (!cancelled && accounts) {
        setInstallSummary(summary);
        setPhase("accounts-loading");
        try {
          const next = await accounts.plan({
            selectedIds: selection.selectedIds,
            summary,
            setupPlan: resolved.plan,
          });
          if (!active || finished.current) return;
          if (Array.isArray(next?.items) && next.items.length > 0) {
            setAccountsPlan(next);
            setPhase("accounts");
            return;
          }
        } catch {
          // Optional follow-ups never change the install result.
        }
      }
      if (!active) return;
      finish(
        cancelled
          ? {
              status: "cancelled",
              reason: "install",
              plan: resolved.plan,
              rebuild: resolved.rebuild,
              selectedIds: selection.selectedIds,
              summary,
            }
          : {
              status: "install",
              plan: resolved.plan,
              rebuild: resolved.rebuild,
              selectedIds: selection.selectedIds,
              summary,
            }
      );
    });
    return () => {
      active = false;
    };
  }, [install]);

  const stage =
    phase === "accounts" || phase === "accounts-loading"
      ? 3
      : phase === "installing"
        ? 2
        : phase === "options" || phase === "resolving"
          ? 0
          : 1;

  let body;
  if (phase === "options") {
    body = h(OptionsStep, {
      catalog,
      previous,
      hasManagedFiles,
      dryRun,
      columns,
      rows,
      onDone: (choice) => {
        if (!choice) {
          finish({ status: "cancelled", reason: "selection" });
          return;
        }
        if (choice.action === "diagnose") {
          finish({ status: "diagnose" });
          return;
        }
        startPlan(choice);
      },
    });
  } else if (phase === "resolving") {
    body = h(BusyView, {
      message: "Resolving the plan\u2026",
      columns,
      onCancel: () => finish({ status: "cancelled", reason: "selection" }),
    });
  } else if (phase === "review") {
    body = h(ReviewApp, {
      plan: resolved.plan,
      groups: catalog.groups,
      autoSelectedIds: selection.autoSelectedIds,
      rebuild: resolved.rebuild,
      dryRun,
      columns,
      rows,
      onDone: (action) => {
        if (action === "apply") {
          if (dryRun) {
            finish({
              status: "previewed",
              plan: resolved.plan,
              rebuild: resolved.rebuild,
              selectedIds: selection.selectedIds,
            });
          } else {
            apply();
          }
          return;
        }
        if (!resolved.plan.canApply) {
          finish({
            status: "blocked",
            plan: resolved.plan,
            rebuild: resolved.rebuild,
            selectedIds: selection.selectedIds,
          });
          return;
        }
        finish({ status: "cancelled", reason: "review" });
      },
    });
  } else if (phase === "saving") {
    body = h(BusyView, { message: "Saving your choices\u2026", columns });
  } else if (phase === "accounts-loading") {
    body = h(BusyView, { message: "Checking optional accounts\u2026", columns });
  } else if (phase === "accounts") {
    body = h(AccountsApp, {
      accounts,
      initialPlan: accountsPlan,
      columns,
      rows,
      onDone: (outcome) =>
        finish({
          status: "install",
          plan: resolved.plan,
          rebuild: resolved.rebuild,
          selectedIds: selection.selectedIds,
          summary: installSummary,
          accounts: outcome,
        }),
    });
  } else {
    body = h(InstallScreen, {
      store: install.store,
      onCancel: install.requestCancel,
      columns,
      rows,
    });
  }

  return h(
    Box,
    { flexDirection: "column", width: columns },
    h(StepHeader, { stage, showAccounts: stage === 3, dryRun, columns }),
    body
  );
}
