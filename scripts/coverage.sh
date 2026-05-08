#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# coverage.sh — Run Vitest with coverage and generate a per-file gap report
# for the 15 targeted modules from T048 v3.
# ---------------------------------------------------------------------------
set -euo pipefail

cd "$(dirname "$0")/.."

echo "=== Running Vitest with coverage ==="
npx vitest run --coverage 2>&1 | tail -20

echo ""
echo "=== Per-file coverage for T048 v3 target modules ==="

COVERAGE_JSON="coverage/coverage-summary.json"
PWD=$(pwd)

if [ ! -f "$COVERAGE_JSON" ]; then
  echo "ERROR: coverage summary not found at $COVERAGE_JSON"
  exit 1
fi

TARGETS=(
  "src/hooks/useFileEntryActions.ts"
  "src/hooks/useTabFileOpening.ts"
  "src/hooks/useAutosave.ts"
  "src/hooks/useCockpitLifecycle.ts"
  "src/hooks/useSelectionState.ts"
  "src/hooks/usePanelResize.ts"
  "src/hooks/useMarkdownModes.ts"
  "src/hooks/useUiPreferences.ts"
  "src/hooks/useResolveGitHubUrl.ts"
  "src/parsers/checklist-parser.ts"
  "src/parsers/path-helpers.ts"
  "src/parsers/project-tree.ts"
  "src/parsers/trace-parser.ts"
  "src/parsers/local-storage.ts"
  "src/harness/activity.ts"
)

# Generate gap report
{
  echo "# Coverage Gap Report — T048 v3"
  echo ""
  echo "Generated: $(date '+%Y-%m-%d %H:%M')"
  echo ""
  echo "| Module | Lines | Statements % | Branches % | Functions % |"
  echo "|--------|-------|-------------|------------|-------------|"
} > coverage/gap-report.md

for target in "${TARGETS[@]}"; do
  if [ -f "$target" ]; then
    lines=$(wc -l < "$target" | tr -d ' ')
  else
    lines="?"
  fi

  # Extract coverage from JSON using python3 for robustness
  stmts=$(python3 -c "
import json, sys
with open('$COVERAGE_JSON') as f:
    data = json.load(f)
key = '$PWD/$target'
entry = data.get(key, {})
s = entry.get('statements', {})
b = entry.get('branches', {})
f = entry.get('functions', {})
print(f\"{s.get('pct', '?')}|{b.get('pct', '?')}|{f.get('pct', '?')}\")
" 2>/dev/null || echo "?|?|?")

  IFS='|' read -r stmt_pct branch_pct func_pct <<< "$stmts"

  printf "%-55s %4s lines  stmts: %5s%%  branches: %5s%%  funcs: %5s%%\n" \
    "$target" "$lines" "$stmt_pct" "$branch_pct" "$func_pct"

  # Append to markdown report
  echo "| \`$target\` | $lines | $stmt_pct% | $branch_pct% | $func_pct% |" >> coverage/gap-report.md

done

echo ""
echo "=== Report written to coverage/gap-report.md ==="
