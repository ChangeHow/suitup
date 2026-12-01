# Suit up!

<p align="center">
    <img src="https://github.com/ChangeHow/suitup/blob/main/suitup.mini.png?raw=true"
        height="120">
</p>

<p align="center">
    <a href="README.zh-CN.md">简体中文</a> | English · <a href="docs/apps.md">App guide</a>
</p>

Named after Barney's catchphrase from [How I Met Your Mother](https://www.themoviedb.org/tv/1100-how-i-met-your-mother).

## Features

- Interactive terminal UI for choosing shell, terminal, app, and developer-tool components
- Two public commands: `suitup setup` and `suitup ghostty-theme`
- One review screen for the exact resolved plan; nothing installs before you confirm
- Interactive dry-run previews the same plan without saving or applying it
- One optional HTTPS extension can add private configuration and account actions
- Explicit choices are saved exactly (including an empty selection) and reused on later runs
- Clean & Install backs up and verifies Suitup-owned files, rebuilds the ones whose rows are selected, and restores the backup if the rebuild or install fails or is interrupted
- Personal aliases, machine overrides, secrets, and unrelated files never enter a rebuild
- Optional Ghostty configuration and theme; setup installs or reuses the app when either is selected. Suitup never overwrites an existing Ghostty config or launches the GUI
- Optional macOS System settings for the Dock, pointer size, and trackpad
- Powerlevel10k installs as a Zinit theme and loads when you open a new Zsh terminal
- An optional `Accounts & access` stage offers follow-ups for tools that are ready, even if an unrelated install task failed: Git identity, GitHub CLI sign-in, read-only SSH key counts, and manual Shuttle permissions
- Curl bootstrap uses an existing Node.js 22+ or a pinned, checksum-verified private Node.js runtime; no Homebrew, fnm, Nix, or sudo required for bootstrap
- Idempotent — safe to run multiple times

## Install and run

### Quick install via curl

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash
```

The bootstrap:

- requires an interactive terminal before downloading anything
- reuses a compatible `node` (22+) and `npm` on `PATH`, or, after a yes/no prompt, installs the pinned official Node.js LTS (`26.13.1`, SHA-256 verified) under `~/.local/share/suitup/runtime/`; declining exits with status `2` and changes nothing
- installs the Suitup app with production dependencies under `~/.local/share/suitup/app/`
- writes a durable launcher at `~/.local/bin/suitup` with absolute node and app paths
- uses staged atomic publication, refuses to overwrite a `~/.local/bin/suitup` it does not own, and removes failed staging directories
- keeps npm cache and config inside `~/.local/share/suitup/npm/` so personal npm credentials are not read
- never installs Homebrew, fnm, Nix, never uses sudo, and never edits shell startup files or `PATH`

Pass `help` instead of `setup` to print bootstrap usage. `ghostty-theme` is also accepted:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- ghostty-theme
```

If `~/.local/bin` is not on your `PATH`, the bootstrap prints a note; it does not edit your shell files for you.

### Clean up before reinstalling

Preview the full macOS cleanup: Suitup files, matching apps, fonts, tools and settings, and Homebrew.

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash -s -- --dry-run
```

Preview writes nothing, does not contact Homebrew, and does not invoke an uninstaller or `sudo`. Run the full cleanup from a terminal to review the list and confirm each step:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash
```

`CLEAN SUITUP` moves confirmed Suitup files to a private recovery directory and prints its manifest. `MOVE MATCHING SOFTWARE` also moves the identified apps, fonts, tools, and settings that Suitup may have reused. Personal and edited files, app data, credentials, and saved preference backups are kept. Some macOS preferences cannot be automatically restored because setup did not record their previous values.

To recover a moved item, use the manifest to find its original path.

