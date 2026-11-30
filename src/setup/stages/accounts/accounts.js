import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { runProcess as runProcessDefault } from "../../../steps/software/process.js";

function accountEnv(context) {
  return {
    ...context.env,
    HOME: context.home,
    GIT_CONFIG_NOSYSTEM: "1",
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

function executablePath(path) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile() ? realpathSync(path) : null;
  } catch {
    return null;
  }
}

async function gitExecutable(runProcess, context, env) {
  for (const directory of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const candidate = resolve(context.home, directory, "git");
    const executable = executablePath(candidate);
    if (!executable) continue;
    if (context.platform !== "darwin" || executable !== "/usr/bin/git") return candidate;

    // Apple's launcher can open the Command Line Tools installer. Query the
    // selected developer directory without running the launcher (or xcrun).
    try {
      const { stdout } = await runProcess("/usr/bin/xcode-select", ["--print-path"], { env });
      const developer = stdout.trim();
      if (isAbsolute(developer)) {
        const git = join(developer, "usr", "bin", "git");
        const resolved = executablePath(git);
        if (resolved && resolved !== "/usr/bin/git") return git;
      }
    } catch {
      // No usable developer directory; a later PATH entry may contain Git.
    }
  }
  return null;
}

async function readGitValue(runProcess, command, options, key) {
  try {
    const result = await runProcess(command, ["config", "--global", "--includes", "--get", key], options);
    if (result.stderr?.trim()) throw new Error("Could not read global Git config");
    return result.stdout.trim();
  } catch (error) {
    // A normal missing key returns 1 without diagnostics. Invalid, unreadable,
    // or otherwise failed configuration reads must never become missing keys.
    if (error?.exitCode === 1 && !error.stderr?.trim()) return null;
    throw error;
  }
}

function gitReadOptions(options) {
  const { env } = options;
  if (env.GIT_CONFIG_GLOBAL !== undefined) return [options];
  const xdgConfig = join(env.XDG_CONFIG_HOME || join(env.HOME, ".config"), "git", "config");
  if (!lstatSync(xdgConfig, { throwIfNoEntry: false })) return [options];

  // `git config --global` picks one file for editing, but Git reads both
  // global files for commits, with ~/.gitconfig taking precedence.
  return [xdgConfig, join(env.HOME, ".gitconfig")].map((file) => ({
    ...options,
    env: { ...env, GIT_CONFIG_GLOBAL: file },
  }));
}

async function inspectGitIdentity(runProcess, context) {
  const env = { ...accountEnv(context), GIT_TERMINAL_PROMPT: "0" };
  const command = await gitExecutable(runProcess, context, env);
  if (!command) return null;
  const options = { env, cwd: context.home };
  try {
    let name = null;
    let email = null;
    for (const source of gitReadOptions(options)) {
      name = (await readGitValue(runProcess, command, source, "user.name")) ?? name;
      email = (await readGitValue(runProcess, command, source, "user.email")) ?? email;
    }
    return { command, options, name: name || null, email: email || null };
  } catch {
    return null;
  }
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
    const ready = (id) => selectedIds.includes(id) && taskStatus(summary, id) === "succeeded";

    if (["commitizen", "git-cz", "gh"].some(ready)) {
      const identity = await inspectGitIdentity(runProcess, context);
      if (identity && (!identity.name || !identity.email)) {
        const missing = [!identity.name && "name", !identity.email && "email"].filter(Boolean);
        items.push({
          id: "git-identity",
          kind: "git",
          title: "Git identity",
          status: "needs-attention",
          detail: `Global ${missing.map((field) => `user.${field}`).join(" / ")} missing. Enter fills only the missing fields.`,
          git: { name: identity.name, email: identity.email },
        });
      }
    }

    if (ready("gh")) {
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

    if (ready("shuttle")) {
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
    // Reviewed extension scripts still require a successful installation.
    if (summary?.status !== "succeeded") return { items };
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
    if (!current) throw new Error("Could not read global Git identity");
    const writes = [];
    if (!current.name && typeof name === "string" && name.trim()) {
      writes.push(["user.name", name.trim()]);
    }
    if (!current.email && typeof email === "string" && email.trim()) {
      writes.push(["user.email", email.trim()]);
    }
    for (const [key, value] of writes) {
      await runProcess(current.command, ["config", "--global", key, value], current.options);
    }
    const saved = await inspectGitIdentity(runProcess, context);
    if (!saved?.name || !saved.email) throw new Error("Global Git identity is incomplete");
    return { name: saved.name, email: saved.email };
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
