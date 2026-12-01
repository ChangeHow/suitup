# Setup contract

This document is the seam between setup waves. The catalog describes choices, the plan describes one resolved review, and the engine reports task events. Review, execution, and TTY output must all consume the same resolved plan.

## Layout

```text
setup/
├── catalog.yaml
└── dotfiles/
    ├── commitizen/
    ├── ghostty/
    └── zsh/
src/setup/
├── catalog.js
├── choice-details.js
├── plan.js
├── events.js
├── rebuild.js
├── index.js
├── shared/
│   ├── text.js
│   ├── theme.js
│   └── terminal.js
└── stages/
    ├── session.js
    ├── session-view.js
    ├── choice-list.js
    ├── options/
    ├── review/
    ├── install/
    └── accounts/
```

Resource `from` paths in `catalog.yaml` are relative to `setup/`. `loadCatalog` resolves them from the module location, so starting Suitup from another working directory does not change the result. `to` paths are installed home paths.

## `loadCatalog({ platform, arch }?)`

Returns a frozen catalog in declaration order:

```js
{
  version: 1,
  platform: "darwin",
  arch: "arm64",
  groups: [
    { id, label, description, selectable, order }
  ],
  entries: [
    {
      id, label, description, group, source,
      installer,          // opaque installer key, or null
      kind,               // "software" | "config" | "account"
      dependsOn,          // required IDs: checked visible choices or hidden bundle rows
      after,              // optional IDs ordered only when also selected
      conflicts,          // IDs
      platforms,          // empty means every platform
      available,          // derived from platform
      selectable,         // false for hidden bundle dependencies
      defaultOnFresh,     // precheck on a first run
      targets,            // installed paths
      resources,          // [{ source: absolute, target: home path }]
      fontFamily,         // optional exact Ghostty family for a font preset
      fontFamilies,       // optional alternative exact families
      extension,          // optional package provenance and account action
      order
    }
  ]
}
```

`available` marks an entry's own platform support. The catalog still contains unavailable entries; interactive Setup hides those entries and all choices with a required dependency on one, including through hidden entries. Optional `after` edges do not hide a choice. Direct `createPlan` callers still get blockers for unsupported choices. `selectable: false` hides a row from the checkbox list while letting the plan include it when appropriate (for example, a bundle dependency pulled in by `dependsOn`). `defaultOnFresh` is a UI hint only; `createPlan` never adds defaults. A group with `selectable: false` is a visual header, not a dependency. `source` is a short provenance label (`official`, `homebrew`, `git`, `npm`, `dotfile`, `built-in`); `installer` is an opaque key, never a command string.

## `createPlan(catalog, selectedIds, { inspect, review, rebuild, applicationsDir })`

`selectedIds` is the explicit selection, including an empty array. Duplicate IDs are preserved in `selectedIds` and collapse in rows. The resolver adds hidden requirements as implied rows. A required visible entry absent from `selectedIds` blocks the plan and is not added to its rows, even if that software could be reused. This rule also applies to prerequisites reached through a hidden entry.

```js
{
  selectedIds: ["zsh-config", "aliases"],
  rows: [
    {
      id,
      title,
      group,
      displayParentId,    // first visible required parent in the same group, or null
      description,        // short catalog description for Review details
      requiredDependencies,
      dependencies,       // required dependencies and applicable `after` edges
      selected,           // explicitly selected
      implied,            // included only because another entry needs it
      installer,
      kind,
      fontFamily,         // copied from the catalog entry
      fontFamilies,       // copied from the catalog entry
      preview,            // optional short settings/change summary
      focus,              // optional concise settings lines for Review
      details,            // optional [{ title, lines, targets? }] detail sections for Review
      zshStartup,         // resolved Zsh startup operation, for zsh-config only
      extension,          // optional provenance, account action, and file operations
      decision: {
        action,           // "install" | "configure" | "reuse" | "skip" | "account"
        reason,
        targets
      }
    }
  ],
  blockers: [
    { kind, ids, message }
  ],
  canApply: true          // true exactly when blockers is empty
}
```

