#!/usr/bin/env bash
set -eu

# Drive the first-run wizard through the local dev bridge without mutating real
# workspaces or Pi global config. The native folder picker is intentionally not
# opened by this bridge smoke; component tests mock the chosen folder path.
# Launch the app separately with an invalid or missing KM_REPO_TASKS_ROOT so the
# wizard is visible, for example:
#
#   REPOHUB_DEV_INSTANCE_ID=t270 REPOHUB_DEV_PORT=15270 REPOHUB_DEV_BRIDGE_PORT=18270 \
#     KM_REPO_TASKS_ROOT=/tmp/repohub-missing-t270 ./launch-dev.sh
#   REPOHUB_DEV_BRIDGE_PORT=18270 scripts/smoke_first_run_wizard.sh

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

scripts/dev_bridge.sh wait-health "${REPOHUB_DEV_BRIDGE_WAIT_TIMEOUT_MS:-60000}" >/dev/null
scripts/dev_bridge.sh wait-for-selector '.workspace-setup-wizard' 60000 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-setup-card' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-prerequisites' >/dev/null
scripts/dev_bridge.sh wait-for-text 'Install RepoHub.pkg' 10000 '.workspace-prerequisites' >/dev/null
scripts/dev_bridge.sh assert-selector '.pi-readiness-panel' >/dev/null

scripts/dev_bridge.sh click-selector '.workspace-setup-tabs button' 0 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-picker-card' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-selected-folder' >/dev/null
scripts/dev_bridge.sh wait-for-text 'Choose folder…' 5000 '.workspace-setup-panel' >/dev/null
scripts/dev_bridge.sh wait-for-text 'No folder selected yet' 5000 '.workspace-selected-folder' >/dev/null

scripts/dev_bridge.sh click-selector '.workspace-setup-tabs button' 1 >/dev/null
scripts/dev_bridge.sh wait-for-text 'Choose destination…' 5000 '.workspace-setup-panel' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-selected-folder' >/dev/null
scripts/dev_bridge.sh wait-for-selector '.workspace-setup-command' 5000 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-setup-note' >/dev/null

echo "First-run wizard smoke selectors passed on bridge port ${REPOHUB_DEV_BRIDGE_PORT:-${REPOHUB_SMOKE_BRIDGE_PORT:-17654}}"
