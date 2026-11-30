# ============================================================================
# PATH configuration
# ============================================================================

# Homebrew can live outside the default PATH on fresh macOS/Linux installs.
# Load its shellenv early so later tool detection works after suitup rewrites ~/.zshrc.
if [[ -z "${_SUITUP_BREW_ENV_CHECKED:-}" ]]; then
  typeset -g _SUITUP_BREW_ENV_CHECKED=1
  if (( ! $+commands[brew] )); then
    for _suitup_brew_bin in \
      "${HOMEBREW_PREFIX:+$HOMEBREW_PREFIX/bin/brew}" \
      /opt/homebrew/bin/brew \
      /home/linuxbrew/.linuxbrew/bin/brew \
      /usr/local/bin/brew
    do
      [[ -n "$_suitup_brew_bin" && -x "$_suitup_brew_bin" ]] || continue
      eval "$("$_suitup_brew_bin" shellenv zsh)"
      break
    done
    unset _suitup_brew_bin
  fi
fi

# npm global packages and pnpm need stable, separate locations that work in
# interactive and non-interactive shells. Keep npm under ~/.local and pnpm in
# its own XDG data directory instead of letting either tool pick a different
# prefix per shell.
export NPM_CONFIG_PREFIX="${NPM_CONFIG_PREFIX:-$HOME/.local}"
export PNPM_HOME="${PNPM_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/pnpm}"

if [[ -d "${NPM_CONFIG_PREFIX}/bin" && ":${PATH}:" != *":${NPM_CONFIG_PREFIX}/bin:"* ]]; then
  export PATH="${NPM_CONFIG_PREFIX}/bin:${PATH}"
fi

if [[ -d "${PNPM_HOME}/bin" && ":${PATH}:" != *":${PNPM_HOME}/bin:"* ]]; then
  export PATH="${PNPM_HOME}/bin:${PATH}"
fi

if [[ -d "$PNPM_HOME" && ":${PATH}:" != *":${PNPM_HOME}:"* ]]; then
  export PATH="${PNPM_HOME}:${PATH}"
fi

# fnm per-shell directories must not leak from a parent shell into children.
# Interactive shells create a fresh multishell in shared/tools/runtime.zsh;
# non-interactive shells use the stable default bin below.
if [[ -n "${FNM_MULTISHELL_PATH:-}" ]]; then
  unset FNM_MULTISHELL_PATH
fi
path=("${(@)path:#*/fnm_multishells/*}")
export PATH

# fnm (Fast Node Manager) — keep the fnm binary itself on PATH after suitup
# rewrites ~/.zshrc, then expose the default Node installation to all shells
# so globally-installed CLIs (pnpm, git-cz …) work in non-interactive
# contexts such as scripts, editors, agents, and git hooks. Interactive
# shells get the full fnm env from shared/tools.zsh instead.
_suitup_fnm_dir="${FNM_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/fnm}"
if [[ -d "$_suitup_fnm_dir" && ":${PATH}:" != *":${_suitup_fnm_dir}:"* ]]; then
  export PATH="${_suitup_fnm_dir}:${PATH}"
fi

_suitup_fnm_default_bin="${_suitup_fnm_dir}/aliases/default/bin"
if [[ -d "$_suitup_fnm_default_bin" && ":${PATH}:" != *":${_suitup_fnm_default_bin}:"* ]]; then
  export PATH="${_suitup_fnm_default_bin}:${PATH}"
fi
unset _suitup_fnm_dir _suitup_fnm_default_bin

# Bun's official installer uses ~/.bun by default. Keep its runtime available
# to interactive and non-interactive shells without relying on installer-added
# startup snippets.
export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
if [[ -d "$BUN_INSTALL/bin" && ":${PATH}:" != *":${BUN_INSTALL}/bin:"* ]]; then
  export PATH="${BUN_INSTALL}/bin:${PATH}"
fi

# macOS login shells run /etc/zprofile (path_helper) after ~/.zshenv, which can
# move Homebrew behind system directories. Re-assert the active brew bin first
# every time this file is sourced, including from ~/.zprofile.
if (( $+commands[brew] )); then
  _suitup_brew_bin_dir="${commands[brew]:h}"
  if [[ -d "$_suitup_brew_bin_dir" && "${path[1]}" != "$_suitup_brew_bin_dir" ]]; then
    path=("$_suitup_brew_bin_dir" "${(@)path:#$_suitup_brew_bin_dir}")
    export PATH
  fi
  unset _suitup_brew_bin_dir
fi

# Keep this file for user PATH overrides if needed.