If Homebrew is absent, that step is skipped. Only a verified Apple Silicon prefix (`/opt/homebrew`) is supported; unverified or shared installations are left in place. `DELETE HOMEBREW` and the official uninstaller's own prompt are both required. This removes all Homebrew packages at that prefix, including pre-existing ones, without a recovery copy. Homebrew caches and logs and Apple Command Line Tools are kept.

### Clone locally

```bash
git clone https://github.com/ChangeHow/suitup.git
cd suitup
npm ci
node src/cli.js setup
```

## Commands

| Command | Description |
|---------|-------------|
| `suitup` | Same as `suitup setup` |
| `suitup setup` | Choose components, review the resolved plan, then install |
| `suitup setup --dry-run` | Choose components and review the plan without saving or applying it |
| `suitup setup --extension <HTTPS URL>` | Add one trusted extension to setup; can be combined with `--dry-run` |
| `suitup ghostty-theme` | Write the Suitup Ghostty theme preset only |
| `suitup help` / `suitup --help` | Show usage without installing anything |

Only `setup` and `ghostty-theme` are public. Removed commands such as `init`, `append`, `verify`, `clean`, and `migrate-paths` are rejected with exit status `2`.

Both public commands require a controlling terminal that can be read and written. Without one, Suitup exits `2` before writing setup state or user configuration. There is no public non-interactive or JSONL mode.

Exit status: cancelling selection or review or confirming a dry-run is `0`; an interrupted install is `130`; a failed download, invalid extension package, or critical installation failure is `1`; blockers, invalid usage, or a missing TTY are `2`.

## Setup

Setup shows the catalog choices, resolves them into one plan, and shows that exact plan for review before executing it.

Setup runs in one alternate-screen Ink viewport with the fixed stage labels `Setup options`, `Review configuration`, and `Installing`. Only the current stage is accented; each stage replaces the body, and there is no path back to an earlier stage. Re-entry, selection, and the Clean & Install confirmation are bodies of the first stage; review and install replace them. On `Review configuration`, Esc cancels without writing. A blocked plan exits with its blocker summary and status `2` instead of reopening selection. The terminal is restored before the final summary is printed. When the optional `Accounts & access` stage applies, the header gains that fourth label while the stage is shown. That stage and the Powerlevel10k question both come before the final summary. A completed run, including one with failures, prints the Suitup brand figure from `suitup.mini.png` beside the summary when the terminal is wide enough and above it otherwise, as ASCII when the terminal has no color. An interrupted run prints a plain summary that retains any errors already recorded. Neither waits for another key. The colored figure has been verified natively in Terminal.app only; the inline-image output for Ghostty and Kitty has been checked for the bytes it sends, not in those terminals.

When no Suitup-managed files exist yet, the first stage opens the selection list directly. When they do exist, it opens with the re-entry menu instead: Previous selections reviews the saved choices when their prerequisites are checked; otherwise it opens the picker so you can keep or change those choices. Reselect always opens the list with the saved choices checked, and Clean & Install… opens the confirmation described below.

### Preview setup without changes

Preview the `v3` branch directly from a terminal, without installing Suitup first:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/install.sh | SUITUP_REF=v3 bash -s -- --dry-run
```

The bootstrap previews the requested ref using your current home, paths, and saved choices. It prepares the app and its production dependencies in a temporary directory with dependency scripts disabled, downloading the pinned Node.js runtime there only if needed. The directory is removed on exit; your launcher, installed app, and npm cache are unchanged. `setup --dry-run` also works, and `--extension <HTTPS URL>` can be added in either order after `setup`.

With a compatible Suitup already installed, use `suitup` or `~/.local/bin/suitup`:

```bash
suitup setup --dry-run
suitup setup --dry-run --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

Dry-run downloads the extension if requested, uses the same picker and plan as a real run, and offers the same Clean & Install path when there are owned files to rebuild. On a fresh home it says there are no Suitup-managed files to rebuild. Confirming or cancelling review leaves your selections and files unchanged, creates no backup, installs no catalog items, and starts no account or Powerlevel10k follow-ups. You can repeat the preview from the same saved selection.

