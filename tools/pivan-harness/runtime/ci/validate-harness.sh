#!/usr/bin/env bash
set -euo pipefail

# Help wins over operational flags, before workspace access or scope discovery.
for arg in "$@"; do
  case "$arg" in
    -h|--help)
      printf '%s\n' 'Usage: pivan-harness validate-harness [options]

Validate INDEX summaries, Kanban records and core workspace consistency.

Options:
  -h, --help                   Show this help without validation or writes.
  --scope <epic-or-task> [...]  Scope INDEX/Kanban audits (repeatable): E0005,
                               E0005-pivan, epics/... or an absolute epic/task path.
  --repair-generated-progress  Repair derived summaries, then validate strictly.
  --local-check-noise-policy   Apply local-check warning policy to Kanban validation.

Without --scope, CHANGED_EPICS then CHANGED_DIRS select touched epic audits;
GitHub Actions may discover scope from Git changes. Otherwise audits are workspace-wide.
Core validation always checks the full workspace; scope does not limit it.
Repair retains existing generated-file restrictions and CI write-back admission.
Help takes precedence over all other arguments, including repair.'
      exit 0
      ;;
  esac
done

ROOT="${PIVAN_WORKSPACE_ROOT:-$(pwd -P)}"
RUNTIME_ROOT="${PIVAN_HARNESS_RUNTIME_ROOT:-$ROOT/scripts}"
cd "$ROOT"

AUDIT_SCOPE=()
SCOPE_MODE=0
REPAIR_GENERATED_PROGRESS=0
REPAIRED_GENERATED_PROGRESS=0
LOCAL_CHECK_NOISE_POLICY=0
SHOW_OUT_OF_SCOPE_WARNINGS=0

add_scope_value() {
  value="$1"
  [ -n "$value" ] || return 0
  case "$value" in
    epics/E[0-9][0-9][0-9][0-9]-*)
      value="${value#epics/}"
      value="${value%%/*}"
      ;;
    E[0-9][0-9][0-9][0-9]-*)
      value="${value%%/*}"
      ;;
    *)
      return 0
      ;;
  esac
  AUDIT_SCOPE+=("$value")
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repair-generated-progress)
      REPAIR_GENERATED_PROGRESS=1
      shift
      ;;
    --local-check-noise-policy)
      LOCAL_CHECK_NOISE_POLICY=1
      shift
      ;;
    --show-out-of-scope-warnings)
      SHOW_OUT_OF_SCOPE_WARNINGS=1
      shift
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
            AUDIT_SCOPE+=("$1")
            shift
            ;;
        esac
      done
      ;;
    --scope=*)
      SCOPE_MODE=1
      AUDIT_SCOPE+=("${1#--scope=}")
      shift
      ;;
    *)
      echo "pivan-harness validate-harness: unknown argument: $1 (see --help)" >&2
      exit 2
      ;;
  esac
done

