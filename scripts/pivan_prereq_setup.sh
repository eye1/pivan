#!/bin/bash
# Pivan prerequisite setup helper.
#
# This script is intentionally explicit and auditable. It is installed into the
# prerequisite PKG payload and run by the PKG postinstall step, but it can also
# be run directly with --dry-run or --verify for support/debugging.
set -euo pipefail

MODE="verify"
LOG_PATH=""
FAILED_ACTIONS=0
DEFERRED_ACTIONS=0
PI_PACKAGE="@earendil-works/pi-coding-agent"
PI_SYSTEM_PREFIX="${PIVAN_PI_SYSTEM_PREFIX:-/usr/local/share/pivan-prerequisites/pi-cli}"
PI_TERMINAL_WRAPPER="${PIVAN_PI_TERMINAL_WRAPPER:-/usr/local/bin/pi}"
PIVAN_PI_WRAPPER_MARKER="# Pivan-managed Pi CLI wrapper"

usage() {
  cat <<'USAGE'
Usage: scripts/pivan_prereq_setup.sh [--dry-run|--verify|--install] [--log PATH]

Modes:
  --dry-run   Print detection and the exact safe setup action matrix; make no changes.
  --verify    Check Git, gh, Node/npm, Python 3, and Pi; exit non-zero if any are missing.
  --install   Run the safe installer-level setup plan, logging installed/skipped/deferred actions.

Safety contract:
  - Does not write SSH keys, GitHub credentials, Pi auth files, provider config, or secrets.
  - Uses an existing Homebrew installation when available for gh, Node/npm, and Python 3.
  - GUI RPC uses the app-bundled pinned Pi CLI by default and still requires
    external Node; npm is not required at GUI RPC runtime.
  - Optionally installs system Pi after npm is available into a Pivan-owned
    prefix and writes /usr/local/bin/pi as a terminal-visible wrapper for
    normal Terminal sessions and PIVAN_PI_RPC_SOURCE=system testing.
  - Git / Apple command line tools are launched through xcode-select --install when needed.
  - Auth remains interactive and operator-owned: run gh auth login and Pi /login manually.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run)
      MODE="dry-run"
      shift
      ;;
    --verify)
      MODE="verify"
      shift
      ;;
    --install)
      MODE="install"
      shift
      ;;
    --log)
      if [ $# -lt 2 ]; then echo "--log requires a value" >&2; exit 2; fi
      LOG_PATH="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ -z "$LOG_PATH" ]; then
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    LOG_PATH="/var/log/pivan-prerequisites.log"
  else
    LOG_PATH="$HOME/Library/Logs/Pivan/prerequisites.log"
  fi
fi

log() {
  local message="$1"
  echo "$message"
  if [ "$MODE" != "dry-run" ]; then
    mkdir -p "$(dirname "$LOG_PATH")" 2>/dev/null || true
    printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$message" >>"$LOG_PATH" 2>/dev/null || true
  fi
}

shell_quote() {
  printf "'%s'" "$(printf "%s" "$1" | sed "s/'/'\\''/g")"
}

is_darwin() {
  [ "$(uname -s 2>/dev/null || echo unknown)" = "Darwin" ]
}

console_user() {
  if is_darwin; then
    stat -f %Su /dev/console 2>/dev/null || true
  else
    id -un 2>/dev/null || true
  fi
}

console_home() {
  local user="$1"
  if [ -z "$user" ]; then
    return 0
  fi
  if is_darwin && command -v dscl >/dev/null 2>&1; then
    dscl . -read "/Users/$user" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || true
  else
    eval echo "~$user" 2>/dev/null || true
  fi
}

run_shell() {
  local command_text="$1"
  if [ "$MODE" = "dry-run" ]; then
    log "DRY-RUN would run: $command_text"
    return 0
  fi
  log "RUN: $command_text"
  /bin/bash -lc "$command_text"
}

run_as_console_user() {
  local command_text="$1"
  local user
  user="$(console_user)"
  if [ -z "$user" ] || [ "$user" = "root" ] || [ "${EUID:-$(id -u)}" -ne 0 ]; then
    run_shell "$command_text"
    return $?
  fi
  if [ "$MODE" = "dry-run" ]; then
    log "DRY-RUN would run as $user: $command_text"
    return 0
  fi
  log "RUN as $user: $command_text"
  /usr/bin/su -l "$user" -c "$command_text"
}

capture_as_console_user() {
  local command_text="$1"
  local user
  user="$(console_user)"
  if [ -z "$user" ] || [ "$user" = "root" ] || [ "${EUID:-$(id -u)}" -ne 0 ]; then
    /bin/bash -lc "$command_text"
    return $?
  fi
  /usr/bin/su -l "$user" -c "$command_text"
}

terminal_tool_path() {
  local tool="$1"
  capture_as_console_user "command -v $(shell_quote "$tool")" 2>/dev/null | head -n 1
}

terminal_pi_version_summary() {
  local path output
  if [ "${PIVAN_PREREQ_FORCE_PI_MISSING:-0}" = "1" ]; then
    log "MISSING: pi in the console user's normal login shell (forced by test environment)"
    return 1
  fi
  path="$(terminal_tool_path pi)"
  if [ -z "$path" ]; then
    log "MISSING: pi in the console user's normal login shell"
    return 1
  fi
  output="$(capture_as_console_user "$(shell_quote "$path") --version" 2>/dev/null | head -n 1 || true)"
  log "FOUND: pi in the console user's normal login shell at $path (${output:-version unavailable})"
  return 0
}

candidate_dirs() {
  local user home
  user="$(console_user)"
  home="$(console_home "$user")"
  if [ -n "${PATH:-}" ]; then
    printf '%s\n' "$PATH" | tr ':' '\n'
  fi
  if [ -n "$home" ] && [ -d "$home" ]; then
    if [ -d "$home/.nvm/versions/node" ]; then
      find "$home/.nvm/versions/node" -path '*/bin' -type d 2>/dev/null | sort -r
    fi
    printf '%s\n' "$home/.local/bin" "$home/bin" "$home/.npm-global/bin" "$home/.npm-packages/bin"
  fi
  printf '%s\n' /opt/homebrew/bin /opt/homebrew/sbin /usr/local/bin /usr/local/sbin /usr/bin /bin /usr/sbin /sbin
}

find_tool() {
  local tool="$1"
  local hit dir
  hit="$(command -v "$tool" 2>/dev/null || true)"
  if [ -n "$hit" ]; then
    echo "$hit"
    return 0
  fi
  candidate_dirs | while IFS= read -r dir; do
    if [ -n "$dir" ] && [ -x "$dir/$tool" ]; then
      echo "$dir/$tool"
      exit 0
    fi
  done
}

brew_bin() {
  local hit
  hit="$(find_tool brew | head -n 1)"
  if [ -n "$hit" ]; then
    echo "$hit"
  fi
}

print_action_matrix() {
  cat <<'MATRIX'
Pivan prerequisite setup action matrix:
  Git       detect `git --version`; if missing, launch Apple Command Line Tools via `xcode-select --install`.
  gh        detect `gh --version`; if missing and Homebrew exists, run `brew install gh`; auth stays manual (`gh auth login`).
  Node/npm  detect `node --version` and `npm --version`; if missing and Homebrew exists, run `brew install node`.
  Python 3  detect `python3 --version`; if missing and Homebrew exists, run `brew install python`; otherwise launch CLT fallback.
  Pi        GUI RPC uses Pivan's bundled pinned Pi CLI by default; detect `pi --version` only for optional Terminal/system override convenience. If missing after npm is available, run `npm install -g --ignore-scripts --prefix /usr/local/share/pivan-prerequisites/pi-cli @earendil-works/pi-coding-agent` and write `/usr/local/bin/pi` as a Pivan-managed wrapper so a new Terminal can run `pi`.
  Secrets   never written; SSH keys, GitHub auth, Pi login/model/provider settings remain operator-owned.
MATRIX
}

version_summary() {
  local tool="$1"
  local path
  path="$(find_tool "$tool" | head -n 1)"
  if [ -z "$path" ]; then
    log "MISSING: $tool"
    return 1
  fi
  case "$tool" in
    gh) log "FOUND: gh at $path ($("$path" --version 2>/dev/null | head -n 1 || echo version unavailable))" ;;
    pi) log "FOUND: pi at $path ($("$path" --version 2>/dev/null | head -n 1 || echo version unavailable))" ;;
    *) log "FOUND: $tool at $path ($("$path" --version 2>/dev/null | head -n 1 || echo version unavailable))" ;;
  esac
  return 0
}

