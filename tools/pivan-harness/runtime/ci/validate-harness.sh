#!/usr/bin/env bash
set -euo pipefail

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
  --show-out-of-scope-warnings Show individual warnings outside the audit scope.

Without --scope, audits are workspace-wide.
Core validation always checks the full workspace; scope does not limit it.
Repair may change only generated summary files.
Help takes precedence over all other arguments, including repair.'
      exit 0
      ;;
  esac
done

ROOT="${PIVAN_WORKSPACE_ROOT:-$(pwd -P)}"
RUNTIME_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$ROOT"

AUDIT_SCOPE=()
SCOPE_MODE=0
REPAIR_GENERATED_PROGRESS=0
REPAIRED_GENERATED_PROGRESS=0
LOCAL_CHECK_NOISE_POLICY=0
SHOW_OUT_OF_SCOPE_WARNINGS=0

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

printf 'Workspace: %s\n' "$ROOT"
set +e
run_index_audit
audit_status=$?
set -e
if [ "$audit_status" -ne 0 ]; then
  if [ "$REPAIR_GENERATED_PROGRESS" -ne 1 ]; then
    exit "$audit_status"
  fi
  pre_repair_diff=$(mktemp "${TMPDIR:-/tmp}/pivan-pre-repair-diff.XXXXXX")
  trap 'rm -f -- "$pre_repair_diff"' EXIT
  git diff --name-only > "$pre_repair_diff"
  echo "Repairing generated progress summaries before strict harness validation..."
  repair_index_audit
  REPAIRED_GENERATED_PROGRESS=1
  validate_generated_progress_diff "$pre_repair_diff"
  run_index_audit
fi

KANBAN_VALIDATE_ARGS=("$ROOT")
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
