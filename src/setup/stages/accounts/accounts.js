import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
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

/**
 * Read-only account status plus the two explicit actions Suitup may perform:
 * fill a missing global Git identity field, or start the official gh login.
 * It never creates SSH keys, grants permissions, or launches Shuttle.
 */
export function createAccountsService({
  context,
  runProcess = runProcessDefault,
  spawnForeground = spawnSync,
} = {}) {
  if (!context || typeof context.home !== "string") {
    throw new TypeError("createAccountsService requires a context with a home");
  }

  async function plan({ selectedIds = [], summary = null } = {}) {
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

  return { plan, saveGitIdentity, loginGh };
}
