# AGENTS

## Purpose

This document is for contributors and coding agents working on `suitup`.
User-facing quick start belongs in the READMEs; detailed setup guidance belongs in `docs/`.

## Project Structure

- `src/cli.js` is the main entry point; `src/setup-flow.js` owns interactive orchestration and persistence.
- `src/setup/` contains the catalog, plan, engine, adapters, state, rebuild contracts, and the curated copy shown in the selection details panel (`choice-details.js`). `src/setup/stages/` groups the options, review, install, and accounts stages; `src/setup/shared/` holds common theme/text/terminal modules.
- `src/setup/stages/session-view.js` is the single setup session viewport; `session.js` is the UI seam used by the runtime and tests.
- `src/steps/software/` contains the software installers used by the engine.
- `setup/` contains the initialization content: `setup/catalog.yaml` and `setup/dotfiles/`.
- `tests/` contains Vitest coverage for setup flows and generated files.

## Setup Contracts

- `setup/catalog.yaml` declares choices only. It must not contain executable command strings. An entry with `selectable: false` can appear as an implied plan row but never as a checkbox. Review shows required bundle rows in the focused dependent's details.
- `setup/dotfiles/` holds shipped templates and config fragments, grouped by tool.
- `src/setup/catalog.js` resolves resources from the repository module, never from the current working directory.
- `src/setup/plan.js` is pure apart from the injected read-only `inspect` function.
- Review, execution, and TTY output must consume the same resolved plan.
- **Suitup-managed config** is scoped to the module responsible for each file. After Review confirmation, ordinary `setup` applies the selected modules and their dependencies. Deselecting a module does not uninstall it or remove its files. For example, `zsh-config` can refresh `shared/tools/fzf.zsh` without installing or upgrading the `fzf` executable.
- Use the responsible adapter's ownership and content checks to decide whether to create a missing file, update a recognized older copy, or reuse a matching one. A shipped template alone does not establish ownership. Preserve personal files and override paths such as `~/.config/zsh/local/`; replacing an eligible personal `~/.zshrc` requires the verified sibling backup described under [Zsh Architecture](#zsh-architecture).
- `docs/setup-contract.md` is the public seam for later setup work.

## CLI Mode Design

The public entrypoints are `suitup setup` (also the bare command, and the curl installer), `suitup ghostty-theme`, and `suitup diagnose`. `help`/`--help` prints usage without installing anything. Unknown commands, including the removed `init`, `append`, `verify`, `clean`, and `migrate-paths`, exit `2`.

