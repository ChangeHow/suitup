# Suit up!

Set up a development environment with an interactive terminal: choose components, review the plan, then install. [简体中文](README.zh-CN.md)

## Quick start

Run in an interactive terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash
```

Choose what you want, review the resolved plan, and confirm to install. No catalog choices are installed before confirmation. The bootstrap uses Node.js 22+ and npm if available, or asks before downloading a verified private Node.js runtime. The bootstrap does not use sudo or change shell startup files; approved choices may change those files or require authorization.

After installation, run `suitup` again to reuse or change your selections. If the command is not found, add `~/.local/bin` to your `PATH`.

![Setup options with Ghostty theme focused and details on the right](docs/images/setup-selection.webp)

*Real CLI in Ghostty, using an isolated test home.*

## Commands

| Command | What it does |
| --- | --- |
| `suitup` or `suitup setup` | Choose, review and install |
| `suitup setup --dry-run` | Review without saving or installing |
| `suitup setup --extension <HTTPS URL>` | Add one trusted extension; can be combined with `--dry-run` |
| `suitup ghostty-theme` | Review and write only the Ghostty palette |
| `suitup diagnose [--fix] [--runs <N>]` | Measure Zsh startup/reload speed, audit Suitup health, and optionally run safe local maintenance (also in the re-entry menu) |
| `suitup help` | Show command help |

Use `↑`/`↓` to focus, `space` to select, and `enter` to continue. Prerequisites are checked automatically. Review shows what will change before applying. See the [setup guide](docs/setup.md) for navigation, dry-run, extensions, backups and recovery.

## What can I install?

Choices are grouped as in the picker. Some are checked on a first run; review and change them before installation. Availability depends on the platform.

- **Foundations:** Homebrew.
- **Shell:** Zsh configuration, [Protect Zsh startup files](docs/setup.md#managed-files-and-personal-settings) (Linux and macOS, off by default), shell aliases, Zinit, Powerlevel10k, zsh-autosuggestions and zsh-syntax-highlighting. Zsh loads the two editing plugins from their installed copies and refreshes completion bindings when completion directories change. With Powerlevel10k selected, the managed prompt shows OpenCode worktree project hashes as `01234567...`.
- **Fonts:** Five individually selectable Monaspace families (Argon, Neon, Krypton, Radon, Xenon), Maple Mono NF CN, and Space Mono.
- **Ghostty:** Selecting Ghostty configuration also selects the app, Monaspace Argon (primary), and Maple Mono NF CN (fallback for Chinese characters and icons). The theme is optional.
  New windows and tabs open in your home directory. To change it, set `working-directory` in `~/.config/ghostty/conf.d/local.conf`. Suitup preserves this file.
- **Apps:** OpenChamber Desktop, VS Code, Google Chrome, Obsidian, Alfred, Raycast, IINA, Keka, AltTab, Itsycal, Postman, Pap.er, Snipaste and Bitwarden.
- **Developer tools:** fnm and Node.js, Bun, pnpm, bat, eza, fzf, fd, atuin, zoxide, ripgrep, Mole, GitHub CLI, htop, tree, jq, Vim configuration, Commitizen and git-cz.
- **Agents:** OpenCode TUI and Codex CLI.
- **Integrations:** VS Code command.
- **System:** Dock, pointer size, trackpad tap-to-click and three-finger drag settings.

See [choices, defaults, dependencies and app details](docs/apps.md), or the full [catalog source](setup/catalog.yaml). Homebrew is required for Itsycal, Postman, Space Mono, eza, htop, tree and jq; the picker adds it when needed. Existing applications and personal files are preserved according to the [setup guide](docs/setup.md#managed-files-and-personal-settings).

**Protect Zsh startup files** requires **Zsh configuration** and covers only Suitup-managed copies of `~/.zshrc`, `~/.zprofile` and `~/.zshenv`. Suitup tries `uchg` first on macOS. On Linux or when `uchg` is unavailable, it removes write permissions, which cannot prevent file replacement. If neither works, Setup warns you and continues.

Updates restore existing protection. Unchecking the option does not remove it. To unlock a file, use `chflags nouchg ~/.zshrc` for `uchg` or `chmod u+w ~/.zshrc` for read-only permissions, substituting the file's path.

Selecting **Powerlevel10k** also sets up Instant Prompt for new interactive shells. The loader lives in `~/.config/zsh/shared/p10k-instant-prompt.zsh`; it uses Powerlevel10k's cache when available and respects **Off**. If `p10k configure` asks to apply changes to `~/.zshrc`, choose **No**. See [how to update the separate prompt config](docs/setup.md#managed-files-and-personal-settings).

The ASCII warning atop Suitup's `~/.zshrc` points to `~/.config/zsh/local/`. Use `machine.zsh` for personal settings and tool initialization, `aliases.zsh` for aliases and `completions/` for files like `_tool`. Suitup adds `completions/` to `fpath` without redirecting installer writes or auto-loading arbitrary scripts. When Tab finds multiple matches, Zsh highlights the current choice; press Tab again or use the arrow keys to move through the list.

Under **Zsh configuration**, select **Zsh Agent Context** (checked on first run) to install `~/.config/zsh/AGENTS.md`. Setup preserves a personal file at that path. Unchecking this option in ordinary Setup stops updates and keeps the file. Put personal tool modules in `~/.config/zsh/local/tools/<name>.zsh` to protect them from upgrades, and load each explicitly from `local/machine.zsh`, for example: `_load_tool_config yazi "$ZSH_CONFIG/local/tools"`.

When Zsh startup or `reload-zsh` takes at least 100 ms, one line shows total time, the slowest stage and completion cache status, e.g. `zsh 920ms (total) · bootstrap 832ms (slowest) · cache hit`. Set `SUITUP_STARTUP_REPORT_THRESHOLD_MS` to adjust the threshold.
Powerlevel10k uses an installed `gitstatusd` for asynchronous Git updates or falls back to `vcs_info`. Automatic downloads are off by default. The report shows the first prompt hook as `p10k` and excludes it from `ready`.

## Requirements

- An interactive terminal with a usable controlling TTY for setup, `ghostty-theme`, and `diagnose`.
- macOS on Apple Silicon is the primary tested platform; Intel macOS follows the same code path but is not claimed as tested. Linux has a limited picker and its installers are not all supported or tested.
- The curl bootstrap supports macOS and Linux on arm64 and x64. Local checkout use needs Node.js 22+ and npm; generated shell configuration needs zsh. The bootstrap does not install zsh.

See [installation and platform details](docs/setup.md#installation), [cleanup and recovery](docs/setup.md#cleanup-before-reinstalling), and the [extension format](docs/setup-contract.md#setup-extension-package). Detailed guides are in English.

## License

[Apache-2.0](LICENSE)