mark_deferred() {
  DEFERRED_ACTIONS=$((DEFERRED_ACTIONS + 1))
  log "DEFERRED: $1"
}

mark_failed() {
  FAILED_ACTIONS=$((FAILED_ACTIONS + 1))
  log "FAILED: $1"
}

trigger_clt_install() {
  local reason="$1"
  if ! is_darwin; then
    mark_deferred "$reason requires macOS Command Line Tools; run this setup on macOS."
    return 0
  fi
  if [ ! -x /usr/bin/xcode-select ]; then
    mark_deferred "$reason requires Apple Command Line Tools, but xcode-select is unavailable."
    return 0
  fi
  if [ "$MODE" = "dry-run" ]; then
    log "DRY-RUN would launch: /usr/bin/xcode-select --install ($reason)"
    return 0
  fi
  log "Launching Apple Command Line Tools installer prompt for $reason..."
  if /usr/bin/xcode-select --install >/tmp/pivan-xcode-select.log 2>&1; then
    log "Launched Apple Command Line Tools installer prompt. Complete it, then rerun Pivan checks."
  else
    log "Apple Command Line Tools prompt was not launched or is already pending; output: $(cat /tmp/pivan-xcode-select.log 2>/dev/null || true)"
  fi
}

brew_install() {
  local package="$1"
  local tool="$2"
  local brew
  brew="$(brew_bin)"
  if [ -z "$brew" ]; then
    mark_deferred "$tool is missing and Homebrew was not found; install Homebrew or install $tool from its official package, then rerun checks."
    return 0
  fi
  if run_as_console_user "NONINTERACTIVE=1 HOMEBREW_NO_AUTO_UPDATE=1 $(shell_quote "$brew") install $(shell_quote "$package")"; then
    log "INSTALLED/UPDATED: $tool via Homebrew package $package"
  else
    mark_failed "$tool Homebrew install failed (package: $package)"
  fi
}

