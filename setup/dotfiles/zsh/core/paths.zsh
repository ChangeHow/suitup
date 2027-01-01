# ============================================================================
# PATH configuration
# ============================================================================

# Homebrew can live outside the default PATH on fresh macOS/Linux installs.
# Load its environment early so later tool detection works after suitup rewrites ~/.zshrc.
# Standard prefixes are configured directly in Zsh to avoid spawning `brew shellenv`
# on every new shell; non-standard layouts fall back to `brew shellenv zsh`.
if [[ -z "${_SUITUP_BREW_ENV_CHECKED:-}" ]]; then
  typeset -g _SUITUP_BREW_ENV_CHECKED=1
  if (( ! $+commands[brew] )); then
    for _suitup_brew_prefix in \
      "${HOMEBREW_PREFIX:-}" \
      /opt/homebrew \
      /home/linuxbrew/.linuxbrew \
      /usr/local
    do
      [[ -n "$_suitup_brew_prefix" && -x "$_suitup_brew_prefix/bin/brew" ]] || continue
      if [[ -d "$_suitup_brew_prefix/Cellar" ]]; then
        export HOMEBREW_PREFIX="$_suitup_brew_prefix"
        export HOMEBREW_CELLAR="$_suitup_brew_prefix/Cellar"
        if [[ -d "$_suitup_brew_prefix/Homebrew" ]]; then
          export HOMEBREW_REPOSITORY="$_suitup_brew_prefix/Homebrew"
        else
          export HOMEBREW_REPOSITORY="$_suitup_brew_prefix"
        fi
        if [[ -d "$_suitup_brew_prefix/share/zsh/site-functions" && ${fpath[(Ie)$_suitup_brew_prefix/share/zsh/site-functions]} -eq 0 ]]; then
          fpath[1,0]="$_suitup_brew_prefix/share/zsh/site-functions"
          export FPATH
        fi
        export PATH="$_suitup_brew_prefix/bin:$_suitup_brew_prefix/sbin${PATH+:$PATH}"
        if [[ -n "${MANPATH-}" ]]; then
          export MANPATH="${MANPATH%"${MANPATH##*[!:]}"}"
          export MANPATH=":${MANPATH#"${MANPATH%%[!:]*}"}"
        fi
        export INFOPATH="$_suitup_brew_prefix/share/info:${INFOPATH:-}"
      else
        eval "$("$_suitup_brew_prefix/bin/brew" shellenv zsh)"
      fi
      break
    done
    unset _suitup_brew_prefix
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
# Interactive shells create a fresh multishell in shared/tools/runtime.zsh and
# tag it with _SUITUP_FNM_OWNER_PID=$$ (unexported) so reload-zsh in the same
# shell can reuse it while child shells still drop inherited paths.
if [[ "${_SUITUP_FNM_OWNER_PID:-}" != "$$" ]]; then
  if [[ -n "${FNM_MULTISHELL_PATH:-}" ]]; then
    unset FNM_MULTISHELL_PATH
  fi
  path=("${(@)path:#*/fnm_multishells/*}")
  export PATH
fi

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
