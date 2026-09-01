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
HARNESS_PYTHON_PATH="${PIVAN_MANAGED_HARNESS_PYTHON:-/usr/local/share/pivan-harness/python/bin/python3}"
HARNESS_PYTHON_FORMULA="${PIVAN_HARNESS_PYTHON_FORMULA:-python@3.12}"
HARNESS_PYTHON_BIN="${PIVAN_HARNESS_PYTHON_BIN:-python3.12}"

usage() {
  cat <<'USAGE'
Usage: scripts/pivan_prereq_setup.sh [--dry-run|--verify|--install] [--log PATH]

Modes:
  --dry-run   Print detection and the exact safe setup action matrix; make no changes.
  --verify    Check Git, gh, Node/npm, Python 3, and Pi; exit non-zero if any are missing.
  --install   Run the safe installer-level setup plan, logging installed/skipped/deferred actions.

Safety contract:
  - Does not write SSH keys, GitHub credentials, Pi auth files, provider config, or secrets.
  - Uses an existing Homebrew installation when available for gh, Node/npm, and the package-managed harness Python runtime.
  - GUI RPC uses the app-bundled pinned Pi CLI by default and still requires
    external Node; npm is not required at GUI RPC runtime.
  - System Pi is optional and never installed by this setup; operators who need
    terminal Pi for development or PIVAN_PI_RPC_SOURCE=system testing can install
    it manually with curl -fsSL https://pi.dev/install.sh | sh.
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
  Python    install/verify Pivan-managed harness Python 3.12 at /usr/local/share/pivan-harness/python/bin/python3; when repair is needed and Homebrew exists, install python@3.12 and write the package-owned shim.
  Pi        GUI RPC uses Pivan's bundled pinned Pi CLI by default; detect `pi --version` only for optional Terminal/system override convenience. System Pi is never installed by this setup; operators who need terminal Pi for development can install it manually.
  Secrets   never written; SSH keys, GitHub auth, Pi login/model/provider settings remain operator-owned.
MATRIX
}

python3_version_ok() {
  local path="$1"
  [ -n "$path" ] || return 1
  [ -x "$path" ] || return 1
  "$path" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 12) else 1)' >/dev/null 2>&1
}

find_harness_python_source() {
  local brew prefix candidate
  brew="$(brew_bin)"
  if [ -n "$brew" ]; then
    prefix="$("$brew" --prefix "$HARNESS_PYTHON_FORMULA" 2>/dev/null || true)"
    candidate="$prefix/bin/$HARNESS_PYTHON_BIN"
    if [ -n "$prefix" ] && [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  fi
  for candidate in "/opt/homebrew/opt/$HARNESS_PYTHON_FORMULA/bin/$HARNESS_PYTHON_BIN" "/usr/local/opt/$HARNESS_PYTHON_FORMULA/bin/$HARNESS_PYTHON_BIN"; do
    if [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
}

managed_harness_python_summary() {
  local version
  if python3_version_ok "$HARNESS_PYTHON_PATH"; then
    version="$("$HARNESS_PYTHON_PATH" --version 2>/dev/null | head -n 1 || echo version unavailable)"
    log "FOUND: Pivan-managed harness Python at $HARNESS_PYTHON_PATH ($version; required 3.12)"
    return 0
  fi
  if [ -e "$HARNESS_PYTHON_PATH" ]; then
    version="$("$HARNESS_PYTHON_PATH" --version 2>/dev/null | head -n 1 || echo version unavailable)"
    log "UNSUPPORTED: Pivan-managed harness Python at $HARNESS_PYTHON_PATH ($version; requires Python 3.12)"
  else
    log "MISSING: Pivan-managed harness Python at $HARNESS_PYTHON_PATH (requires Python 3.12)"
  fi
  return 1
}

write_harness_python_shim() {
  local source="$1"
  if [ "$MODE" = "dry-run" ]; then
    log "DRY-RUN would write Pivan-managed harness Python shim: $HARNESS_PYTHON_PATH -> $source"
    return 0
  fi
  mkdir -p "$(dirname "$HARNESS_PYTHON_PATH")"
  printf '#!/bin/sh\nexec %s "$@"\n' "$(shell_quote "$source")" >"$HARNESS_PYTHON_PATH"
  chmod 0755 "$HARNESS_PYTHON_PATH"
  log "INSTALLED/UPDATED: Pivan-managed harness Python shim at $HARNESS_PYTHON_PATH -> $source"
}

version_summary() {
  local tool="$1"
  local path
  if [ "$tool" = "python3" ]; then
    managed_harness_python_summary
    return $?
  fi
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
  local source
  if managed_harness_python_summary; then
    log "SKIP: Pivan-managed harness Python already installed."
    return 0
  fi

  source="$(find_harness_python_source | head -n 1)"
  if [ -z "$source" ] && [ -n "$(brew_bin)" ]; then
    brew_install "$HARNESS_PYTHON_FORMULA" "$HARNESS_PYTHON_BIN"
    source="$(find_harness_python_source | head -n 1)"
  fi
  if [ -z "$source" ]; then
    mark_deferred "Pivan-managed harness Python requires $HARNESS_PYTHON_FORMULA from Homebrew or an equivalent package-owned runtime source; reinstall or repair Install Pivan.pkg, then rerun checks."
    return 0
  fi
  if ! python3_version_ok "$source"; then
    mark_failed "harness Python source is unsupported: $source (requires Python 3.12)"
    return 0
  fi
  write_harness_python_shim "$source"
  managed_harness_python_summary || mark_failed "Pivan-managed harness Python shim did not verify after install: $HARNESS_PYTHON_PATH"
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

ensure_pi() {
  if terminal_pi_version_summary; then
    log "SKIP: optional system Pi CLI already works in a normal Terminal login shell. GUI RPC uses bundled Pi by default."
    return 0
  fi
  log "INFO: Pi CLI is not available in the console user's normal login shell. GUI RPC uses bundled Pi by default and does not require system Pi. Install Pi manually from Terminal with curl -fsSL https://pi.dev/install.sh | sh if you need the terminal command for development or PIVAN_PI_RPC_SOURCE=system testing."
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
