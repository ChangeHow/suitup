# Obsolete tests inventory (work order H prep — read-only survey)

Purpose: help the H replacement replace the pre-refactor test body with the
acceptance harness in `tests/acceptance/`. This is an inventory only — no
test has been deleted or rewritten, and in-flight work (F Ink screenshot,
G CLI) was not evaluated. Verify each row against the final wiring before
acting; the tree is mid-refactor.

Evidence basis: public CLI contract (AGENTS.md, docs/setup-contract.md,
`src/cli.js` — only `setup`/bare + `ghostty-theme` are public; everything
else exits 2), and each test's imports (`from "../src/..."`).

## Clearly obsolete — subject is a removed public command or its module

| Test file | Imports (subject) | Status per current contract |
|---|---|---|
| `tests/append.test.js` | `src/append.js` + legacy `src/steps/{cli-tools,frontend,plugin-manager}.js` | `append` command removed (exits 2; covered by `unknown_command_exit2_80x24`). Pure `appendIfMissing` util assertions may still be valid — check `src/utils/fs.js` usage before deleting wholesale. |
| `tests/verify.test.js` | `src/verify.js` | `verify` command removed. No public CLI path reaches `verifySandbox`. |
| `tests/clean.test.js` | `src/clean.js` | `clean` command removed. Clean & Install is now `src/setup/rebuild.js` + review confirmation (`plan-contract.test.js`, `ui-review.test.js` cover the new seam). |
| `tests/migrate-paths.test.js` | `src/steps/migrate-paths.js` | `migrate-paths` command removed (exits 2). |
| `tests/setup.test.js` | `src/setup.js` (legacy monolith) | Replaced by `src/setup-flow.js` + `src/setup/runtime.js` + `src/ui/*` (Ink). |
| `tests/setup-flow.test.js` | `src/setup.js` | Same legacy subject. New-flow coverage lives in `setup-flow-g.test.js` + acceptance scenarios. |
| `tests/setup-ui.test.js` | `src/setup.js` | Same legacy subject; new UI covered by `ui-*.test.js` and PTY scenarios. |

## Partially obsolete — legacy interactive steps being pruned

AGENTS.md now declares `src/steps/software/` the only steps module (zsh
step behavior moved to `setup/dotfiles/zsh/init.js`). Interactive legacy
halves are gone from the contract; the installer cores are wired through
the engine. Keep these until the acceptance scenarios above prove the
engine path end to end:

- `tests/apps.test.js`, `tests/bootstrap.test.js`, `tests/cli-tools.test.js`,
  `tests/dock.test.js`, `tests/frontend.test.js`, `tests/plugin-manager.test.js`,
  `tests/ssh.test.js` — mostly `commandExists`/shell-arg behavior of legacy
  step entry points; superseded once software installer scenarios in
  `tests/acceptance/` exercise the engine path end to end.
- `tests/zsh-config-steps.test.js`, `tests/config-diff.test.js` — subject
  `src/steps/{aliases,vim,zsh-config}.js`; per AGENTS.md the zsh step is now
  `setup/dotfiles/zsh/init.js` (templates written when absent, unmarked
  files untouched with an adoption message). `zsh-adapters.test.js` and the
  new `tests/dotfiles.test.js` are the current coverage.

## Current — not obsolete

`cli-g`, `catalog-contract`, `plan-contract`,
`engine`, `setup-state`, `setup-flow-g`, `ui-confirm`, `ui-install`,
`ui-review`, `ui-selection`, `ghostty-theme`, `install-bootstrap`,
`software-adapters`, `zsh-adapters`, `zsh-process-resolution`, `configs`,
`shell`, `shell-context`.

## Outside tests/ (inventory note only — no change made)

- `package.json` scripts `append`/`verify`/`clean` still point at
  `node src/cli.js <removed>` (exit 2). Stale after the command removal;
  candidate for cleanup in the H replacement wave.
- `tests/perf.zsh` runs before vitest via `npm test`; keep if the perf
  budget assertion is still wanted.

## Where the replacement coverage lives

`tests/acceptance/` — true-CLI PTY scenarios (see `README.md` there) cover
the public contract end to end: exit codes, Ink selector keys, saved
selections, ghostty-theme independence, zero-write cancellation. Unit-level
seams (catalog/plan/engine/rebuild) stay in the vitest files above.
