#!/bin/zsh
# Final independent acceptance run for suitup (work order H).
#
# Runs all 19 PTY scenarios in reuse-safe order (pass 1 at each scenario's
# default size, pass 2 for the visual flows at 100x32) entirely offline in
# disposable sandboxes: no network, no real installs, no real HOME.
#
# Artifacts (offline, temp only):
#   $OUT/runs/<ts>-<scenario>/        report.json + <name>.cast + <name>.log
#                                     + doubles.log + fetch.log
#   $OUT/matrix-summary.json          consolidated pass/fail table
#   $OUT/summary.txt                  human-readable summary
#
# Usage: bash tests/acceptance/run_matrix.sh [OUT]
set -u
# absolute, so the runner works from any invocation CWD (even if cd could fail)
SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
ROOT="$(cd "$(dirname "$SCRIPT")/../.." && pwd)"  # tests/acceptance -> repo root
cd "$ROOT" || exit 1

OUT="${1:-${TMPDIR:-/tmp}/opencode/suitup-acceptance-final-$(date -u +%Y%m%d-%H%M%SZ)}"
mkdir -p "$OUT/runs"
export SUITUP_FINAL_OUT="$OUT"
echo "artifacts: $OUT"

run() {
  local name="$1"; local size="${2:-}"
  if [ -n "$size" ]; then
    python3 "$ROOT/tests/acceptance/harness/pty_drive.py" --scenario "$name" --out "$OUT" --size "$size" \
      > "$OUT/run-${name}-${size}.stdout" 2> "$OUT/run-${name}-${size}.stderr"
  else
    python3 "$ROOT/tests/acceptance/harness/pty_drive.py" --scenario "$name" --out "$OUT" \
      > "$OUT/run-${name}.stdout" 2> "$OUT/run-${name}.stderr"
  fi
  local rc=$?
  local tag; [ -n "$size" ] && tag="${name}@${size}" || tag="$name"
  python3 "$ROOT/tests/acceptance/harness/summarize.py" "$OUT" --one "$tag"
}

if [ "${SUITUP_MATRIX_SMOKE:-}" = "1" ]; then
  run help_exit0_80x24
  echo "smoke done"
  exit 0
fi

# pass 1: reuse-safe dependency order
run help_exit0_80x24
run unknown_command_exit2_80x24
run ghostty_theme_cancel_80x24
run ghostty_theme_write_80x24
run setup_cancel_100x32
run setup_toggle_space_80x24
run new_options_default_states_80x24
run ghostty_header_unselectable_80x24
run setup_all_clear_save_80x24            # keeps sandbox
run setup_rerun_reentry_80x24             # reuses all_clear
run setup_retired_oh_my_zsh_80x24
run setup_success_summary_80x24           # keeps sandbox (owned fixture)
run setup_fail_summary_exit1_80x24        # reuses all_clear
run clean_install_cancel_80x24            # reuses success
run clean_install_restore_on_failure_80x24
run clean_install_success_rebuild_80x24   # reuses success
run clean_install_apply_interrupt_80x24   # reuses success
run install_interrupt_100x32              # reuses all_clear
run homebrew_foreground_100x32
run homebrew_incomplete_100x32
run homebrew_resume_interrupt_100x32

# pass 2: same flows at 100x32
run setup_all_clear_save_80x24 100x32
run setup_rerun_reentry_80x24 100x32
run setup_toggle_space_80x24 100x32
run ghostty_header_unselectable_80x24 100x32
run setup_retired_oh_my_zsh_80x24 100x32
run setup_success_summary_80x24 100x32
run clean_install_cancel_80x24 100x32
run clean_install_restore_on_failure_80x24 100x32
run clean_install_success_rebuild_80x24 100x32
run clean_install_apply_interrupt_80x24 100x32

python3 "$ROOT/tests/acceptance/harness/summarize.py" "$OUT" | tee "$OUT/summary.txt"