### Add a private setup extension

Supply the direct HTTPS URL of a trusted static JSON package. No token, special header, or extra download is required. The default setup never contacts an extension host. On an installed version:

```bash
suitup setup --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

To bootstrap and run the `v3` branch in one line:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/install.sh | SUITUP_REF=v3 bash -s -- setup --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

Replace the example URL with the directly reachable asset URL from your team. Extension choices appear in a separate group; saved extension choices stay dormant when their entries are unavailable. Confirming a real run saves choice IDs only. Existing extension target files are kept as-is, and Clean & Install does not remove them.

In Review, move focus to an extension row to see its source, planned files and contents, or account script and prerequisites. Use `←`/`→` to page through longer details. After a successful real install, select a reviewed action in `Accounts & access` and press Enter to run it in the foreground, or skip it. Only use a publisher you trust: a script you start runs as your user. Its exit status is reported without inferring whether sign-in succeeded. See the [package format and example](docs/setup-contract.md#setup-extension-package).

| Screen | Keys |
|--------|------|
| Re-entry menu | `↑`/`↓` move, `enter` select, `ctrl-c` cancel |
| Selection list | `↑`/`↓` move, `tab`/`shift+tab` or `PgUp`/`PgDn` page the list, `←`/`→` page longer details, `space` toggle, `c` clear all, `enter` continue, `ctrl-c` cancel |
| Clean & Install confirmation | `↑`/`↓`/`←`/`→` move, `enter` select, `esc` or `ctrl-c` cancel; `tab`/`shift+tab` scroll the file list when it does not fit |
| `Review configuration` | `↑`/`↓` move, `tab`/`shift+tab` or `PgUp`/`PgDn` page the list, `←`/`→` page longer details, `enter` apply or confirm a dry-run, `esc` or `ctrl-c` cancel |
| `Installing` | `↑`/`↓` select a task, `PgUp`/`PgDn` move by a page, `tab`/`shift+tab` switch between `Selected` and `Running` logs, `ctrl-c` cancel |
| `Accounts & access` | `↑`/`↓` move, `s` skip, `f` or `esc`/`ctrl-c` finish; `enter edit` on Git identity, `enter sign in` on GitHub CLI, or `enter run script` on an extension action. In the Git identity form `tab` moves to the next field, `enter` saves, `esc` goes back, `ctrl-c` finishes |

On terminals at least 72 columns wide, the focused choice's details sit in a bordered panel on the right that takes about 60% of the width, with that choice's name on the panel's top border. The list itself shows only each choice's name and its `Requires:` line. The panel carries the description, what the choice does, how it pairs with other choices, and an official project or documentation link when one exists; use `←`/`→` to page longer text. The list and footer stay in place as focus moves, whether details are short, long, or absent. Narrower terminals stack the details below the list instead. Pressing `c` clears every check at once, including automatically added prerequisites; it is the only action that bypasses the per-choice dependency lock.

The picker keeps choices in their groups and nests related choices within a group. A `Requires:` line below a choice names its prerequisites. Checking the choice also checks any missing prerequisites, including indirect ones. When you uncheck it, automatically checked prerequisites are cleared only if no remaining choice needs them. Checks you made yourself and checks already present when you entered the picker stay selected. You can still uncheck those once nothing needs them. For example, Powerlevel10k requires Zinit. Suitup drops the retired Oh My Zsh choice from saved selections when you next confirm setup; existing Oh My Zsh files and startup remain in place.

`Review configuration` is read-only. It shows only the checked choices, in the same groups and nesting as the picker, with no action prefixes. Focus a choice to see what Suitup will actually do: install, configure, reuse, skip, or offer an optional account action. The details also show prerequisites, bundled work, and planned settings and file paths. For Zsh configuration, check there for the startup files and any backup path before applying. A note identifies automatically checked prerequisites, including Homebrew when it was added. Suitup saves choices and starts installation only after you confirm Review.

`Installing` keeps the overall counts and running task names visible at the top. Processed tasks include successes, failures, and skips. The log pane has two fixed views: `Selected` shows the focused task's output and any failure or skip explanation; `Running` combines recent, labelled output from the tasks running now. Switching views doesn't change which task is selected.

### Screens

All screens come from the real CLI running in Terminal.app at 100×30, the last one at 100×32. Every run used an isolated test home with offline stand-ins for the installers: nothing was installed for real, and no browser login or authorization took place. They were captured in several separate sandbox runs. The window title bar is cropped away.

![Setup options stage with the re-entry menu: Previous selections, Reselect, and Clean & Install](docs/images/setup-reentry.webp)

The first stage on a later run, with Previous selections focused.

![Selection list in the Setup options stage, scrolled to the Apps group](docs/images/setup-selection.webp)

The selection list, scrolled to Apps in an earlier build. AltTab is checked for that sandbox run; it's opt-in on a fresh setup.

![Review configuration stage: rows grouped as Configuration, Install, and Reuse in two columns](docs/images/setup-review.webp)

`Review configuration` in an earlier build, where six choices resolved into eight tasks. The AltTab row under Reuse is the app implied by the visible AltTab option.

![Installing stage: task rows with their state, a tab per running task, and the selected task's log](docs/images/setup-installing.webp)

`Installing` in an earlier build, before the fixed `Selected` and `Running` log views. Two tasks are done and two installers run at the same time. The installers are offline stand-ins (`[git-double]`, `[fnm-double]`), and the log lines come from them.

![Accounts & access stage: Git identity and GitHub CLI need attention, SSH keys are read-only, Shuttle permissions are manual](docs/images/setup-accounts.webp)

The optional fourth stage, captured in a different sandbox run than the review screen. With Git identity focused, the footer shows `enter edit`; a GitHub CLI item that is not signed in shows `enter sign in`, and items with no action show no `enter` hint. No Git identity value was entered, `gh` is a stand-in that reports it is not signed in, and the SSH row only counts public key files. The Shuttle row is a reminder to grant permissions yourself; Suitup does not check whether they are already granted.

![Successful run after the viewport closed: the Suitup brand figure on the left, the summary on the right, then the test driver's exit line](docs/images/setup-completed.webp)

A successful run in Terminal.app at 100×32, captured in a separate batch and not the same run as the screens above. Suitup restores the terminal, prints the brand figure beside the summary — a divider line separates the `Suitup: setup complete.` title from the task counts, and long lines wrap — and exits without waiting for a key; on a narrower terminal the figure comes above the summary. The `[CLI exit 0 · 100 columns × 32 rows]` line is written by the capture's test driver after the Suitup process exited on its own; it is neither a command nor a prompt. The `Accounts & access:` line reports follow-up status only.

- Setup hides choices not available on the current platform, including choices that depend on them. Defaults are prechecked only on a first run; a saved empty selection stays empty.
- Hidden bundle dependencies, such as the app in the AltTab choice, appear in the focused choice's Review details without adding a checkbox or changing the saved selection.
- Conflicts, cycles, and missing dependencies that remain in the plan are reported as blockers before execution.
- Accepted choices are stored atomically at `~/.local/state/suitup/state.json` by default. Cancelling before confirmation, a blocked plan, and dry-run leave that file unchanged. Confirming an empty selection in regular setup writes no user configuration. Even an empty selection does not erase choices saved for another platform or an unavailable extension.
- On macOS, Review detects a reusable Homebrew installation from its launcher and core files without running `brew`. It marks a recognizable but incomplete installation `Install` and explains when the existing path cannot be used safely. After confirmation, a new installation may need administrator authorization through the system's own prompt. Homebrew's official installer then runs non-interactively, without taking over the terminal or asking for another confirmation. Reusing or omitting Homebrew, or running a dry-run, does not start the installer or request authorization.
- Existing installed packages are reused, not upgraded or uninstalled silently.
- The final **Manual setup guide** covers selected tools without automatic installers and optional macOS preferences Suitup could not apply. Critical failures are still reported as installation errors.

**What Suitup can set up:** see the [app guide](docs/apps.md) for every choice, its default state, platform and manual-install limits, and per-app details.

After Review, ordinary Setup replaces outdated Suitup-managed Zsh files for your selected choices with their shipped versions, including any lines you edited in those files. Keep personal changes under `~/.config/zsh/local/`: Setup only creates missing personal defaults there. Adding your own tool file to `shared/tools/` does not make it a Suitup-managed file.

### macOS System settings

These preferences apply to your current macOS account and do not require administrator authorization. If Suitup cannot apply an optional preference, the final **Manual setup guide** gives the next step without failing the run on its own. Suitup does not override managed policies.

**System** offers three other unchecked choices: **Pointer size** sets the pointer to 2.85×, **Trackpad tap to click** turns on tapping to click, and **Trackpad three-finger drag** enables dragging with three fingers. The trackpad choices cover built-in and Bluetooth trackpads. Existing swipe, lookup, and dragging settings are kept; they may conflict with three-finger drag. Suitup verifies the stored values. If your session does not pick them up, sign out and back in. If macOS blocks the pointer size setting, use **System Settings → Accessibility → Display → Pointer size**.

#### Dock configuration

On macOS, select **System → Dock configuration**. It is unchecked by default. Confirming Review clears your pinned apps, folders, and documents, turns on auto-hide, and turns off suggested and recent apps. Finder, Trash, running apps, and items required by macOS or policy can still appear. No app or file is removed, and other Dock settings stay as they are. This uses your current account and requires no administrator permissions.

When a change is needed, Suitup verifies a private backup of your Dock preferences before writing, then reloads your Dock once if it is running. Dry-run and Reuse create no backup and do not reload the Dock. If a write fails, Suitup reports the recovery path; you can retry, and earlier backups are kept.

To undo the change, replace the example path below with the `com.apple.dock.plist` backup for the run you want to undo. This restores the entire Dock preferences snapshot, including any other Dock settings you changed since that backup. Then sign out and back in to reload your Dock.

```bash
/usr/bin/defaults import com.apple.dock "/path/to/backup/com.apple.dock.plist"
```

Backups are under `~/.local/state/suitup/backups/dock-*/`, or `$XDG_STATE_HOME/suitup/backups/dock-*/` if `XDG_STATE_HOME` is set.

#### Spotlight shortcut for Alfred or Raycast

Selecting Alfred or Raycast adds the macOS Spotlight Search shortcut to Review. If macOS exposes a writable shortcut setting, Suitup disables it after all selected launchers finish installing or are reused. Sign out and back in to apply the shortcut change.

If the shortcut setting is missing, unreadable, or managed, the launcher's Review details show **Skip**. To turn it off manually, go to **System Settings → Keyboard → Keyboard Shortcuts → Spotlight**. If your Mac is policy-managed, ask the administrator about the setting. Spotlight search and other shortcuts stay available; Suitup does not assign a shortcut to your launcher.

### Clean & Install

When Suitup-managed files already exist, the first stage opens with the re-entry menu: Previous selections, Reselect, and Clean & Install….

Clean & Install… first shows a confirmation listing the files it will back up and remove; Cancel returns to the re-entry menu. After you confirm, the selection list is titled `Suitup · Clean & Install` and asks what Suitup should install after the rebuild.

Clean & Install:

1. lists the exact recognized Suitup-owned files that will be backed up and removed
2. copies them to `~/.local/state/suitup/backups/<timestamp>/`
3. verifies every backup copy before removing anything
4. removes only those files, then runs the confirmed plan
5. restores the verified backup if the rebuild or install fails or is interrupted, before printing the summary

Review shows `Configure` instead of `Reuse` in the details of a selected choice that owns a removed file. A removed file whose choice is not selected stays removed.

It never rebuilds `~/.config/zsh/local/` personal files, `~/.p10k.zsh`, secrets, or unrelated configuration, and it never uninstalls packages.

### Zsh startup and shell aliases

Select **Zsh configuration** and, for shortcuts such as `reload-zsh`, also select **Shell aliases**. In Review, focus **Zsh configuration** to see the planned backup path in its details. After confirmation, Suitup makes a verified sibling backup of a regular personal `~/.zshrc`, then replaces it with the [managed entry point](setup/dotfiles/zsh/zshrc.template). The completion summary gives the backup path; copy that file back to `~/.zshrc` to restore it. Personal `~/.zprofile` and `~/.zshenv` files stay in place.

The marked Suitup block loads modules under `~/.config/zsh/`. Put your settings in `local/machine.zsh`, which loads after completion setup (`compinit`), and your aliases in `local/aliases.zsh` under that directory. Suitup leaves an unsafe startup file (e.g. symlink, hard link, unreadable file, or custom exported `$ZDOTDIR`) unchanged and shows manual instructions. Open a new Zsh tab to pick up retained changes.

Review shows **Configure** for an outdated Suitup-managed `~/.zshrc` or selected Zsh module. After confirmation, Suitup replaces each generated file with the current template or shipped module. The sibling backup is only for a personal `~/.zshrc`.

To load a personal `local/tools/mole.zsh` after completion setup, put `_load_tool_config mole "$ZSH_CONFIG/local/tools"` in `local/machine.zsh`. Without the directory argument, the loader looks in `shared/tools/`. If the file is missing, Zsh reports the path and continues startup.

### Vim configuration

**Developer tools → Vim configuration** is checked by default on a first run. To add it to a saved selection, choose **Reselect** and check it. After you confirm Review, Suitup writes the preset to `~/.config/zsh/local/config.vim` only when that file is missing; an existing file is kept.

When no user Vim startup configuration exists, including `~/.vimrc`, `~/.vim/vimrc`, or an XDG Vim configuration, Suitup also creates a thin `~/.vimrc` that loads the preset with `source ~/.config/zsh/local/config.vim` after checking that the file is readable. An existing `~/.vimrc` or other Vim startup configuration is left unchanged. Add that line yourself if it does not load the preset yet; startups that already source the old layout keep working.

The preset restores syntax highlighting, relative line numbers, two-space indentation, current-line highlighting, `jk` to leave Insert mode, and Ctrl shortcuts that move the cursor three lines or words at a time. It does not install Vim or any plugins.

### Powerlevel10k

With Powerlevel10k selected, the managed prompt shows OpenCode worktree project hashes as `01234567...`.

Suitup installs Powerlevel10k as a Zinit theme during the reviewed setup. `~/.zshrc` remains the entry point and the prompt loads last from `~/.config/zsh/shared/prompt.zsh`. New configurations show Git status without downloading the optional gitstatus daemon on first use.

Open a new Zsh tab to load it. Suitup preserves `~/.p10k.zsh` and `~/.config/zsh/local/p10k.zsh`; if both exist, the legacy `~/.p10k.zsh` takes precedence.

If the theme is already on disk but its Suitup-managed loader needs updating, Review shows **Configure** and reuses the checkout. A personal prompt loader or plugin manager configuration may require manual activation. A prompt set by your own startup takes precedence over automatic activation. To check the new shell, run `zinit plugins powerlevel10k` and look for `L`.

### Accounts & access

After a real install finishes, Suitup checks each built-in follow-up against its own requirements. An unrelated task failure does not hide a follow-up for a tool that was installed or reused. The `Accounts & access` page is separate from any macOS administrator prompt used during installation. It opens only if there is something to show; a dry-run or interrupted install does not open it. Suitup does not sign in or grant app permissions automatically. Skipping, cancelling, or failing an account action never changes the install summary or exit code. Extension account scripts still require an overall successful install.

| Item | Appears when | What Suitup does |
|------|--------------|------------------|
| Git identity | At least one explicitly selected Commitizen, git-cz, or GitHub CLI task succeeded or was reused, Git can read its global config, and `user.name` or `user.email` is missing | `enter edit` opens an editor for the missing fields only. Existing values are never shown or overwritten, and nothing is written until you save |
| GitHub CLI | GitHub CLI was selected and installed or reused | Reports whether `gh` is signed in. `enter sign in` runs the official `gh auth login --hostname github.com --web --skip-ssh-key` in the foreground and checks `gh auth status` afterwards |
| SSH keys | With the GitHub CLI item | Counts the `*.pub` files in `~/.ssh`, read-only. It never reads, creates, or uploads keys |
| Shuttle permissions | Shuttle was selected and installed or reused | Shows a reminder to grant Accessibility and Screen Recording to Shuttle and to run `shuttle mcp` yourself. Suitup grants nothing, launches nothing, and does not check whether those permissions are already granted. Pressing `enter` here only repeats the reminder; it never opens System Settings or a browser |

The summary then adds an `Accounts & access:` line naming the items that still need attention, were skipped, or are a manual follow-up.

## Installed file layout

```text
~/.local/bin/suitup                    # Durable launcher (curl bootstrap)
~/.local/bin/<command>                 # Commands from selected tools, e.g. fnm, bun, pnpm, gh, shuttle, cz, git-cz, code
~/.local/share/suitup/
  app/v<version>/                      # Installed app with production dependencies
  runtime/node-v26.13.1-<os>-<arch>/   # Private Node.js (only when no compatible node was found)
  npm/                                 # Private npm cache and config
