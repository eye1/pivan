#!/bin/bash
# CI-only: never provision a contributor's machine.
set -euo pipefail
if [ "${CI:-}" != true ] || [ "${GITHUB_ACTIONS:-}" != true ] || [ "$(uname -s)" != Linux ] || [ "$#" -ne 0 ]; then
  echo 'Dependency setup requires a Linux GitHub Actions job and no arguments.' >&2
  exit 1
fi
exec sudo -n --preserve-env=CI,GITHUB_ACTIONS,RUNNER_TRACKING_ID python3 "$(dirname "$0")/prepare_ci_linux_deps.py"
