import { PassThrough } from "node:stream";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, renderToString } from "ink";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAccountsService } from "../src/setup/stages/accounts/accounts.js";
import { AccountsApp, AccountsView } from "../src/setup/stages/accounts/accounts-view.js";

let sandbox;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "suitup-accounts-"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

function context() {
  return {
    home: sandbox,
    env: { HOME: sandbox, PATH: "" },
    platform: "darwin",
    arch: "arm64",
  };
}

function ttyStreams() {
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = 80;
  stdout.rows = 24;
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  return { stdin, stdout };
}

function summary(...ids) {
  return { tasks: ids.map((id) => ({ id, status: "succeeded" })) };
}

function gitRunProcess({ name = null, email = null, ghAuth = false } = {}) {
  const config = new Map();
  if (name) config.set("user.name", name);
  if (email) config.set("user.email", email);
  const calls = [];
  const runProcess = vi.fn(async (command, args) => {
    calls.push([command, ...args]);
    if (command === "git") {
      if (args[0] === "config" && args[1] === "--global") {
        if (args[2] === "--get") {
          const value = config.get(args[3]);
          if (!value) {
            const error = new Error("exit 1");
            error.exitCode = 1;
            throw error;
          }
          return { stdout: `${value}\n`, stderr: "" };
        }
        config.set(args[2], args[3]);
        return { stdout: "", stderr: "" };
      }
    }
    if (command === "gh" && args[0] === "auth" && args[1] === "status") {
      if (ghAuth) return { stdout: "", stderr: "" };
      const error = new Error("not logged in");
      error.exitCode = 1;
      throw error;
    }
    throw new Error(`unexpected command: ${command}`);
  });
  return { runProcess, calls, config };
}

describe("accounts service", () => {
  test("all-empty selections and complete identities add no items and run nothing", async () => {
    const runProcess = vi.fn();
    const accounts = createAccountsService({ context: context(), runProcess });

    expect(await accounts.plan({ selectedIds: [], summary: null })).toEqual({ items: [] });
    expect(runProcess).not.toHaveBeenCalled();

    const complete = gitRunProcess({ name: "Ada", email: "ada@example.test" });
    const completeAccounts = createAccountsService({
      context: context(),
      runProcess: complete.runProcess,
    });
    expect(
      await completeAccounts.plan({
        selectedIds: ["commitizen"],
        summary: summary("commitizen"),
      })
    ).toEqual({ items: [] });
  });

  test("reports partial Git identity and writes only the missing field", async () => {
    const fake = gitRunProcess({ name: "Ada" });
    const accounts = createAccountsService({
      context: context(),
      runProcess: fake.runProcess,
    });

    const plan = await accounts.plan({
      selectedIds: ["git-cz"],
      summary: summary("git-cz"),
    });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({
      id: "git-identity",
      status: "needs-attention",
      git: { name: "Ada", email: null },
    });

    await accounts.saveGitIdentity({ email: "ada@example.test" });

    const writes = fake.calls.filter(
      ([command, ...args]) => command === "git" && args[0] === "config" && args[1] === "--global" && args[2] !== "--get"
    );
    expect(writes).toEqual([["git", "config", "--global", "user.email", "ada@example.test"]]);
    expect(fake.config.get("user.name")).toBe("Ada");
    expect(fake.config.get("user.email")).toBe("ada@example.test");
  });

  test("reports GitHub auth, read-only SSH presence, and Shuttle manual instructions", async () => {
    mkdirSync(join(sandbox, ".ssh"));
    const pub = join(sandbox, ".ssh", "id_ed25519.pub");
    writeFileSync(pub, "ssh-ed25519 not-a-real-key\n");
    const fake = gitRunProcess({
      name: "Ada",
      email: "ada@example.test",
      ghAuth: true,
    });
    const accounts = createAccountsService({
      context: context(),
      runProcess: fake.runProcess,
    });

    const plan = await accounts.plan({
      selectedIds: ["gh", "shuttle"],
      summary: summary("gh", "shuttle"),
    });

    expect(plan.items.map((item) => [item.id, item.status, item.kind])).toEqual([
      ["github", "done", "gh"],
      ["ssh", "info", "ssh"],
      ["shuttle-permissions", "info", "shuttle"],
    ]);
    expect(plan.items.find((item) => item.id === "ssh").detail).toContain("1 public key file");
    expect(plan.items.find((item) => item.id === "shuttle-permissions").detail).toContain(
      "shuttle mcp"
    );
    expect(readFileSync(pub, "utf8")).toBe("ssh-ed25519 not-a-real-key\n");
  });

  test("GitHub login is only attempted when explicitly called and rechecks status", async () => {
    let authenticated = false;
    const runProcess = vi.fn(async (command, args) => {
      if (command === "gh" && args[0] === "auth" && args[1] === "status") {
        if (authenticated) return { stdout: "", stderr: "" };
        const error = new Error("not logged in");
        error.exitCode = 1;
        throw error;
      }
      throw new Error(`unexpected command: ${command}`);
    });
    const spawnForeground = vi.fn(async () => {
      authenticated = true;
      return { status: 0 };
    });
    const suspendTerminal = vi.fn(async (callback) => callback());
    const accounts = createAccountsService({
      context: context(),
      runProcess,
      spawnForeground,
    });

    const before = await accounts.plan({ selectedIds: ["gh"], summary: summary("gh") });
    expect(before.items.find((item) => item.id === "github").status).toBe("needs-attention");
    expect(spawnForeground).not.toHaveBeenCalled();

    const result = await accounts.loginGh({ suspendTerminal });

    expect(suspendTerminal).toHaveBeenCalledTimes(1);
    expect(spawnForeground).toHaveBeenCalledWith(
      "gh",
      ["auth", "login", "--hostname", "github.com", "--web", "--skip-ssh-key"],
      expect.objectContaining({ stdio: "inherit" })
    );
    expect(result.authenticated).toBe(true);
  });
});

