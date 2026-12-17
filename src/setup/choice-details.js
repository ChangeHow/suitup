const MONASPACE = {
  about: `Installs Regular, Bold, Italic, and BoldItalic in ~/Library/Fonts, reusing existing files. Ghostty configuration requires Argon. Other families are available for manual use.`,
  home: "https://github.com/githubnext/monaspace",
};

/**
 * Curated selection-panel copy for built-in choices.
 *
 * The catalog description stays the one-line summary; these paragraphs add
 * what the choice actually does, how it behaves after selection, and when it
 * needs another choice. Links are optional reading, never plan dependencies.
 */
const DETAILS = Object.freeze({
  homebrew: {
    about: `Installs Homebrew when you select it or a selected formula or cask needs it, using the official non-interactive installer. A new install may ask for your macOS administrator password; reuse and dry-run never request it. Formula commands stay in Homebrew's bin, and Suitup creates no extra links or PATH entries.`,
    home: "https://brew.sh/",
  },
  "zsh-config": {
    about: [
      `Writes or reuses Suitup's ~/.zshrc, ~/.zprofile, and ~/.zshenv entrypoints plus the core, shared, and loader files under ~/.config/zsh. A regular personal ~/.zshrc is copied to a verified sibling backup before replacement; personal .zprofile, .zshenv, and local/ files are left alone.`,
      `Managed files are refreshed as whole files on rerun, so keep your own edits in local/ modules.`,
    ],
    home: "https://www.zsh.org/",
  },
  "zsh-agent-context": {
    about: `Installs ~/.config/zsh/AGENTS.md to show coding agents how to add personal tools in local/ using Suitup's loaders. Requires Zsh configuration. Setup replaces the whole managed guide on update and preserves a personal file at that path. Unchecking it in ordinary Setup leaves the file in place.`,
  },
  aliases: {
    about: `Writes the shared Git, search, and file aliases used by Suitup's Zsh configuration, including reload and edit helpers, the eza and bat aliases, gcz for git-cz, ss for fzf, and zx for zoxide. Requires Zsh configuration; personal aliases stay in local/aliases.zsh.`,
  },
  p10k: {
    about: `Installs the Powerlevel10k prompt through Zinit and sets up Instant Prompt for new shells. OpenCode worktree project hashes appear as the first eight digits plus "..." in the directory segment. The prompt loads last, and a legacy ~/.p10k.zsh is preferred over the local config. Requires Zinit; Suitup does not run the prompt configuration wizard for you.`,
    home: "https://github.com/romkatv/powerlevel10k",
  },
  zinit: {
    about: `Installs Zinit as the plugin manager and writes the shared plugin list. Powerlevel10k, zsh-autosuggestions, and zsh-syntax-highlighting require it; Zinit clones those plugins during the reviewed install.`,
    home: "https://github.com/zdharma-continuum/zinit",
  },
  "zsh-autosuggestions": {
    about: `Loads history-based command suggestions directly from the copy installed by Zinit. Unchecking the plugin in ordinary Setup does not remove its loader from an existing managed shell; leave it unchecked in Clean & Install to rebuild without it.`,
    home: "https://github.com/zsh-users/zsh-autosuggestions",
  },
  "zsh-syntax-highlighting": {
    about: `Highlights valid and invalid Zsh commands as you type. Zsh loads the copy installed by Zinit. It adds styling only and leaves your personal prompt and startup files alone.`,
    home: "https://github.com/zsh-users/zsh-syntax-highlighting",
  },
  "zsh-startup-protection": {
    about: [
      `Protects Suitup-managed ~/.zshrc, ~/.zprofile, and ~/.zshenv. macOS tries uchg first. Linux and filesystems without uchg use read-only permissions, which block direct edits but not replacement.`,
      `Unchecking does not remove protection. Setup shows how to unlock each file. If p10k configure asks to apply changes to ~/.zshrc, choose No; Suitup already loads your prompt config.`,
    ],
  },
  "ghostty-app": {
    about: `Installs the latest stable Ghostty DMG from the official appcast into ~/Applications, or reuses a healthy copy without upgrading it. Requires macOS 13 or later. Suitup never launches Ghostty; its configuration and theme choices require this app.`,
    home: "https://ghostty.org/",
    docs: "https://ghostty.org/docs/config/reference",
  },
  "ghostty-config": {
    about: [
      `Writes Suitup-owned Ghostty config layers with 16 pt text, window padding, blur and opacity, split dimming, and keybindings including Cmd+Shift+K to send Ctrl+L. It preserves unowned Ghostty configuration, including alternate config locations, and never launches Ghostty.`,
      `Automatically selects Ghostty App and both fonts. Argon is primary; Maple supplies missing glyphs such as Chinese characters and icons. Select Ghostty theme to enable theme = suitup. A custom XDG_CONFIG_HOME requires manual setup.`,
    ],
    home: "https://ghostty.org/",
    docs: "https://ghostty.org/docs/config/reference",
  },
  "ghostty-theme": {
    about: [
      `Writes only the palette file ~/.config/ghostty/themes/suitup. It does not edit Ghostty configuration, padding, font family, or font size, and it never writes theme = suitup by itself. If an unowned file already exists at that path, Suitup keeps it and does not activate it.`,
      `To activate it, also select Ghostty configuration: the managed appearance then adds theme = suitup after the palette is installed or reused. Selecting only the theme stages the palette and leaves activation to you. Requires Ghostty App. For an existing unowned config, add theme = suitup yourself.`,
    ],
    home: "https://ghostty.org/",
    docs: "https://ghostty.org/docs/config/reference",
  },
  "openchamber-desktop": {
    about: `Installs the latest stable OpenChamber desktop build from its official macOS manifest into ~/Applications, or reuses a healthy copy. Suitup never launches it; permissions, sign-in, and agent setup stay manual.`,
    home: "https://openchamber.dev/",
  },
  "vscode-app": {
    about: `Installs Microsoft's stable Visual Studio Code for this Mac into ~/Applications, or reuses a healthy existing copy without upgrading it. The separate VS Code command choice adds the code launcher; this app choice does not install extensions or change settings.`,
    home: "https://code.visualstudio.com/",
  },
  "chrome-app": {
    about: `Installs Google Chrome's official stable universal DMG into ~/Applications and reuses a healthy existing copy. Suitup does not sign in, import data, or set Chrome as the default browser.`,
    home: "https://www.google.com/chrome/",
  },
  "obsidian-app": {
    about: `Installs the latest Obsidian desktop release from its official release feed into ~/Applications and reuses a healthy existing copy. Your vaults and settings stay untouched; Suitup never launches Obsidian.`,
    home: "https://obsidian.md/",
  },
  "alfred-app": {
    about: `Installs Alfred 6 from the official DMG, or reuses an existing Alfred with a healthy bundle. If you select Alfred or Raycast, Suitup plans to disable the Spotlight Search shortcut after launcher setup; permissions and workflows stay manual.`,
    home: "https://www.alfredapp.com/",
  },
  raycast: {
    about: `Installs the Raycast build for this macOS version into ~/Applications and reuses a healthy existing copy. Selecting Raycast plans to disable the Spotlight Search shortcut; Raycast permissions and extensions stay manual.`,
    home: "https://www.raycast.com/",
  },
  "iina-app": {
    about: `Installs IINA's official DMG into ~/Applications and reuses a healthy existing copy. Requires macOS 12 on Apple Silicon or macOS 11 on Intel. Suitup never launches IINA or changes its playback defaults.`,
    home: "https://iina.io/",
  },
  "keka-app": {
    about: `Installs the free Keka build from the official Keka web download into ~/Applications, not the paid App Store version, and reuses a healthy existing copy. Suitup never launches Keka or changes archive preferences.`,
    home: "https://www.keka.io/",
  },
  alttab: {
    about: `Writes Suitup's AltTab preferences and pulls in the AltTab app. An existing preference file is preserved as-is; the app follows the same bundle checks as other apps. Requires macOS 12 or later. Suitup does not launch AltTab or grant its permissions.`,
    home: "https://alt-tab-macos.netlify.app/",
  },
  itsycal: {
    about: `Installs Itsycal through Homebrew Cask into ~/Applications, or reuses a usable copy without upgrading it. Suitup does not launch the app or configure Calendar access. Requires Homebrew.`,
    home: "https://www.mowglii.com/itsycal/",
  },
  postman: {
    about: `Installs Postman through Homebrew Cask into ~/Applications when no usable copy exists and reuses an existing copy. Suitup does not sign in or import collections. Requires Homebrew.`,
    home: "https://www.postman.com/",
  },
  paper: {
    about: `Installs Pap.er 5.6.5 from the official paperapp.net DMG into ~/Applications, or reuses an existing app. Suitup never launches Pap.er or changes your wallpaper.`,
    home: "https://www.paperapp.net/",
  },
  "snipaste-app": {
    about: `Installs the official Snipaste 2.x macOS build into ~/Applications and reuses a healthy existing copy. Free for personal use; commercial use needs its own license. Suitup does not launch it or grant screen-recording permission.`,
    home: "https://www.snipaste.com/",
  },
  "bitwarden-app": {
    about: `Installs Bitwarden's official desktop DMG into ~/Applications and reuses a healthy existing copy. Sign-in, vault imports, and browser integration stay manual.`,
    home: "https://bitwarden.com/",
  },
  "font-maple-mono-nf-cn": {
    about: [
      `Installs four Maple Mono NF CN terminal faces (Regular, Bold, Italic, and BoldItalic) into your user ~/Library/Fonts and reuses known files without overwriting. The family includes Nerd Font icons and CJK.`,
      `Ghostty configuration requires Maple as the fallback after Monaspace Argon. Selecting Maple alone only installs the font.`,
    ],
    home: "https://github.com/subframe7536/maple-font",
  },
  "font-space-mono": {
    about: `Installs the four Space Mono faces through Homebrew Cask into your user ~/Library/Fonts, reuses a complete set, and leaves an incomplete set untouched. Suitup prints the exact font-family line; applying it in Ghostty stays manual. Requires Homebrew.`,
    home: "https://fonts.google.com/specimen/Space+Mono",
  },
  "fnm-node": {
    about: `Installs fnm and Node.js LTS with npm into ~/.local, so node and npm are available without Homebrew or nvm. pnpm, Commitizen, OpenCode TUI, and Codex CLI require this runtime.`,
    home: "https://github.com/Schniz/fnm",
    docs: "https://nodejs.org/",
  },
  bun: {
    about: `Installs the pinned Bun 1.4.5 runtime and package manager into ~/.local/bin and ~/.bun/bin, or reuses an existing bun. Suitup does not replace Node.js or change your package manager defaults.`,
    home: "https://bun.sh/",
  },
  pnpm: {
    about: `Installs pnpm 11.21.0 into Suitup's managed npm prefix and adds a ~/.local/bin/pnpm launcher, or reuses an existing installation. Requires fnm and Node.js.`,
    home: "https://pnpm.io/",
  },
  bat: {
    about: `Installs bat and adds it to ~/.local/bin, or reuses an existing command. fzf file previews use bat, and the shared Shell aliases map cat to bat when both choices are selected.`,
    home: "https://github.com/sharkdp/bat",
  },
  eza: {
    about: `Installs eza through Homebrew, or reuses a usable command already on PATH or in Homebrew's bin. fzf directory previews use eza, and the shared Shell aliases map ls and ll to eza when both choices are selected. Requires Homebrew.`,
    home: "https://github.com/eza-community/eza",
  },
  fzf: {
    about: `Installs fzf and adds the Ctrl-T path picker to Suitup's Zsh configuration. The picker uses fd to find paths and bat or eza for previews, so fd, bat, and eza (plus Homebrew for eza) are checked with it. You can still select those tools without fzf.`,
    home: "https://github.com/junegunn/fzf",
  },
  fd: {
    about: `Installs fd and adds it to ~/.local/bin, or reuses an existing command. fzf's Ctrl-T path picker uses fd when both are selected.`,
    home: "https://github.com/sharkdp/fd",
  },
  atuin: {
    about: `Installs atuin and adds it to ~/.local/bin, or reuses an existing command. Suitup's Zsh configuration runs atuin init zsh after fzf so its history widget can take over Ctrl-R. Sync and account setup stay with the tool; Suitup does not upload history.`,
    home: "https://atuin.sh/",
  },
  zoxide: {
    about: `Installs zoxide and adds it to ~/.local/bin, or reuses an existing command. Suitup's Zsh configuration runs zoxide init zsh when the command exists, and the Shell aliases add zx for interactive selection.`,
    home: "https://github.com/ajeetdsouza/zoxide",
  },
  ripgrep: {
    about: `Installs ripgrep and adds the rg command to ~/.local/bin, or reuses an existing command. It does not change your shell aliases or search settings.`,
    home: "https://github.com/BurntSushi/ripgrep",
  },
  mole: {
    about: `Installs the mo cleanup command through its official installer into ~/.local/bin, or reuses an existing command. Suitup never runs cleanup; inspect and run mo yourself.`,
    home: "https://github.com/tw93/mole",
  },
  gh: {
    about: `Installs the verified GitHub CLI 2.106.0 into ~/.local/bin and reuses a usable gh already on PATH. Installing does not sign in; Accounts & access can start gh auth login --web only after a real install.`,
    home: "https://cli.github.com/",
  },
  htop: {
    about: `Installs htop through Homebrew, or reuses a usable command already on PATH or in Homebrew's bin. Requires Homebrew; Suitup does not create an alias or change its configuration.`,
    home: "https://htop.dev/",
  },
  tree: {
    about: `Installs tree through Homebrew, or reuses a usable command already on PATH or in Homebrew's bin. Requires Homebrew. The Shell aliases' ltree uses eza instead.`,
    home: "https://formulae.brew.sh/formula/tree",
  },
  jq: {
    about: `jq is a Homebrew choice and is checked with Homebrew. If a usable jq is already on PATH, including macOS's own /usr/bin/jq, the command is reused instead of installed.`,
    home: "https://jqlang.org/",
  },
  "vim-config": {
    about: `Creates a small ~/.vimrc only when no other Vim startup file or VIMINIT/EXINIT is present; otherwise it keeps the existing startup and points to the preset. The hidden Vim preset writes ~/.config/zsh/local/config.vim with syntax highlighting, relative line numbers, two-space indentation, and navigation shortcuts. Existing Vim settings are not merged.`,
    home: "https://www.vim.org/",
  },
  commitizen: {
    about: `Installs Commitizen 4.3.1 with cz-conventional-changelog into Suitup's managed npm prefix, creating the cz and git-cz launchers. A compatible existing installation on PATH or in the managed prefix is reused. Requires fnm and Node.js.`,
    home: "https://github.com/commitizen/cz-cli",
  },
  "git-cz": {
    about: `Writes ~/.czrc with cz-conventional-changelog for Commitizen's git-cz command and keeps an existing ~/.czrc. Requires Commitizen; the Shell aliases add gcz and gczn shortcuts.`,
    home: "https://github.com/commitizen/cz-cli",
  },
  "opencode-tui": {
    about: `Installs the opencode-ai npm package into Suitup's managed npm prefix and adds a ~/.local/bin/opencode launcher, or reuses an existing installation. Requires fnm and Node.js. Suitup does not sign in to a provider or copy your agent configuration.`,
    home: "https://opencode.ai/",
  },
  codex: {
    about: `Installs the @openai/codex npm package into Suitup's managed npm prefix and adds a ~/.local/bin/codex launcher, or reuses an existing installation. Requires fnm and Node.js; API keys and sign-in stay manual.`,
    home: "https://github.com/openai/codex",
  },
  "vscode-code": {
    about: `Adds a code launcher at ~/.local/bin that opens VS Code, or reuses an existing code command that points at the same app. Requires VS Code; Suitup does not change VS Code settings or install extensions.`,
    docs: "https://code.visualstudio.com/docs/editor/command-line",
  },
  "dock-config": {
    about: `Clears Dock pins, turns on auto-hide, and turns off suggested and recent apps in the Dock. It applies only to the current user, backs up the affected Dock keys, and reloads the Dock. Policy-managed settings are left alone and reported with a manual follow-up.`,
  },
  "cursor-size": {
    about: `Sets the macOS pointer to 2.85× for the current user and verifies the stored preference. Suitup does not restart the session; if policy blocks the change, the final guide gives the System Settings path.`,
  },
  "trackpad-tap-to-click": {
    about: `Turns on Tap to click for the current user's built-in and Bluetooth trackpads and verifies the stored preferences. Policy-managed or unrelated settings are left unchanged with a manual follow-up.`,
  },
  "trackpad-three-finger-drag": {
    about: `Enables three-finger drag for the current user and keeps your existing three-finger gestures and dragging settings. Suitup verifies the stored preferences; policy-managed settings are left unchanged.`,
  },
});

/** Resolve curated copy for a catalog entry. Extensions keep their description. */
export function choiceDetail(entry) {
  const detail = entry?.id?.startsWith("font-monaspace-") ? MONASPACE : DETAILS[entry?.id];
  if (!detail) return null;
  return {
    paragraphs: (Array.isArray(detail.about) ? detail.about : [detail.about])
      .map((paragraph) => paragraph.trim())
      .filter(Boolean),
    home: detail.home ?? "",
    docs: detail.docs ?? "",
  };
}
