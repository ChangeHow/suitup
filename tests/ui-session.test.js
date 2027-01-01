import { PassThrough } from "node:stream";
import { renderToString } from "ink";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";
import { runSetupSession } from "../src/setup/stages/session.js";
import { StepHeader, WIZARD_STAGES, stageStatus } from "../src/setup/stages/session-view.js";
import { theme } from "../src/setup/shared/theme.js";
import { visibleScreen } from "./helpers.js";

function ttyStreams(columns = 80, rows = 24) {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  const chunks = [];
  stdout.on("data", (chunk) => chunks.push(chunk));
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return {
    stdin,
    stdout,
    text: () => Buffer.concat(chunks).toString("utf8"),
  };
}

function fixtureCatalog() {
  const entry = (id, index, extra = {}) => ({
    id,
    label: id,
    description: `${id} description`,
    group: "ghostty",
    defaultOnFresh: index === 0,
    available: true,
    dependsOn: [],
    targets: [],
    resources: [],
    installer: null,
    kind: "software",
    order: index,
    ...extra,
  });
  return {
    entries: [
      entry("Alpha", 0),
      entry("Beta", 1),
      entry("Gamma", 2),
      entry("Delta", 3),
      entry("Epsilon", 4),
    ],
    groups: [{ id: "ghostty", label: "Ghostty", selectable: false, order: 0 }],
  };
}

function plan(ids = ["Alpha"], { canApply = true, blockers = [] } = {}) {
  return {
    selectedIds: ids,
    rows: ids.map((id) => ({
      id,
      title: id,
      group: "ghostty",
      dependencies: [],
      selected: true,
      implied: false,
      installer: null,
      kind: "software",
      decision: { action: "install", reason: "not-installed", targets: [] },
    })),
    blockers,
    canApply,
  };
}

async function press(stdin, input) {
  stdin.write(input);
  await new Promise((resolve) => setTimeout(resolve, 40));
}

function screen(text, columns, rows) {
  return visibleScreen(text(), columns, rows).join("\n");
}

describe("setup header", () => {
  test("has three fixed read-only labels and marks the sequence", () => {
    expect(WIZARD_STAGES).toEqual([
      "Setup options",
      "Review configuration",
      "Installing",
    ]);
    expect([0, 1, 2].map((index) => stageStatus(index, 1))).toEqual([
      "done",
      "current",
      "upcoming",
    ]);
  });

  test("adds the accounts stage only when requested", () => {
    const without = renderToString(
      createElement(StepHeader, { stage: 0 }),
      { columns: 100 }
    );
    const withAccounts = renderToString(
      createElement(StepHeader, { stage: 3, showAccounts: true }),
      { columns: 100 }
    );

    expect(without).not.toContain("Accounts & access");
    expect(withAccounts).toContain("Accounts & access");
  });

  test("only the current label is accented and bold", () => {
    for (const stage of [0, 1, 2]) {
      const header = StepHeader({ stage });
      const labels = header.props.children.props.children.filter((part) =>
        WIZARD_STAGES.includes(part.props.children)
      );

      expect(labels).toHaveLength(3);
      for (const label of labels) {
        const current = label.props.children === WIZARD_STAGES[stage];
        expect(label.props.bold).toBe(current);
        expect(label.props.color).toBe(current ? theme.accent : theme.muted);
      }
    }
  });
});

