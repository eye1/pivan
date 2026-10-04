#!/bin/bash
# Run all Pivan local test suites.
set -e
cd "$(dirname "$0")"

export PATH="$PATH:/Users/eyeone/.cargo/bin"

if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  export PIVAN_WORKSPACE_ROOT="$HOME/IdeaProjects/pivan-workspace"
fi

echo "━━━ Python script tests ━━━"
python3 -m unittest discover scripts/tests

echo ""
echo "━━━ Format (Prettier + rustfmt) ━━━"
npm run -s format

echo ""
echo "━━━ Frontend coverage (Vitest) ━━━"
npm run -s test:coverage

echo ""
echo "━━━ Dead code (knip) ━━━"
npx knip --production

echo ""
echo "━━━ Backend guardrails ━━━"
python3 scripts/check-rust-backend-guardrails.py

echo ""
echo "━━━ Backend (Rust) ━━━"
cargo test --workspace --manifest-path src-tauri/Cargo.toml

echo ""
echo "✅ Pivan test suites passed"