describe("accounts view", () => {
  const items = [
    {
      id: "git-identity",
      kind: "git",
      title: "Git identity",
      status: "needs-attention",
      detail: "Global user.email missing. Enter fills only the missing fields.",
      git: { name: "Ada", email: null },
    },
    { id: "github", kind: "gh", title: "GitHub CLI", status: "done", detail: "Already signed in." },
    {
      id: "ssh",
      kind: "ssh",
      title: "SSH keys",
      status: "info",
      detail: "1 public key file in ~/.ssh.",
    },
    {
      id: "shuttle-permissions",
      kind: "shuttle",
      title: "Shuttle permissions",
      status: "info",
      detail:
        "Grant Accessibility and Screen Recording to ~/Applications/Loomhand/Shuttle.app, then run \"shuttle mcp\" yourself.",
    },
  ];

  test("shows action hints and combined finish keys at 80x24 and 100x32", () => {
    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = renderToString(
        createElement(AccountsView, {
          items,
          focusIndex: 0,
          columns,
          rows,
        }),
        { columns }
      );
      const lines = output.split("\n");

      expect(output).toContain("needs attention");
      expect(output).toContain("done");
      expect(output).toContain("read-only");
      expect(output).toContain("manual");
      expect(output).toContain("enter edit");
      expect(output).toContain("s skip");
      expect(output).toContain("f finish");
      expect(output).toContain("esc / ctrl-c finish");
      expect(output).not.toContain("enter act");
      expect(output).not.toContain("esc finish");
      expect(output).not.toContain("ctrl-c finish  \u00b7");
      expect(lines.length).toBeLessThanOrEqual(rows);
    }
  });

  test("omits enter for manual/read-only rows and keeps their guidance", () => {
    for (const [columns, rows] of [[80, 24], [100, 32]]) {
      const output = renderToString(
        createElement(AccountsView, {
          items,
          focusIndex: 3,
          columns,
          rows,
        }),
        { columns }
      );

      expect(output).not.toContain("enter edit");
      expect(output).not.toContain("enter sign in");
      expect(output).toContain("shuttle mcp");
      expect(output).toContain("s skip  \u00b7  f finish  \u00b7  esc / ctrl-c finish");
    }
  });

  test("uses enter sign in only for a GitHub row that needs attention", () => {
    const needsAttention = items.map((item) =>
      item.id === "github"
        ? { ...item, status: "needs-attention", detail: "Not signed in." }
        : item
    );
    const output = renderToString(
      createElement(AccountsView, {
        items: needsAttention,
        focusIndex: 1,
        columns: 80,
        rows: 24,
      }),
      { columns: 80 }
    );

    expect(output).toContain("enter sign in");
    expect(output).toContain("esc / ctrl-c finish");
  });

  test("finish writes nothing and does not start login; Enter is the explicit login action", async () => {
    const loginGh = vi.fn(async () => ({ installed: true, authenticated: true }));
    const accounts = { loginGh, plan: vi.fn() };
    const initialPlan = {
      items: [
        {
          id: "github",
          kind: "gh",
          title: "GitHub CLI",
          status: "needs-attention",
          detail: "Not signed in.",
          gh: { installed: true, authenticated: false },
        },
      ],
    };

    const first = ttyStreams();
    let finishWithoutEnter;
    const doneOne = new Promise((resolve) => {
      finishWithoutEnter = resolve;
    });
    const firstApp = render(
      createElement(AccountsApp, {
        accounts,
        initialPlan,
        onDone: finishWithoutEnter,
      }),
      { stdin: first.stdin, stdout: first.stdout, exitOnCtrlC: false }
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    first.stdin.write("f");
    await expect(doneOne).resolves.toMatchObject({ status: "completed" });
    firstApp.unmount();
    await firstApp.waitUntilExit();
    expect(loginGh).not.toHaveBeenCalled();

    const second = ttyStreams();
    let finishWithEnter;
    const doneTwo = new Promise((resolve) => {
      finishWithEnter = resolve;
    });
    const secondApp = render(
      createElement(AccountsApp, {
        accounts,
        initialPlan,
        onDone: finishWithEnter,
      }),
      { stdin: second.stdin, stdout: second.stdout, exitOnCtrlC: false }
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    second.stdin.write("\r");
    await vi.waitFor(() => expect(loginGh).toHaveBeenCalledTimes(1));
    second.stdin.write("f");
    const outcome = await doneTwo;
    secondApp.unmount();
    await secondApp.waitUntilExit();

    expect(outcome.status).toBe("completed");
    expect(outcome.items[0].status).toBe("done");
  });
});
