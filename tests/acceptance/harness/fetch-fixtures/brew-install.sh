#!/bin/bash
# Offline double fetched in place of the real Homebrew installer.
# Creates a working `brew` double under $HOMEBREW_PREFIX (never /opt/homebrew).
set -eu
delay="${SUITUP_BREW_DELAY:-6}"
prefix="${HOMEBREW_PREFIX:-$HOME/.suitup-double/homebrew}"
if [[ "${SUITUP_BREW_REQUIRE_FOREGROUND:-0}" = 1 ]]; then
  [[ -t 0 && -t 1 && -t 2 && -z "${NONINTERACTIVE-}${CI-}" ]] || exit 23
  printf '%s\n' "brew-fixture: simulated authorization; press Return"
  if [[ "${SUITUP_BREW_TERMINAL_STRESS:-0}" = 1 ]]; then
    # Match Homebrew's one-key prompt; exercise a busy, resized terminal
    # before Suitup takes it back. This terminal is the harness's own PTY.
    saved_terminal="$(/bin/stty -g)"
    /bin/stty raw -echo
    IFS='' read -r -n 1 -d '' approval
    /bin/stty "$saved_terminal"
    [[ "$approval" == $'\r' || "$approval" == $'\n' ]] || exit 24
    for line in {1..1800}; do
      printf 'brew-fixture: installation output %04d\n' "$line"
    done
    /bin/stty rows 29 cols 94
  else
    IFS= read -r approval
    [[ -z "$approval" ]] || exit 24
  fi
fi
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
