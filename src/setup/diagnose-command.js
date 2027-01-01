import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const DIAGNOSE_SCRIPT_PATH = fileURLToPath(
  new URL("../../scripts/diagnose-zsh.sh", import.meta.url)
);

const FIXABLE_WARN_PATTERN = /\[WARN\][^\n]*--fix/;

function stripAnsi(text) {
  return String(text).replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, "");
}

export function hasFixableWarnings(output) {
  return FIXABLE_WARN_PATTERN.test(stripAnsi(output));
}

export function runDiagnoseScript({
  context,
  fix = false,
  runs = 3,
  stdout = process.stdout,
  stderr = process.stderr,
  signal,
} = {}) {
  const args = [DIAGNOSE_SCRIPT_PATH];
  if (fix) args.push("--fix");
  args.push("--runs", String(runs));

  const env = {
    ...(context?.env ?? process.env),
    ...(context?.home ? { HOME: context.home } : {}),
  };

  return new Promise((resolve, reject) => {
    const child = spawn("zsh", args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    });

    let captured = "";
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      captured += text;
      stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr.write(chunk);
    });
    child.on("error", (error) => {
      if (error?.name === "AbortError" || error?.code === "ABORT_ERR") {
        resolve({ exitCode: 130, output: captured, aborted: true });
        return;
      }
      reject(error);
    });
    child.on("close", (code, termSignal) => {
      resolve({
        exitCode: code ?? (termSignal ? 130 : 1),
        output: captured,
        aborted: termSignal === "SIGINT",
      });
    });
  });
}

/**
 * Run Zsh startup/reload diagnosis and optionally offer safe local maintenance
 * (--fix) when fixable issues are found.
 */
export async function runDiagnose({
  context,
  fix = false,
  runs = 3,
  confirmAction,
  stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  signal,
  interactive = true,
  runner = runDiagnoseScript,
} = {}) {
  const initial = await runner({ context, fix, runs, stdout, stderr, signal });
  if (initial.aborted || initial.exitCode !== 0 || fix) {
    return {
      status: fix && initial.exitCode === 0 ? "fixed" : "diagnosed",
      exitCode: initial.exitCode,
    };
  }

  if (!interactive || typeof confirmAction !== "function" || !hasFixableWarnings(initial.output)) {
    return { status: "diagnosed", exitCode: 0 };
  }

  const confirmed = await confirmAction({
    title: "Zsh maintenance",
    description: [
      "Fixable local Zsh performance issues were found above.",
      "",
      "Safe maintenance (--fix) will:",
      "  - Compile missing or stale .zwc bytecode for plugins and cached tool inits",
      "  - Checkpoint oversized Atuin SQLite WAL files (when sqlite3 is available)",
      "  - Remove dead fnm_multishells directories owned by exited shells",
      "",
      "Personal files in ~/.config/zsh/local/ and secrets are never modified.",
    ].join("\n"),
    confirmLabel: "Run maintenance",
    cancelLabel: "Skip",
    stdin,
    stdout,
  });

  if (!confirmed) {
    return { status: "diagnosed", exitCode: 0 };
  }

  const fixed = await runner({ context, fix: true, runs, stdout, stderr, signal });
  return {
    status: fixed.exitCode === 0 ? "fixed" : "diagnosed",
    exitCode: fixed.exitCode,
  };
}
