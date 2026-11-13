#!/usr/bin/env bash
set -euo pipefail

# Manual/report operational-health scanner for live dispatcher-managed tasks.
# Required Harness Guardrails intentionally does not invoke this helper because
# truthful live task gates (failed CI, operator approval, blocked work) are not
# harness structure/data corruption. Direct/manual callers keep the strict exit
# status so routing and scheduled diagnostics can still fail loudly when desired.

ROOT="${PIVAN_WORKSPACE_ROOT:-$(pwd -P)}"
RUNTIME_ROOT="${PIVAN_HARNESS_RUNTIME_ROOT:-$ROOT/scripts}"
PYTHON_BIN="${PIVAN_HARNESS_PYTHON:-python3}"
cd "$ROOT"

SCAN_SCOPE=()
SCOPE_MODE=0

add_scope_value() {
  value="$1"
  [ -n "$value" ] || return 0
  case "$value" in
    epics/E[0-9][0-9][0-9][0-9]-*)
      value="${value#epics/}"
      if [ -n "${value#*/}" ] && [ "${value#*/}" != "$value" ]; then
        epic="${value%%/*}"
        rest="${value#*/}"
        case "$rest" in
          T[0-9][0-9][0-9][0-9]-*)
            value="$epic/${rest%%/*}"
            ;;
          *)
            value="$epic"
            ;;
        esac
      else
        value="${value%%/*}"
      fi
      ;;
    E[0-9][0-9][0-9][0-9]-*)
      if [ -n "${value#*/}" ] && [ "${value#*/}" != "$value" ]; then
        epic="${value%%/*}"
        rest="${value#*/}"
        case "$rest" in
          T[0-9][0-9][0-9][0-9]-*)
            value="$epic/${rest%%/*}"
            ;;
          *)
            value="$epic"
            ;;
        esac
      else
        value="${value%%/*}"
      fi
      ;;
    *)
      return 0
      ;;
  esac
  SCAN_SCOPE+=("$value")
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      echo "Usage: pivan-harness scan-open-kanban [--scope <epic-or-task> ...]"
      echo
      echo "Report operational health and gates of live dispatcher-managed tasks (read-only)."
      echo "Without --scope, CHANGED_EPICS may narrow the scan; exits nonzero when gates are found."
      exit 0
      ;;
    --scope)
      SCOPE_MODE=1
      shift
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --)
            shift
            break
            ;;
          --*)
            break
            ;;
          *)
            SCAN_SCOPE+=("$1")
            shift
            ;;
        esac
      done
      ;;
    --scope=*)
      SCOPE_MODE=1
      SCAN_SCOPE+=("${1#--scope=}")
      shift
      ;;
    --)
      shift
      break
      ;;
    *)
      echo "usage: pivan-harness scan-open-kanban [--scope <epic-or-task> ...]" >&2
      exit 2
      ;;
  esac
done

if [ "$SCOPE_MODE" -eq 0 ] && [ -n "${CHANGED_EPICS:-}" ]; then
  SCOPE_MODE=1
  for value in $CHANGED_EPICS; do
    add_scope_value "$value"
  done
fi

if [ "$SCOPE_MODE" -eq 0 ] && [ -n "${CHANGED_DIRS:-}" ]; then
  SCOPE_MODE=1
  for value in $CHANGED_DIRS; do
    add_scope_value "$value"
  done
fi

if [ "$SCOPE_MODE" -eq 0 ] && [ "${GITHUB_ACTIONS:-}" = "true" ]; then
  scope_file=$(mktemp "${TMPDIR:-/tmp}/pivan-kanban-scope.XXXXXX")
  if "$PYTHON_BIN" - <<'PY' > "$scope_file"
import json
import os
import re
import subprocess
import sys
from pathlib import Path


def git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


def zero_sha(value: str) -> bool:
    return bool(re.fullmatch(r"0+", value or ""))


def event_before() -> str:
    for key in ("GITHUB_EVENT_BEFORE", "GITHUB_BEFORE"):
        if os.environ.get(key):
            return os.environ[key]
    event_path = os.environ.get("GITHUB_EVENT_PATH")
    if event_path:
        try:
            return str(json.loads(Path(event_path).read_text()).get("before") or "")
        except (OSError, json.JSONDecodeError):
            return ""
    return ""


def changed_files() -> list[str]:
    after = os.environ.get("GITHUB_SHA", "HEAD")
    ref = os.environ.get("GITHUB_REF", "")
    if ref and ref != "refs/heads/main":
        subprocess.run(["git", "fetch", "--no-tags", "origin", "main:refs/remotes/origin/main"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        merge_base = git("merge-base", "origin/main", after)
        if merge_base.returncode != 0:
            sys.exit(1)
        diff = git("diff", "--name-only", merge_base.stdout.strip(), after)
        if diff.returncode != 0:
            sys.exit(1)
        return [line for line in diff.stdout.splitlines() if line]

    before = event_before()
    if not before or zero_sha(before):
        sys.exit(1)
    if git("cat-file", "-e", f"{before}^{{commit}}").returncode != 0:
        sys.exit(1)
    diff = git("diff", "--name-only", before, after)
    if diff.returncode != 0:
        sys.exit(1)
    return [line for line in diff.stdout.splitlines() if line]


def scope_for(path: str):
    match = re.match(r"^(epics/(E\d{4}-[^/]+))(?:/(T(?!0000)[0-9]{4}-[^/]+))?", path)
    if not match:
        return None
    epic = match.group(1)
    task = match.group(3)
    return f"{epic}/{task}" if task else epic

for scope in sorted({scope for path in changed_files() if (scope := scope_for(path))}):
    print(scope)
PY
  then
    SCOPE_MODE=1
    while IFS= read -r value; do
      add_scope_value "$value"
    done < "$scope_file"
  fi
  rm -f "$scope_file"
fi

if [ "$SCOPE_MODE" -eq 1 ]; then
  if [ ${#SCAN_SCOPE[@]} -gt 0 ]; then
    exec "$PYTHON_BIN" "$RUNTIME_ROOT/agent/rh-kanban-terminal-state.py" --scan-open . --scope "${SCAN_SCOPE[@]}"
  else
    exec "$PYTHON_BIN" "$RUNTIME_ROOT/agent/rh-kanban-terminal-state.py" --scan-open . --scope
  fi
else
  exec "$PYTHON_BIN" "$RUNTIME_ROOT/agent/rh-kanban-terminal-state.py" --scan-open .
fi
