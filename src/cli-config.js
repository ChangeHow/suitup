const HELP_FLAGS = new Set(["help", "--help", "-h"]);

export function getHelpText(executable = "suitup") {
  return `Usage: ${executable} [command]

Interactive setup for macOS and Linux.

Commands:
  setup          Choose, review, and apply setup choices (default)
  ghostty-theme  Write the Suitup Ghostty theme preset only
  help           Show this help

Run with no command for setup. Setup and ghostty-theme both require an
interactive terminal; they exit with status 2 when no TTY is available.`;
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
