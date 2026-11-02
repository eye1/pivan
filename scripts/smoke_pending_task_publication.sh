#!/bin/bash
# Actual source helper/native/creator-consumption smoke; transport only is synthetic.
# Use a fresh task-created fixture with dev native sync Off and --source-harness.
set -euo pipefail
ROOT="${1:?absolute disposable smoke root required}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/scripts/python_runtime.sh"
DRIVER="$REPO/tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py"
bridge() { "$REPO/scripts/dev_bridge.sh" "$@"; }
bridge get-about-info
bridge wait-for-text E9999 15000
bridge click-selector '[aria-label="New AI Session"]'
bridge click-selector 'input[value="create-task"]'
bridge set-input-value '[role="combobox"][aria-label="Epic"]' E9999
bridge click-selector '[role="listbox"] [role="option"]'
bridge set-input-value '#guided-task-idea' 'PENDING_PUBLICATION_SMOKE: prepare safely through pending publication.'
bridge click-selector '.new-pi-session-mode-dialog .primary-button'
bridge wait-for-text 'Publication pending:' 30000
pivan_python "$DRIVER" --verify-pending "$ROOT" pending
PIVAN_CAPTURE_BRIDGE_PORT="${PIVAN_DEV_BRIDGE_PORT:?}" "$REPO/scripts/capture_app_window.sh" "$ROOT/screenshots/pending-publication.png"
bridge send-pi-input prepare-pending
bridge wait-for-text 'Publication pending:' 10000
bridge send-pi-input recover-publication
bridge wait-for-text 'T0001 — smoke-created' 30000 '.task-cockpit-title'
bridge click-selector '.task-cockpit-tab' 2
bridge wait-for-text 'Safe preparation before publication.' 15000 '.task-cockpit-pane'
pivan_python "$DRIVER" --verify-pending "$ROOT" published
PIVAN_CAPTURE_BRIDGE_PORT="${PIVAN_DEV_BRIDGE_PORT:?}" "$REPO/scripts/capture_app_window.sh" "$ROOT/screenshots/recovered-publication.png"
printf 'PASS: pending-safe preparation, Off-owner refusal, fresh exact publication/receipt, preserved preparation, no Start. Inspect both captures.\n'
