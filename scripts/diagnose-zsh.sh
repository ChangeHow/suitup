#!/usr/bin/env zsh
# ============================================================================
# Suitup Zsh startup & reload diagnostic script
# Read-only by default; pass --fix to run safe local maintenance.
# ============================================================================

emulate -L zsh
setopt pipefail no_aliases

FIX_MODE=0
RUNS=3

usage() {
  cat <<'EOF'
Usage: diagnose-zsh.sh [options]

Measure Zsh interactive startup & reload-zsh latency and audit Suitup
performance optimizations on this machine.

Options:
  --fix         Apply safe local maintenance (compile .zwc bytecode,
                checkpoint Atuin SQLite WAL, clean dead fnm_multishells dirs).
                Never modifies ~/.config/zsh/local/ or secrets.
  --runs <N>    Number of fresh PTY benchmark runs (default: 3).
  -h, --help    Show this help message.
EOF
}

while (( $# > 0 )); do
  case "$1" in
    --fix) FIX_MODE=1; shift ;;
    --runs)
      [[ -n "${2:-}" && "$2" == <-> && "$2" -ge 1 ]] || { print -u2 "Invalid --runs value"; exit 2; }
      RUNS="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) print -u2 "Unknown option: $1"; usage; exit 2 ;;
  esac
done

zmodload zsh/datetime 2>/dev/null
zmodload -F zsh/stat b:zstat 2>/dev/null

