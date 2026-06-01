#!/bin/bash
# Run all RepoHub GUI test suites
set -e
cd "$(dirname "$0")"
WS="$(cd .. && pwd)"

echo "━━━ Format (Prettier + rustfmt) ━━━"
npm run format

echo ""
echo "━━━ Frontend (Vitest) ━━━"
npm test

echo ""
echo "━━━ Backend guardrails ━━━"
python3 "$WS/scripts/check-rust-backend-guardrails.py"

echo ""
echo "━━━ Backend (Rust) ━━━"
cargo test --manifest-path src-tauri/Cargo.toml

echo ""
echo "━━━ Python hooks ━━━"
python3 -m pytest "$WS/.claude/hooks/tests/"

echo ""
echo "━━━ Workspace scripts ━━━"
python3 -m pytest "$WS/scripts/tests/"

echo ""
echo "✅ All test suites passed"
