#!/usr/bin/env bash
set -euo pipefail

PACKAGE_ROOT="${PIVAN_HARNESS_PACKAGE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
PYTHON_BIN="${PIVAN_HARNESS_PYTHON:-python3}"
cd "$PACKAGE_ROOT"

exec "$PYTHON_BIN" -m pytest tests/ -v
