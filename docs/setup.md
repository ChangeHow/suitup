# Setup guide

[Quick start](../README.md) · [Choices and app details](apps.md) · [Extension package format](setup-contract.md#setup-extension-package)

## Installation

Run the [curl quick start](../README.md#quick-start) from an interactive terminal. Bootstrap reuses Node.js 22+ with npm on `PATH`, or asks before downloading the pinned official Node.js LTS with SHA-256 verification. It installs Suitup and production dependencies under `~/.local/share/suitup/`, with a launcher at `~/.local/bin/suitup`. Add `~/.local/bin` to your `PATH` yourself if needed.

Bootstrap uses its own npm cache and config, stages publication atomically, and refuses to overwrite an unowned launcher. It does not install Homebrew, fnm or Nix, use sudo, or edit shell startup files. These are bootstrap guarantees; choices you subsequently approve in Setup can install tools and modify configuration.

For a local checkout, install Node.js 22+ and npm first:

```bash
git clone https://github.com/ChangeHow/suitup.git
cd suitup
npm ci
node src/cli.js setup
```

The bootstrap supports `darwin-arm64`, `darwin-x64`, `linux-arm64`, and `linux-x64`. macOS on Apple Silicon is the primary tested platform; Intel macOS uses the same code path but is not claimed as tested. On Linux, local CLI use requires Node.js 22+ and zsh; visible choices are not a guarantee that every installer is supported or tested. The bootstrap does not install zsh or a package manager.

## Commands

| Command | Purpose |
| --- | --- |
| `suitup` or `suitup setup` | Select, review, and apply a plan |
| `suitup setup --dry-run` | Review without saving or applying |
| `suitup setup --extension <HTTPS URL>` | Include one trusted extension; also works with `--dry-run` |
| `suitup ghostty-theme` | Review and write only the Ghostty palette; no app required |
| `suitup help` or `suitup --help` | Print help without installing |

Both setup and ghostty-theme need readable and writable stdin/stdout TTYs and a controlling terminal; there is no non-interactive or JSONL mode. Exit status is `0` for success, cancellation before installation, or confirmed dry-run; `130` for interruption during installation; `1` for download, extension, or critical install failure; and `2` for a blocker, invalid usage, or missing terminal. Removed commands such as `init`, `append`, `verify`, `clean`, and `migrate-paths` are not supported.

### Preview without installing Suitup

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- --dry-run
```

The bootstrap prepares the app and dependencies in a temporary directory, downloads a private Node runtime there only if needed, and removes the directory on exit. It uses the current home and saved selections to resolve the same plan. Review confirmation or cancellation does not save selections, create backups, install catalog choices, or start follow-ups. An explicitly requested extension is still downloaded.

### Extensions

```bash
suitup setup --dry-run --extension 'https://intranet.example.invalid/suitup/team-v1.json'
```

Replace the example with the directly reachable HTTPS URL of a trusted static JSON package. The default setup does not contact an extension host. Review shows the extension's source, files and contents, or account script and prerequisites. Extension choices are saved as IDs and remain dormant when unavailable; existing extension targets are preserved and Clean & Install does not remove them. After a successful real install, an extension account action runs only when explicitly selected. Such scripts run as your user: trust the publisher. See the [package format](setup-contract.md#setup-extension-package).

## Choosing and reviewing

On a first run, choose from the catalog; unavailable choices and their dependents are hidden. Subsequent runs offer **Previous selections**, **Reselect**, and **Clean & Install**. Previous selections opens the picker for repair if prerequisites are missing; saved choices are not silently changed. Defaults apply only on a first run, so a saved empty selection stays empty.

| Screen | Controls |
| --- | --- |
| Selection | `↑`/`↓` focus; `space` toggle; `c` clear all; `enter` continue; `ctrl-c` cancel |
| Selection and Review | `tab`/`shift+tab` or `PgUp`/`PgDn` page the list; `←`/`→` page details |
| Review | `enter` apply or confirm dry-run; `esc` or `ctrl-c` cancel |
| Installing | `↑`/`↓` focus a task; `PgUp`/`PgDn` page; `tab`/`shift+tab` switch Selected and Running logs; `ctrl-c` interrupt |
| Accounts & access | `↑`/`↓` focus; `enter` perform an offered action; `s` skip; `f`, `esc` or `ctrl-c` finish |

The picker shows names and requirements on the left and focused details on the right, or stacks them on narrow terminals. Checking a choice automatically checks missing visible prerequisites. Unchecking it removes automatically added prerequisites only when no other choice needs them; manual and previously saved checks remain. `c` clears all checks, including locked prerequisites. For example, `fzf` requires `fd`, `bat`, and `eza`, which in turn requires Homebrew.

Review shows the same selected choices and their resolved actions, dependencies, settings, paths and any backup. Hidden bundle work such as the AltTab app appears in the dependent's details, not as a checkbox. Blockers stop the run. Only confirmation saves explicit selections and starts installation; cancellation, blockers and dry-run leave saved state untouched. State defaults to `~/.local/state/suitup/state.json`; choices for other platforms and unavailable extensions remain dormant.

Suitup reuses existing packages instead of silently upgrading or uninstalling them. After a real install, the final summary reports failures and manual steps. Optional system-setting failures are reported without becoming critical install failures. Homebrew may need macOS administrator authorization for a new install after Review; reuse and dry-run do not request it.

## Managed files and personal settings

Ordinary Setup applies selected modules and their dependencies, refreshing recognized stale Suitup-managed files as whole files after Review. Deselecting a module does not uninstall it or remove its files. For example, Zsh configuration can refresh its `shared/tools/fzf.zsh` loader without installing or upgrading `fzf`. Keep personal changes in `~/.config/zsh/local/`; an extra file in `shared/tools/` is not automatically Suitup-owned.

Select **Zsh configuration** and optionally **Shell aliases**. For an eligible personal `~/.zshrc`, Review shows a sibling backup path; after confirmation Suitup verifies the backup before replacing the file. Restore by copying that backup to `~/.zshrc`. Existing personal `.zprofile` and `.zshenv` remain untouched. Unsafe startup files and a custom exported `ZDOTDIR` receive manual instructions instead. Open a new Zsh tab to load changes.

**Shell → Protect Zsh startup files** is off by default on Linux and macOS and requires **Zsh configuration** (`zsh-config`). It protects only Suitup-managed copies of `~/.zshrc`, `~/.zprofile` and `~/.zshenv`. Suitup restores existing protection after updates. Unchecking the option does not remove it.

- On macOS, Suitup first tries the immutable flag (`uchg`). To clear it, run `chflags nouchg ~/.zshrc`.
- On Linux or when `uchg` is unavailable, Suitup removes write permissions. This cannot prevent file replacement. To restore owner write access, run `chmod u+w ~/.zshrc`.

Substitute the path of the file you want to unlock. If neither protection method works, Setup warns you and continues installing.

The ASCII warning at the top of the managed `~/.zshrc` points to `~/.config/zsh/local/`. Suitup does not redirect installer writes or automatically load arbitrary scripts. Use these paths under `local/`:

- `machine.zsh`: personal settings and tool initialization. To load a module after completion setup, add `_load_tool_config mole "$ZSH_CONFIG/local/tools"`. Missing modules produce a warning without stopping startup.
- `aliases.zsh`: personal aliases.
- `completions/`: Zsh completion files such as `_tool`. Suitup adds this directory to `fpath` before running `compinit`; avoid a second `compinit`.

Zsh refreshes the cache when you add or remove completion files or reorder directories.

When startup or `reload-zsh` takes at least 100 ms, Zsh shows one line, for example `zsh 920ms (total) · bootstrap 832ms (slowest) · cache hit`. The last label tells you whether Zsh reused completions (`cache hit`) or rescanned them (`cache refresh`). Set `SUITUP_STARTUP_REPORT_THRESHOLD_MS` to change the threshold in milliseconds. To update both the report and `reload-zsh`, select **Zsh configuration** and **Shell aliases** in Setup.

For a new shell, timing begins at Zsh launch. For `reload-zsh`, it begins just before sourcing `~/.zshrc` again. Both stop when the interactive line editor (ZLE) is ready, excluding the first keystroke's echo. `bootstrap` includes time before Suitup starts; `local` tracks personal configuration separately.

`prompt` measures loading the theme and its configuration. When Powerlevel10k runs `_p9k_precmd` for the first prompt, the report shows its duration as `p10k` even if another stage is slower. This includes synchronous Git checks. `ready` covers the remaining time until ZLE is ready, including history and other prompt hooks. Later asynchronous updates fall outside the measurement.

Powerlevel10k requires Zinit and is installed during setup, not fetched at shell startup. The prompt loads last; existing `~/.p10k.zsh` takes precedence over `~/.config/zsh/local/p10k.zsh`. Personal prompt or plugin-manager configuration may require manual activation.

Suitup defaults to `GITSTATUS_AUTO_INSTALL=0`. Powerlevel10k uses an existing `gitstatusd` in its bundled or cache directory for asynchronous Git updates, falling back to `vcs_info` when absent. Set `GITSTATUS_DAEMON` to an absolute executable path for a custom installation. Explicit `POWERLEVEL9K_DISABLE_GITSTATUS` and `GITSTATUS_AUTO_INSTALL` settings take precedence.

Selecting Powerlevel10k sets up **Instant Prompt** in `~/.config/zsh/shared/p10k-instant-prompt.zsh`. The managed `.zshrc` calls it at the start of a new interactive shell and loads the available cache. Seeing the cached prompt does not mean Zsh has finished initializing.

You can run `p10k configure` with startup protection enabled. Choose **Verbose**, **Quiet**, or **Off** as usual. To replace the prompt config, answer **Yes** when the wizard asks to overwrite that file. If it asks **Apply changes to ~/.zshrc?**, answer **No**: Suitup already integrates the prompt and Instant Prompt.

Selecting Powerlevel10k shortens the 40-digit hexadecimal project directory under `~/.local/share/opencode/worktree/` to its first eight digits plus `...` in the managed prompt. For example, the directory segment can show `worktree/01234567.../feature`. The working directory and Git segment keep their real values. Powerlevel10k still styles and shortens the rest of the path; if its layout hides the project directory, it stays hidden.

**Vim configuration** creates the preset at `~/.config/zsh/local/config.vim` only if missing, and a thin `~/.vimrc` only when no user Vim startup configuration exists. Existing files are preserved; add `source ~/.config/zsh/local/config.vim` to your own Vim configuration if desired. This choice does not install Vim or plugins.

GUI apps normally install in `~/Applications` and usable copies in the user or shared `/Applications` are reused; shared `/Applications` stays read-only. Fonts use `~/Library/Fonts`. Suitup-managed CLI commands normally use `~/.local/bin`, except Homebrew formulae, which remain in Homebrew's bin. See [app details](apps.md) for exceptions and preservation rules.

## Clean & Install

When managed files exist, **Clean & Install** first lists the recognized Suitup-owned Zsh files to back up and remove. After confirmation, choose what to rebuild and review the plan. Suitup verifies every backup under `~/.local/state/suitup/backups/<timestamp>/` before removal and restores it if rebuilding or installation fails or is interrupted. A removed file whose owner is not selected remains removed. Personal `local/` files, secrets, `~/.p10k.zsh`, and unrelated configuration are excluded; packages are not uninstalled.

## macOS System settings

Optional System choices affect the current account and respect managed policies. Pointer size is set to 2.85×; tap-to-click and three-finger drag apply to built-in and Bluetooth trackpads. Existing gesture settings are retained and may conflict with dragging. Sign out and back in if changes do not take effect; if pointer size is blocked, use System Settings → Accessibility → Display → Pointer size.

**Dock configuration** clears pinned apps, folders and documents, enables auto-hide, and hides suggested and recent apps; it does not delete the actual apps or files. Finder, Trash, running apps and policy-required items may remain. When a change is needed, Suitup verifies a private Dock preferences backup first. To restore the entire snapshot, substitute the backup path printed by Suitup, then sign out and back in:

```bash
/usr/bin/defaults import com.apple.dock "/path/to/backup/com.apple.dock.plist"
```

Backups are under `~/.local/state/suitup/backups/dock-*/`, or `$XDG_STATE_HOME/suitup/backups/dock-*/` when set. Restoring also reverts other Dock settings changed since the snapshot.

Selecting Alfred or Raycast plans to disable the Spotlight Search shortcut after the selected launchers succeed, if the setting is writable. Sign out and back in. If it is unavailable or managed, Review reports a skip; change it in System Settings → Keyboard → Keyboard Shortcuts → Spotlight or consult your administrator. Suitup does not assign the launcher shortcut.

## Accounts & access

After an uninterrupted real install, eligible built-in follow-ups are evaluated independently of unrelated failures; extension actions require overall success. Dry-run and interrupted installs do not show this stage. Actions are optional and do not change the install result.

- **Git identity:** offered for missing fields when an explicitly selected Commitizen, git-cz or GitHub CLI task succeeded or was reused and Git's global config is readable. Only missing fields are edited, and only on save.
- **GitHub CLI and SSH:** a successful selected GitHub CLI task offers explicit foreground sign-in and a read-only count of public SSH keys. Suitup does not create or upload keys.

## Cleanup before reinstalling

The separate macOS cleanup script can remove more than Suitup itself. Preview first:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash -s -- --dry-run
```

Preview writes nothing and does not run an uninstaller or sudo. To review and confirm each cleanup step interactively:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/delete.sh | bash
```

`CLEAN SUITUP` moves confirmed Suitup files to a private recovery directory with a manifest. `MOVE MATCHING SOFTWARE` also moves identified apps, fonts, tools and settings that may have been reused. Personal and edited files, app data, credentials and saved preference backups are kept; some macOS preferences cannot be restored automatically. Use the manifest to recover moved items.

Homebrew removal supports only a verified Apple Silicon `/opt/homebrew` prefix, requires both `DELETE HOMEBREW` and the official uninstaller's confirmation, and removes **all** packages there, including pre-existing packages, without a recovery copy. Unverified or shared installations are left alone; caches, logs and Apple Command Line Tools are kept.
