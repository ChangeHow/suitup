"""Executable PTY acceptance scenarios for the integrated suitup CLI.

Picker order and defaults are read from the actual setup catalog and picker.
Manual-skip fixtures use still-manual tools.

Keys: up/down/left/right/enter/esc/space/tab/shift-tab/ctrl-c or literal text.
$HOME in write_file/assert_file paths resolves to the sandbox home.
Everything runs offline: PATH doubles + fetch stub; delayed 503 downloads
keep tasks running long enough to drive the concurrent install view.
"""

import json
import os
import subprocess


def _catalog_facts():
    """Load the real selectable order, including nested options."""
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
    return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", """
      import { loadCatalog } from "./src/setup/catalog.js";
      import { resolveInitialSelection, selectionTree } from "./src/setup/stages/options/selection.js";
      const catalog = loadCatalog({ platform: "darwin" });
      console.log(JSON.stringify([
        selectionTree(catalog).entries.map(({ entry }) => entry.id),
        resolveInitialSelection({ catalog }).selectedIds,
      ]));
    """], cwd=repo, text=True))


ENTRY_ORDER, DEFAULT_IDS = _catalog_facts()
INDEX = {entry: i for i, entry in enumerate(ENTRY_ORDER)}


def idx(entry_id):
    return INDEX[entry_id]


PERSONAL_SECRETS = "# personal secrets fixture — must survive every rebuild\nexport SUITUP_ACC_SECRET=do-not-lose-me\n"
PERSONAL_ALIAS_LINE = "alias acc-proof='personal fixture line'\n"
# injected into MANAGED .zshrc: must disappear when zsh-config regenerates it,
# and come back byte-identical when an interrupted clean rebuild is restored
MANAGED_ZSHRC_INJECTION = "# acc-managed-injection must vanish on regeneration\n"
# injected into OWNED shared/aliases.zsh with aliases elected off in the clean
# run: the file is removed and stays removed (observed clean contract)
OWNED_SHARED_INJECTION = "# acc-owned-injection elected-off probe\n"
# Clean & Install action disclosure (src/setup/stages/options/clean-confirm.js). Whitespace
# flexible so a terminal wrap inside the phrase still matches.
CLEAN_DISCLOSURE = r"selected\s+items\s+are\s+rebuilt"

# The shipped picker lists each default after its prerequisites. Uncheck the
# dependents first so that every prerequisite can be removed.
_CLEAR_DEFAULTS = [
    {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
    {"op": "expect", "pattern": rf"{len(DEFAULT_IDS)} selected", "timeout": 10},
]
_pos = 0
for _idx in sorted((idx(entry) for entry in DEFAULT_IDS), reverse=True):
    if _idx != _pos:
        _CLEAR_DEFAULTS.append({"op": "send", "keys": "down" if _idx > _pos else "up",
                                "repeat": abs(_idx - _pos)})
    _pos = _idx
    _CLEAR_DEFAULTS.append({"op": "send", "keys": "space"})
_CLEAR_DEFAULTS.append({"op": "expect", "pattern": r"Nothing selected", "timeout": 15})

_RESELECT = [
    {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
    {"op": "expect", "pattern": r"Nothing selected", "timeout": 10},
]


def _select(pairs):
    """pairs: list of (entry_id, count_after) — navigate from current focus and
    space-toggle. Indices resolve from the live catalog: no magic numbers."""
    steps, pos = [], 0
    for entry_id, count in pairs:
        target = idx(entry_id)
        if target > pos:
            steps.append({"op": "send", "keys": "down", "repeat": target - pos})
            pos = target
        steps.append({"op": "send", "keys": "space"})
        steps.append({"op": "expect", "pattern": rf"{count} selected", "timeout": 12})
    return steps


_HOMEBREW_FOREGROUND = {
    "size": "100x32",
    "argv": ["$REPO/src/cli.js"],
    "reopen_stdin": True,
    "pre": [
        {"op": "write_file", "path": "$HOME/.local/state/suitup/state.json",
         "mode": "w", "bytes": '{"selectedIds":["homebrew","zsh-config"]}\n'},
    ],
    "omit_doubles": ["brew"],
    "env": {
        "HOMEBREW_PREFIX": "$HOME/.suitup-double/homebrew",
        "NONINTERACTIVE": "1",
        "SUITUP_BREW_REQUIRE_FOREGROUND": "1",
        "SUITUP_BREW_TERMINAL_STRESS": "1",
        "SUITUP_BREW_DELAY": "1",
    },
}

SCENARIOS = [
    {
        "name": "help_exit0_80x24",
        "purpose": "help prints usage and exits 0 inside a real PTY",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js", "help"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Usage|suitup", "timeout": 20},
        ],
    },
    {
        "name": "unknown_command_exit2_80x24",
        "purpose": "removed command append exits 2 without writing anything",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js", "append"],
        "exit_code": 2,
        "steps": [
            {"op": "expect", "pattern": r"unknown command", "timeout": 20},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "ghostty_theme_cancel_80x24",
        "purpose": "ghostty-theme preview cancel writes nothing",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js", "ghostty-theme"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Ghostty theme", "timeout": 30},
            {"op": "expect", "pattern": r"palette", "timeout": 10},
            {"op": "send", "keys": "esc"},
            {"op": "assert_file", "path": "$HOME/.config/ghostty/themes/suitup", "exists": False},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "ghostty_theme_write_80x24",
        "purpose": "confirm (down past Cancel default, enter) writes only the theme file",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js", "ghostty-theme"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Write theme", "timeout": 30},
            {"op": "send", "keys": "down"},  # confirm screen pre-focuses Cancel
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Ghostty theme written", "timeout": 15},
            {"op": "assert_file", "path": "$HOME/.config/ghostty/themes/suitup", "exists": True,
             "contains": "palette"},
            {"op": "assert_file", "path": "$HOME/.config/ghostty/themes/suitup", "exists": True,
             "contains": "palette = 15=#ffffff"},
            {"op": "assert_file", "path": "$HOME/.config/ghostty/config", "exists": False},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "setup_cancel_100x32",
        "purpose": "bare setup selector renders at 100x32; ctrl-c cancels with zero writes",
        "size": "100x32",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
            {"op": "expect", "pattern": r"space toggle", "timeout": 10},
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
            {"op": "assert_file", "path": "$HOME/.config/zsh", "exists": False},
        ],
    },
    {
        "name": "setup_toggle_space_80x24",
        "purpose": "space opts Homebrew in from its unchecked first-run state and back off",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
            {"op": "expect", "pattern": r"\u25a1 Homebrew", "timeout": 10},
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS)} selected", "timeout": 10},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS) + 1} selected", "timeout": 10},
            {"op": "mark"},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS)} selected", "timeout": 10},
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "setup_all_clear_save_80x24",
        "purpose": "select-all-off: empty apply is valid, saved, and writes no configuration",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "keep": True,
        "steps": _CLEAR_DEFAULTS + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"0 selected \u00b7 0 tasks", "timeout": 20},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup complete\.", "timeout": 30},
            {"op": "expect", "pattern": r"Tasks: 0 succeeded, 0 skipped, 0 failed\.", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh", "exists": False},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": False},
        ],
    },
    {
        "name": "setup_rerun_reentry_80x24",
        "purpose": "rerun with saved empty state: straight to selector, empty preserved, no defaults return",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "reuse": "setup_all_clear_save",
        "steps": _RESELECT + [
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh", "exists": False},
        ],
    },
    {
        "name": "ghostty_header_unselectable_80x24",
        "purpose": "Ghostty configuration requires its app to be checked and locks it while selected",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
            {"op": "send", "keys": "down", "repeat": idx("ghostty-app")},
            {"op": "expect", "pattern": r"Ghostty App", "timeout": 10},
            {"op": "send", "keys": "space"},              # ghostty-app default-on -> off
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS) - 1} selected", "timeout": 10},
            {"op": "send", "keys": "down"},
            {"op": "expect", "pattern": r"Select Ghostty App first\.", "timeout": 10},
            {"op": "send", "keys": "space"},
            {"op": "assert_absent", "pattern": r"\u25a0 Ghostty configuration"},
            {"op": "send", "keys": "up"},
            {"op": "send", "keys": "space"},
            {"op": "send", "keys": "down"},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": r"\u25a0 Ghostty configuration", "timeout": 10},
            {"op": "send", "keys": "up"},
            {"op": "expect", "pattern": r"Required by Ghostty configuration\. Uncheck it first\.", "timeout": 10},
            {"op": "send", "keys": "space"},
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "setup_blocked_conflict_80x24",
        "purpose": "a saved conflict reaches blocked review, where Enter cannot apply and Esc exits 2",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 2,
        "pre": [
            {"op": "write_file", "path": "$HOME/.local/state/suitup/state.json", "mode": "w",
             "bytes": '{"selectedIds":["zsh-config","zinit","oh-my-zsh"]}\n'},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
            {"op": "expect", "pattern": r"3 selected", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Blocked", "timeout": 20},
            {"op": "expect", "pattern": r"Conflicting selections", "timeout": 10},
            {"op": "send", "keys": "enter"},               # must be a no-op while blocked
            {"op": "sleep", "ms": 600},
            # route replacement: Esc on a blocked review exits 2 with the blocker
            # summary (official prior code), no writes. Enter already proved
            # no-op: had it applied, the run would install instead of exiting 2.
            {"op": "send", "keys": "esc"},
            {"op": "expect", "pattern": r"blockers and was not applied", "timeout": 20},
            {"op": "expect", "pattern": r"Conflicting selections: zinit and oh-my-zsh", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json",
             "contains": '["zsh-config","zinit","oh-my-zsh"]'},
            {"op": "assert_file", "path": "$HOME/.config/zsh", "exists": False},
        ],
    },
    {
        "name": "itsycal_requires_homebrew_100x32",
        "purpose": "Itsycal needs explicit Homebrew, locks it while selected, and reviews both without writing",
        "size": "100x32",
        "argv": ["$REPO/src/cli.js", "setup", "--dry-run"],
        "exit_code": 0,
        "pre": [
            {"op": "write_file", "path": "$HOME/.local/state/suitup/state.json", "mode": "w",
             "bytes": '{"selectedIds":[]}\n'},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Select components to preview", "timeout": 20},
            {"op": "expect", "pattern": r"Nothing selected", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("itsycal")},
            {"op": "expect", "pattern": r"Select Homebrew first\.", "timeout": 10},
            {"op": "send", "keys": "space"},
            {"op": "assert_absent", "pattern": r"\u25a0 Itsycal"},
            {"op": "send", "keys": "up", "repeat": idx("itsycal")},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": r"\u25a0 Homebrew", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("itsycal")},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": r"\u25a0 Itsycal", "timeout": 10},
            {"op": "send", "keys": "up", "repeat": idx("itsycal")},
            {"op": "expect", "pattern": r"Required by Itsycal\. Uncheck it first\.", "timeout": 10},
            {"op": "send", "keys": "space"},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"2 selected \u00b7 2 tasks", "timeout": 10},
            {"op": "expect", "pattern": r"enter confirm", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Review confirmed\. No changes applied", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "contains": '[]'},
            {"op": "assert_file", "path": "$HOME/Applications/Itsycal.app", "exists": False},
        ],
    },
    {
        "name": "setup_success_summary_80x24",
        "purpose": "reselect on empty state: zsh-config+aliases+manual Postman run to a complete summary",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "keep": True,
        "reuse": "setup_all_clear_save",
        "steps": _RESELECT + _select([("zsh-config", 1), ("aliases", 2), ("postman", 3)]) + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"3 tasks", "timeout": 20},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup complete\.", "timeout": 60},
            # zsh-config and aliases run; Postman is manual-only, so it is skipped
            {"op": "expect", "pattern": r"Tasks: 2 succeeded, 1 skipped, 0 failed\.", "timeout": 10},
            {"op": "expect", "pattern": r"Manual install required: Postman", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh/local/aliases.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": True},
        ],
    },
    {
        "name": "setup_fail_summary_exit1_80x24",
        "purpose": "openchamber release lookup fails offline: failure summary, exit 1, primary task still written",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 1,
        "reuse": "setup_all_clear_save",
        "steps": _RESELECT + _select([("zsh-config", 1), ("openchamber-desktop", 2)]) + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"2 tasks", "timeout": 20},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup finished with failures\.", "timeout": 90},
            {"op": "expect", "pattern": r"Tasks: 1 succeeded, 0 skipped, 1 failed\.", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": True},
        ],
    },
    {
        "name": "clean_install_cancel_80x24",
        "purpose": "Clean & Install confirm cancelled: no backup, no rebuild, files untouched",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "reuse": "setup_success_summary",
        "steps": [
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 40},
            {"op": "send", "keys": "down", "repeat": 2},  # Clean & Install…
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 20},
            {"op": "mark"},
            {"op": "send", "keys": "esc"},   # confirm cancel returns to the reentry screen
            # since-mark: must match the SECOND reentry render, not stale text
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 20},
            {"op": "send", "keys": "down", "repeat": 2},
            {"op": "send", "keys": "enter"},
            {"op": "mark"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 20},
            {"op": "send", "keys": "down"},  # confirm screen pre-focuses Cancel
            {"op": "send", "keys": "enter"},
            # enter the clean selection, then cancel BEFORE review/apply
            {"op": "mark"},
            {"op": "expect", "pattern": r"Select what Suitup should install after the rebuild", "timeout": 20},
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh/shared/aliases.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/backups", "exists": False},
        ],
    },
    {
        "name": "clean_install_restore_on_failure_80x24",
        "purpose": "clean rebuild with failing bun: backup restored, personal bytes survive",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 1,
        "reuse": "setup_success_summary",
        "pre": [
            {"op": "write_file", "mode": "a",
             "path": "$HOME/.config/zsh/local/aliases.zsh",
             "bytes": PERSONAL_ALIAS_LINE},
            {"op": "write_file", "mode": "w",
             "path": "$HOME/.config/zsh/local/secrets.zsh",
             "bytes": PERSONAL_SECRETS},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 40},
            {"op": "send", "keys": "down", "repeat": 2},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 20},
            {"op": "send", "keys": "down"},  # confirm screen pre-focuses Cancel
            {"op": "send", "keys": "enter"},
            {"op": "mark"},
            {"op": "expect", "pattern": r"Select what Suitup should install after the rebuild", "timeout": 20},
            {"op": "expect", "pattern": r"3 selected", "timeout": 10},  # saved selection reused
        ]
        + _select([("openchamber-desktop", 4)]) + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"4 tasks", "timeout": 20},
            {"op": "expect", "pattern": r"Backup:", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup finished with failures\.", "timeout": 90},
            {"op": "expect", "pattern": r"Clean & Install failed; restored the backup", "timeout": 20},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh/local/aliases.zsh", "exists": True,
             "contains": PERSONAL_ALIAS_LINE.strip()},
            {"op": "assert_file", "path": "$HOME/.config/zsh/local/secrets.zsh", "exists": True,
             "contains": "SUITUP_ACC_SECRET=do-not-lose-me"},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/backups", "exists": True},
        ],
    },
    {
        "name": "install_interrupt_100x32",
        "purpose": "regression proof: ctrl-c while a task stalls yields the interrupted "
                   "summary and exit 130; the repeated ctrl-c guards the SIGINT guard that "
                   "starts at showInstall and lasts to exit when cancelled",
        "size": "100x32",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 130,
        "reuse": "setup_all_clear_save",
        # History: an earlier version false-passed with exit 1 -- that was a
        # genuine install failure that landed before any ctrl-c was sent; and a
        # repeated key during the drain once reached the process as SIGINT (-2).
        # openchamber-desktop alone: its release lookup is held 12 s offline, so the
        # install view is up with one running task (single-task footer).
        "steps": _RESELECT + _select([("openchamber-desktop", 1)]) + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"1 task", "timeout": 20},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"ctrl\+c cancel", "timeout": 40},
            {"op": "send", "keys": "ctrl-c"},
            {"op": "expect", "pattern": r"Suitup: interrupted\. Remaining tasks were not run\.", "timeout": 20},
            {"op": "expect", "pattern": r"Partial installs from completed tasks remain in place\.", "timeout": 10},
            # Best-effort repeated ctrl-c while any drain is still running: the
            # exit must stay 130 either way (a SIGINT death would be exit -2).
            {"op": "send", "keys": "ctrl-c"},
        ],
    },
    {
        **_HOMEBREW_FOREGROUND,
        "name": "homebrew_foreground_100x32",
        "purpose": "confirmed Homebrew returns to Suitup after using the curl launcher's terminal input",
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"2 selected", "timeout": 20},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"May ask for macOS administrator", "timeout": 20},
            {"op": "assert_file", "path": "$HOME/.suitup-double/homebrew/bin/brew", "exists": False},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"brew-fixture: simulated authorization; press Return", "timeout": 25},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": False},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"brew-fixture: install complete", "timeout": 25},
            {"op": "expect", "pattern": r"Suitup: setup complete\.", "timeout": 12},
            {"op": "expect", "pattern": r"Tasks: 2 succeeded, 0 skipped, 0 failed\.", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.suitup-double/homebrew/bin/brew", "exists": True},
        ],
    },
    {
        **_HOMEBREW_FOREGROUND,
        "name": "homebrew_incomplete_100x32",
        "purpose": "a leftover launcher with missing core files is reviewed for installation instead of reuse",
        "exit_code": 0,
        "pre": _HOMEBREW_FOREGROUND["pre"] + [
            {"op": "write_file", "path": "$HOME/.suitup-double/homebrew/bin/brew",
             "mode": "w", "executable": True,
             "bytes": '#!/bin/bash\nexec /bin/bash "${0%/*}/../Library/Homebrew/brew.sh"\n'},
        ],
        "steps": [
            {"op": "expect", "pattern": r"2 selected", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Incomplete Homebrew", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"brew-fixture: simulated authorization; press Return", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": False},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup complete", "timeout": 10},
            {"op": "expect", "pattern": r"Tasks: 2 succeeded, 0 skipped, 0 failed", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.suitup-double/homebrew/Library/Homebrew/brew.sh", "exists": True},
        ],
    },
    {
        **_HOMEBREW_FOREGROUND,
        "name": "homebrew_resume_interrupt_100x32",
        "purpose": "Ctrl-C after Homebrew completes cancels before backing up or rewriting managed files",
        "delay_homebrew_resume": True,
        "exit_code": 130,
        "pre": _HOMEBREW_FOREGROUND["pre"] + [
            {"op": "write_file", "path": "$HOME/.zshrc", "mode": "w",
             "bytes": "# Generated by suitup\n" + MANAGED_ZSHRC_INJECTION},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": 2},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 10},
            {"op": "send", "keys": "down"},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Select what Suitup should install after the rebuild", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"May ask for macOS administrator", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"brew-fixture: simulated authorization; press Return", "timeout": 10},
            {"op": "mark"},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"brew-fixture: install complete[\s\S]*Preparing the Homebrew installer",
             "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.suitup-double/homebrew/bin/brew", "exists": True},
            {"op": "send", "keys": "ctrl-c", "require_alive": True},
            {"op": "expect", "pattern": r"Suitup: interrupted", "timeout": 10},
            {"op": "expect", "pattern": r"Tasks: 1 succeeded, 1 skipped, 0 failed", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/backups", "exists": False},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True,
             "contains": MANAGED_ZSHRC_INJECTION.strip()},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": False},
        ],
    },
    {
        "name": "new_options_default_states_80x24",
        "purpose": "strict: Chrome default ON can be unchecked (action delta + rendered "
                   "\u25a0/\u25a1 states); Obsidian/Alfred/Raycast/Mole render unchecked; zero writes",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "steps": [
            {"op": "expect", "pattern": r"Select the components to set up", "timeout": 40},
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS)} selected", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("chrome-app")},
            {"op": "expect", "pattern": r"\u25a0 Google Chrome", "timeout": 10},
            {"op": "expect", "pattern": r"\u25a1 Obsidian", "timeout": 10},
            {"op": "expect", "pattern": r"\u25a1 Alfred", "timeout": 10},
            {"op": "send", "keys": "space"},               # uncheck the default-selected Chrome
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS) - 1} selected", "timeout": 10},
            {"op": "expect", "pattern": r"\u25a1 Google Chrome", "timeout": 10},
            {"op": "send", "keys": "space"},               # back on
            {"op": "expect", "pattern": rf"{len(DEFAULT_IDS)} selected", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("raycast") - idx("chrome-app")},
            {"op": "expect", "pattern": r"\u25a1 Raycast", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("iina-app") - idx("raycast")},
            {"op": "expect", "pattern": r"\u25a1 IINA", "timeout": 10},
            {"op": "expect", "pattern": r"\u25a1 Keka", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("mole") - idx("iina-app")},
            {"op": "expect", "pattern": r"\u25a1 Mole", "timeout": 10},
            {"op": "send", "keys": "ctrl-c", "repeat": 3},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/state.json", "exists": False},
        ],
    },
    {
        "name": "clean_install_success_rebuild_80x24",
        "purpose": "clean rebuild regenerates selected owned files (.zshrc personal injection "
                   "gone, template back), elected-off owned shared/aliases.zsh stays removed "
                   "(observed clean contract), personal local/ + secrets preserved byte-wise",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 0,
        "reuse": "setup_success_summary",
        "pre": [
            {"op": "write_file", "mode": "a",
             "path": "$HOME/.zshrc",
             "bytes": MANAGED_ZSHRC_INJECTION},
            {"op": "write_file", "mode": "a",
             "path": "$HOME/.config/zsh/shared/aliases.zsh",
             "bytes": OWNED_SHARED_INJECTION},
            {"op": "write_file", "mode": "a",
             "path": "$HOME/.config/zsh/local/aliases.zsh",
             "bytes": PERSONAL_ALIAS_LINE},
            {"op": "write_file", "mode": "w",
             "path": "$HOME/.config/zsh/local/secrets.zsh",
             "bytes": PERSONAL_SECRETS},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 40},
            {"op": "send", "keys": "down", "repeat": 2},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 20},
            {"op": "send", "keys": "down"},  # confirm screen pre-focuses Cancel
            {"op": "send", "keys": "enter"},
            {"op": "mark"},
            {"op": "expect", "pattern": r"Select what Suitup should install after the rebuild", "timeout": 20},
            {"op": "expect", "pattern": r"3 selected", "timeout": 10},  # saved selection reused
            # elect OFF aliases and Postman;
            # keep only zsh-config selected for the rebuild
            {"op": "send", "keys": "down", "repeat": idx("aliases")},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": r"2 selected", "timeout": 10},
            {"op": "send", "keys": "down", "repeat": idx("postman") - idx("aliases")},
            {"op": "send", "keys": "space"},
            {"op": "expect", "pattern": r"1 selected", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"1 task", "timeout": 20},
            {"op": "expect", "pattern": r"Backup:", "timeout": 10},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"Suitup: setup complete\.", "timeout": 60},
            {"op": "expect", "pattern": r"Clean & Install backup:", "timeout": 10},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True,
             "contains": "Generated by suitup"},
            {"op": "assert_file", "path": "$HOME/.config/zsh/core/env.zsh", "exists": True},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True,
             "contains_not": MANAGED_ZSHRC_INJECTION.strip()},
            # elected-off owned file: rebuilt set removed it, nothing regenerated it
            {"op": "assert_file", "path": "$HOME/.config/zsh/shared/aliases.zsh", "exists": False},
            # personal files preserved byte-wise
            {"op": "assert_file", "path": "$HOME/.config/zsh/local/aliases.zsh", "exists": True,
             "contains": PERSONAL_ALIAS_LINE.strip()},
            {"op": "assert_file", "path": "$HOME/.config/zsh/local/secrets.zsh", "exists": True,
             "contains": "SUITUP_ACC_SECRET=do-not-lose-me"},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/backups", "exists": True},
        ],
    },
    {
        "name": "clean_install_apply_interrupt_80x24",
        "purpose": "regression proof: ctrl-c during clean apply restores the backup BEFORE "
                   "the summary is printed, original .zshrc bytes back, not-run fixture "
                   "marker absent, exit 130 (the SIGINT guard starts at showInstall and "
                   "lasts to exit when cancelled)",
        "size": "80x24",
        "argv": ["$REPO/src/cli.js"],
        "exit_code": 130,
        "reuse": "setup_success_summary",
        "omit_doubles": ["fnm"],
        "env": {"SUITUP_FNM_DELAY": "15"},
        "pre": [
            {"op": "write_file", "mode": "a",
             "path": "$HOME/.zshrc",
             "bytes": MANAGED_ZSHRC_INJECTION},
            {"op": "write_file", "mode": "w",
             "path": "$HOME/.config/zsh/local/secrets.zsh",
             "bytes": PERSONAL_SECRETS},
        ],
        "steps": [
            {"op": "expect", "pattern": r"Suitup-managed configuration found", "timeout": 40},
            {"op": "send", "keys": "down", "repeat": 2},
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": CLEAN_DISCLOSURE, "timeout": 20},
            {"op": "send", "keys": "down"},
            {"op": "send", "keys": "enter"},
            {"op": "mark"},
            {"op": "expect", "pattern": r"Select what Suitup should install after the rebuild", "timeout": 20},
            {"op": "expect", "pattern": r"3 selected", "timeout": 10},
        ]
        + _select([("fnm-node", 4)]) + [
            {"op": "send", "keys": "enter"},
            {"op": "expect", "pattern": r"4 tasks", "timeout": 20},
            {"op": "expect", "pattern": r"Backup:", "timeout": 10},
            {"op": "send", "keys": "enter"},
            # apply is running; the fnm fixture holds its task open for 15 s
            {"op": "expect", "pattern": r"fnm-fixture: installer started", "timeout": 40},
            {"op": "mark"},
            {"op": "send", "keys": "ctrl-c", "require_alive": True},
            # not-run mandatory: the interrupted fixture must never complete
            {"op": "expect", "pattern": r"Suitup: interrupted\. Remaining tasks were not run\.", "timeout": 30},
            {"op": "expect", "pattern": r"Clean & Install failed; restored the backup", "timeout": 15},
            {"op": "assert_absent", "pattern": r"fnm-fixture: install complete"},
            {"op": "assert_file", "path": "$HOME/.zshrc", "exists": True,
             "contains": MANAGED_ZSHRC_INJECTION.strip()},
            {"op": "assert_file", "path": "$HOME/.local/state/suitup/backups", "exists": True},
        ],
    },
]