- All public commands require a usable controlling terminal. Missing stdin/stdout TTYs or an unopenable `/dev/tty` exit `2` before any state or user-config write. There is no public non-TTY or JSONL mode.
- `setup` selects choices, resolves one plan with `createPlan`, reviews that exact plan, and only then runs it. The picker hides entries unavailable on this platform and anything that requires them, directly or indirectly. Defaults apply only on a first run, not when a saved selection has no applicable choices. Checking a dependent in the picker checks all missing visible prerequisites. Unchecking a dependent clears only prerequisites automatically checked in the current picker that are no longer needed. `c` atomically clears every explicit and automatically added check, bypassing the per-choice dependency lock. The plan only implies hidden bundle requirements. Previous selections routes older incomplete choices to the picker for repair without silently changing its checks. The picker nests visible same-group dependencies and lists prerequisites below the choice as text.
- The setup session runs in one alternate-screen Ink viewport with the fixed header `Setup options`, `Review configuration`, `Installing`. Re-entry, selection, and the Clean & Install confirmation are bodies of the first stage; review and install replace them. There is no path back to an earlier stage. Review Escape cancels without writing, and a blocked plan exits with its blockers instead of reopening the picker. The primary screen is restored before the final summary is printed, so nothing from the run is left above it.
- Selection and Review share the grouped list viewport, focus, and navigation. `↑`/`↓` move focus, `tab`/`shift+tab` or `PgUp`/`PgDn` page the list, and `←`/`→` page long details. On terminals at least 72 columns wide the details sit in a bordered panel on the right at about 60% of the width, titled with the focused choice on its top border; the panel is always reserved so short, long, or absent details never move the list or footer. Narrower terminals stack details below the list. Review is read-only and lists only selected nodes, in the picker's order and nesting, without action prefixes. The focused details show resolved actions, dependencies, bundles, and planned settings and paths, including Zsh startup files and any reviewed backup.
- The accepted explicit IDs are written atomically to `~/.local/state/suitup/state.json` by default, after review confirmation. Cancellation before apply, a blocked plan, and dry-run do not save. Off-platform IDs and unloaded extension IDs stay dormant in saved state and are not planned or executed; even an empty accepted selection preserves dormant IDs. The retired Shuttle ID is discarded from accepted state on the next real setup.
- Install keeps overall counts and running task names visible. The log pane has fixed `Selected` and `Running` views; `tab`/`shift+tab` toggles views without changing task focus.
- `Clean & Install` is a separate explicit rebuild: only Suitup-owned zsh files are backed up and verified before removal, and the backup is restored if the rebuild or install fails or is interrupted, before the summary is printed. The plan is resolved against that reviewed file list (`createPlan`'s `rebuild` option), so rows that own a removed file are rewritten by the same reviewed plan and nothing is re-planned after the removal. Personal `local/` files, secrets, and unrelated config never enter rebuild. Packages are never uninstalled.
- Newly installed GUI apps default to the current user's `~/Applications`, with no `/Applications` writability fallback. Existing apps in shared `/Applications` are detected read-only and reused without copying or upgrading. `SUITUP_APPLICATIONS_DIR` is an explicit sandbox/override, CLI tools use `~/.local/bin` except for Homebrew formulae.
- Itsycal, Postman, Space Mono, eza, htop, tree, and jq require Homebrew in the selection. The picker adds it when needed and both Selection and Review call out the automatic check. All are unchecked on a first run and all casks and formulae share the `homebrew` lane. The app casks use a per-command user `--appdir`; formulae reuse commands on `PATH` or in the verified Homebrew `bin` directory.
- For a reviewed macOS Homebrew install, only the required system authorization can take the foreground; the official installer runs non-interactively and logs to `Installing`. Reuse and dry-run do not request authorization. Do not run Setup as root or elevate user-level tasks.
- The built-in macOS System preferences are current-user and best-effort. When Suitup cannot apply one, report the reason and manual follow-up in the final guide without treating it as a critical install failure. Respect managed policies and keep Dock recovery paths. Critical task failures remain installation errors.
- macOS font presets install only into `~/Library/Fonts`, reuse known files, never overwrite, and print the exact `font-family` line. `src/setup/font-preset.js` supplies the official font names and files for both catalog and installers. Monaspace families are independent; the old combined selection maps to Argon and Neon. The Space Mono cask uses a per-command `--fontdir` and skips an incomplete set with an occupied user font path. Font installers never edit Ghostty settings.
- After an uninterrupted real install, `Accounts & access` evaluates built-in follow-ups independently of unrelated failures. Git identity requires a successfully installed or reused explicit Commitizen, git-cz, or GitHub CLI selection, a readable global Git configuration, and a missing identity field. GitHub CLI sign-in and SSH status require a successful GitHub CLI task. Extension account actions still require overall success. Git fields and foreground `gh auth login` are explicit per-entry actions, not system authorization. Optional outcomes never change the install result.
- P10k requires Zinit and is cloned by it during reviewed installation. P10k owns `shared/p10k-instant-prompt.zsh`, which opts new shells into the cached prompt without changing personal P10k settings. Keep the cache `source` in `.zshrc` for the wizard to detect. The full prompt loads last, prefers an existing legacy `~/.p10k.zsh` over `~/.config/zsh/local/p10k.zsh`, and does not fetch the theme at startup. Setup prints one terminal-reopen cue after retained Zsh changes. The retired Oh My Zsh choice is discarded from accepted state; existing data stays in place.
- In `setup`, Ghostty config and theme each require the Ghostty app. The standalone `suitup ghostty-theme` command requires no app. Both the command and the theme adapter write only `~/.config/ghostty/themes/suitup` and preserve an unowned file at that path. If Ghostty already loads this palette via `theme = suitup`, it picks up a refresh on reload without a config edit.
- `ghostty-config` requires Monaspace Argon and Maple Mono NF CN, in that order in the appearance template. It writes missing or stale Suitup-owned files and reuses matching files. Its baseline includes 16 pt, window padding, blur/opacity/split dim, no inherited window cwd, split/nav/close keys, and Cmd+Shift+K to send Ctrl+L. `after` orders config behind the optional `ghostty-theme`; `theme = suitup` requires an owned palette. Failed dependencies skip configuration. Personal configuration, including active alternate config files and custom `XDG_CONFIG_HOME` locations, is preserved; Review shows the manual recipe.

`src/setup-flow.js` owns orchestration and persistence; `src/setup/runtime.js` is the single place that imports the engine, zsh adapters, and UI. Keep the CLI free of direct engine/UI imports so help and TTY error paths stay side-effect free.

The curl bootstrap in `install.sh` uses an existing Node.js 22+ with npm or the pinned official Node.js LTS (SHA-256 verified), installs the app with production dependencies under `~/.local/share/suitup`, and publishes `~/.local/bin/suitup` with absolute paths via staged atomic publication. It never installs Homebrew, fnm, Nix, or uses sudo, and it never edits shell startup files or clobbers a launcher it does not own.

## Zsh Architecture

Suitup generates a thin `~/.zshrc` that only orchestrates loading. For an eligible personal `~/.zshrc`, Review shows the exact sibling backup; after confirmation Suitup verifies that backup against the reviewed file and atomically publishes the shipped template. Existing unsafe files and a custom exported `ZDOTDIR` get manual instructions. The template's outer section markers are for navigation; the existing generated header identifies ownership.

### Core files

- `setup/dotfiles/zsh/core/perf.zsh`: startup timing helpers and report output
- `setup/dotfiles/zsh/core/env.zsh`: shared environment variables
- `setup/dotfiles/zsh/core/paths.zsh`: PATH placeholder for user overrides
- `setup/dotfiles/zsh/core/options.zsh`: shell and history options

### Shared files

- `setup/dotfiles/zsh/shared/tools.zsh`: thin orchestrator that sources `shared/tools/_loader.zsh` and calls `_load_tool_config` for each tool module
- `setup/dotfiles/zsh/shared/tools/_loader.zsh`: `_load_tool_config name [directory]` sources `<directory>/<name>.zsh`, defaulting to `shared/tools`; a missing module prints a warning and continues startup. It also provides `_source_cached_tool_init()` with version-based cache invalidation
- `setup/dotfiles/zsh/shared/tools/{tool}.zsh`: per-tool module files (fzf, runtime, atuin, bun), loaded on demand by `_load_tool_config`
- `setup/dotfiles/zsh/shared/prompt.zsh`: prompt/theme loading

### Local files

- `setup/dotfiles/zsh/local/machine.zsh`: machine-specific overrides placeholder, loaded after `compinit`
- `setup/dotfiles/zsh/local/aliases.zsh`: user-owned aliases, initialized once and preserved across clean/reset
- `~/.config/zsh/local/secrets.zsh` is user-managed and intentionally not shipped by suitup

## Templates

- `setup/dotfiles/zsh/zshrc.template` is the default entrypoint.

The template should keep the same loading order unless there is a strong reason to diverge:

1. perf
2. env
3. paths
4. options
5. tools
6. plugin manager
7. suitup-managed additions (including completion setup)
8. local overrides (including `local/machine.zsh`, after `compinit`)
9. prompt
10. timing report

## Step Behavior

`setup/dotfiles/zsh/init.js` is responsible for:

- creating `~/.config/zsh/core`, `shared`, and `local`
- writing shipped Suitup-managed config files; selected Zsh configuration and tool modules are refreshed as whole files after Review, while unowned files are left untouched
- writing `.zshrc`, `.zprofile`, and `.zshenv` from the shipped templates when absent
- preserving every existing byte and mode of a personal `.zshrc` in the reviewed sibling backup before replacing it; leaving unowned `.zprofile` and `.zshenv` untouched

This step must remain idempotent.

Selected Suitup-managed Zsh configuration and tool modules are whole-file replacements after Review, so user edits belong in `local/` files. Personal `local/` files, files without Suitup ownership, and personal prompt, plugin-manager, or startup files are preserved; a personal `.zshrc` still requires a verified sibling backup. Clean & Install keeps sibling backups.

## Testing Notes

- Run `npm test` for the full suite.
- Use **libghostty-vt** as the primary headless test for terminal interactions and rendering (Zsh and Ink). Run the real entry point in a PTY with a disposable `HOME`, a fixed window size and a matching `TERM`/terminfo. Send the actual keystrokes, feed the raw PTY output to libghostty-vt, and return terminal query replies to the PTY.
- Assert on the resulting screen cells: text and positions for layout, and effective background or inverse video for selection highlights. For key-driven changes, check the frame at each relevant step. ANSI-stripped logs are useful for debugging but cannot verify styles or final screen state.
- Keep libghostty-vt tooling separate from Suitup's runtime dependencies; a standalone test can use a pinned Bun binding in a scratch directory. Use the Ghostty GUI when the behavior depends on desktop rendering, such as blur, opacity, fonts, or window chrome.
- CLI/state/flow tests: `tests/cli-g.test.js`, `tests/setup-state.test.js`, `tests/setup-flow-g.test.js`.
- Plan/engine contracts: `tests/plan-contract.test.js`, `tests/engine.test.js`.
- Zsh adapter tests: `tests/zsh-adapters.test.js`; shipped dotfile protection: `tests/dotfiles.test.js`.
- Ghostty theme and adapter tests: `tests/ghostty-theme.test.js`.
- Bootstrap tests: `tests/install-bootstrap.test.js`; they isolate HOME/TMPDIR and use local fake `curl`/Node/npm plus the system `expect` PTY driver. They never reach the network or install real software.
- Test what Setup does with configuration: writes the selected template, updates managed files, and preserves personal files. Keep static preferences such as padding or colors in the template rather than repeating their values in tests.
- Avoid asserting machine/tool-specific PATH details in setup tests; keep assertions focused on suitup-managed behavior.
- Prefer sandboxed home directories over touching real user files.

## Documentation Split

- `README.md` / `README.zh-CN.md`: matching user-facing quick starts and catalog overview
- `docs/setup.md` / `docs/apps.md`: English setup guidance and app profiles
- `AGENTS.md`: implementation details, architecture, contributor guidance

## Documentation Sync — REQUIRED

`README.md` is the source of truth. `README.zh-CN.md` is its Simplified Chinese translation.

**You MUST update both files in the same commit** whenever changes affect user-facing content (features, commands, file paths, install behavior, directory layout). Updating one without the other is never acceptable.

Checklist for README changes:
- Commands, requirements, catalog overview, and linked guides match between both files
- `install.sh` default behavior is accurately described in both files
