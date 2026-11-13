#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  -h|--help)
    echo "Usage: pivan-harness script-tests"
    echo
    echo "Run the portable harness pytest suite from the package root (verbose)."
    echo "Takes no options; needs no workspace."
    exit 0
    ;;
esac

PACKAGE_ROOT="${PIVAN_HARNESS_PACKAGE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
PYTHON_BIN="${PIVAN_HARNESS_PYTHON:-python3}"
cd "$PACKAGE_ROOT"

exec "$PYTHON_BIN" -m pytest tests/ -v
