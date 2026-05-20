#!/bin/bash
# Run all RepoHub GUI test suites
set -e
cd "$(dirname "$0")"
WS="$(cd .. && pwd)"

echo "━━━ Frontend (Vitest) ━━━"
npm test

echo ""
echo "━━━ Backend (Rust) ━━━"
cargo test

echo ""
echo "━━━ Python hooks ━━━"
python3 -m pytest "$WS/.claude/hooks/tests/"

echo ""
echo "━━━ Sidecar (TypeScript) ━━━"
npm run check --prefix agent-sidecar

echo ""
echo "━━━ Workspace scripts ━━━"
python3 -m pytest "$WS/scripts/tests/"

echo ""
echo "✅ All test suites passed"