ensure_git() {
  if version_summary git; then
    log "SKIP: Git already installed."
  else
    trigger_clt_install "Git"
  fi
}

ensure_gh() {
  if version_summary gh; then
    log "SKIP: GitHub CLI already installed."
  else
    brew_install gh gh
  fi
}

ensure_node_npm() {
  local node_ok=0 npm_ok=0
  if version_summary node; then node_ok=1; fi
  if version_summary npm; then npm_ok=1; fi
  if [ "$node_ok" -eq 1 ] && [ "$npm_ok" -eq 1 ]; then
    log "SKIP: Node.js and npm already installed."
  else
    brew_install node "Node.js/npm"
  fi
}

ensure_python3() {
  if version_summary python3; then
    log "SKIP: Python 3 already installed."
  else
    if [ -n "$(brew_bin)" ]; then
      brew_install python python3
    else
      trigger_clt_install "Python 3"
    fi
  fi
}

pi_terminal_wrapper_is_available() {
  if [ -e "$PI_TERMINAL_WRAPPER" ] && ! grep -Fq "$PIVAN_PI_WRAPPER_MARKER" "$PI_TERMINAL_WRAPPER" 2>/dev/null; then
    mark_deferred "Pi CLI is not terminal-visible, but $PI_TERMINAL_WRAPPER already exists and is not Pivan-managed; remove or rename that file, then rerun Install Pivan.pkg, or install Pi manually from Terminal with curl -fsSL https://pi.dev/install.sh | sh."
    return 1
  fi
  return 0
}

write_pi_terminal_wrapper() {
  local npm_path="$1"
  local node_bin_dir wrapper_tmp
  node_bin_dir="$(dirname "$npm_path")"
  wrapper_tmp="$PI_TERMINAL_WRAPPER.$$"
  mkdir -p "$(dirname "$PI_TERMINAL_WRAPPER")"
  cat >"$wrapper_tmp" <<EOF
#!/bin/bash
$PIVAN_PI_WRAPPER_MARKER
export PATH="$node_bin_dir:/opt/homebrew/bin:/usr/local/bin:\$HOME/.local/bin:\$PATH"
exec "$PI_SYSTEM_PREFIX/bin/pi" "\$@"
EOF
  chmod 0755 "$wrapper_tmp"
  mv "$wrapper_tmp" "$PI_TERMINAL_WRAPPER"
}

log_bounded_file() {
  local label="$1"
  local path="$2"
  local max_lines="${3:-80}"
  local line line_count
  if [ ! -s "$path" ]; then
    log "$label: <empty>"
    return 0
  fi
  line_count="$(wc -l <"$path" | tr -d ' ')"
  if [ -n "$line_count" ] && [ "$line_count" -gt "$max_lines" ]; then
    log "$label: showing last $max_lines of $line_count line(s)"
  fi
  tail -n "$max_lines" "$path" | while IFS= read -r line; do
    log "$label: $line"
  done
}

