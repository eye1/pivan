#!/bin/bash
# Run all RepoHub GUI local test suites.
set -e
cd "$(dirname "$0")"

export PATH="$PATH:/Users/eyeone/.cargo/bin"

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  export KM_REPO_TASKS_ROOT="$HOME/IdeaProjects/km-repo-tasks"
fi

echo "━━━ Format (Prettier + rustfmt) ━━━"
npm run format

echo ""
echo "━━━ Frontend coverage (Vitest) ━━━"
npm run test:coverage

echo ""
echo "━━━ Dead code (knip) ━━━"
npx knip --production

echo ""
echo "━━━ Backend guardrails ━━━"
python3 scripts/check-rust-backend-guardrails.py

echo ""
echo "━━━ Backend (Rust) ━━━"
cargo test --manifest-path src-tauri/Cargo.toml

echo ""
echo "✅ RepoHub GUI test suites passed"
