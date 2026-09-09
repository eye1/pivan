#!/bin/bash
# Explicit installer/repair only. Requires the unchanged managed Python setup.
GIT_TOOLS_ROOT="${PIVAN_MANAGED_GIT_TOOLS_ROOT:-/Library/Pivan/git-tools}"
GIT_TOOLS_POLICY="$SETUP_DIR/managed_tools.py"
if [ ! -f "$GIT_TOOLS_POLICY" ]; then
  GIT_TOOLS_POLICY="$SETUP_DIR/../tools/pivan-harness/managed_tools.py"
fi

managed_git_paths_safe() {
  pivan_directory_chain "$GIT_TOOLS_ROOT" || return 1
  pivan_check_tree "$GIT_TOOLS_ROOT" || return 1
}

git_tool_policy() {
  managed_python_paths_safe || return 1
  [ -x "$HARNESS_PYTHON_PATH" ] || return 1
  "$HARNESS_PYTHON_PATH" -I -B "$GIT_TOOLS_POLICY" "$@"
}

managed_git_summary() {
  git_tool_policy select "$1" --managed-root "$GIT_TOOLS_ROOT"
}

provision_git_tool() (
  set -e
  umask 077
  local tool="$1" source="$2" version="$3" wrapper="" runtime_module metadata
  cleanup_git_candidate() {
    managed_git_paths_safe >/dev/null 2>&1 || return 0
    [ -z "$wrapper" ] || rm -f -- "$wrapper"
  }
  trap cleanup_git_candidate EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  pivan_directory_chain "$GIT_TOOLS_ROOT/bin" yes || exit 1
  managed_git_paths_safe || exit 1
  wrapper="$(mktemp "$GIT_TOOLS_ROOT/bin/.$tool.XXXXXX")" || exit 1
  runtime_module="/Library/Pivan/prerequisites/managed_tools.py"
  # Disposable non-production roots use the trusted source module, not host repair.
  if [ "$GIT_TOOLS_ROOT" != /Library/Pivan/git-tools ]; then runtime_module="$GIT_TOOLS_POLICY"; fi
  metadata="$("$HARNESS_PYTHON_PATH" -I -B -c 'import json,sys; print(json.dumps({"source":sys.argv[1],"version":sys.argv[2]}))' \
    "$source" "$version")" || exit 1
  printf '#!/bin/sh\n# Pivan Git/gh adapter\n# Pivan Git/gh source: %s\nexport PATH=%s:"$PATH"\nexec %s -I -B %s run %s --managed-root %s -- "$@"\n' \
    "$metadata" "$(shell_quote "$GIT_TOOLS_ROOT/bin")" "$(shell_quote "$HARNESS_PYTHON_PATH")" \
    "$(shell_quote "$runtime_module")" "$tool" "$(shell_quote "$GIT_TOOLS_ROOT")" >"$wrapper" || exit 1
  chmod 0755 "$wrapper" || exit 1
  /bin/bash -n "$wrapper" || exit 1
  # Validate the actual shared source immediately before the commit point.
  git_tool_policy probe "$tool" "$source" >/dev/null || exit 1
  managed_git_paths_safe || exit 1
  # Source metadata and executable dispatcher are one atomic publication unit.
  # Readiness parses the trusted comment; it never executes the wrapper to inspect it.
  if [ -f "$GIT_TOOLS_ROOT/bin/$tool" ] && cmp -s "$wrapper" "$GIT_TOOLS_ROOT/bin/$tool"; then
    rm -f "$wrapper"
  else
    mv -f "$wrapper" "$GIT_TOOLS_ROOT/bin/$tool" || exit 1
  fi
  wrapper=""
  log "INSTALLED/UPDATED: managed $tool at $GIT_TOOLS_ROOT/bin/$tool; source=$source version=$version"
)

ensure_managed_git_tool() {
  local tool="$1" brew user prefix source version installed action minimum
  # Validate destination BEFORE executing any managed entrypoint or Homebrew.
  if [ -e "$GIT_TOOLS_ROOT" ] || [ -L "$GIT_TOOLS_ROOT" ]; then
    managed_git_paths_safe || { mark_failed "unsafe managed Git/gh destination; administrator review required"; return; }
  else
    pivan_directory_chain "${GIT_TOOLS_ROOT%/*}" || { mark_failed "unsafe managed Git/gh parent"; return; }
  fi
  minimum="$(git_tool_policy minimum "$tool")" || { mark_failed "Git/gh policy requires healthy managed Python; repair installer prerequisites"; return; }
  brew="$(brew_bin)"
  if [ -z "$brew" ]; then
    mark_deferred "$tool >= $minimum requires existing Homebrew for managed provisioning; compatible runtime fallback remains allowed"
    return
  fi
  user="$(console_user)"
  if [ "${EUID:-$(id -u)}" -eq 0 ] && { [ -z "$user" ] || [ "$user" = root ] || [ "$user" = loginwindow ]; }; then
    mark_deferred "$tool provisioning requires a non-root console user; Homebrew was not run as root"
    return
  fi
  prefix="$(capture_as_console_user "$(shell_quote "$brew") --prefix $(shell_quote "$tool")" 2>/dev/null || true)"
  source="$prefix/bin/$tool"
  if ! version="$(git_tool_policy probe "$tool" "$source" 2>/dev/null)"; then
    installed="$(capture_as_console_user "$(shell_quote "$brew") list --versions $(shell_quote "$tool")" 2>/dev/null || true)"
    action=install
    [ -z "$installed" ] || action=upgrade
    if ! run_as_console_user "NONINTERACTIVE=1 HOMEBREW_NO_AUTO_UPDATE=1 $(shell_quote "$brew") $action $(shell_quote "$tool")"; then
      mark_failed "$tool targeted Homebrew $action failed; previous entrypoint preserved"
      return
    fi
    prefix="$(capture_as_console_user "$(shell_quote "$brew") --prefix $(shell_quote "$tool")" 2>/dev/null || true)"
    source="$prefix/bin/$tool"
    if ! version="$(git_tool_policy probe "$tool" "$source")"; then
      mark_failed "$tool source still fails minimum $minimum; check Homebrew catalog/network then rerun explicit repair"
      return
    fi
  fi
  if ! provision_git_tool "$tool" "$source" "$version"; then
    mark_failed "$tool staged publication failed; previous entrypoint preserved"
  fi
}
