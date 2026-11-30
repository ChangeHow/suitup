#!/usr/bin/env bash
# Suitup bootstrap: installs a durable launcher or runs a disposable preview.
# Neither path uses Homebrew, fnm, Nix, sudo, or edits shell startup files.

set -euo pipefail

REPO_SLUG="${SUITUP_REPO_SLUG:-ChangeHow/suitup}"
SUITUP_REF="${SUITUP_REF:-main}"
ARCHIVE_URL="${SUITUP_ARCHIVE_URL:-https://github.com/${REPO_SLUG}/archive/refs/heads/${SUITUP_REF}.tar.gz}"
NODE_VERSION="${SUITUP_NODE_VERSION:-26.13.1}"
NODE_DIST_BASE="${SUITUP_NODE_DIST_BASE:-https://nodejs.org/dist}"
: "${XDG_DATA_HOME:=${HOME}/.local/share}"
: "${XDG_STATE_HOME:=${HOME}/.local/state}"
: "${XDG_CACHE_HOME:=${HOME}/.cache}"
: "${XDG_CONFIG_HOME:=${HOME}/.config}"

DATA_DIR="${XDG_DATA_HOME}/suitup"
BIN_DIR="${HOME}/.local/bin"
case "${DATA_DIR}" in
  /*) ;;
  *) DATA_DIR="$(pwd)/${DATA_DIR}" ;;
esac
case "${BIN_DIR}" in
  /*) ;;
  *) BIN_DIR="$(pwd)/${BIN_DIR}" ;;
esac
LAUNCHER="${BIN_DIR}/suitup"
LAUNCHER_MARKER="# suitup-managed launcher"
TTY_OPEN=0
NODE_BIN=""
NPM_BIN=""
APP_DIR=""
APP_ENTRY=""
WANTS_EXTENSION=0
DRY_RUN=0
WORK_DIR=""
CLEANUP_DIRS=()
PREVIEW_PID=""
PREVIEW_STARTING=0
PENDING_INTERRUPT=0

log() { printf '==> %s\n' "$*" >&2; }
die() { printf 'suitup: %s\n' "$*" >&2; exit 1; }

cleanup() {
  local dir
  trap '' HUP INT TERM
  if [ -n "${PREVIEW_PID}" ]; then
    # Bash background commands can inherit an ignored SIGINT. Terminate the
    # child and wait for it before deleting the files it was using.
    kill -TERM "${PREVIEW_PID}" 2>/dev/null || true
    wait "${PREVIEW_PID}" 2>/dev/null || true
  fi
  for dir in "${CLEANUP_DIRS[@]:-}"; do
    if [ -n "${dir}" ]; then
      rm -rf "${dir}"
    fi
  done
  if [ -n "${WORK_DIR}" ]; then
    rm -rf "${WORK_DIR}"
  fi
}

interrupt() {
  local status="$1"
  if [ "${PREVIEW_STARTING}" = 1 ]; then
    # Finish recording the temp directory or child PID before cleanup runs.
    PENDING_INTERRUPT="${status}"
    return
  fi
  exit "${status}"
}

finish_preview_start() {
  PREVIEW_STARTING=0
  if [ "${PENDING_INTERRUPT}" != 0 ]; then
    exit "${PENDING_INTERRUPT}"
  fi
}

run_preview_command() {
  local status=0
  PREVIEW_STARTING=1
  "$@" <&3 &
  PREVIEW_PID=$!
  finish_preview_start
  wait "${PREVIEW_PID}" || status=$?
  PREVIEW_PID=""
  return "${status}"
}

trap 'interrupt 130' INT
trap 'interrupt 143' TERM

print_usage() {
  cat <<'EOF'
Suitup setup

Usage:
  curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- setup
  curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- ghostty-theme
  curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/main/install.sh | bash -s -- help
  curl -fsSL https://raw.githubusercontent.com/ChangeHow/suitup/v3/install.sh | SUITUP_REF=v3 bash -s -- --dry-run

Setup options (use a compatible app ref):
  setup [--dry-run] [--extension <HTTPS URL>]

Setup is interactive and requires a terminal. A regular bootstrap installs
Suitup under ~/.local/share/suitup and a launcher at ~/.local/bin/suitup.
It does not use Homebrew, fnm, Nix, sudo, or edit shell startup files.

Dry-run previews setup using a temporary runtime and needs no installed
Suitup. It does not save selections, apply the plan, or publish a launcher.
EOF
}

usage_error() {
  printf 'suitup: %s\n' "$1" >&2
  exit 2
}

validate_setup_options() {
  local extension=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --dry-run)
        [ "${DRY_RUN}" = 0 ] || usage_error 'Invalid or repeated setup option. Run the bootstrap with `help`.'
        DRY_RUN=1
        shift
        ;;
      --extension)
        [ -z "${extension}" ] && [ "$#" -ge 2 ] || usage_error '--extension requires one HTTPS URL.'
        case "$2" in
          [Hh][Tt][Tt][Pp][Ss]://?*)
            extension="$2"
            WANTS_EXTENSION=1
            ;;
          *) usage_error '--extension requires one HTTPS URL.' ;;
        esac
        shift 2
        ;;
      *) usage_error 'Invalid setup option. Run the bootstrap with `help`.' ;;
    esac
  done
}

open_tty() {
  if [ "${TTY_OPEN}" = 1 ]; then
    return 0
  fi

  # Probe in a subshell so a failed open does not abort the installer.
  if ! ( exec 3<>/dev/tty ) 2>/dev/null || [ ! -t 1 ]; then
    printf 'suitup: setup needs an interactive terminal that can be read and written.\n' >&2
    printf 'No usable controlling terminal is available, so suitup will not choose defaults for you.\n' >&2
    printf 'Run the command from a terminal. No changes were made.\n' >&2
    exit 2
  fi

  exec 3<>/dev/tty
  TTY_OPEN=1
}

ask_yes() {
  local prompt="$1" answer
  printf '%s' "${prompt}" >&3
  if ! IFS= read -r answer <&3; then
    printf '\nsuitup: input closed; no changes made.\n' >&2
    exit 2
  fi
  case "${answer}" in
    ""|y|Y|yes|YES|Yes) return 0 ;;
    *) return 1 ;;
  esac
}

canon_path() {
  local path="$1" dir base
  dir="$(dirname "${path}")"
  base="$(basename "${path}")"
  if [ -d "${dir}" ]; then
    printf '%s/%s\n' "$( cd "${dir}" && pwd -P )" "${base}"
  else
    printf '%s\n' "${path}"
  fi
}

check_isolation_paths() {
  local p
  if [ -n "${SUITUP_ISOLATION_ROOT:-}" ]; then
    for p in "${HOME}" "${TMPDIR:-/tmp}" "${XDG_CONFIG_HOME}" "${XDG_DATA_HOME}" \
      "${XDG_CACHE_HOME}" "${XDG_STATE_HOME}" "${BIN_DIR}" "${DATA_DIR}"; do
      case "${p}" in
        "${SUITUP_ISOLATION_ROOT}"/*) ;;
        *)
          printf 'suitup: isolation path escaped SUITUP_ISOLATION_ROOT: %s\n' "${p}" >&2
          exit 2
          ;;
      esac
    done
  fi

  [ "${DRY_RUN}" = 0 ] || return 0
  log "Home: ${HOME}"
  log "App data: ${DATA_DIR}"
  log "Launcher: ${LAUNCHER}"
}

require_tools() {
  local tool
  for tool in curl tar uname; do
    if ! command -v "${tool}" >/dev/null 2>&1; then
      die "install.sh requires '${tool}' to be available."
    fi
  done
}

node_platform_arch() {
  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "${os}:${arch}" in
    Darwin:arm64) printf 'darwin-arm64\n' ;;
    Darwin:x86_64) printf 'darwin-x64\n' ;;
    Linux:x86_64|Linux:amd64) printf 'linux-x64\n' ;;
    Linux:aarch64|Linux:arm64) printf 'linux-arm64\n' ;;
    *) return 1 ;;
  esac
}

node_major() {
  local version major
  version="$("$1" -v 2>/dev/null || true)"
  case "${version}" in
    v[0-9]*) ;;
    *) return 1 ;;
  esac
  major="${version#v}"
  major="${major%%.*}"
  case "${major}" in
    ''|*[!0-9]*) return 1 ;;
  esac
  printf '%s\n' "${major}"
}

detected_node=""
detected_npm=""
detect_compatible_node() {
  local node_path npm_path major
  detected_node=""
  detected_npm=""

  command -v node >/dev/null 2>&1 || return 1
  command -v npm >/dev/null 2>&1 || return 1

  node_path="$(command -v node)"
  npm_path="$(command -v npm)"
  major="$(node_major "${node_path}")" || return 1
  [ "${major}" -ge 22 ] || return 1
  if [ "${DRY_RUN}" = 1 ]; then
    node_path="$(canon_path "${node_path}")"
    npm_path="$(canon_path "${npm_path}")"
    preview_npm "${node_path}" "${npm_path}" "${WORK_DIR}/home" -v >/dev/null 2>&1 || return 1
  else
    "${npm_path}" -v >/dev/null 2>&1 || return 1
  fi

  detected_node="${node_path}"
  detected_npm="${npm_path}"
  return 0
}

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    die "No SHA-256 tool (shasum or sha256sum) is available."
  fi
}

download_file() {
  local args=(--fail --show-error --silent --location "$1" --output "$2")
  if [ "${DRY_RUN}" = 1 ]; then
    run_preview_command env -u SSLKEYLOGFILE curl -q "${args[@]}"
  else
    curl "${args[@]}"
  fi
}

extract_archive() {
  local args=(-xzf "$1" --strip-components=1 -C "$2")
  if [ "${DRY_RUN}" = 1 ]; then
    run_preview_command env -u TAR_OPTIONS -u GZIP tar "${args[@]}"
  else
    tar "${args[@]}"
  fi
}

install_private_node() {
  local platform_arch base archive expected actual extract stage runtime_root runtime_dir
  platform_arch="$(node_platform_arch)" || die "Unsupported platform: $(uname -s) $(uname -m)"
  base="${NODE_DIST_BASE}/v${NODE_VERSION}"
  archive="node-v${NODE_VERSION}-${platform_arch}.tar.gz"

  log "Downloading Node.js ${NODE_VERSION} checksums"
  download_file "${base}/SHASUMS256.txt" "${WORK_DIR}/SHASUMS256.txt" \
    || die "Could not download Node.js checksums."

  expected="$(awk -v name="${archive}" '$2 == name { print $1; exit }' "${WORK_DIR}/SHASUMS256.txt")"
  [ -n "${expected}" ] || die "No checksum found for ${archive}."

  log "Downloading ${archive}"
  download_file "${base}/${archive}" "${WORK_DIR}/${archive}" || die "Could not download ${archive}."

  actual="$(sha256_of "${WORK_DIR}/${archive}")"
  if [ "${actual}" != "${expected}" ]; then
    die "Checksum mismatch for ${archive}: expected ${expected}, got ${actual}."
  fi
  log "SHA-256 verified: ${actual}"

  extract="${WORK_DIR}/node-extract"
  mkdir -p "${extract}"
  extract_archive "${WORK_DIR}/${archive}" "${extract}" || die "Could not extract ${archive}."
  [ -x "${extract}/bin/node" ] || die "Extracted Node.js archive has no bin/node."
  [ -x "${extract}/bin/npm" ] || die "Extracted Node.js archive has no bin/npm."

  if [ "${DRY_RUN}" = 1 ]; then
    NODE_BIN="${extract}/bin/node"
    NPM_BIN="${extract}/bin/npm"
    return
  fi

  runtime_root="${DATA_DIR}/runtime"
  runtime_dir="${runtime_root}/node-v${NODE_VERSION}-${platform_arch}"
  mkdir -p "${runtime_root}"

  if [ -x "${runtime_dir}/bin/node" ] && [ -x "${runtime_dir}/bin/npm" ]; then
    log "Reusing private Node.js at ${runtime_dir}"
  else
    stage="${runtime_dir}.tmp.$$"
    CLEANUP_DIRS+=("${stage}")
    rm -rf "${stage}"
    mkdir -p "${stage}"
    extract_archive "${WORK_DIR}/${archive}" "${stage}" || die "Could not stage ${archive}."
    [ -x "${stage}/bin/node" ] || die "Staged Node.js archive has no bin/node."
    rm -rf "${runtime_dir}"
    mv "${stage}" "${runtime_dir}" || die "Could not publish the private Node.js runtime."
  fi

  NODE_BIN="${runtime_dir}/bin/node"
  NPM_BIN="${runtime_dir}/bin/npm"
  export PATH="${runtime_dir}/bin:${PATH}"
  "${NODE_BIN}" -v >/dev/null || die "Private Node.js runtime did not start."
}

use_detected_node() {
  NODE_BIN="${detected_node}"
  NPM_BIN="${detected_npm}"
  export PATH="$(dirname "${NODE_BIN}"):${PATH}"
  "${NODE_BIN}" -v >/dev/null || die "Detected Node.js runtime did not start."
}

rewrite_launcher_check() {
  if [ -e "${LAUNCHER}" ] || [ -L "${LAUNCHER}" ]; then
    if ! grep -Fq "${LAUNCHER_MARKER}" "${LAUNCHER}" 2>/dev/null; then
      die "Refusing to overwrite ${LAUNCHER}: it exists and is not managed by suitup. Move it aside and rerun."
    fi
  fi
}

prepare_npm_isolation() {
  local npm_root="${DATA_DIR}/npm"
  mkdir -p "${DATA_DIR}" "${npm_root}/cache" "${BIN_DIR}" || die "Could not create ${DATA_DIR}."

  export npm_config_cache="${npm_root}/cache"
  export npm_config_userconfig="${npm_root}/npmrc"
  export npm_config_globalconfig="${npm_root}/npm-globalrc"
  export npm_config_update_notifier=false
  export npm_config_fund=false
  export npm_config_audit=false
  export npm_config_progress=false
  export NPM_CONFIG_CACHE="${npm_config_cache}"
  export NPM_CONFIG_USERCONFIG="${npm_config_userconfig}"
  export NPM_CONFIG_GLOBALCONFIG="${npm_config_globalconfig}"
  export NPM_CONFIG_UPDATE_NOTIFIER=false
  export NPM_CONFIG_FUND=false
  export NPM_CONFIG_AUDIT=false
  export NPM_CONFIG_PROGRESS=false
  export NO_UPDATE_NOTIFIER=1

  [ -e "${npm_config_userconfig}" ] || : > "${npm_config_userconfig}"
  [ -e "${npm_config_globalconfig}" ] || : > "${npm_config_globalconfig}"
}

verify_npm_isolation() {
  local got_cache got_user got_global
  "${NPM_BIN}" -v >/dev/null 2>&1 || die "npm is not available."
  got_cache="$("${NPM_BIN}" config get cache 2>/dev/null || true)"
  got_user="$("${NPM_BIN}" config get userconfig 2>/dev/null || true)"
  got_global="$("${NPM_BIN}" config get globalconfig 2>/dev/null || true)"
  [ -n "${got_cache}" ] || die "Could not read npm cache config."
  [ -n "${got_user}" ] || die "Could not read npm userconfig."
  [ -n "${got_global}" ] || die "Could not read npm globalconfig."

  if [ "$(canon_path "${got_cache}")" != "$(canon_path "${npm_config_cache}")" ]; then
    die "npm cache escaped Suitup's private directory."
  fi
  if [ "$(canon_path "${got_user}")" != "$(canon_path "${npm_config_userconfig}")" ]; then
    die "npm userconfig escaped Suitup's private directory."
  fi
  if [ "$(canon_path "${got_global}")" != "$(canon_path "${npm_config_globalconfig}")" ]; then
    die "npm globalconfig escaped Suitup's private directory."
  fi
}

app_version() {
  local dir="$1"
  [ -f "${dir}/package.json" ] || return 1
  "${NODE_BIN}" -e 'const p=require(process.argv[1]);process.stdout.write(String(p.version||"unknown"))' \
    "${dir}/package.json" 2>/dev/null
}

download_app_archive() {
  log "Downloading Suitup app from ${ARCHIVE_URL}"
  download_file "${ARCHIVE_URL}" "${WORK_DIR}/suitup.tar.gz" \
    || die "Could not download the Suitup app archive."
}

extract_app_archive() {
  local destination="$1"
  extract_archive "${WORK_DIR}/suitup.tar.gz" "${destination}" \
    || die "Could not extract the Suitup app archive."
  if [ "${WANTS_EXTENSION}" = 1 ] && [ ! -f "${destination}/src/setup/extension.js" ]; then
    die "This Suitup archive does not support --extension. Use a compatible ref (for v3, set SUITUP_REF=v3)."
  fi
}

check_app_files() {
  local dir="$1"
  [ -f "${dir}/src/cli.js" ] || die "Suitup app archive has no src/cli.js."
  [ -f "${dir}/setup/catalog.yaml" ] || die "Suitup app archive is missing setup/catalog.yaml."
  [ -d "${dir}/setup/dotfiles" ] || die "Suitup app archive is missing setup/dotfiles."
}

install_app() {
  local app_root="${DATA_DIR}/app" staging version app_id existing archive_sha
  app_root="${DATA_DIR}/app"
  mkdir -p "${app_root}" || die "Could not create ${app_root}."

  staging="${app_root}/.staging.$$"
  CLEANUP_DIRS+=("${staging}")
  rm -rf "${staging}"
  mkdir -p "${staging}"

  download_app_archive
  archive_sha="$(sha256_of "${WORK_DIR}/suitup.tar.gz")"
  extract_app_archive "${staging}"

  version="$(app_version "${staging}")" || die "Suitup app archive has no readable package.json."
  app_id="v${version}"
  existing="${app_root}/${app_id}"

  if [ -f "${existing}/src/cli.js" ] && [ -f "${existing}/setup/catalog.yaml" ] \
    && [ -d "${existing}/node_modules" ] \
    && [ "$(cat "${existing}/.suitup-archive" 2>/dev/null || true)" = "${archive_sha}" ] \
    && [ "$(app_version "${existing}" 2>/dev/null || true)" = "${version}" ]; then
    log "Reusing installed Suitup ${app_id}"
    rm -rf "${staging}"
    APP_DIR="${existing}"
  else
    [ -f "${staging}/package-lock.json" ] || die "Suitup app archive has no package-lock.json."
    log "Installing production dependencies with node $("${NODE_BIN}" -v)"
    if ! ( cd "${staging}" && "${NPM_BIN}" ci --omit=dev --no-fund --no-audit ); then
      die "npm ci failed; no launcher was written."
    fi

    check_app_files "${staging}"

    printf '%s' "${archive_sha}" > "${staging}/.suitup-archive" \
      || die "Could not record the app archive checksum."
    rm -rf "${existing}"
    mv "${staging}" "${existing}" || die "Could not publish the Suitup app."
    APP_DIR="${existing}"
  fi

  APP_ENTRY="${APP_DIR}/src/cli.js"
  [ -f "${APP_ENTRY}" ] || die "Installed Suitup app has no entry point."
}

preview_npm() {
  local node_path="$1" npm_path="$2" directory="$3" previous_dir="${PWD}" status=0
  shift 3
  # Run npm without inherited npm settings (including prefix and log paths)
  # or user config. The CLI itself will still see the user's real environment.
  cd "${directory}" || return 1
  run_preview_command env -i \
    PATH="$(dirname "${node_path}"):${PATH}" \
    HOME="${WORK_DIR}/home" TMPDIR="${WORK_DIR}/tmp" \
    npm_config_cache="${WORK_DIR}/npm/cache" \
    npm_config_logs_dir="${WORK_DIR}/npm/cache/_logs" \
    npm_config_userconfig="${WORK_DIR}/npm/user.npmrc" \
    npm_config_globalconfig="${WORK_DIR}/npm/global.npmrc" \
    npm_config_global=false \
    npm_config_update_notifier=false \
    "${npm_path}" "$@" --prefix "${directory}" || status=$?
  cd "${previous_dir}" || return 1
  return "${status}"
}

check_preview_options() {
  local config="${APP_DIR}/src/cli-config.js" status=0
  # Some refs predate dry-run. Never run their CLI with a flag it might ignore.
  if [ -f "${config}" ]; then
    run_preview_command "${NODE_BIN}" --input-type=module -e '
      import { pathToFileURL } from "node:url";
      const [config, ...args] = process.argv.slice(1);
      const { parseSetupOptions } = await import(pathToFileURL(config));
      try {
        if (parseSetupOptions(["--dry-run"]).dryRun !== true) process.exit(1);
      } catch {
        process.exit(1);
      }
      try {
        if (parseSetupOptions(args).dryRun !== true) process.exitCode = 1;
      } catch (error) {
        console.error(`suitup: ${error.message}`);
        process.exitCode = 2;
      }
    ' "${config}" "$@" || status=$?
    case "${status}" in
      0) return ;;
      2) exit 2 ;;
    esac
  fi
  die "This Suitup archive does not support --dry-run. Use a compatible ref (for v3, set SUITUP_REF=v3)."
}

prepare_preview() {
  local major
  mkdir -p "${WORK_DIR}/home" "${WORK_DIR}/tmp"
  if detect_compatible_node; then
    log "Using Node.js ${detected_node}"
    NODE_BIN="${detected_node}"
    NPM_BIN="${detected_npm}"
  else
    install_private_node
  fi
  major="$(node_major "${NODE_BIN}")" || die "Could not determine the Node.js version."
  [ "${major}" -ge 22 ] || die "Dry-run requires Node.js 22 or newer."

  APP_DIR="${WORK_DIR}/app"
  mkdir -p "${APP_DIR}"
  download_app_archive
  extract_app_archive "${APP_DIR}"
  check_app_files "${APP_DIR}"
  check_preview_options "$@"
  [ -f "${APP_DIR}/package-lock.json" ] || die "Suitup app archive has no package-lock.json."

  log "Preparing temporary Suitup dependencies"
  preview_npm "${NODE_BIN}" "${NPM_BIN}" "${APP_DIR}" \
    ci --omit=dev --ignore-scripts --no-fund --no-audit \
      || die "Could not prepare Suitup's temporary dependencies."
  APP_ENTRY="${APP_DIR}/src/cli.js"
}

preview_setup() {
  # Inherited Node options can run hooks or put caches, coverage, and logs
  # outside the temporary workspace.
  local -x NODE_OPTIONS="" NODE_V8_COVERAGE="" NODE_REDIRECT_WARNINGS="" NODE_DISABLE_COMPILE_CACHE=1
  log "Preparing a temporary Suitup runtime for dry-run"
  prepare_preview "$@"
  run_preview_command "${NODE_BIN}" "${APP_ENTRY}" setup "$@"
}

write_launcher() {
  local temporary="${LAUNCHER}.tmp.$$"
  mkdir -p "${BIN_DIR}" || die "Could not create ${BIN_DIR}."

  if ! {
    printf '#!/bin/sh\n'
    printf '%s\n' "${LAUNCHER_MARKER}"
    printf 'exec "%s" "%s" "$@"\n' "${NODE_BIN}" "${APP_ENTRY}"
  } > "${temporary}"; then
    rm -f "${temporary}"
    die "Could not write ${LAUNCHER}."
  fi
  chmod 755 "${temporary}" || { rm -f "${temporary}"; die "Could not make ${LAUNCHER} executable."; }
  mv -f "${temporary}" "${LAUNCHER}" || { rm -f "${temporary}"; die "Could not publish ${LAUNCHER}."; }
  log "Wrote launcher ${LAUNCHER}"
}

launch_app() {
  if ! printf '%s' ":${PATH}:" | grep -Fq ":${BIN_DIR}:"; then
    printf '\nSuitup is installed at %s. Add %s to PATH to run it later.\n' "${LAUNCHER}" "${BIN_DIR}" >&2
  fi
  exec "${LAUNCHER}" "$@" <&3
}

main() {
  local command="" temporary_root
  if [ "$#" -gt 0 ]; then
    command="$1"
    shift
  fi

  if [ "${command}" = "--dry-run" ]; then
    set -- "${command}" "$@"
    command="setup"
  fi
  case "${command}" in
    help|-h|--help)
      print_usage
      exit 0
      ;;
    ""|setup)
      command="setup"
      if [ "$#" -eq 1 ] && { [ "$1" = "-h" ] || [ "$1" = "--help" ]; }; then
        print_usage
        exit 0
      fi
      validate_setup_options "$@"
      ;;
    ghostty-theme)
      [ "$#" -eq 0 ] || usage_error 'ghostty-theme does not take options.'
      ;;
    *)
      printf 'suitup: unknown command: %s\n' "${command}" >&2
      printf 'Run with `help` to see the supported commands.\n' >&2
      exit 2
      ;;
  esac

  open_tty
  if [ "${DRY_RUN}" = 1 ]; then
    check_isolation_paths
    temporary_root="${TMPDIR:-/tmp}"
    case "${temporary_root}" in
      /*) ;;
      *) temporary_root="${PWD}/${temporary_root}" ;;
    esac
    # npm's prefix and Node's entry path must agree with their real paths,
    # including when macOS provides TMPDIR through the /var symlink.
    temporary_root="$(cd "${temporary_root}" && pwd -P)" \
      || die "Could not resolve the temporary directory."
    trap 'interrupt 129' HUP
    trap cleanup EXIT
    PREVIEW_STARTING=1
    WORK_DIR="$(trap '' HUP INT TERM; exec mktemp -d "${temporary_root}/suitup-preview.XXXXXX")"
    finish_preview_start
    require_tools
    preview_setup "$@"
    return
  fi

  WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/suitup-install.XXXXXX")"
  trap cleanup EXIT
  require_tools
  check_isolation_paths
  rewrite_launcher_check

  if detect_compatible_node; then
    log "Using Node.js ${detected_node}"
    use_detected_node
  else
    log "No Node.js 22+ with npm was found on PATH"
    if ! ask_yes "Install a private Node.js v${NODE_VERSION} under ${DATA_DIR}? (no Homebrew, no sudo) [Y/n] "; then
      printf '\nsuitup: cancelled; no changes made.\n' >&2
      exit 2
    fi
    install_private_node
  fi

  prepare_npm_isolation
  verify_npm_isolation
  install_app
  write_launcher
  launch_app "${command}" "$@"
}

main "$@"