# Resolve explicit --scope values once so the INDEX and Kanban audits see the same set.
if [ "$SCOPE_MODE" -eq 1 ] && [ ${#AUDIT_SCOPE[@]} -gt 0 ]; then
  resolved_scope=$(python3 "$RUNTIME_ROOT/ci/resolve_scope.py" "$ROOT" "${AUDIT_SCOPE[@]}") || exit 2
  AUDIT_SCOPE=()
  while IFS= read -r value; do
    if [ -n "$value" ]; then
      AUDIT_SCOPE+=("$value")
    fi
  done <<SCOPES
$resolved_scope
SCOPES
fi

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
  scope_file=$(mktemp "${TMPDIR:-/tmp}/pivan-changed-epics.XXXXXX")
  if python3 - <<'PY' > "$scope_file"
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


after = os.environ.get("GITHUB_SHA", "HEAD")
ref = os.environ.get("GITHUB_REF", "")
files: list[str] = []

if ref and ref != "refs/heads/main":
    subprocess.run(["git", "fetch", "--no-tags", "origin", "main:refs/remotes/origin/main"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    merge_base = git("merge-base", "origin/main", after)
    if merge_base.returncode != 0:
        sys.exit(1)
    diff = git("diff", "--name-only", merge_base.stdout.strip(), after)
    if diff.returncode != 0:
        sys.exit(1)
    files = [line for line in diff.stdout.splitlines() if line]
else:
    before = event_before()
    if not before or zero_sha(before):
        sys.exit(1)
    if git("cat-file", "-e", f"{before}^{{commit}}").returncode != 0:
        sys.exit(1)
    diff = git("diff", "--name-only", before, after)
    if diff.returncode != 0:
        sys.exit(1)
    files = [line for line in diff.stdout.splitlines() if line]

scopes = sorted({"/".join(path.split("/")[:2]) for path in files if re.match(r"^epics/E\d{4}-[^/]+/", path)})
for scope in scopes:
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

index_audit() {
  if [ "$REPAIR_GENERATED_PROGRESS" -eq 1 ]; then
    python3 "$RUNTIME_ROOT/agent/rh-index-audit.py" --strict-active-progress "$@"
  else
    python3 "$RUNTIME_ROOT/agent/rh-index-audit.py" "$@"
  fi
}

run_index_audit() {
  if [ "$SCOPE_MODE" -eq 1 ]; then
    if [ ${#AUDIT_SCOPE[@]} -gt 0 ]; then
      index_audit --scope "${AUDIT_SCOPE[@]}"
    else
      index_audit --scope
    fi
  else
    index_audit
  fi
}

repair_index_audit() {
  if [ "$SCOPE_MODE" -eq 1 ]; then
    if [ ${#AUDIT_SCOPE[@]} -gt 0 ]; then
      python3 "$RUNTIME_ROOT/agent/rh-index-audit.py" --repair --scope "${AUDIT_SCOPE[@]}"
    else
      python3 "$RUNTIME_ROOT/agent/rh-index-audit.py" --repair --scope
    fi
  else
    python3 "$RUNTIME_ROOT/agent/rh-index-audit.py" --repair
  fi
}

generated_progress_writeback_allowed() {
  if [ "${RH_GENERATED_PROGRESS_WRITEBACK:-}" = "1" ]; then
    return 0
  fi
  if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
    return 0
  fi
  return 1
}

is_generated_progress_file() {
  case "$1" in
    README.md|epics/E[0-9][0-9][0-9][0-9]-*/INDEX.md|epics/E[0-9][0-9][0-9][0-9]-*/epic.md)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

validate_generated_progress_diff() {
  pre_repair_diff="$1"
  bad=0
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    if grep -F -x -q "$path" "$pre_repair_diff"; then
      continue
    fi
    if ! is_generated_progress_file "$path"; then
      echo "Generated progress repair touched a non-generated file: $path" >&2
      bad=1
    fi
  done <<EOF
$(git diff --name-only)
EOF
  [ "$bad" -eq 0 ]
}

print_generated_progress_fallback() {
  echo "Generated progress repair changed derived summary files, but CI write-back is not enabled for this context." >&2
  echo "Repair locally with:" >&2
  if [ "$SCOPE_MODE" -eq 1 ]; then
    if [ ${#AUDIT_SCOPE[@]} -gt 0 ]; then
      printf '  pivan-harness validate-harness --repair-generated-progress --scope' >&2
      for value in "${AUDIT_SCOPE[@]}"; do
        printf ' %s' "$value" >&2
      done
      printf '\n' >&2
    else
      echo "  pivan-harness validate-harness --repair-generated-progress --scope" >&2
    fi
  else
    echo "  pivan-harness validate-harness --repair-generated-progress" >&2
  fi
  echo "Changed generated files:" >&2
  git diff --name-only >&2 || true
}

set +e
run_index_audit
audit_status=$?
set -e
if [ "$audit_status" -ne 0 ]; then
  if [ "$REPAIR_GENERATED_PROGRESS" -ne 1 ]; then
    exit "$audit_status"
  fi
  pre_repair_diff=$(mktemp "${TMPDIR:-/tmp}/pivan-pre-repair-diff.XXXXXX")
  git diff --name-only > "$pre_repair_diff"
  echo "Repairing generated progress summaries before strict harness validation..."
  repair_index_audit
  REPAIRED_GENERATED_PROGRESS=1
  validate_generated_progress_diff "$pre_repair_diff"
  rm -f "$pre_repair_diff"
  if ! generated_progress_writeback_allowed; then
    print_generated_progress_fallback
    exit 1
  fi
  run_index_audit
fi

KANBAN_VALIDATE_ARGS=(.)
if [ "$SHOW_OUT_OF_SCOPE_WARNINGS" -eq 1 ]; then
  KANBAN_VALIDATE_ARGS+=(--show-out-of-scope-warnings)
fi
if [ "$SCOPE_MODE" -eq 1 ]; then
  KANBAN_VALIDATE_ARGS+=(--scope)
  if [ ${#AUDIT_SCOPE[@]} -gt 0 ]; then
    KANBAN_VALIDATE_ARGS+=("${AUDIT_SCOPE[@]}")
  fi
fi

if [ "$LOCAL_CHECK_NOISE_POLICY" -eq 1 ]; then
  python3 "$RUNTIME_ROOT/agent/rh-kanban-json-validate.py" --local-check-noise-policy "${KANBAN_VALIDATE_ARGS[@]}"
else
  python3 "$RUNTIME_ROOT/agent/rh-kanban-json-validate.py" "${KANBAN_VALIDATE_ARGS[@]}"
fi

python3 "$RUNTIME_ROOT/agent/rh-validate-harness.py"

if [ "$REPAIRED_GENERATED_PROGRESS" -eq 1 ]; then
  echo "✅ generated progress repair completed; strict harness validation passed"
fi
