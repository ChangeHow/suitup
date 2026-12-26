# Apps and tools

Every choice Suitup can set up, with its default state, platform and per-app details. The setup picker's focused details summarize each choice and may link to an official page. See the [setup guide](setup.md) for installation and operation.

## Choices and defaults

Current catalog groups, in list order. Setup hides choices unavailable on your platform, including choices with an unavailable prerequisite.

| Group | Prechecked on a first run | Opt-in |
|-------|---------------------------|--------|
| Foundations | — | Homebrew |
| Shell | Zsh configuration, Shell aliases, Zinit and its Powerlevel10k theme and zsh-autosuggestions and zsh-syntax-highlighting plugins | [Protect Zsh startup files](setup.md#managed-files-and-personal-settings) (Linux and macOS) |
| Fonts | — | Monaspace Argon, Neon, Krypton, Radon, Xenon, Maple Mono NF CN, Space Mono |
| Ghostty | Ghostty app | Ghostty configuration, Ghostty theme |
| Apps | OpenChamber Desktop, VS Code, Google Chrome | Obsidian, Alfred, Raycast, IINA, Keka, AltTab, Itsycal, Postman, Pap.er, Snipaste, Bitwarden |
| Developer tools | fnm and Node.js, Bun, pnpm, Vim configuration, Commitizen, git-cz | bat, eza, fzf, fd, atuin, zoxide, ripgrep, Mole, GitHub CLI, htop, tree, jq |
| Agents | — | OpenCode TUI, Codex CLI |
| Integrations | VS Code command | — |
| System (macOS) | — | [Dock configuration, Pointer size, Trackpad tap to click, Trackpad three-finger drag](setup.md#macos-system-settings) |

Newly installed GUI apps go under the current user's `~/Applications`. Suitup reuses a bundle with a readable `Info.plist` and a nonempty executable in `Contents/MacOS` from either Applications folder. The shared `/Applications` folder stays read-only: if its copy is broken and the user destination is free, Suitup installs a user copy. CLI tools managed by Suitup use `~/.local/bin` except for Homebrew formulae. `SUITUP_APPLICATIONS_DIR` is an explicit sandbox/override path, not an automatic fallback to a shared location.

If no usable copy exists, Review offers to reinstall a damaged bundle at the intended user path. Suitup validates direct downloads in a same-volume staging directory and checks the app produced by a Homebrew cask at the user destination. Only an empty `.app` folder or a recognized bundle can be replaced. If installation fails after the original is backed up, Suitup restores it or reports its recovery path. Unrecognized entries such as unrelated files or damaged symlinks are left untouched. These checks do not verify signatures or launch apps.

Ghostty, the Apps, Fonts and System choices, the VS Code command, and developer tools such as bat, fzf, fd, atuin, zoxide, ripgrep, Mole, and GitHub CLI are not offered outside macOS. Appearance in the Linux picker is not a guarantee that the installer is supported or tested there.

Raycast uses the official Raycast 1 universal build on macOS 13 through 15 and on Intel, and the Raycast 2 Apple Silicon build on macOS Tahoe or later. Raycast requires macOS 13 or later and is skipped on older systems. IINA requires macOS 12 on Apple Silicon and macOS 11 on Intel. AltTab requires macOS 12 or later and supports Apple Silicon and Intel. Keka uses its free official web download, not the paid App Store listing. Mole is installed with its official script and is never run by Suitup.

Powerlevel10k and the two Zsh plugins require Zinit. Zinit, Shell aliases and Protect Zsh startup files require Zsh configuration. pnpm, OpenCode TUI, Codex CLI, and Commitizen require fnm and Node.js; git-cz adds Commitizen configuration and requires both Commitizen and its Node.js runtime. The VS Code command requires VS Code, and AltTab pulls in the bundled app.

On a fresh setup, Zinit installs the selected plugins. Zsh loads autosuggestions and syntax highlighting directly from those checkouts before the first prompt. Unchecking a plugin in ordinary Setup does not remove its loader. To rebuild the managed shell files without a plugin, leave it unchecked in Clean & Install.

- **fzf:** Selecting it also checks `fd`, `bat`, `eza`, and Homebrew (required by `eza`) if needed. In Suitup's Zsh configuration, press `Ctrl-T` to find paths with `fd`; the preview shows file contents with `bat` or a directory tree with `eza`. You can select these tools individually without selecting `fzf`.
- **Commitizen:** Review shows **Reuse** for a compatible installation on `PATH` or in Suitup's managed npm prefix (`~/.local`). For each command, Setup checks `PATH` first and falls back to `~/.local/bin`, even if that directory is absent from the current `PATH`. Without running either command, Setup checks that `cz` and `git-cz` point to the executable declared by the Commitizen npm package and that the package can locate `cz-conventional-changelog`. A standalone `git-cz` command does not qualify. The **git-cz** configuration choice preserves an existing `~/.czrc`.

## Homebrew choices

On macOS, selecting Itsycal, Postman, Space Mono, or any of the four formulae also checks **Foundations → Homebrew** if needed: [`eza`](https://formulae.brew.sh/formula/eza), [`htop`](https://formulae.brew.sh/formula/htop), [`tree`](https://formulae.brew.sh/formula/tree), and [`jq`](https://formulae.brew.sh/formula/jq). Review shows whether Suitup will install or reuse Homebrew, and it runs the plan only after you confirm. If Homebrew fails, its dependent installs are skipped. A usable command already on `PATH` (including macOS's `/usr/bin/jq` on macOS 15 and later) or in Homebrew's `bin` is reused. New formula commands stay in Homebrew's `bin` (normally `/opt/homebrew/bin` on Apple Silicon or `/usr/local/bin` on Intel); Setup creates no extra links or PATH entries for them.

A new macOS Homebrew install may need the system's administrator prompt after Review. The Homebrew installer itself is non-interactive and its output stays in the install log. If the install cannot use that authorization, follow the [official Homebrew instructions](https://brew.sh/) in a regular terminal, then rerun Setup.

The [Postman cask](https://formulae.brew.sh/cask/postman) installs `~/Applications/Postman.app` when no usable copy exists. The [Space Mono cask](https://formulae.brew.sh/cask/font-space-mono) installs its four faces into `~/Library/Fonts`. It reuses a complete set and skips installation if the user font directory has an existing face but the set is incomplete, preserving the original files. Setup prints `font-family = "Space Mono"` after success or reuse; applying it in Ghostty is manual.

## Itsycal

[Itsycal](https://www.mowglii.com/itsycal/) is an optional menu bar calendar. The [official cask](https://formulae.brew.sh/cask/itsycal) selects and verifies the compatible release on systems supported by Homebrew. Suitup limits the cask install to the user Applications folder (`~/Applications/Itsycal.app` by default), reuses usable copies without upgrading them, and does not launch the app or configure Calendar access.

## Snipaste and Bitwarden

- [Snipaste](https://dl.snipaste.com/mac) uses the official stable Snipaste 2.x macOS download. Personal use is free; commercial use requires a license.
- [Bitwarden](https://vault.bitwarden.com/download/?app=desktop&platform=macos&variant=dmg) uses the official desktop DMG. Sign-in stays manual.

## GitHub CLI

GitHub CLI (`gh`) is an optional, unchecked Developer tools choice. Suitup installs the official `gh` 2.106.0 for Apple Silicon or Intel (SHA-256 verified ZIP) as `~/.local/bin/gh`, or reuses a `gh` that is already available. Installing it never signs in; signing in is an explicit action in [`Accounts & access`](setup.md#accounts--access).

## AltTab

AltTab is an optional, unchecked Apps choice: a free Windows-style `Option-Tab` window switcher for macOS 12 or later on Apple Silicon and Intel. Suitup installs AltTab 11.10.2 from the official project's GitHub release ZIP; see the [official AltTab site](https://alt-tab-macos.netlify.app/).

- Selecting AltTab plans both `~/Applications/AltTab.app` and Suitup's supplied preferences at `~/Library/Preferences/com.lwouis.alt-tab-macos.plist`. The AltTab Review details show what happens to the bundled app and the preference file.
- If the preference file is absent, Suitup writes the bundled plist. If any file already exists, Suitup preserves it byte-for-byte, reports it as reuse, and does not merge or overwrite user keys and values.
- AltTab uses the same bundle checks and reinstall behavior as other GUI apps. Reinstalling the app preserves existing AltTab preferences.
- Suitup does not launch the app or grant macOS permissions.
- The upstream free app may offer an optional 14-day Pro trial. Suitup does not purchase it or configure any paid plan.
- If the app install fails, the dependent preference write is skipped.

## Pap.er

Pap.er is an optional, unchecked Apps choice: a macOS wallpaper app from the official [paperapp.net](https://www.paperapp.net/) direct download. Suitup installs Pap.er 5.6.5 from the official DMG as `~/Applications/pap.er.app`, or reuses an existing app; it never launches Pap.er or changes the wallpaper.

- The official site states that pap.er has provided a free high-quality wallpaper experience since 2017 and plans a more feature-rich paid version. Suitup does not use Homebrew or the Mac App Store and does not manage any paid plan.
- Pap.er 5.x requires macOS 11 or later. An existing app is left untouched.
- The official site does not advertise an open-source release; Suitup does not claim that Pap.er is open source.

## Font presets

Select individual families in **Fonts**. Suitup prints the exact `font-family` line for each installed or reused family. Installing fonts alone does not edit Ghostty settings or launch Ghostty. A saved selection of the former Monaspace bundle appears as Argon and Neon.

| Preset | Families | Official package | Notes |
|--------|----------|------------------|-------|
| Maple Mono NF CN | `Maple Mono NF CN` | [Maple Mono 7.9](https://github.com/subframe7536/maple-font/releases/tag/v7.9) `MapleMono-NF-CN-unhinted.zip`, SHA-256 verified | NF-CN includes Nerd Font icons and CJK. Installs the Regular, Bold, Italic, and BoldItalic terminal faces. The archive is about 152 MB. |
| Monaspace | `Monaspace Argon`, `Monaspace Neon`, `Monaspace Krypton`, `Monaspace Radon`, `Monaspace Xenon` | [Monaspace 1.400](https://github.com/githubnext/monaspace/releases/tag/v1.400) `monaspace-static-v1.400.zip`, SHA-256 verified | Each choice installs only that family's Regular, Bold, Italic, and BoldItalic faces, without Nerd Font patches. The shared archive is about 53 MB. |

Both packages are free under the SIL Open Font License 1.1. Suitup writes only the current user's `~/Library/Fonts`; it never uses sudo and never overwrites a font file. A complete copy in `~/Library/Fonts` or `/Library/Fonts` is reused without downloading.

For a personal Ghostty configuration, replace the `font-family` lines in `~/.config/ghostty/config` or the included file that sets your fonts. Put Argon first and Maple second so that missing glyphs, including Chinese characters, fall back to Maple:

```text
font-family = "Monaspace Argon"
font-family = "Maple Mono NF CN"
```

Reload Ghostty with `Cmd+Shift+,`. To use Neon, Krypton, Radon, Xenon, or Space Mono instead, set the primary family manually.

## Ghostty

Ghostty configuration and theme can be selected separately. In setup, either requires the Ghostty app; Suitup reuses an app already installed in the user's or shared Applications folder. The standalone `suitup ghostty-theme` command does not require or install the app.

- New windows and tabs start in your home directory. Splits inherit the current directory. To choose another starting directory, create `~/.config/ghostty/conf.d/local.conf` and set `working-directory` to an absolute path or a path beginning with `~/`. Ghostty loads this optional file last. Suitup leaves it untouched on subsequent runs.
- The fresh managed configuration sets `font-size = 16`, [window padding](../setup/dotfiles/ghostty/conf.d/window.conf), `background-blur-radius = 20`, `background-opacity = 0.85`, and `unfocused-split-opacity = 0.35`, and keeps the shipped split, split-navigation, and close keybindings.
- `Cmd+Shift+K` sends `Ctrl+L` to the running program, including a nested terminal (`keybind = "super+shift+k=text:\x0c"`).
- `copy-on-select = false` keeps selecting text from replacing the clipboard. Use Ghostty's copy command to copy the selection.
- `Ghostty configuration` automatically checks and requires both Monaspace Argon and Maple Mono NF CN. The managed appearance uses [the font order above](#font-presets), even if you install additional families.
- Selecting `Ghostty configuration` together with `Ghostty theme` sets `theme = suitup` in the managed appearance when the palette is Suitup-owned. Selecting only `Ghostty theme` does not add activation or change padding; an existing activation can pick up a palette refresh on reload.
- The Suitup theme sets ANSI bright black to `palette = 8=#808090`, the color used for inline Zsh suggestions when they use bright black.
- The configuration row runs after the fonts it activates and the selected theme. If one of those tasks fails, setup skips the configuration; fix the failure and rerun.
- When you select `Ghostty configuration`, setup replaces stale Suitup-owned fragments and leaves unchanged files in place. It preserves unowned configuration, including active settings from the macOS Application Support directory or `~/.config/ghostty/config.ghostty`. When `XDG_CONFIG_HOME` points elsewhere, setup leaves the configuration alone. Review shows the manual activation lines in the order to use in your own config.
- `suitup ghostty-theme` writes only `~/.config/ghostty/themes/suitup`. It shows the preset name, exact path, and file contents before asking for confirmation.
- If `~/.config/ghostty/config` already exists and Suitup does not own it, `suitup ghostty-theme` still stages only the preset at `~/.config/ghostty/themes/suitup`; it never edits that config.
- The command refuses to overwrite a same-named theme file that Suitup does not own.
- `suitup ghostty-theme` writes only the palette file and never writes `theme = suitup` itself. The setup configuration row adds it only when both `Ghostty configuration` and `Ghostty theme` are selected.
- Suitup never launches Ghostty.

To use the theme on an existing or unmanaged config, add this line yourself:

```text
theme = suitup
```
