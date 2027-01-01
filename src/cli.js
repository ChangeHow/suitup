#!/usr/bin/env node

import { closeSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkNodeVersion } from "./utils/node-version.js";
import { getHelpText, parseDiagnoseOptions, parseSetupOptions, resolveCommand } from "./cli-config.js";
import { runSetupFlow } from "./setup-flow.js";
import { runGhosttyTheme } from "./setup/theme-command.js";

/**
 * A public command needs a real controlling terminal that can be read and
 * written. `isTTY` alone is not enough: the process may have no controlling
 * terminal even when both streams look interactive.
 */
export function hasInteractiveTty({ stdin = process.stdin, stdout = process.stdout } = {}) {
  if (!stdin?.isTTY || !stdout?.isTTY) return false;

  let descriptor;
  try {
    descriptor = openSync("/dev/tty", "r+");
    closeSync(descriptor);
    return true;
  } catch {
    if (descriptor !== undefined) closeSync(descriptor);
    return false;
  }
}

function createContext(io, argv) {
  return {
    home: io.home ?? process.env.HOME ?? homedir(),
    env: io.env ?? process.env,
    platform: io.platform ?? process.platform,
    arch: io.arch ?? process.arch,
    argv,
  };
}

function printBlockers(plan, stderr) {
  stderr.write("suitup: the plan has blockers and was not applied.\n");
  for (const blocker of plan.blockers) {
    stderr.write(`  - ${blocker.message}\n`);
  }
}

/**
 * The install stage is the first post-confirm step: the accepted selection has
 * just been saved, and every write from here on belongs to the install
 * (backup, rebuild, tasks, restore, summary). Entering it is the moment the
 * process must stop letting Ctrl-C end it, so `onInstallStart` runs before the
 * install view is mounted. Leaving it without an interrupt hands Ctrl-C back
 * to the normal policy after the single setup viewport has closed; an
 * interrupted install keeps the hold until the process exits, so the status
 * main() decides survives later Ctrl-C presses.
 *
 * Both hooks are optional, so a programmatic caller never gets a process
 * listener unless it asks for one.
 */
function withInstallLifecycle(ui, { onInstallStart, onInstallEnd } = {}) {
  if (typeof onInstallStart !== "function") return ui;
  return {
    ...ui,
    async runSetupSession(options) {
      let started = false;
      const result = await ui.runSetupSession({
        ...options,
        onInstallStart: () => {
          started = true;
          onInstallStart();
        },
      });
      if (
        started &&
        !(result?.status === "cancelled" && result?.reason === "install")
      ) {
        onInstallEnd?.();
      }
      return result;
    },
  };
}

/** Map a completed setup result to the public exit status. */
export function exitCodeForResult(result) {
  if (result?.status === "cancelled") {
    return result.reason === "install" ? 130 : 0;
  }
  if (result?.status === "diagnosed" || result?.status === "fixed") {
    return result.exitCode ?? 0;
  }
  if (result?.status === "blocked") return 2;
  if (result?.status === "failed") return 1;
  return 0;
}

/**
 * Run the public CLI and return its exit code.
 *
 * `setup` (also the bare command), `ghostty-theme`, and `diagnose` are public.
 * All require a TTY before any module that writes user state is loaded.
 */
export async function main(argv = process.argv, io = {}) {
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const command = resolveCommand(argv[2]);
  const args = argv.slice(3);

  if (command === "help" || (
    (command === "setup" || command === "diagnose" || command === "ghostty-theme") &&
    args.length === 1 &&
    ["--help", "-h"].includes(args[0])
  )) {
    stdout.write(`${getHelpText()}\n`);
    return 0;
  }

  if (command !== "setup" && command !== "ghostty-theme" && command !== "diagnose") {
    stderr.write(`suitup: unknown command: ${argv[2] ?? ""}\n`);
    stderr.write("Run `suitup --help` to see the available commands.\n");
    return 2;
  }

  let options;
  try {
    if (command === "setup") options = parseSetupOptions(args);
    else if (command === "diagnose") options = parseDiagnoseOptions(args);
    else if (args.length > 0) throw new Error("ghostty-theme does not take options.");
  } catch (error) {
    stderr.write(`suitup: ${error.message}\n`);
    return 2;
  }

  if (!hasInteractiveTty({ stdin, stdout })) {
    stderr.write(
      "suitup: this command needs an interactive terminal that can be read and written.\n" +
        "Run suitup directly from a terminal; no changes were made.\n"
    );
    return 2;
  }

  const context = createContext(io, argv);

  try {
    if (command === "ghostty-theme") {
      const { confirmAction } = await import("./setup/stages/session.js");
      await runGhosttyTheme({ context, confirmAction, stdin, stdout });
      return 0;
    }

    if (command === "diagnose") {
      const [{ confirmAction }, { runDiagnose }] = await Promise.all([
        import("./setup/stages/session.js"),
        import("./setup/diagnose-command.js"),
      ]);
      const result = await runDiagnose({
        context,
        fix: options.fix,
        runs: options.runs,
        confirmAction,
        stdin,
        stdout,
        stderr,
        signal: io.signal,
      });
      return result.exitCode ?? 0;
    }

    let extension = null;
    if (options.extensionUrl) {
      const { fetchExtension } = await import("./setup/extension.js");
      extension = await fetchExtension(options.extensionUrl, io.signal);
    }
    const { createSetupRuntime } = await import("./setup/runtime.js");
    const runtime = createSetupRuntime({ context, extension });
    const result = await runSetupFlow({
      context,
      engine: runtime.engine,
      ui: withInstallLifecycle(runtime.ui, io),
      catalog: runtime.catalog,
      dryRun: options.dryRun,
      managedZshFiles: runtime.managedZshFiles,
      restoreZshStartup: runtime.restoreZshStartup,
      stdin,
      stdout,
      stderr,
      signal: io.signal,
    });

    if (result.status === "blocked") {
      printBlockers(result.plan, stderr);
    }
    return exitCodeForResult(result);
  } catch (error) {
    if (error?.name === "AbortError" || error?.code === "ABORT_ERR") {
      stderr.write("suitup: cancelled; no further changes were made.\n");
      return 130;
    }
    stderr.write(`suitup: ${error?.message ?? String(error)}\n`);
    return 1;
  }
}

const isDirectRun = process.argv[1]
  ? resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isDirectRun) {
  checkNodeVersion();
  // In cooked mode Ctrl-C is SIGINT rather than an Ink input event. Cancel
  // the same install session during terminal handoffs and let it finish
  // cleanup and return 130 instead of terminating the process here.
  const interrupt = new AbortController();
  const cancelInstall = () => interrupt.abort();
  main(process.argv, {
    signal: interrupt.signal,
    onInstallStart: () => process.on("SIGINT", cancelInstall),
    onInstallEnd: () => process.off("SIGINT", cancelInstall),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
