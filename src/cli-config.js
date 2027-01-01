const HELP_FLAGS = new Set(["help", "--help", "-h"]);

export function getHelpText(executable = "suitup") {
  return `Usage: ${executable} [command [options]]

Interactive setup for macOS and Linux.

Commands:
  setup [--dry-run] [--extension <HTTPS URL>]
                 Choose, review, and apply setup choices (default)
  ghostty-theme  Write the Suitup Ghostty theme preset only
  diagnose [--fix] [--runs <N>]
                 Measure Zsh startup/reload speed and audit Suitup health
  help           Show this help

  --dry-run      Review the real plan without saving or applying it
  --extension    Fetch one trusted setup extension for this run
  --fix          With diagnose, run safe local maintenance (.zwc, WAL, fnm)
  --runs <N>     With diagnose, number of PTY benchmark runs (default: 3)

Run with no command for setup. Setup, ghostty-theme, and diagnose require an
interactive terminal; they exit with status 2 when no TTY is available.

Optional font presets are macOS-only: they install into ~/Library/Fonts
and print the exact font-family line for your Ghostty config.
The font presets themselves do not edit Ghostty config or change font size.`;
}

export function resolveCommand(input) {
  if (!input) {
    return "setup";
  }

  if (HELP_FLAGS.has(input)) {
    return "help";
  }

  return input;
}

export function parseSetupOptions(args) {
  let dryRun = false;
  let extensionUrl = null;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--dry-run" && !dryRun) {
      dryRun = true;
    } else if (arg === "--extension" && !extensionUrl) {
      const input = args[++index];
      const directHttps = /^https:\/\/[^/]/i.test(input ?? "") && !/[\p{Cc}\s\\#]/u.test(input);
      const url = directHttps && URL.canParse(input) ? new URL(input) : null;
      if (!url || url.username || url.password) {
        throw new Error("--extension requires one HTTPS URL without credentials or a fragment.");
      }
      extensionUrl = url;
    } else {
      throw new Error("Invalid or repeated setup option. Run `suitup setup --help`.");
    }
  }

  return { dryRun, extensionUrl };
}

export function parseDiagnoseOptions(args) {
  let fix = false;
  let runs = null;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--fix" && !fix) {
      fix = true;
    } else if (arg === "--runs" && runs === null) {
      const raw = args[++index];
      if (!/^[1-9]\d*$/.test(raw ?? "")) {
        throw new Error("--runs requires a positive integer.");
      }
      runs = Number(raw);
    } else {
      throw new Error("Invalid or repeated diagnose option. Run `suitup diagnose --help`.");
    }
  }

  return { fix, runs: runs ?? 3 };
}
