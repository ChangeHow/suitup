#!/bin/bash
# Offline double fetched in place of the real fnm installer.
# Honors --install-dir like the real script; staged echoes become real task
# log lines; a final marker line lets regressions prove the task did NOT
# finish (not-run mandatory) when the run is interrupted.
set -eu
delay="${SUITUP_FNM_DELAY:-8}"
install_dir="$HOME/.local/share/fnm"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --install-dir) install_dir="$2"; shift 2;;
    --skip-shell) shift;;
    *) shift;;
  esac
done
echo "fnm-fixture: installer started (stage 1/3)"
sleep "$delay"
echo "fnm-fixture: writing binaries (stage 2/3)"
mkdir -p "$install_dir" "$install_dir/aliases/default/bin" "$install_dir/node-versions/v22.21.1-double/installation/bin"
cat > "$install_dir/fnm" << FNM
#!/bin/bash
printf '%s\n' "fnm-double \$*" >> "\${SUITUP_DOUBLES_LOG:-/dev/null}"
case "\$1" in
  --version|-V) echo "fnm 1.40-double"; exit 0;;
  # suitup parses install output for v(\d+.\d+.\d+): report a fixture version
  install)
    echo "fnm-fixture: lts toolchain installed v22.21.1-double"
    mkdir -p "$install_dir/aliases/default/bin" "$install_dir/node-versions/v22.21.1-double/installation/bin"
    printf '#!/bin/bash\necho "node-double v22.21.1-double"\n' > "$install_dir/aliases/default/bin/node"
    chmod +x "$install_dir/aliases/default/bin/node"
    exit 0;;
  default) exit 0;;
  use|current|exec) exit 0;;
  env) echo "export FNM_DOUBLE=1"; exit 0;;
esac
exit 0
FNM
chmod +x "$install_dir/fnm"
# the adapter requires a runnable node at the default alias bin
printf '#!/bin/bash\necho "node-double v22.21.1-double"\n' > "$install_dir/aliases/default/bin/node"
chmod +x "$install_dir/aliases/default/bin/node"
echo "fnm-fixture: install complete (stage 3/3) at $install_dir"