~/.local/state/suitup/
  state.json                           # Last accepted explicit selection
  backups/<timestamp>/                 # Verified Clean & Install backups
  backups/dock-*/com.apple.dock.plist    # Private Dock preferences snapshot (when changed)

~/.zshrc                               # Managed entry point, with a sibling backup when replacing a personal file
~/.zprofile                            # Login-shell environment
~/.zshenv                              # Minimal env for non-interactive shells
~/.p10k.zsh                            # Older personal Powerlevel10k config (preserved if present)
~/.gitconfig                           # Git's usual global config; Suitup saves missing identity fields through Git
~/.czrc                                # git-cz configuration (when selected)
~/.vimrc                               # Thin loader for the Vim preset (only when no existing Vim startup config)
~/.config/zsh/
  core/
    perf.zsh                           # Startup timing
    env.zsh                            # Environment variables
    paths.zsh                          # PATH + tool bootstrap entries
    options.zsh                        # Zsh shell options
  shared/
    startup.zsh                        # Managed entrypoint for a personal .zshrc
    tools.zsh                          # Tool init orchestrator
    tools/                             # fzf, runtime, atuin, bun, and loader modules
    plugins.zsh                        # Plugin declarations
    plugin-manager.zsh                 # Selected plugin manager
    plugins-standalone.zsh             # Zinit autosuggestions loader (when selected)
    syntax-highlighting.zsh            # Zinit syntax highlighting loader (when selected)
    highlighting.zsh                   # Syntax highlighting styles
    aliases.zsh                        # Shared aliases
    completion.zsh                     # Native completion setup
    prompt.zsh                         # Prompt/theme loading
  local/
    machine.zsh                        # Machine-specific overrides, loaded after compinit
    aliases.zsh                        # User aliases, preserved across updates
    p10k.zsh                           # Optional user Powerlevel10k settings
    config.vim                         # Vim preset, created when missing (when selected)
    secrets.zsh                        # API keys (create manually)