Rows are ordered so dependencies come before dependents whenever the graph is acyclic, with catalog declaration order as the stable tie-break. Cycle members and their dependents keep catalog order because they are already blocked. The read-only `inspect(entry, { catalog, selected, selectedIds })` returns `{ installed?, configured?, preview?, focus?, details?, targets?, existingTargets? }`. On reuse, `targets` can report actual paths, such as an existing shared Ghostty app. Extension rows use `existingTargets` to mark proposed files as create or keep. The engine forwards the reviewed `selectedIds` to both `inspect` and `apply`; adapters may use them to resolve display or conditional activation, never to add rows.

`rebuild` is `{ home, targets }`, where `targets` are the absolute owned files a Clean & Install removes before this plan runs (catalog targets are `~/` paths or absolute). A row that owns one of them is decided as if its removed files were absent. A row that owns none keeps its inspected decision.

`review` is an optional read-only resolver for rebuilt rows. `createPlan` calls `review(entry, { catalog, selected, selectedIds, removedTargets })` instead of `inspect`. It must treat `removedTargets` as absent. The returned `preview`/`focus`/`details` populate the row like inspection metadata. The Zsh adapter records the operation and reviewed identity for `.zshrc` (`zshStartup`, `zshStartupSnapshot`). For a personal file, the plan includes a concrete sibling backup path and restore instructions without revealing the file contents. The adapter verifies the backup and rechecks the reviewed file before publishing the managed template. Selected Suitup-managed Zsh configuration and tool modules are reviewed as whole-file replacements; files without Suitup ownership and personal `local/` files are preserved.

`after` lists optional ordering targets. Unlike `dependsOn`, it never pulls an entry into the plan; when both rows are explicit or implied, the row's `dependencies` include the target and the engine runs after it. A failed `after` target skips the dependent row. `ghostty-config` uses this for the selected `ghostty-theme` and font-preset rows, so the managed appearance only activates a theme/font after that optional row succeeds or is reused.

`applicationsDir` is an optional explicit sandbox/override for GUI app targets. When present, default row targets under `~/Applications/` are rewritten to that root; Shuttle and CLI `~/.local/bin` targets do not use this override. A software inspection can supply exact targets for install or reuse, such as Shuttle's independently resolved app and link paths.

Managed GUI adapters check the bundle's `Info.plist` and executable before reusing it. Package-specific adapters stage the official app on the destination volume; the shared installer validates it, checks the identity of an existing damaged bundle, and publishes it in the user Applications directory. If publication fails after a damaged bundle was moved aside, the installer restores it or reports the preserved path. Shared `/Applications` is read-only; `SUITUP_APPLICATIONS_DIR` is an explicit override, never an automatic shared fallback.

The macOS System preferences run through the same `inspect` → reviewed plan → `apply` contract, only for the current user and without administrator authorization. Read-only inspection never creates backups, writes preferences, or reloads services. Dock configuration changes only `persistent-apps`, `persistent-others`, `autohide`, and `show-recents` in the current user's `com.apple.dock` domain. It verifies a private domain snapshot before changing those keys, checks the new values, and reloads only the current user's running Dock. Its backups remain outside the Clean & Install file list and recovery paths are reported. The pointer and trackpad adapters verify their specified preferences without restarting the session. Both trackpad rows are serialized because they write to the same preference domains. Spotlight changes only the Spotlight Search shortcut after the selected launchers succeed; managed settings are not overridden.

`fontFamily` and `fontFamilies` are optional font-preset metadata. A plan row copies them, Review shows the exact `font-family = "..."` lines in the focused row's details, and the completion summary prints the same recipe for a selected preset that succeeded or was reused. Font adapters install only into the current user's `~/Library/Fonts`, detect complete known files read-only (including `/Library/Fonts`), and never overwrite. A font preset by itself only installs font files and never changes `font-size`. When `ghostty-config` is also selected, its managed appearance keeps the selected family as the primary `font-family` and, on macOS, appends system PingFang SC for Chinese glyph fallback; without a font preset it writes no `font-family` and leaves Ghostty's default selection. The config adapter never edits an existing unowned configuration and shows the manual activation recipe, including the fallback, in Review. `font-space-mono` remains manual.

