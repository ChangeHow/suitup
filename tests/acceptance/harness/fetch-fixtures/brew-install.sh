#!/bin/bash
# Offline double fetched in place of the real Homebrew installer.
# Creates a working `brew` double under $HOMEBREW_PREFIX (never /opt/homebrew).
set -eu
delay="${SUITUP_BREW_DELAY:-6}"
prefix="${HOMEBREW_PREFIX:-$HOME/.suitup-double/homebrew}"
# The official installer must not inherit the PTY or an interactive mode.
[[ ! -t 0 && ! -t 1 && ! -t 2 ]] || exit 23
[[ "${NONINTERACTIVE-}" = 1 && -z "${INTERACTIVE-}" ]] || exit 24
[[ "${SUDO_ASKPASS-}" = /usr/bin/false ]] || exit 25
echo "brew-fixture: installer started (stage 1/3)"
sleep "$delay"
echo "brew-fixture: downloading stage (stage 2/3)"
mkdir -p "$prefix/bin" "$prefix/Library/Homebrew"
printf '# fake Homebrew launcher support\n' > "$prefix/Library/Homebrew/brew.sh"
printf '# fake Homebrew Ruby entry point\n' > "$prefix/Library/Homebrew/brew.rb"
cat > "$prefix/bin/brew" << BREW
#!/bin/bash
# Represents the Homebrew/brew.sh launcher for read-only layout inspection.
printf '%s\n' "brew-double \$*" >> "\${SUITUP_DOUBLES_LOG:-/dev/null}"
case "\$1" in
  --version|-v) echo "Homebrew 4.9-double"; exit 0;;
  install|upgrade|update) echo "brew-double: \$* (offline, no-op)"; sleep 1; exit 0;;
  shellenv) echo "export HOMEBREW_PREFIX=$prefix"; exit 0;;
esac
exit 0
BREW
chmod +x "$prefix/bin/brew"
echo "brew-fixture: install complete (stage 3/3) at $prefix"
