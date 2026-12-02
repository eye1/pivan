#!/usr/bin/env bash
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

scripts/dev_bridge.sh wait-health "${PIVAN_DEV_BRIDGE_WAIT_TIMEOUT_MS:-60000}" >/dev/null
scripts/dev_bridge.sh wait-for-selector '.workspace-setup-wizard' 60000 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-setup-card' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-prerequisites' >/dev/null
scripts/dev_bridge.sh wait-for-text 'Install Pivan.pkg' 10000 '.workspace-prerequisites' >/dev/null
scripts/dev_bridge.sh assert-selector '.pi-readiness-panel' >/dev/null

scripts/dev_bridge.sh click-selector '.workspace-setup-tabs button' 0 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-picker-card' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-selected-folder' >/dev/null
scripts/dev_bridge.sh wait-for-text 'Choose folder…' 5000 '.workspace-setup-panel' >/dev/null
scripts/dev_bridge.sh wait-for-text 'No folder selected yet' 5000 '.workspace-selected-folder' >/dev/null

scripts/dev_bridge.sh click-selector '.workspace-setup-tabs button' 1 >/dev/null
scripts/dev_bridge.sh wait-for-text 'Choose parent folder…' 5000 '.workspace-setup-panel' >/dev/null
scripts/dev_bridge.sh assert-selector 'input[aria-label="Git clone remote"]' >/dev/null
scripts/dev_bridge.sh assert-selector 'input[aria-label="Clone target path"]' >/dev/null
scripts/dev_bridge.sh wait-for-selector '.workspace-setup-command' 5000 >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-setup-note' >/dev/null
scripts/dev_bridge.sh assert-selector '.workspace-setup-content > .workspace-setup-primary + .workspace-setup-secondary' >/dev/null

echo "First-run wizard smoke selectors passed on bridge port ${PIVAN_DEV_BRIDGE_PORT:-${PIVAN_SMOKE_BRIDGE_PORT:-17654}}"
