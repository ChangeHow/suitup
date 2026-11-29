#!/bin/bash
# Offline double fetched in place of the real Homebrew installer.
# Creates a working `brew` double under $HOMEBREW_PREFIX (never /opt/homebrew).
set -eu
delay="${SUITUP_BREW_DELAY:-6}"
prefix="${HOMEBREW_PREFIX:-$HOME/.suitup-double/homebrew}"
if [[ "${SUITUP_BREW_REQUIRE_FOREGROUND:-0}" = 1 ]]; then
  [[ -t 0 && -t 1 && -t 2 && -z "${NONINTERACTIVE-}${CI-}" ]] || exit 23
  printf '%s\n' "brew-fixture: simulated authorization; press Return"
  IFS= read -r approval
  [[ -z "$approval" ]] || exit 24
fi
echo "brew-fixture: installer started (stage 1/3)"
sleep "$delay"
echo "brew-fixture: downloading stage (stage 2/3)"
mkdir -p "$prefix/bin"
cat > "$prefix/bin/brew" << BREW
#!/bin/bash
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
