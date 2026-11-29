import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { runProcess as runProcessDefault } from "../../../steps/software/process.js";

function accountEnv(context) {
  return {
    ...context.env,
    HOME: context.home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(context.home, ".gitconfig"),
  };
}

function localGh(context) {
  return join(context.home, ".local", "bin", "gh");
}

function shuttleAppDir(context) {
  return context.env.SHUTTLE_APP_DIR || join(context.home, "Applications", "Loomhand");
}

function shuttleAppPath(context) {
  return join(shuttleAppDir(context), "Shuttle.app");
}

async function readGitValue(runProcess, context, key) {
  try {
    const result = await runProcess("git", ["config", "--global", "--get", key], {
      env: accountEnv(context),
    });
    const value = String(result?.stdout ?? "").trim();
    return { value: value || null, available: true };
  } catch (error) {
    const missingBinary = error?.code === "ENOENT" || /ENOENT/.test(error?.message ?? "");
    return { value: null, available: !missingBinary };
  }
}

async function inspectGitIdentity(runProcess, context) {
  const name = await readGitValue(runProcess, context, "user.name");
  const email = await readGitValue(runProcess, context, "user.email");
  return {
    available: name.available || email.available,
    name: name.value,
    email: email.value,
  };
}

async function inspectGh(runProcess, context) {
  const command = existsSync(localGh(context)) ? localGh(context) : "gh";
  try {
    await runProcess(command, ["auth", "status", "--hostname", "github.com"], {
      env: accountEnv(context),
    });
    return { installed: true, authenticated: true };
  } catch (error) {
    const missingBinary = error?.code === "ENOENT" || /ENOENT/.test(error?.message ?? "");
    return { installed: !missingBinary, authenticated: false };
  }
}

function inspectSsh(context) {
  try {
    const names = readdirSync(join(context.home, ".ssh"))
      .filter((name) => name.endsWith(".pub"))
      .sort();
    return { count: names.length, names: names.slice(0, 3) };
  } catch {
    return { count: 0, names: [] };
  }
}

function taskStatus(summary, id) {
  for (const key of ["tasks", "rows", "results"]) {
    if (!Array.isArray(summary?.[key])) continue;
    const row = summary[key].find((item) => item?.id === id);
    if (row) return row.status;
  }
  return null;
}

function extensionEnv(context) {
  return {
    ...context.env,
    HOME: context.home,
    PATH: [join(context.home, ".local", "bin"), context.env?.PATH].filter(Boolean).join(delimiter),
  };
}

function missingExecutables(requires, context, env) {
  const directories = env.PATH.split(delimiter);
  return requires.filter((name) => !directories.some((directory) => {
    const path = resolve(context.home, directory, name);
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch {
      return false;
    }
  }));
}

/**
 * Read-only account status and explicit follow-ups. Suitup's built-in actions
 * never create SSH keys, grant permissions, or launch Shuttle.
 */