describe("setup session", () => {
  test("replaces the body at 80x24 while keeping one header line", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const persistSelection = vi.fn(async () => {});
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection,
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async ({ onEvent }) => {
        onEvent({ type: "status", taskId: "Alpha", status: "running" });
        await new Promise((resolve) => setTimeout(resolve, 120));
        onEvent({ type: "status", taskId: "Alpha", status: "succeeded" });
        return { ok: true };
      },
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    const options = frame();
    expect(options.split("\n")[0]).toContain("Setup options");
    expect(options.split("\n")[0]).toContain("Review configuration");
    expect(options.split("\n")[0]).toContain("Installing");
    expect(options).toContain("1 selected");

    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    const review = frame();
    expect(review).toContain("Review configuration");
    expect(review).toContain("enter apply");
    expect(review).not.toContain("Select the components to set up");

    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toMatch(/Alpha\s+installing/));
    const installing = frame();
    expect(installing.split("\n")[0]).toContain("Installing");
    expect(installing).toContain("ctrl+c cancel");
    expect(installing).not.toContain("enter apply");

    const result = await session;
    expect(result.status).toBe("install");
    expect(persistSelection).toHaveBeenCalledTimes(1);

    // The alternate buffer is left as-is; nothing from the setup session is
    // replayed onto the primary screen after it closes.
    const raw = text();
    const afterExit = raw.slice(raw.lastIndexOf("\u001b[?1049l"));
    expect(afterExit).not.toContain("Review configuration");
    expect(afterExit).not.toContain("Select the components to set up");
  });

  test("keeps re-entry and the Clean & Install dialog inside Setup options at 100x32", async () => {
    const { stdin, stdout, text } = ttyStreams(100, 32);
    const frame = () => screen(text, 100, 32);
    const files = Array.from({ length: 13 }, (_, index) => `/sandbox/home/.config/zsh/file${index}.zsh`);
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      previous: { selectedIds: ["Alpha"] },
      hasManagedFiles: {
        files,
        backupDirectory: "/sandbox/home/.local/state/suitup/backups/run-1",
      },
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async () => ({ ok: true }),
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Suitup-managed configuration found"));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await press(stdin, "\u001b[B\u001b[B");
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("selected items are rebuilt"));
    const dialog = frame();
    expect(dialog.split("\n")[0]).toContain("Setup options");
    expect(dialog).toContain("Clean & Install");
    expect(dialog).toContain("Backup:");
    expect(dialog).not.toContain("Suitup-managed configuration found");

    await press(stdin, "\u001b");
    await vi.waitFor(() => expect(frame()).toContain("Suitup-managed configuration found"));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await press(stdin, "\u0003");
    await expect(session).resolves.toEqual({ status: "cancelled", reason: "selection" });
  });

  test("selecting Diagnose Zsh in re-entry exits the setup viewport cleanly for diagnosis", async () => {
    const { stdin, stdout, text } = ttyStreams(100, 32);
    const frame = () => screen(text, 100, 32);
    const persistSelection = vi.fn(async () => {});
    const resolvePlan = vi.fn(async () => ({ plan: plan(), rebuild: null }));
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      previous: { selectedIds: ["Alpha"] },
      hasManagedFiles: {
        files: ["/sandbox/home/.config/zsh/core/env.zsh"],
        backupDirectory: "/sandbox/home/.local/state/suitup/backups/run-1",
      },
      persistSelection,
      resolvePlan,
      run: async () => ({ ok: true }),
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Diagnose Zsh"));
    // previous (0) -> reselect (1) -> clean (2) -> diagnose (3)
    await press(stdin, "\u001b[B\u001b[B\u001b[B");
    await press(stdin, "\r");
    await expect(session).resolves.toEqual({ status: "diagnose" });
    expect(resolvePlan).not.toHaveBeenCalled();
    expect(persistSelection).not.toHaveBeenCalled();
  });

  test("starts every stage at the top of the alternate screen after earlier output", async () => {
    const { stdin, stdout, text } = ttyStreams(100, 50);
    // The curl installer prints its own messages first and leaves the cursor
    // where the last one ended, well below the top of the pane.
    const earlier = "==> Installing production dependencies\r\n".repeat(20);
    const frame = () => visibleScreen(earlier + text(), 100, 50).join("\n");
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      hasManagedFiles: {
        files: ["/sandbox/home/.config/zsh/core/env.zsh"],
        backupDirectory: "/sandbox/home/.local/state/suitup/backups/run-1",
      },
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async () => ({ ok: true }),
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Suitup-managed configuration found"));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await press(stdin, "\u001b");
    await expect(session).resolves.toEqual({ status: "cancelled", reason: "review" });

    // Leaving the alternate screen puts the earlier output and its cursor back,
    // so the caller's summary follows that output instead of landing on top of it.
    const restored = visibleScreen(earlier + text() + "Suitup: summary\r\n", 100, 50);
    expect(restored[19]).toContain("Installing production dependencies");
    expect(restored[20]).toBe("Suitup: summary");
    expect(restored.join("\n")).not.toContain("Setup options");
  });

  test("redraws from the top once a suspended sign-in returns to the alternate screen", async () => {
    const { stdin, stdout, text } = ttyStreams(100, 50);
    const earlier = "==> Installing production dependencies\r\n".repeat(20);
    const frame = () => visibleScreen(earlier + text(), 100, 50).join("\n");
    const accounts = {
      plan: async () => ({
        items: [
          {
            id: "github-cli",
            kind: "gh",
            title: "GitHub CLI",
            status: "needs-attention",
            detail: "Not signed in.",
            gh: { authenticated: false },
          },
        ],
      }),
      loginGh: async ({ suspendTerminal }) => {
        // `gh auth login` owns the primary screen meanwhile and leaves the
        // cursor lower still.
        await suspendTerminal(() => {
          stdout.write("gh: press Enter to open github.com\r\n".repeat(8));
        });
        return { authenticated: false };
      },
    };
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async ({ onEvent }) => {
        onEvent({ type: "status", taskId: "Alpha", status: "running" });
        await new Promise((resolve) => setTimeout(resolve, 150));
        onEvent({ type: "status", taskId: "Alpha", status: "succeeded" });
        return { ok: true };
      },
      accounts,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toMatch(/Alpha\s+installing/));
    expect(frame().split("\n")[0]).toContain("Setup options");

    await vi.waitFor(() => expect(frame()).toContain("Accounts & access"));
    expect(frame().split("\n")[0]).toContain("Accounts & access");

    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("GitHub CLI: needs attention"));
    expect(frame().split("\n")[0]).toContain("Accounts & access");

    await press(stdin, "f");
    await expect(session).resolves.toMatchObject({
      status: "install",
      accounts: { status: "completed" },
    });
  });

  test("shows the wait for plan resolution under the Setup options stage", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    let release;
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: () =>
        new Promise((resolve) => {
          release = () => resolve({ plan: plan(), rebuild: null });
        }),
      run: async () => ({ ok: true }),
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("Resolving the plan"));
    expect(frame().split("\n")[0]).toContain("Setup options");
    expect(frame()).not.toContain("Select the components to set up");

    release();
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\u001b");
    await expect(session).resolves.toEqual({ status: "cancelled", reason: "review" });
  });

  test("review Escape cancels without persisting or running", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const persistSelection = vi.fn(async () => {});
    const run = vi.fn(async () => ({ ok: true }));
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection,
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    expect(frame()).toContain("esc cancel");
    await press(stdin, "\u001b");

    await expect(session).resolves.toEqual({ status: "cancelled", reason: "review" });
    expect(persistSelection).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test("review navigation does not change the plan that is confirmed and installed", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const reviewedPlan = plan(["Alpha", "Beta"]);
    const resolvePlan = vi.fn(async () => ({ plan: reviewedPlan, rebuild: null }));
    const persistSelection = vi.fn(async () => {});
    const run = vi.fn(async () => ({ ok: true }));
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection,
      resolvePlan,
      run,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\u001b[B");
    await press(stdin, " ");
    await press(stdin, "\t");
    await press(stdin, "\r");

    await expect(session).resolves.toMatchObject({ status: "install" });
    expect(resolvePlan).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(persistSelection.mock.calls[0][0].plan).toBe(reviewedPlan);
    expect(reviewedPlan.selectedIds).toEqual(["Alpha", "Beta"]);
  });

  test("the unified session navigates Selection and Review in a 40x12 terminal", async () => {
    const { stdin, stdout, text } = ttyStreams(40, 12);
    const frame = () => screen(text, 40, 12);
    const reviewedPlan = plan(["Alpha", "Beta"]);
    reviewedPlan.rows[0].decision.targets = ["~/alpha-detail"];
    reviewedPlan.rows[1].decision.targets = ["~/beta-detail"];
    const persistSelection = vi.fn(async () => {});
    const run = vi.fn(async () => ({ ok: true }));
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection,
      resolvePlan: async () => ({ plan: reviewedPlan, rebuild: null }),
      run,
      stdin,
      stdout,
    });

    try {
      await vi.waitFor(() => expect(frame()).toContain("Alpha"));
      await press(stdin, "\u001b[B");
      await press(stdin, " ");
      await vi.waitFor(() => expect(frame()).toContain("Beta"));
      await press(stdin, "\r");
      await vi.waitFor(() => expect(frame()).toContain("~/alpha-detail"));
      await press(stdin, "\u001b[B");
      await vi.waitFor(() => expect(frame()).toContain("~/beta-detail"));
      expect(frame()).not.toContain("~/alpha-detail");
      expect(frame().split("\n").length).toBeLessThanOrEqual(12);
      await press(stdin, "\u001b");
      await expect(session).resolves.toEqual({ status: "cancelled", reason: "review" });
      expect(persistSelection).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    } finally {
      stdin.write("\u0003");
    }
  });

  test("a blocked plan exits explicitly instead of returning to the picker", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const persistSelection = vi.fn(async () => {});
    const run = vi.fn(async () => ({ ok: true }));
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection,
      resolvePlan: async () => ({
        plan: plan(["Alpha"], {
          canApply: false,
          blockers: [{ kind: "conflict", ids: ["Alpha"], message: "Conflicting selections: Alpha" }],
        }),
        rebuild: null,
      }),
      run,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("blocked \u2014 cannot apply"));
    expect(frame()).toContain("esc exit");
    expect(frame()).not.toContain("esc back");

    await press(stdin, "\r");
    expect(frame()).toContain("blocked \u2014 cannot apply");
    await press(stdin, "\u001b");

    await expect(session).resolves.toMatchObject({ status: "blocked" });
    expect(persistSelection).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test("Ctrl+C during install keeps the view until the run settles", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    let settled = false;
    const accounts = { plan: vi.fn() };
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async ({ onEvent, signal }) => {
        onEvent({ type: "status", taskId: "Alpha", status: "running" });
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        await new Promise((resolve) => setTimeout(resolve, 80));
        settled = true;
        return {};
      },
      accounts,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toMatch(/Alpha\s+installing/));
    await press(stdin, "\u0003");

    await expect(session).resolves.toMatchObject({
      status: "cancelled",
      reason: "install",
      summary: { status: "cancelled", cancelled: true },
    });
    expect(settled).toBe(true);
    expect(accounts.plan).not.toHaveBeenCalled();
  });

  test("skips the accounts stage when no follow-ups are relevant", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const accounts = { plan: vi.fn(async () => ({ items: [] })) };
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async () => ({ ok: true }),
      accounts,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\r");

    const result = await session;
    expect(result.status).toBe("install");
    expect(result.accounts).toBeUndefined();
    expect(accounts.plan).toHaveBeenCalledTimes(1);
  });

  test("does not open accounts when a failed install has no eligible follow-up", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const accounts = {
      plan: vi.fn(async () => ({ items: [] })),
      loginGh: vi.fn(),
    };
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async ({ onEvent }) => {
        onEvent({ type: "status", taskId: "Alpha", status: "failed" });
        return {};
      },
      accounts,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\r");

    const result = await session;
    expect(result.summary.status).toBe("failed");
    expect(accounts.plan).toHaveBeenCalledWith(expect.objectContaining({
      summary: expect.objectContaining({ status: "failed" }),
    }));
    expect(result.accounts).toBeUndefined();
    expect(accounts.loginGh).not.toHaveBeenCalled();
  });

  test("keeps the install result when optional accounts finish", async () => {
    const { stdin, stdout, text } = ttyStreams(80, 24);
    const frame = () => screen(text, 80, 24);
    const accounts = {
      plan: vi.fn(async () => ({
        items: [
          {
            id: "git-identity",
            kind: "git",
            title: "Git identity",
            status: "needs-attention",
            detail: "Global user.email missing.",
            git: { name: "Ada", email: null },
          },
        ],
      })),
    };
    const session = runSetupSession({
      catalog: fixtureCatalog(),
      persistSelection: async () => {},
      resolvePlan: async () => ({ plan: plan(), rebuild: null }),
      run: async () => ({ ok: true }),
      accounts,
      stdin,
      stdout,
    });

    await vi.waitFor(() => expect(frame()).toContain("Select the components to set up"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("enter apply"));
    await press(stdin, "\r");
    await vi.waitFor(() => expect(frame()).toContain("Accounts & access"));

    await press(stdin, "f");
    const result = await session;

    expect(result.status).toBe("install");
    expect(result.summary.status).toBe("succeeded");
    expect(result.accounts).toMatchObject({ status: "completed" });
  });
});
