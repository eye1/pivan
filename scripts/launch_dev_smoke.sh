#!/bin/bash
# Safe entry: env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start ...
# Hooks already executed by the invoking shell cannot be undone here.
set -euo pipefail
unset BASH_ENV ENV
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
. "$SCRIPT_DIR/python_runtime.sh"
pivan_select_python
exec "$PYTHON" -I -B "$SCRIPT_DIR/dev_smoke_launch.py" "$@"
