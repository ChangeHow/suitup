import { PassThrough } from "node:stream";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, renderToString } from "ink";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAccountsService } from "../src/setup/stages/accounts/accounts.js";
import { AccountsApp, AccountsView } from "../src/setup/stages/accounts/accounts-view.js";
import { visibleScreen } from "./helpers.js";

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
    env: { HOME: sandbox, PATH: sandbox },
    platform: "darwin",
    arch: "arm64",
  };
}

function fakeGitExecutable() {
  writeFileSync(join(sandbox, "git"), "#!/bin/sh\nexit 99\n", { mode: 0o755 });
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

function gitRunProcess({ name = null, email = null, ghAuth = false, configError = null } = {}) {
  fakeGitExecutable();
  const config = new Map();
  if (name) config.set("user.name", name);
  if (email) config.set("user.email", email);
  const calls = [];
  const runProcess = vi.fn(async (command, args) => {
    calls.push([command, ...args]);
    if (command === join(sandbox, "git")) {
      if (args[0] === "config" && args[1] === "--global") {
        if (args[2] === "--includes" && args[3] === "--get") {
          if (configError && args[4] === "user.email") throw configError;
          const value = config.get(args[4]);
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
  test("unselected tools and complete identities add no Git identity item", async () => {
    const runProcess = vi.fn();
    const accounts = createAccountsService({ context: context(), runProcess });

    expect(await accounts.plan({ selectedIds: ["shuttle"], summary: summary("git-cz") })).toEqual({ items: [] });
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

  test("uses identity fields from both global Git config locations", async () => {
    const xdg = join(sandbox, "xdg");
    const xdgConfig = join(xdg, "git", "config");
    mkdirSync(join(xdg, "git"), { recursive: true });
    writeFileSync(xdgConfig, "[user]\n\tname = Ada\n");
    writeFileSync(join(sandbox, ".gitconfig"), "[user]\n\temail = ada@example.test\n");
    fakeGitExecutable();
    const runProcess = vi.fn(async (_command, args, { env }) => {
      const contents = readFileSync(env.GIT_CONFIG_GLOBAL ?? join(sandbox, ".gitconfig"), "utf8");
      const key = args.at(-1).split(".")[1];
      const field = contents.split("\n").find((line) => line.trimStart().startsWith(`${key} = `));
      if (!field) throw Object.assign(new Error("missing"), { exitCode: 1, stderr: "" });
      return { stdout: field.split(" = ")[1] };
    });
    const ctx = context();
    ctx.env.XDG_CONFIG_HOME = xdg;
    const accounts = createAccountsService({ context: ctx, runProcess });
    expect(await accounts.plan({
      selectedIds: ["commitizen"],
      summary: summary("commitizen"),
    })).toEqual({ items: [] });
  });

  test("failed or skipped related tools do not trigger Git identity or a Git probe", async () => {
    const fake = gitRunProcess();
    const accounts = createAccountsService({ context: context(), runProcess: fake.runProcess });
    expect(await accounts.plan({
      selectedIds: ["commitizen", "gh"],
      summary: { tasks: [{ id: "commitizen", status: "failed" }, { id: "gh", status: "skipped" }] },
    })).toEqual({ items: [] });
    expect(fake.runProcess).not.toHaveBeenCalled();
  });

  test("GitHub CLI and Shuttle remain eligible after a partial failure without Git", async () => {
    const runProcess = vi.fn(async (command, args) => {
      expect([command, ...args]).toEqual(["gh", "auth", "status", "--hostname", "github.com"]);
      return { stdout: "" };
    });
    const accounts = createAccountsService({ context: context(), runProcess });
    const result = await accounts.plan({
      selectedIds: ["gh", "shuttle"],
      summary: { ...summary("gh", "shuttle"), status: "failed", failed: ["cursor-size"] },
    });
    expect(result.items.map(({ id, status }) => [id, status])).toEqual([
      ["github", "done"], ["ssh", "info"], ["shuttle-permissions", "info"],
    ]);
    expect(runProcess).toHaveBeenCalledTimes(1);
  });

  test("a config read failure is not treated as a missing field", async () => {
    const configError = Object.assign(new Error("git config failed"), {
      exitCode: 1,
      stderr: "error: unable to read global Git config",
    });
    const fake = gitRunProcess({ name: "Ada", configError });
    const accounts = createAccountsService({ context: context(), runProcess: fake.runProcess });
    expect(await accounts.plan({
      selectedIds: ["git-cz"],
      summary: summary("git-cz"),
    })).toEqual({ items: [] });
    expect(fake.runProcess).toHaveBeenCalledTimes(2);
  });

  test.skipIf(!existsSync("/usr/bin/git") || realpathSync("/usr/bin/git") !== "/usr/bin/git")(
    "does not execute Apple's Git launcher when Command Line Tools are unavailable",
    async () => {
      const runProcess = vi.fn(async () => { throw new Error("no active developer directory"); });
      const accounts = createAccountsService({
        context: { ...context(), env: { HOME: sandbox, PATH: "/usr/bin" } },
        runProcess,
      });
      expect(await accounts.plan({
        selectedIds: ["commitizen"],
        summary: summary("commitizen"),
      })).toEqual({ items: [] });
      expect(runProcess.mock.calls.map(([command, args]) => [command, args])).toEqual([
        ["/usr/bin/xcode-select", ["--print-path"]],
      ]);
    }
  );

  test("reviewed extension actions still require a successful overall run", async () => {
    const accounts = createAccountsService({ context: context() });
    const setupPlan = { rows: [{
      id: "extension-account",
      title: "Extension account",
      selected: true,
      decision: { action: "account" },
      extension: { account: { requires: [], script: "exit 0" }, source: { namespace: "test", host: "example.test" } },
    }] };
    expect(await accounts.plan({ setupPlan, summary: { status: "failed" } })).toEqual({ items: [] });
    expect((await accounts.plan({ setupPlan, summary: { status: "succeeded" } })).items[0].id).toBe("extension-account");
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
      ([command, ...args]) => command === join(sandbox, "git") && args[0] === "config" && args[2] !== "--includes"
    );
    expect(writes).toEqual([[join(sandbox, "git"), "config", "--global", "user.email", "ada@example.test"]]);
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

  test("ctrl+n and ctrl+p move the focused account like down and up", async () => {
    const { stdin, stdout } = ttyStreams();
    let text = "";
    stdout.on("data", (chunk) => { text += chunk; });
    const frame = () => visibleScreen(text, 80, 24).join("\n");
    const press = async (key) => {
      stdin.write(key);
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    const app = render(
      createElement(AccountsApp, {
        accounts: { plan: vi.fn(), loginGh: vi.fn() },
        initialPlan: { items },
        onDone: () => {},
      }),
      { stdin, stdout, exitOnCtrlC: false }
    );
    try {
      await vi.waitFor(() => expect(frame()).toContain("Global user.email missing"));
      await press("\u000e");
      await vi.waitFor(() => expect(frame()).toContain("Already signed in."));
      await press("\u000e");
      await vi.waitFor(() => expect(frame()).toContain("1 public key file"));
      await press("\u0010");
      await vi.waitFor(() => expect(frame()).toContain("Already signed in."));
    } finally {
      app.unmount();
      await app.waitUntilExit();
    }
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