# Colors when attached to a terminal
if [[ -t 1 && -z "${NO_COLOR:-}" && "${TERM:-}" != "dumb" ]]; then
  C_BOLD=$'\e[1m' C_DIM=$'\e[2m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_RED=$'\e[31m' C_CYAN=$'\e[36m' C_RESET=$'\e[0m'
else
  C_BOLD="" C_DIM="" C_GREEN="" C_YELLOW="" C_RED="" C_CYAN="" C_RESET=""
fi

ok()   { printf "  %s[OK]%s   %s\n" "$C_GREEN" "$C_RESET" "$1"; }
warn() { printf "  %s[WARN]%s %s\n" "$C_YELLOW" "$C_RESET" "$1"; }
info() { printf "  %s[INFO]%s %s\n" "$C_CYAN" "$C_RESET" "$1"; }
hdr()  { printf "\n%s=== %s ===%s\n" "$C_BOLD" "$1" "$C_RESET"; }

ZSH_CFG="${ZSH_CONFIG:-$HOME/.config/zsh}"
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/zsh"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}"
SCRIPT_DIR="${0:A:h}"
REPO_ZSH_DIR=""
if [[ -f "${SCRIPT_DIR}/../setup/dotfiles/zsh/zshrc.template" ]]; then
  REPO_ZSH_DIR="${SCRIPT_DIR:h}/setup/dotfiles/zsh"
fi

# ---------------------------------------------------------------------------
# Optional safe maintenance (--fix)
# ---------------------------------------------------------------------------
if (( FIX_MODE )); then
  hdr "Running safe local maintenance (--fix)"

  # 1. Compile Zsh bytecode (.zwc) for plugins, Zinit, cached tool inits, and compdump
  typeset -a zwc_targets=(
    "$DATA_DIR/zinit/zinit.git/zinit.zsh"
    "$DATA_DIR/zinit/plugins/zsh-users---zsh-autosuggestions/zsh-autosuggestions.zsh"
    "$DATA_DIR/zinit/plugins/zsh-users---zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
    "$DATA_DIR/suitup/zsh-plugins/zsh-autosuggestions/zsh-autosuggestions.zsh"
    "$DATA_DIR/suitup/zsh-plugins/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
    "$CACHE_DIR/atuin-init.zsh"
    "$CACHE_DIR/zoxide-init.zsh"
    "$CACHE_DIR/.zcompdump"
  )
  compiled=0
  for f in "${zwc_targets[@]}"; do
    if [[ -r "$f" && -w "${f:h}" && ( ! -s "$f.zwc" || "$f" -nt "$f.zwc" ) ]]; then
      if zcompile -U "$f" 2>/dev/null; then
        (( compiled++ ))
        ok "Compiled ${f/#$HOME/~}.zwc"
      fi
    fi
  done
  (( compiled == 0 )) && ok "All bytecode (.zwc) files already up to date"

  # 2. Checkpoint Atuin SQLite WAL files if oversized
  if (( $+commands[sqlite3] )); then
    for db in \
      "$HOME/.atuin/data/history.db" \
      "$HOME/.atuin/data/records.db" \
      "$DATA_DIR/atuin/history.db" \
      "$DATA_DIR/atuin/records.db"
    do
      [[ -f "$db" && -f "${db}-wal" ]] || continue
      local -A st
      zstat -H st -- "${db}-wal" 2>/dev/null || continue
      if (( st[size] > 1048576 )); then
        local before_kb=$(( st[size] / 1024 ))
        if sqlite3 "$db" "PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null 2>&1; then
          zstat -H st -- "${db}-wal" 2>/dev/null || st[size]=0
          ok "Checkpointed ${db/#$HOME/~}-wal (${before_kb}KB -> $(( st[size] / 1024 ))KB)"
        else
          warn "Could not checkpoint ${db/#$HOME/~} (database may be locked)"
        fi
      fi
    done
  fi

  # 3. Remove dead fnm_multishells directories whose owner PID is no longer alive
  local fnm_dir="$STATE_DIR/fnm_multishells"
  if [[ -d "$fnm_dir" ]]; then
    local removed=0 kept=0 entry name pid
    for entry in "$fnm_dir"/*(N); do
      name="${entry:t}"
      pid="${name%%_*}"
      if [[ "$entry" == "${FNM_MULTISHELL_PATH:-}" ]] || [[ "$pid" == <-> && "$pid" -gt 0 ]] && kill -0 "$pid" 2>/dev/null; then
        (( kept++ ))
      else
        rm -rf -- "$entry" 2>/dev/null && (( removed++ ))
      fi
    done
    ok "Cleaned fnm_multishells: removed $removed stale dirs, kept $kept active"
  fi
fi

# ---------------------------------------------------------------------------
# 1. Host & environment summary
# ---------------------------------------------------------------------------
hdr "Environment"
info "Host: $(scutil --get ComputerName 2>/dev/null || hostname) · $(uname -srm) · Zsh $ZSH_VERSION"

edr_procs=$(ps -axo comm 2>/dev/null | grep -iE 'wdavdaemon|epsext|CorpLink|falcon|santad|crowdstrike' | awk -F/ '{print $NF}' | sort -u | tr '\n' ',' | sed 's/,$//')
if [[ -n "$edr_procs" ]]; then
  warn "Endpoint security daemons active: ${edr_procs} (amplifies file-open & fork latency)"
else
  ok "No heavy endpoint security daemons detected"
fi

# ---------------------------------------------------------------------------
# 2. Real PTY startup & reload-zsh benchmark
# ---------------------------------------------------------------------------
hdr "Real PTY Benchmark ($RUNS fresh login shells + reload-zsh)"
if [[ ! -r "$ZSH_CFG/core/perf.zsh" ]]; then
  warn "Suitup Zsh config not found in ${ZSH_CFG/#$HOME/~}; skipping PTY stage benchmark"
elif (( $+commands[python3] )); then
  python3 - "$RUNS" <<'PY'
import fcntl, os, re, select, struct, subprocess, sys, termios
from statistics import median
from time import monotonic

runs = int(sys.argv[1])

def expect(fd, marker, timeout=15.0):
    deadline = monotonic() + timeout
    out = bytearray()
    while marker not in out:
        rem = max(0.0, deadline - monotonic())
        if not select.select([fd], [], [], rem)[0]:
            raise TimeoutError(f"Timed out waiting for {marker!r}")
        chunk = os.read(fd, 8192)
        if not chunk:
            raise RuntimeError("Shell exited unexpectedly")
        out.extend(chunk)
    return bytes(out)

def strip_ansi(raw):
    return re.sub(
        rb"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Z]|\x1b=",
        b"",
        raw,
    ).decode("utf-8", "replace")

def parse_kv(raw, tag):
    clean = strip_ansi(raw)
    for line in clean.splitlines():
        if "bootstrap=" in line and tag in line:
            return line[line.index("bootstrap="):line.index(tag)].strip()
    return ""

start_walls, reload_walls, reload_internals = [], [], []
fnm_reused, strat_ok = None, None

for i in range(1, runs + 1):
    env = {
        "HOME": os.environ["HOME"],
        "USER": os.environ.get("USER", ""),
        "LOGNAME": os.environ.get("LOGNAME", ""),
        "SHELL": "/bin/zsh",
        "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
        "TERM": "xterm-256color",
        "LANG": os.environ.get("LANG", "en_US.UTF-8"),
        "SUITUP_STARTUP_REPORT_THRESHOLD_MS": "0",
    }
    master, slave = os.openpty()
    try:
        with os.fdopen(slave, "rb") as tty:
            fcntl.ioctl(tty, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
            t0 = monotonic()
            shell = subprocess.Popen(
                ["zsh", "-il"], cwd=os.path.expanduser("~"), env=env,
                stdin=tty, stdout=tty, stderr=tty, start_new_session=True,
                preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0),
            )
        try:
            expect(master, b"(slowest)")
            s_wall = (monotonic() - t0) * 1000.0
            os.write(master, b'\x15_fnm1=${FNM_MULTISHELL_PATH:-}; for ((i=1;i<=$#_zsh_stage_names;i++));do printf "%s=%.1f " $_zsh_stage_names[i] $_zsh_stage_durations[i];done; printf "SUM=%.1f " $(( (_zsh_stage_started_at - _zsh_start_time)*1000.0 )); print -r -- END_""S\r')
            s_out = expect(master, b"END_S")

            os.write(master, b"reload-zsh\r")
            t1 = monotonic()
            expect(master, b"(slowest)")
            r_wall = (monotonic() - t1) * 1000.0
            os.write(master, b'\x15_same=0; [[ "$_fnm1" == "${FNM_MULTISHELL_PATH:-}" ]] && _same=1; for ((i=1;i<=$#_zsh_stage_names;i++));do printf "%s=%.1f " $_zsh_stage_names[i] $_zsh_stage_durations[i];done; printf "SUM=%.1f FNM_SAME=%d STRAT_N=%d " $(( (_zsh_stage_started_at - _zsh_start_time)*1000.0 )) $_same ${#ZSH_AUTOSUGGEST_STRATEGY}; print -r -- END_""R; exit\r')
            r_out = expect(master, b"END_R")
            shell.wait(timeout=5)

            s_kv = parse_kv(s_out, "END_S")
            r_kv = parse_kv(r_out, "END_R")
            m_sum = re.search(r"SUM=([0-9.]+)", r_kv)
            if m_sum:
                reload_internals.append(float(m_sum.group(1)))
            m_fnm = re.search(r"FNM_SAME=(\d)", r_kv)
            if m_fnm:
                fnm_reused = (m_fnm.group(1) == "1")
            m_st = re.search(r"STRAT_N=(\d+)", r_kv)
            if m_st:
                strat_ok = (int(m_st.group(1)) <= 1)

            start_walls.append(s_wall)
            reload_walls.append(r_wall)
            print(f"  Run {i} STARTUP wall={s_wall:6.1f}ms | {s_kv}")
            print(f"  Run {i} RELOAD  wall={r_wall:6.1f}ms | {r_kv}")
        finally:
            if shell.poll() is None:
                shell.kill()
                shell.wait()
    finally:
        os.close(master)

print(f"\n  Median: startup wall={median(start_walls):.1f}ms | reload wall={median(reload_walls):.1f}ms (internal={median(reload_internals) if reload_internals else 0:.1f}ms)")
if fnm_reused is not None:
    print(f"  Reload checks: fnm reused={'YES' if fnm_reused else 'NO'}, ZSH_AUTOSUGGEST_STRATEGY deduped={'YES' if strat_ok else 'NO'}")
PY
else
  warn "python3 not found; skipping PTY benchmark"
fi

# ---------------------------------------------------------------------------
# 3. Component micro-benchmarks (read-only)
# ---------------------------------------------------------------------------
hdr "Component Micro-Benchmarks (read-only)"
bench() {
  local label="$1" cmd="$2"
  local -F 6 t0=$EPOCHREALTIME
  eval "$cmd" >/dev/null 2>&1
  local -F 6 ms=$(( (EPOCHREALTIME - t0) * 1000.0 ))
  printf "  %-42s %7.1f ms\n" "$label" "$ms"
}

(( $+commands[brew] )) && bench "brew shellenv zsh (subprocess)" "brew shellenv zsh"
(( $+commands[fnm] )) && bench "fnm env (subprocess)" "fnm env --use-on-cd --version-file-strategy=recursive --shell zsh"
(( $+commands[atuin] )) && bench "atuin uuid (subprocess)" "atuin uuid"
(( $+commands[atuin] )) && bench "atuin search --limit 1 (read-only)" "ATUIN_QUERY=git atuin search --cmd-only --limit 1 --search-mode prefix"

if [[ -d "/usr/share/zsh/$ZSH_VERSION/functions" ]]; then
  local -F 6 t0=$EPOCHREALTIME
  local count=0 line
  for f in /usr/share/zsh/$ZSH_VERSION/functions/_*(N); do
    read -r line < "$f"
    (( count++ ))
  done
  local -F 6 scan_ms=$(( (EPOCHREALTIME - t0) * 1000.0 ))
  printf "  %-42s %7.1f ms (%d files)\n" "System completion open/read speed" "$scan_ms" "$count"
  if (( scan_ms > 150 )); then
    warn "Slow file-open scan (${scan_ms%.*}ms > 150ms) — likely endpoint security scanning"
  fi
fi

# ---------------------------------------------------------------------------
# 4. Health & optimization checklist
# ---------------------------------------------------------------------------
hdr "Optimization & Health Checklist"

# 4a. Completion cache
if [[ -s "$CACHE_DIR/.zcompdump" && -s "$CACHE_DIR/.zcompdump.inputs" ]]; then
  local -A info
  zstat -H info -- "$CACHE_DIR/.zcompdump"
  local age_d=$(( (EPOCHSECONDS - info[mtime]) / 86400 ))
  if [[ -s "$CACHE_DIR/.zcompdump.zwc" && ! "$CACHE_DIR/.zcompdump" -nt "$CACHE_DIR/.zcompdump.zwc" ]]; then
    ok "Completion cache ready (.zcompdump + .zwc, age ${age_d}d)"
  else
    warn "Completion cache missing fresh .zcompdump.zwc (run with --fix)"
  fi
else
  warn "Completion cache missing in $CACHE_DIR"
fi

if [[ -r "$ZSH_CFG/shared/completion.zsh" ]] && grep -q 'EPOCHSECONDS - info\[mtime\] >= 7 \* 86400' "$ZSH_CFG/shared/completion.zsh"; then
  ok "completion.zsh uses background refresh for 7-day expiry"
else
  warn "completion.zsh still blocks foreground on 7-day expiry (sync from suitup)"
fi

# 4b. Atuin DB & WAL
local atuin_found=0
for db in "$HOME/.atuin/data/history.db" "$DATA_DIR/atuin/history.db"; do
  [[ -f "$db" ]] || continue
  atuin_found=1
  local -A st_db st_wal
  zstat -H st_db -- "$db"
  local wal_bytes=0
  [[ -f "${db}-wal" ]] && zstat -H st_wal -- "${db}-wal" && wal_bytes=$st_wal[size]
  local db_kb=$(( st_db[size] / 1024 ))
  local wal_kb=$(( wal_bytes / 1024 ))
  local rows=""
  (( $+commands[sqlite3] )) && rows=" ($(sqlite3 "$db" 'SELECT count(*) FROM history;' 2>/dev/null || echo '?') rows)"
  if (( wal_bytes > 4194304 || (st_db[size] > 0 && wal_bytes > st_db[size] * 2) )); then
    warn "Atuin WAL bloated: ${db/#$HOME/~} is ${db_kb}KB${rows}, WAL is ${wal_kb}KB (run with --fix)"
  else
    ok "Atuin DB healthy: ${db/#$HOME/~} ${db_kb}KB${rows}, WAL ${wal_kb}KB"
  fi
done
(( atuin_found == 0 )) && info "Atuin database not found"

# 4c. Stale fnm_multishells
if [[ -d "$STATE_DIR/fnm_multishells" ]]; then
  local -a fnm_dirs=("$STATE_DIR/fnm_multishells"/*(N))
  if (( $#fnm_dirs > 20 )); then
    warn "fnm_multishells has $#fnm_dirs directories (run with --fix to prune dead PIDs)"
  else
    ok "fnm_multishells clean ($#fnm_dirs directories)"
  fi
fi

# 4d. Bytecode (.zwc) status
typeset -a missing_zwc=()
for f in \
  "$DATA_DIR/zinit/zinit.git/zinit.zsh" \
  "$DATA_DIR/zinit/plugins/zsh-users---zsh-autosuggestions/zsh-autosuggestions.zsh" \
  "$DATA_DIR/zinit/plugins/zsh-users---zsh-syntax-highlighting/zsh-syntax-highlighting.zsh" \
  "$CACHE_DIR/atuin-init.zsh" \
  "$CACHE_DIR/zoxide-init.zsh"
do
  [[ -r "$f" ]] || continue
  if [[ ! -s "$f.zwc" || "$f" -nt "$f.zwc" ]]; then
    missing_zwc+=("${f:t}")
  fi
done
if (( $#missing_zwc > 0 )); then
  warn "Uncompiled/stale .zwc bytecode: ${(j:, :)missing_zwc} (run with --fix)"
else
  ok "All core plugin & tool init scripts have fresh .zwc bytecode"
fi

# 4e. Config optimization checks
if [[ -r "$ZSH_CFG/core/paths.zsh" ]] && grep -q 'HOMEBREW_CELLAR' "$ZSH_CFG/core/paths.zsh"; then
  ok "paths.zsh uses pure-Zsh Homebrew fast path"
else
  warn "paths.zsh still forks 'brew shellenv' on startup (sync from suitup)"
fi

if [[ -r "$ZSH_CFG/shared/tools/runtime.zsh" ]] && grep -q '_SUITUP_FNM_OWNER_PID' "$ZSH_CFG/shared/tools/runtime.zsh"; then
  ok "runtime.zsh reuses fnm multishell across reload-zsh"
else
  warn "runtime.zsh creates a new fnm multishell on every reload-zsh (sync from suitup)"
fi

if [[ -r "$ZSH_CFG/shared/tools/atuin.zsh" ]] && grep -q 'ATUIN_SESSION' "$ZSH_CFG/shared/tools/atuin.zsh"; then
  ok "atuin.zsh uses pure-Zsh UUIDv7 and skips duplicate reload work"
else
  warn "atuin.zsh forks 'atuin uuid' and duplicates ZSH_AUTOSUGGEST_STRATEGY on reload (sync from suitup)"
fi

if [[ -r "$ZSH_CFG/shared/tools/bun.zsh" ]] && grep -q 'sleep 0.5' "$ZSH_CFG/shared/tools/bun.zsh"; then
  warn "bun.zsh still spawns a 'sleep 0.5 &!' subshell (sync from suitup)"
else
  ok "bun.zsh avoids background sleep subshell"
fi

if [[ -r "$HOME/.zshrc" ]] && grep -q '! \$+functions\[zinit\]' "$HOME/.zshrc"; then
  ok "~/.zshrc skips re-sourcing zinit.zsh on reload-zsh"
else
  warn "~/.zshrc re-sources 158KB zinit.zsh on every reload-zsh (sync from suitup)"
fi

# 4f. Repo sync drift (if running inside suitup repository)
if [[ -n "$REPO_ZSH_DIR" ]]; then
  typeset -a drifted=()
  for rel in \
    core/perf.zsh core/env.zsh core/paths.zsh core/options.zsh \
    shared/tools.zsh shared/tools/_loader.zsh shared/tools/fzf.zsh \
    shared/tools/runtime.zsh shared/tools/atuin.zsh shared/tools/bun.zsh \
    shared/aliases.zsh shared/completion.zsh shared/highlighting.zsh \
    shared/p10k-instant-prompt.zsh shared/plugin-manager.zsh \
    shared/plugins-standalone.zsh shared/plugins.zsh shared/syntax-highlighting.zsh
  do
    [[ -f "$REPO_ZSH_DIR/$rel" && -f "$ZSH_CFG/$rel" ]] || continue
    diff -q "$REPO_ZSH_DIR/$rel" "$ZSH_CFG/$rel" >/dev/null 2>&1 || drifted+=("$rel")
  done
  if [[ -f "$REPO_ZSH_DIR/zshrc.template" && -f "$HOME/.zshrc" ]]; then
    diff -q "$REPO_ZSH_DIR/zshrc.template" "$HOME/.zshrc" >/dev/null 2>&1 || drifted+=("~/.zshrc")
  fi
  if (( $#drifted > 0 )); then
    warn "Local config differs from repo: ${(j:, :)drifted}"
  else
    ok "Local managed Zsh config matches suitup repo"
  fi
fi

printf "\n"
