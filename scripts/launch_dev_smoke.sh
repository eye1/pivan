#!/bin/bash
set -euo pipefail
unset BASH_ENV ENV
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
. "$SCRIPT_DIR/python_runtime.sh"
pivan_select_python
exec "$PYTHON" -I -B "$SCRIPT_DIR/dev_smoke_launch.py" "$@"