~/.config/ghostty/
  config                               # Suitup modular entrypoint (when selected)
  conf.d/                              # Behavior, appearance, window, keybindings
  themes/suitup                        # Theme preset written by ghostty-theme

~/Applications/
  *.app                                # Newly installed GUI apps (when selected)
  Loomhand/Shuttle.app                 # Shuttle (when selected and absent)

~/Library/Fonts/
  *.ttf, *.otf                        # Optional font presets (when selected)

~/Library/Preferences/
  com.lwouis.alt-tab-macos.plist       # AltTab preferences (when selected and absent)
```

GUI apps install under `~/Applications`. Suitup reuses structurally valid bundles in the user or shared `/Applications` folder without upgrading them. If only a damaged user bundle exists, Review can offer a reinstall. Suitup validates the replacement and checks bundle identity before moving the old copy. The shared folder stays read-only. See the [app guide](docs/apps.md).

Selecting Itsycal, Postman, Space Mono, `eza`, `htop`, `tree`, or `jq` also checks **Foundations → Homebrew** if needed. All are unchecked on a first run. After you confirm Review, Setup installs or reuses Homebrew first, then installs missing choices. The apps go into `~/Applications`, Space Mono goes into `~/Library/Fonts`, and formula commands go into Homebrew's `bin` directory. See [Homebrew choices](docs/apps.md#homebrew-choices).

Checking `fzf` also checks `fd`, `bat`, `eza`, and the Homebrew prerequisite of `eza` if they aren't already checked. In the Suitup Zsh configuration, `Ctrl-T` lists paths with `fd`, previews files with `bat`, and previews directories with `eza`. If a saved `fzf` selection lacks any prerequisite, **Previous selections** opens the picker with the old checks intact. You can check the missing items, uncheck `fzf`, or check it again to add all its prerequisites at once.

Setup reuses a compatible Commitizen installation found on `PATH` or in Suitup's managed npm prefix (`~/.local`). For either command not found on `PATH`, Setup checks `~/.local/bin` directly. To qualify, `cz` and `git-cz` must point to the same Commitizen executable and its `cz-conventional-changelog` adapter must be available. The separate **git-cz** choice supplies `~/.czrc` only when absent.

The managed [Ghostty configuration](docs/apps.md#ghostty) sets 4-point window padding, maps `Cmd+Shift+K` to send `Ctrl+L`, and requires an explicit copy action after selecting text. The optional Suitup theme writes only the palette. To enable it through setup, select both **Ghostty configuration** and **Ghostty theme**.

Optional font presets install only into `~/Library/Fonts` and print the exact `font-family` line for your Ghostty config; selecting `Ghostty configuration` too adds it to the fresh managed appearance. Suitup never edits an existing unowned config or overwrites a font file, and the font preset does not change your font size.

## Testing

```bash
npm test           # Run all tests
npm run test:watch # Watch mode
```

Tests use sandboxed temporary homes. Bootstrap tests isolate `HOME`, `TMPDIR`, and npm paths, and use local fake `curl`/Node/npm plus a PTY driver; they do not reach the network or install real software.

Implementation details and architecture notes live in `AGENTS.md`.

## Supported platforms

- macOS on Apple Silicon: primary tested platform
- macOS on Intel: supported by the same code path, not claimed as tested
- Linux: local CLI usage is possible with Node.js 22+ and zsh already installed. Setup shows only choices available for the current platform; this does not mean every installer is supported or tested on Linux. The curl bootstrap does not install zsh or a package manager.

The curl bootstrap supports `darwin-arm64`, `darwin-x64`, `linux-x64`, and `linux-arm64`. Other architectures are rejected before download.

## Requirements

- Node.js 22 or later for local repo usage; the curl bootstrap installs the pinned Node.js LTS when needed
- zsh for the generated shell configuration
- An interactive terminal for `setup` and `ghostty-theme`

## License

[Apache-2.0](LICENSE)