export function createAccountsService({
  context,
  runProcess = runProcessDefault,
  spawnForeground = spawnSync,
} = {}) {
  if (!context || typeof context.home !== "string") {
    throw new TypeError("createAccountsService requires a context with a home");
  }
  const extensionActions = new Map();

  async function plan({ selectedIds = [], summary = null, setupPlan = null } = {}) {
    const items = [];
    const gitRelevant = selectedIds.some((id) => ["commitizen", "git-cz", "gh"].includes(id));

    if (gitRelevant) {
      const identity = await inspectGitIdentity(runProcess, context);
      if (!identity.available) {
        items.push({
          id: "git-identity",
          kind: "git",
          title: "Git identity",
          status: "needs-attention",
          detail: "git is not available in this environment.",
          git: identity,
        });
      } else if (!identity.name || !identity.email) {
        const missing = [!identity.name && "name", !identity.email && "email"].filter(Boolean);
        items.push({
          id: "git-identity",
          kind: "git",
          title: "Git identity",
          status: "needs-attention",
          detail: `Global ${missing.map((field) => `user.${field}`).join(" / ")} missing. Enter fills only the missing fields.`,
          git: identity,
        });
      }
    }

    const ghAvailable = selectedIds.includes("gh") && taskStatus(summary, "gh") === "succeeded";
    if (ghAvailable) {
      const gh = await inspectGh(runProcess, context);
      items.push({
        id: "github",
        kind: "gh",
        title: "GitHub CLI",
        status: gh.authenticated ? "done" : "needs-attention",
        detail: gh.authenticated
          ? "Already signed in."
          : "Not signed in. Enter starts the official GitHub login; s skips.",
        gh,
      });
      const ssh = inspectSsh(context);
      items.push({
        id: "ssh",
        kind: "ssh",
        title: "SSH keys",
        status: "info",
        detail:
          ssh.count > 0
            ? `${ssh.count} public key file${ssh.count === 1 ? "" : "s"} in ~/.ssh.`
            : "No public key files in ~/.ssh. Suitup does not create or upload keys.",
        ssh,
      });
    }

    if (selectedIds.includes("shuttle") && taskStatus(summary, "shuttle") === "succeeded") {
      const app = shuttleAppPath(context);
      items.push({
        id: "shuttle-permissions",
        kind: "shuttle",
        title: "Shuttle permissions",
        status: "info",
        detail: `Grant Accessibility and Screen Recording to ${app}, then run "shuttle mcp" yourself. Suitup did not launch Shuttle or grant permissions.`,
        shuttle: { app },
      });
    }

    extensionActions.clear();
    for (const row of setupPlan?.rows ?? []) {
      const action = row.extension?.account;
      if (!action || !row.selected || row.decision.action === "skip") continue;
      if (row.decision.action !== "account" && taskStatus(summary, row.id) !== "succeeded") continue;

      extensionActions.set(row.id, action);
      const missing = missingExecutables(action.requires, context, extensionEnv(context));
      const { namespace, host } = row.extension.source;
      items.push({
        id: row.id,
        kind: "extension",
        title: row.title,
        status: "needs-attention",
        detail: missing.length
          ? `Missing: ${missing.join(", ")}. Install these prerequisites or skip.`
          : `Extension ${namespace} (${host}). Enter runs the reviewed script as your user; s skips.`,
      });
    }

    return { items };
  }

  async function saveGitIdentity({ name, email } = {}) {
    const current = await inspectGitIdentity(runProcess, context);
    if (!current.available) throw new Error("git is not available");
    const writes = [];
    if (!current.name && typeof name === "string" && name.trim()) {
      writes.push(["user.name", name.trim()]);
    }
    if (!current.email && typeof email === "string" && email.trim()) {
      writes.push(["user.email", email.trim()]);
    }
    for (const [key, value] of writes) {
      await runProcess("git", ["config", "--global", key, value], {
        env: accountEnv(context),
      });
    }
    return inspectGitIdentity(runProcess, context);
  }

  async function loginGh({ suspendTerminal } = {}) {
    if (typeof suspendTerminal !== "function") {
      throw new TypeError("loginGh requires suspendTerminal");
    }
    const command = existsSync(localGh(context)) ? localGh(context) : "gh";
    await suspendTerminal(async () => {
      const result = await spawnForeground(
        command,
        ["auth", "login", "--hostname", "github.com", "--web", "--skip-ssh-key"],
        { stdio: "inherit", env: accountEnv(context) }
      );
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error(`gh auth login exited with status ${result.status}`);
      }
    });
    return inspectGh(runProcess, context);
  }

  async function runExtensionAction(id, { suspendTerminal } = {}) {
    const action = extensionActions.get(id);
    if (!action || typeof suspendTerminal !== "function") {
      throw new Error("No reviewed extension action is available.");
    }
    const env = extensionEnv(context);
    const missing = missingExecutables(action.requires, context, env);
    if (missing.length) throw new Error(`Missing executable${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);

    const directory = await mkdtemp(join(tmpdir(), "suitup-account-"));
    try {
      const script = join(directory, "action.sh");
      await writeFile(script, action.script, { mode: 0o600, flag: "wx" });
      await suspendTerminal(async () => {
        const result = await spawnForeground("/bin/sh", [script], {
          stdio: "inherit",
          env,
          cwd: context.home,
        });
        if (result.error) throw new Error("Could not start the extension script.");
        if (result.signal) throw new Error(`Extension script interrupted (${result.signal}).`);
        if (result.status !== 0) throw new Error(`Extension script exited with status ${result.status}.`);
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  return { plan, saveGitIdentity, loginGh, runExtensionAction };
}
