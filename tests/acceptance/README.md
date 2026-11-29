# Acceptance harness (work order H)

True-CLI PTY acceptance for the public contract. This is test tooling only:
no production code is edited by or through it.

## What it does

`harness/pty_drive.py` runs the real `node src/cli.js` inside a fresh
pseudo-terminal (fixed size: **100x32 or 80x24 only**), inside a disposable
sandbox, with scripted keystrokes sent when expected screen text is
observed. Every run records:

- `<scenario>.cast` — asciinema v2 recording (raw output + typed input)
- `<scenario>.log` — ANSI-stripped text, the matching surface
- `report.json` — exit code, per-step pass/fail, artifact paths
- `doubles.log` / `fetch.log` — proof of what the CLI tried to run/download

## Offline guarantees

- **Process doubles** (`harness/doubles/`): `brew`, `npm`, `bun`, `fnm`,
  `git`, `curl`, `defaults`, `killall`, `softwareupdate` — logged, no-op,
  never touch the network or the user machine. `defaults`/`killall` exist so
  the Dock step can never mutate the real Dock.
- **Fetch double** (`harness/fetch_stub.cjs`, loaded via `NODE_OPTIONS
  --require`): serves `globalThis.fetch` from `harness/fetch-fixtures/`
  (Homebrew/fnm installer script doubles that write only inside the sandbox
  HOME). Any unlisted URL gets a deterministic 503 — network access fails
  loudly instead of leaking.
- **Sandbox**: fresh `HOME` + `XDG_CONFIG/CACHE/DATA_HOME` + npm
  cache/prefix/userconfig per run; restricted `PATH` (doubles + system dirs
  only) so real Homebrew/fnm shims can never resolve. Runs never use the
  real HOME, never install real software.

## Run

```sh
python3 tests/acceptance/harness/pty_drive.py --list
python3 tests/acceptance/harness/pty_drive.py --scenario setup_cancel_100x32 \
    --out "$TMPDIR/suitup-acceptance"
```

Scenario definitions: `scenarios/scenarios.py`. `--keep` (or `"keep": true`)
preserves the sandbox; `setup_rerun_empty_80x24` reuses the sandbox saved by
`setup_empty_select_save_80x24` to prove saved selections rerun exactly.

## Status (independent acceptance pass, 2026-11-29, integrated tree)

Contract facts the scenarios encode (verified against the integrated tree):
- Fresh first run preselects 15 `defaultOnFresh` entries (five-choice wave:
  Chrome default ON; Obsidian/Alfred/Raycast/Mole optional OFF; Raycast a
  real installer; Itsycal is the manual-skip fixture). Counts are ID-derived
  from the live catalog, and the all-clear scenario untoggles all 15 to reach
  "Nothing selected" (select-all-off is valid and saved).
- A rerun with saved state but no managed files goes straight to the selector
  (saved selection reused exactly); the reentry screen appears only once
  Suitup-managed files exist.
- Confirm screens pre-focus **Cancel** — enter on the default cancels (safe
  default); scenarios send `down` before `enter` to confirm.
- Review of a blocked plan: enter is a no-op; esc returns with the draft
  intact; blockers render as `Conflicting selections: ...`.
- Install view shows max 5 task rows with progress bars and a log pane;
  `tab / shift+tab log` appears with 2+ active tasks; ctrl-c interrupts to
  "Suitup: interrupted." and exit `130` (the public contract). After the
  summary, Ink has restored cooked mode while the aborted tasks drain, so a
  repeated ctrl-c reaches the process as SIGINT; `install_interrupt_100x32`
  sends that second ctrl-c and still requires exit `130`.
- Summary lines: "Suitup: setup complete." / "...finished with failures." /
  "Suitup: interrupted. Remaining tasks were not run.", then
  "Tasks: N succeeded, N skipped, N failed." plus manual/restore notes.

Harness robustness notes:
- The driver settles ~0.35s after every expect: Ink activates stdin raw mode
  slightly after first paint, and keys sent earlier are flushed by
  setRawMode's TCSAFLUSH.
- Reaping is bounded: a kernel-stuck (E-state) child is SIGKILLed, polled for
  5s, and reported as `child_stuck_exiting` instead of blocking forever.
- The fetch stub delegates `data:` URLs (Ink/yoga loads its WASM that way)
  and truncates them in logs.
- A step the CLI never let the scenario reach (it exited or closed the pty
  first) is recorded as `not run` and fails the scenario; it used to be
  dropped silently, which turned unexercised scenarios into passes. A `send`
  records how many presses were `delivered`; with `require_alive: true` a
  press that no longer reached the CLI fails the step.

Ready and executable offline: exit-code contract (help/unknown), PTY Ink
rendering in both sizes, selection keys + fresh defaults + all-clear,
reentry/reselect, blocked review, ghostty-theme confirm + cancel file
behavior, success/failure summaries, Clean & Install cancel and restore-
on-failure with personal byte checks, and install interruption (strict exit
`130`, including a repeated ctrl-c). The concurrent tab/shift+tab log view is
not currently exercised (see `concurrent_logs_tab_100x32` below).

Native terminal screenshot evidence: owned by work order F (delivered —
see the lead's evidence dir). This harness deliberately does not capture
screenshots; all artifacts here are labeled PTY recordings.

## Acceptance status (re-verified 2026-11-29 after the interrupt fix)

15/16 scenarios pass (one offline run each, at the scenario's default size).
Evidence: runs outside the repo under
`$TMPDIR/opencode/suitup-interrupt-repro/acceptance-after/runs/` (each with
.cast, .log, report.json, doubles.log, fetch.log).

What changed since the "24/24" pass, which was overclaimed:
- The old driver dropped steps that were pending when the CLI exited, so a
  scenario whose keystrokes were never sent still passed. The recorded
  `install_interrupt` run of that pass is an example: its `tab / shift+tab log`
  expectation never matched, the tasks failed offline, and exit `1` was
  accepted from the `[0, 1, 130]` list. With that fixed, the strict
  `install_interrupt_100x32` was deterministically red (`exit_code -2`: the
  CLI died from SIGINT after printing the summary) and `setup_success_summary`
  failed on a stale `Tasks: 3 succeeded` line (the run reports 2 succeeded,
  1 skipped; corrected).
- `src/cli.js` now keeps `130` authoritative once an install was interrupted
  (it ignores SIGINT during the drain). `install_interrupt_100x32` is strict:
  exit `130`, summary lines, and a second ctrl-c delivered while the process
  is still draining. Repeated offline: 9/9 green after the fix, 3/3 red before.
- Still failing, and never exercised before either: `concurrent_logs_tab_100x32`.
  Its selection never yields two concurrently running tasks (the two long
  offline stalls, openchamber-desktop and vscode-app, share the `applications`
  lane, and the other rows finish at once), so its tab/shift+tab and log-pane
  expectations are unverified. It needs a second stalling lane before it can
  be made meaningful; left as is.

Other findings reported to the lead (not edited here):
1. Confirm screens pre-focus Cancel (enter on the default cancels) — safe
   default, documented here so scripted flows send `down` first.
2. Clean & Install: the plan is resolved before the managed files are removed,
   so rows that were already configured stay `reuse` and are not rebuilt
   after the removal. A Clean & Install that runs to completion leaves
   `~/.zshrc` & co. only in the backup directory, and an interrupted one does
   not restore the backup either (cancelled rows are `skipped`, not `failed`).

See `obsolete-tests-inventory.md` for the read-only survey of pre-refactor
tests this harness is set to replace.