Stable actions:

- `install`: software is not installed.
- `configure`: config is not configured.
- `reuse`: the inspected state is already present.
- `skip`: the row is blocked or intentionally unavailable and must not run.
- `account`: an extension row only for optional follow-up. The engine skips it with `accounts-only`; it can be started separately in Accounts & access.

Stable reasons:

- `not-installed`, `not-configured`
- `already-installed`, `already-configured`
- `rebuild`: Clean & Install removes a file this row owns before the plan runs (`install` for software, `configure` for config)
- `accounts-only`: available for explicit execution in Accounts & access after a successful install
- `unsupported-platform`, `missing-dependency`, `conflict`, `cycle`, `dependency-blocked`
- `manual-install`: the catalog entry has no verified automatic installer

Stable blocker kinds: `missing`, `unselected-dependency`, `conflict`, `cycle`, `unsupported-platform`. `unselected-dependency` names the required visible choices that need to be selected. Blocked plans may not be saved or applied. Conflicts are evaluated across the explicit and implied rows in this plan; conflicts with already-installed software remain an installer concern.

Manual-only entries remain visible in the resolved rows as `skip` / `manual-install` without adding a plan blocker, so unrelated selected software still runs. A row that depends on a manual-only entry is `skip` / `dependency-blocked`. Review must never show `install` for a manual-only entry.

## Engine events

The engine consumes plan row order and emits immutable records:

```js
{ type: "status", taskId, status, ...details }
{ type: "log", taskId, stream, text }
```

`status` is one of `pending`, `running`, `succeeded`, `failed`, `skipped`. `stream` is `stdout` or `stderr`. Use `createStatusEvent` and `createLogEvent` so the record is frozen.

A failed task blocks only its dependents. Shared-directory writes are serialized; unrelated tasks may run in parallel. Dock, pointer size, tap to click, three-finger drag, and the Spotlight shortcut are best-effort preferences. If a preference cannot be applied, it is skipped and the final **Manual setup guide** reports the reason and next step. Dependency skips are still reported as such, and any Dock backup path is retained. A preference needing manual work does not fail the run on its own. Critical failures remain failed task results and appear under **Installation errors**.

## Terminal requirement

The public `suitup setup` and `suitup ghostty-theme` commands require a usable controlling terminal: stdin and stdout must be TTYs, and `/dev/tty` must be openable read/write. When no interactive terminal is available, the CLI exits `2` before writing setup state or user configuration. There is no public non-TTY or JSONL mode; the engine events above are an internal UI contract. Scripted callers use `createPlan` and the engine API directly, not the CLI.

The interactive setup session uses one alternate-screen Ink viewport. Its header is fixed and read-only: `Setup options`, `Review configuration`, `Installing`. Re-entry, selection, and the Clean & Install confirmation are bodies of the first stage; review and install replace them, so only the current body is visible. The header highlights the current stage and there is no navigation to an earlier stage. Review Escape cancels the run and writes nothing; a blocked plan exits explicitly instead of returning to the picker.

`suitup setup --dry-run` resolves that same plan, including a proposed Clean & Install rebuild when owned files exist. Confirming review exits successfully without persisting the selection or entering install, Accounts & access, or the Powerlevel10k follow-up. `install.sh --dry-run` (also `install.sh setup --dry-run`) checks for a usable terminal before preparing a disposable runtime from the requested ref. It runs the same CLI against the user's actual environment and removes the runtime on exit without publishing an app or launcher.

After real Review confirmation, a macOS Homebrew installation can briefly suspend Ink for the system's administrator authorization (`sudo -v`). The official installer runs with `NONINTERACTIVE=1` and captured output; the installer itself does not take over the terminal or run as root. This does not elevate other tasks or authorize app permissions. Reuse, omission, cancellation before confirmation, and dry-run do not request authorization. If authorization fails or cannot be reused by the installer, report the failure and manual Homebrew recovery path, rather than falling back to an interactive installer.

