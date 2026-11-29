# Apps and tools

<p align="center">
    <a href="apps.zh-CN.md">简体中文</a> | English · <a href="../README.md">Back to README</a>
</p>

Every choice Suitup can set up, with its default state, platform and manual-install limits, and per-app details. Installation and the setup flow are described in the [README](../README.md).

## Choices and defaults

Current catalog groups, in list order:

| Group | Prechecked on a first run | Opt-in | Manual install only |
|-------|---------------------------|--------|---------------------|
| Foundations | Homebrew (installs Homebrew only) | — | — |
| Shell | Zsh configuration, Shell aliases, Powerlevel10k, Zinit | Oh My Zsh, zsh-autosuggestions, zsh-syntax-highlighting | — |
| Ghostty | Ghostty app | Ghostty configuration, Ghostty theme | — |
| Apps | OpenChamber Desktop, VS Code, Google Chrome | Obsidian, Alfred, Raycast, IINA, Keka, AltTab, Pap.er | Itsycal, Postman, Monaspace, Space Mono |
| Developer tools | fnm and Node.js, Bun, pnpm | bat, fzf, fd, atuin, zoxide, ripgrep, Mole, Shuttle, GitHub CLI, OpenCode TUI, Codex CLI | eza, htop, tree, jq |
| Integrations | Commitizen, git-cz, VS Code command | — | — |

Newly installed GUI apps go under the current user's `~/Applications`. Suitup also looks in the shared `/Applications` folder read-only and reuses an app already there instead of copying or upgrading it. Shuttle keeps its explicit `~/Applications/Loomhand` location; CLI tools stay under `~/.local/bin`. `SUITUP_APPLICATIONS_DIR` is an explicit sandbox/override path, not an automatic fallback to a shared location.

Ghostty app, every installable Apps choice, and bat, fzf, fd, atuin, zoxide, ripgrep, Mole, Shuttle, and GitHub CLI are macOS-only; selecting one on another platform blocks the plan. Raycast uses the official Raycast 1 universal build on macOS 13 through 15 and on Intel, and the Raycast 2 Apple Silicon build on macOS Tahoe or later. Raycast requires macOS 13 or later and is skipped on older systems. IINA requires macOS 12 on Apple Silicon and macOS 11 on Intel. AltTab requires macOS 12 or later and supports Apple Silicon and Intel. Shuttle requires macOS 13.5 or later; on an older system its row is Skipped with that reason. Keka uses its free official web download, not the paid App Store listing. Mole is installed with its official script and is never run by Suitup.

Zinit and Oh My Zsh conflict with each other. Shell aliases, Powerlevel10k, Zinit, Oh My Zsh, and the standalone plugins imply Zsh configuration; pnpm, OpenCode TUI, Codex CLI, and Commitizen imply fnm and Node.js; git-cz implies Commitizen; the VS Code command implies VS Code; AltTab implies the AltTab app.

Choices in the last column have no verified non-Homebrew installer in this release. They stay visible, review lists them as Skipped with the reason `manual install required`, and they do not block the rest of the plan.

## Shuttle

Shuttle is an optional, unchecked Developer tools choice: the free local computer-use runtime for OpenChamber CUA. Suitup installs Shuttle v0.1.62 from the official GitHub release archive (SHA-256 verified) as `~/Applications/Loomhand/Shuttle.app` and writes a `shuttle` command shim at `~/.local/bin/shuttle`. Shuttle requires macOS 13.5 or later.

- An existing `Shuttle.app` is reused; Suitup only makes sure the command shim exists.
- Suitup never launches Shuttle, starts its daemon, or registers it with OpenChamber. macOS permissions and MCP registration stay manual; the [`Accounts & access`](../README.md#accounts--access) stage only shows the reminder.

## GitHub CLI

GitHub CLI (`gh`) is an optional, unchecked Developer tools choice. Suitup installs the official `gh` 2.106.0 for Apple Silicon or Intel (SHA-256 verified ZIP) as `~/.local/bin/gh`, or reuses a `gh` that is already available. Installing it never signs in; signing in is an explicit action in [`Accounts & access`](../README.md#accounts--access).

## AltTab

AltTab is an optional, unchecked Apps choice: a free Windows-style `Option-Tab` window switcher for macOS 12 or later on Apple Silicon and Intel. Suitup installs AltTab 11.10.2 from the official project's GitHub release ZIP; see the [official AltTab site](https://alt-tab-macos.netlify.app/).

- Selecting AltTab plans both `~/Applications/AltTab.app` and Suitup's supplied preferences at `~/Library/Preferences/com.lwouis.alt-tab-macos.plist`. Review shows the app under Install and the preference target under Configuration.
- If the preference file is absent, Suitup writes the bundled plist. If any file already exists, Suitup preserves it byte-for-byte, reports it as reuse, and does not merge or overwrite user keys and values.
- An existing AltTab app in `~/Applications` or `/Applications` is reused and never updated. Suitup does not launch the app or grant macOS permissions.
- The upstream free app may offer an optional 14-day Pro trial. Suitup does not purchase it or configure any paid plan.
- If the app install fails, the dependent preference write is skipped.

## Pap.er

Pap.er is an optional, unchecked Apps choice: a macOS wallpaper app from the official [paperapp.net](https://www.paperapp.net/) direct download. Suitup installs Pap.er 5.6.5 from the official DMG as `~/Applications/pap.er.app`, or reuses an existing app; it never launches Pap.er or changes the wallpaper.

- The official site states that pap.er has provided a free high-quality wallpaper experience since 2017 and plans a more feature-rich paid version. Suitup does not use Homebrew or the Mac App Store and does not manage any paid plan.
- Pap.er 5.x requires macOS 11 or later. An existing app is left untouched.
- The official site does not advertise an open-source release; Suitup does not claim that Pap.er is open source.

## Ghostty

Ghostty app, Ghostty configuration, and Ghostty theme are separate choices.

- Suitup's modular behavior config is written only when `~/.config/ghostty` has no existing unowned configuration. An existing config is left untouched.
- `suitup ghostty-theme` writes only `~/.config/ghostty/themes/suitup`. It shows the preset name, exact path, and file contents before asking for confirmation.
- If `~/.config/ghostty/config` already exists and Suitup does not own it, `suitup ghostty-theme` still stages only the preset at `~/.config/ghostty/themes/suitup`; it never edits that config.
- The command refuses to overwrite a same-named theme file that Suitup does not own.
- Suitup never changes the Ghostty app choice and never launches Ghostty.

To use the theme, add this line to your Ghostty config yourself:

```text
theme = suitup
```
