#!/usr/bin/env bash
set -euo pipefail

PACKAGE_ROOT="${PIVAN_HARNESS_PACKAGE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
cd "$PACKAGE_ROOT"

exec python3 -m pytest tests/ -v
