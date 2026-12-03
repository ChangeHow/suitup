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
| `suitup help` | Show command help |

Use `↑`/`↓` to focus, `space` to select, and `enter` to continue. Prerequisites are checked automatically. Review shows what will change before applying. See the [setup guide](docs/setup.md) for navigation, dry-run, extensions, backups and recovery.

## What can I install?

Choices are grouped as in the picker. Some are checked on a first run; review and change them before installation. Availability depends on the platform.

- **Foundations:** Homebrew.
- **Shell:** Zsh configuration, shell aliases, Zinit, Powerlevel10k, zsh-autosuggestions and zsh-syntax-highlighting. With Powerlevel10k selected, the managed prompt shows OpenCode worktree project hashes as `01234567...`.
- **Ghostty:** Ghostty app, configuration and theme. A managed appearance keeps the activated Maple Mono NF CN or Monaspace Neon primary font and adds macOS system PingFang SC as a Chinese glyph fallback; with no font preset, Ghostty's default font and system fallback stay unchanged. The managed window uses 16 pt padding on all four sides.
- **Apps:** OpenChamber Desktop, VS Code, Google Chrome, Obsidian, Alfred, Raycast, IINA, Keka, AltTab, Itsycal, Postman, Pap.er, Snipaste and Bitwarden.
- **Fonts:** Maple Mono NF CN, Monaspace Neon / Argon and Space Mono.
- **Developer tools:** fnm and Node.js, Bun, pnpm, bat, eza, fzf, fd, atuin, zoxide, ripgrep, Mole, Shuttle, GitHub CLI, htop, tree, jq, Vim configuration, Commitizen and git-cz.
- **Agents:** OpenCode TUI and Codex CLI.
- **Integrations:** VS Code command.
- **System:** Dock, pointer size, trackpad tap-to-click and three-finger drag settings.

See [choices, defaults, dependencies and app details](docs/apps.md), or the full [catalog source](setup/catalog.yaml). Homebrew is required for Itsycal, Postman, Space Mono, eza, htop, tree and jq; the picker adds it when needed. Existing applications and personal files are preserved according to the [setup guide](docs/setup.md#managed-files-and-personal-settings).

## Requirements

- An interactive terminal with a usable controlling TTY for setup and `ghostty-theme`.
- macOS on Apple Silicon is the primary tested platform; Intel macOS follows the same code path but is not claimed as tested. Linux has a limited picker and its installers are not all supported or tested.
- The curl bootstrap supports macOS and Linux on arm64 and x64. Local checkout use needs Node.js 22+ and npm; generated shell configuration needs zsh. The bootstrap does not install zsh.

See [installation and platform details](docs/setup.md#installation), [cleanup and recovery](docs/setup.md#cleanup-before-reinstalling), and the [extension format](docs/setup-contract.md#setup-extension-package). Detailed guides are in English.

## License

[Apache-2.0](LICENSE)