Checking a choice adds all its unchecked visible `dependsOn` prerequisites, including indirect ones. The picker rejects an addition that introduces a conflict and prevents unchecking a prerequisite still needed by a checked choice. Removing a dependent prunes only prerequisites automatically checked during this visit that no remaining choice requires. Manually checked, default and previously accepted choices start as retained checks. `c` clears every explicit and automatically added check at once; it is the only action that bypasses the per-choice dependency lock, and the empty selection remains valid. The picker names required choices below the checkbox, keeps entries in their categories, and nests dependencies under the first visible same-group parent. Older saved lists with missing prerequisites still open unmodified in the picker, even from Previous selections. The user can add the missing prerequisites, remove the dependent, or uncheck and recheck it to add the missing prerequisites together. Review is available once the visible prerequisites are satisfied. Only the accepted IDs are saved; the picker passes temporary automatic-check information to Review for display.

Selection and Review share the grouped list layout and navigation: `↑`/`↓` move focus, `tab`/`shift+tab` or `PgUp`/`PgDn` page the list, and `←`/`→` page longer focused details. Selection rows show the choice name and its required choices; descriptions and reference material live in the focused details. On terminals at least 72 columns wide the focused details appear in a bordered right-hand panel occupying about 60% of the terminal width, titled with the focused choice on its top border. The panel and its height stay reserved while focus moves, so short, long, and absent details never resize the list or move the footer; narrower terminals stack details below the list instead. Selection details add what the built-in choice does, how it behaves after selection, when it pairs with another choice, and an optional official project or documentation URL where one exists; the URL is display-only and never a plan dependency. Review lists only selected choice nodes, keeping group order and nesting and omitting action prefixes. The focused details show the resolved action, required dependencies, ordering constraints, bundled or implied actions, skip reasons, and planned settings and paths. Zsh details identify startup targets and show the reviewed backup and restore paths where applicable. Automatic checks are identified in a note, naming Homebrew when the picker added it. The viewport groups rows for display only: Review never modifies a selection or the resolved plan. Displayed settings come from the templates and resources the adapters write.

Install keeps the overall processed, running and waiting counts and the running task names visible while the task list scrolls. `↑`/`↓` and `PgUp`/`PgDn` navigate tasks. `tab`/`shift+tab` toggles the fixed log views without moving task focus: `Selected` shows the focused task's output and any failure or skip explanation; `Running` shows recent labelled output from active tasks. The final summary reports recorded critical errors on the primary terminal, including errors recorded before interruption. The brand figure accompanies completed runs with or without failures.

Cancelling selection or an applicable review before apply exits `0` and writes neither choices nor configuration. A blocked plan reports its blockers and exits `2` without saving. A confirmed real run atomically saves accepted IDs along with dormant IDs for off-platform choices and unloaded extensions. Dormant IDs are not reintroduced into the reviewed plan or execution, and remain saved even when no current choices are accepted. Defaults do not replace an empty saved selection. Interrupting the install exits `130`; tasks that finished remain installed, and a Clean & Install backup is restored when the rebuild or install fails or is interrupted. The summary is printed only after the setup viewport has closed and the run has settled, including that restore, so nothing from the run is left above the summary. A run with critical failed rows exits `1`.

## Accounts & access

After an uninterrupted real install, `Accounts & access` checks the completed task results. The built-in follow-ups are independent of unrelated task failures. Git identity requires at least one explicit `commitizen`, `git-cz`, or `gh` selection with a `succeeded` task (including reuse), a working Git executable, and a missing global `user.name` or `user.email`. An unavailable Git executable or a configuration read error does not count as a missing field. The GitHub CLI and SSH entries require a successful explicit `gh` task; Shuttle guidance requires a successful explicit `shuttle` task. Extension account scripts still require overall installation success. The stage never creates SSH keys, grants macOS permissions, launches Shuttle, or writes configuration merely by being opened.

