#!/bin/bash
# Run all Pivan local test suites.
set -e
cd "$(dirname "$0")"

export PATH="$PATH:/Users/eyeone/.cargo/bin"

if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  export PIVAN_WORKSPACE_ROOT="$HOME/IdeaProjects/pivan-workspace"
fi

# Use the canonical portable enrollment instead of a second unittest discovery
# list. The other domain owners below retain their separate fixture contracts.
workers="${PIVAN_HARNESS_WORKERS:-6}"
python_tier="${PIVAN_PYTHON_TIER:-exhaustive}"
case "$workers" in
  1|2|3|4|5|6) ;;
  *) echo "PIVAN_HARNESS_WORKERS must be an integer from 1 to 6 (default 6)." >&2; exit 2 ;;
esac
case "$python_tier" in
  routine|exhaustive) ;;
  *) echo "PIVAN_PYTHON_TIER must be routine or exhaustive." >&2; exit 2 ;;
esac
worker_args=()
if [ "$workers" -gt 1 ]; then
  worker_args=(-n "$workers" --dist=load --max-worker-restart=0)
fi
echo "━━━ Portable Python tests: $python_tier / $workers workers ━━━"
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests -q \
  --pivan-python-tier="$python_tier" --durations=30 "${worker_args[@]}"
python3 -m unittest scripts.tests.test_web_inspector_cli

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
python3 -m unittest scripts.tests.test_rust_backend_guardrails

echo ""
echo "━━━ Backend (Rust) ━━━"
cargo test --workspace --manifest-path src-tauri/Cargo.toml

echo ""
echo "✅ Pivan test suites passed"