run_pi_npm_install() {
  local npm_path="$1"
  local node_bin_dir stdout_path stderr_path status node_summary npm_summary
  node_bin_dir="$(dirname "$npm_path")"
  stdout_path="${TMPDIR:-/tmp}/pivan-pi-npm-stdout.$$"
  stderr_path="${TMPDIR:-/tmp}/pivan-pi-npm-stderr.$$"
  node_summary="$(PATH="$node_bin_dir:$PATH" node --version 2>/dev/null | head -n 1 || echo unavailable)"
  npm_summary="$(PATH="$node_bin_dir:$PATH" "$npm_path" --version 2>/dev/null | head -n 1 || echo unavailable)"
  log "INFO: Pi npm bootstrap will run with PATH preferring $node_bin_dir (node=${node_summary:-unavailable}, npm=${npm_summary:-unavailable})."
  log "RUN: PATH=$(shell_quote "$node_bin_dir:$PATH") $(shell_quote "$npm_path") install -g --ignore-scripts --prefix $(shell_quote "$PI_SYSTEM_PREFIX") --no-fund --no-audit $PI_PACKAGE"
  set +e
  PATH="$node_bin_dir:$PATH" "$npm_path" install -g --ignore-scripts --prefix "$PI_SYSTEM_PREFIX" --no-fund --no-audit "$PI_PACKAGE" >"$stdout_path" 2>"$stderr_path"
  status=$?
  set -e
  log "EXIT: Pi CLI npm install status=$status"
  log_bounded_file "npm stdout" "$stdout_path" 80
  log_bounded_file "npm stderr" "$stderr_path" 80
  rm -f "$stdout_path" "$stderr_path"
  return "$status"
}

ensure_pi() {
  local npm_path
  if terminal_pi_version_summary; then
    log "SKIP: optional system Pi CLI already works in a normal Terminal login shell. GUI RPC uses bundled Pi by default."
    return 0
  fi
  log "INFO: Pi CLI is not available in the console user's normal login shell; installing optional terminal-visible Pi wrapper. GUI RPC uses bundled Pi by default and does not require system Pi."
  npm_path="$(find_tool npm | head -n 1)"
  if [ -z "$npm_path" ]; then
    mark_deferred "Pi CLI requires npm first; install Node/npm, then rerun Install Pivan.pkg or install Pi manually from Terminal with curl -fsSL https://pi.dev/install.sh | sh."
    return 0
  fi
  if [ "${EUID:-$(id -u)}" -ne 0 ] && [ "${PIVAN_PREREQ_ALLOW_USER_PI_INSTALL_FOR_TESTS:-0}" != "1" ]; then
    mark_deferred "Creating the terminal-visible Pi wrapper at $PI_TERMINAL_WRAPPER requires installer/root privileges; rerun the PKG installer or install Pi manually from Terminal with curl -fsSL https://pi.dev/install.sh | sh."
    return 0
  fi
  if ! pi_terminal_wrapper_is_available; then
    return 0
  fi
  if run_pi_npm_install "$npm_path"; then
    write_pi_terminal_wrapper "$npm_path"
    if terminal_pi_version_summary; then
      log "INSTALLED/UPDATED: Pi CLI in $PI_SYSTEM_PREFIX with terminal wrapper $PI_TERMINAL_WRAPPER."
    else
      mark_deferred "Pi CLI was installed in $PI_SYSTEM_PREFIX and $PI_TERMINAL_WRAPPER was written, but the console user's login shell still did not resolve pi; confirm /usr/local/bin is on PATH or run curl -fsSL https://pi.dev/install.sh | sh from Terminal."
    fi
  else
    mark_deferred "Pi CLI npm install failed; package installation will continue. Review the npm stdout/stderr above, then install Pi manually from Terminal with curl -fsSL https://pi.dev/install.sh | sh or rerun Install Pivan.pkg after fixing Node/npm."
  fi
}

verify_all() {
  local missing=0
  version_summary git || missing=$((missing + 1))
  version_summary gh || missing=$((missing + 1))
  version_summary node || missing=$((missing + 1))
  version_summary npm || missing=$((missing + 1))
  version_summary python3 || missing=$((missing + 1))
  terminal_pi_version_summary || log "VERIFY: optional system Pi CLI missing; GUI RPC uses bundled Pi by default."
  if [ "$missing" -eq 0 ]; then
    log "VERIFY: all required prerequisite tools were found."
  else
    log "VERIFY: $missing prerequisite tool(s) still missing. Run Install Pivan.pkg (or the support prerequisite setup PKG) or follow the deferred actions above."
  fi
  return "$missing"
}

log "Pivan prerequisite setup starting (mode=$MODE, log=$LOG_PATH)"
print_action_matrix

case "$MODE" in
  dry-run)
    verify_all || true
    log "Dry run complete; no changes were made."
    ;;
  verify)
    verify_all
    ;;
  install)
    ensure_git
    ensure_gh
    ensure_node_npm
    ensure_python3
    ensure_pi
    log "AUTH: Pivan did not run authentication. After installation, run 'gh auth login' and open Pi for /login or model setup if readiness checks request it."
    log "SUMMARY: failed_actions=$FAILED_ACTIONS deferred_actions=$DEFERRED_ACTIONS"
    if [ "$FAILED_ACTIONS" -ne 0 ]; then
      exit 1
    fi
    ;;
  *)
    echo "Internal error: unsupported mode $MODE" >&2
    exit 2
    ;;
esac