Filling missing Git identity fields and starting `gh auth login --hostname github.com --web --skip-ssh-key` are explicit per-entry actions, separate from macOS administrator authorization during installation. Ink suspends the terminal before the official foreground `gh` command, and auth is reported complete only after a fresh `gh auth status` succeeds. Skipping or cancelling the stage leaves the installation result and exit code unchanged; a failure in this optional stage never turns a successful install into a failed run.

## Clean & Install

Clean & Install is a separate, explicit rebuild proposal, not an install choice:

```js
{
  kind: "clean-install",
  backup: { directory, files: [target...] },
  rebuild: [{ source, target, mode: "replace" | "merge" }],
  restore: { directory, files: [target...] }
}
```

`createRebuildPlan({ files, backupDirectory })` requires an explicit non-empty file list. The caller detects managed files, shows this proposal on the confirmation page, verifies the backup, and only then rebuilds. A cancelled or failed backup leaves the original files untouched. Personal aliases, environment files, secrets, private Ghostty config, and files without ownership evidence never enter this list.

The reviewed `backup.files` list is what the plan is resolved against (`createPlan`'s `rebuild`), what is removed, and what the engine rewrites, so review, execution, and output consume one plan and nothing is re-planned after the removal. A removed file whose row is not selected stays removed. A restore that fails is reported with the backup location instead of a restore note.

## Setup extension package

Publish a single UTF-8 JSON file at a direct, trusted HTTPS URL, for example `https://intranet.example.invalid/suitup/team-v1.json`. Suitup fetches it after the terminal check, with normal TLS certificate validation, no redirects, a 15-second deadline, and a 256 KiB limit. There are no secondary downloads, credentials, or custom headers to configure. Login pages and schema or version mismatches are errors. The server should serve JSON directly without a login prompt.

```json
{
  "version": 1,
  "id": "example-team",
  "label": "Example team",
  "entries": [
    {
      "id": "settings",
      "label": "Team settings",
      "description": "Create the team tool settings if they do not already exist.",
      "files": [
        {
          "path": "tool/settings.json",
          "content": "{\n  \"endpoint\": \"https://tools.example.invalid\"\n}\n"
        }
      ]
    },
    {
      "id": "kerberos",
      "label": "Kerberos ticket",
      "description": "Optionally request a ticket in Accounts & access.",
      "account": {
        "requires": ["kinit"],
        "script": "exec kinit developer@EXAMPLE.INVALID\n"
      }
    }
  ]
}
```

- Use a stable, team-controlled package ID. Package and entry IDs contain up to 32 lowercase letters, digits or hyphens and start with a letter or digit. Entries are appended as `extension:<package-id>:<entry-id>`, never preselected on first run and cannot replace built-in entries. Choose 1–16 entries; each supplies files, one account action, or both.
- File paths are literal, relative to `~/.config/suitup/extensions/<package-id>/`; no expansion or templating takes place. Use letters, digits, `.`, `_`, and `-` in each segment, with no `.` or `..` segments. An entry can supply up to 16 files. File targets must be distinct across the package, including on case-insensitive file systems. Only missing files are created, with mode `0600`; existing paths (including symlinks) are left untouched, and symlinked parent directories beneath the home are refused. Other programs may need to be pointed at these files. This directory is outside Clean & Install.
- `content` and `script` are literal text with LF line endings. `requires` names up to eight executables to check on `PATH` (including `~/.local/bin`) before starting the script. Add private sign-in and realm-specific commands here on the internal host. The example realm, principal, and hosts are placeholders; use your team's values.
- Review shows the package ID, source host and download digest, each file operation and the contents that would be written, and the prerequisite list and script. The parsed package stays in memory; the same data is used after confirmation. Suitup saves only the selected IDs, never the URL, downloaded package, credentials or output. Unavailable saved extension IDs stay dormant and become selectable again if the same package and entry IDs are supplied on a later run.
- Account scripts are optional, run with `/bin/sh` and an interactive terminal from the user's home, and are only started by an explicit action in Accounts & access after a successful real install. Scripts have the current user's permissions; publish them only through a trusted internal source and keep credentials out of the URL, manifest, and script text. Suitup reports the script's exit status; it does not certify sign-in. No script is evaluated during download, selection, review, or dry-run.
