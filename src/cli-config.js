const HELP_FLAGS = new Set(["help", "--help", "-h"]);

export function getHelpText(executable = "suitup") {
  return `Usage: ${executable} [command [options]]

Interactive setup for macOS and Linux.

Commands:
  setup [--dry-run] [--extension <HTTPS URL>]
                 Choose, review, and apply setup choices (default)
  ghostty-theme  Write the Suitup Ghostty theme preset only
  help           Show this help

  --dry-run      Review the real plan without saving or applying it
  --extension    Fetch one trusted setup extension for this run

Run with no command for setup. Setup and ghostty-theme both require an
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
