#!/bin/bash
# Drive a fresh isolated dev app prepared by task_created_rpc_driver.py.
# Usage: PIVAN_DEV_BRIDGE_PORT=18866 scripts/smoke_task_created.sh <scratch-root>
# See docs/integration-event-sources.md for safe launch/setup instructions.
set -euo pipefail
ROOT="${1:?absolute disposable smoke root required}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/scripts/python_runtime.sh"
DRIVER="$REPO/tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py"
bridge() {
  if "$REPO/scripts/dev_bridge.sh" "$@"; then return 0; fi
  # Tauri listener replacement can drop a dev-only request during render churn.
  # Retry only idempotent observations, never publication/session creation.
  case "$1" in
    wait-for-*|assert-*|get-about-info|set-input-value) "$REPO/scripts/dev_bridge.sh" "$@" ;;
    click-selector)
      [ "$2" != '.new-pi-session-mode-dialog .primary-button' ] || return 1
      "$REPO/scripts/dev_bridge.sh" "$@" ;;
    *) return 1 ;;
  esac
}
plan_tab() { bridge click-selector '.task-cockpit-tab' 2; }
new_guided() {
  bridge click-selector '[aria-label="New AI Session"]'
  bridge click-selector 'input[value="create-task"]'
  bridge set-input-value '[role="combobox"][aria-label="Epic"]' E9999
  bridge click-selector '[role="listbox"] [role="option"]'
  bridge set-input-value '#guided-task-idea' 'Publish a task in this disposable local fixture.'
  bridge click-selector '.new-pi-session-mode-dialog .primary-button'
}
finalize() {
  bridge send-pi-input finalize
  plan_tab
  bridge wait-for-text "Finalized $1 via receipt smoke" 30000 '.task-cockpit-pane'
}
bridge get-about-info
bridge wait-for-text E9999 15000
new_guided
bridge wait-for-text 'T0001 — smoke-created' 15000 '.task-cockpit-title'
finalize T0001
new_guided
bridge wait-for-text 'T0002 — smoke-created' 15000 '.task-cockpit-title'
finalize T0002
bridge click-selector '[title="AI Sessions (⌘4)"]'
bridge click-selector '.pi-session-tab-button' 0
bridge wait-for-text 'T0001 — smoke-created' 15000 '.task-cockpit-title'
bridge click-selector '.task-cockpit-tab' 2
bridge wait-for-text 'Finalized T0001 via receipt smoke' 15000
pivan_python "$DRIVER" --verify "$ROOT"
# Replay the same retained receipt; no publication or task fact is synthesized.
bridge click-selector '.task-cockpit-tab' 0
bridge send-pi-input replay
bridge assert-text 'T0001 — smoke-created' '.task-cockpit-title'
# Close the originating actor, then use the real preselected Resume UI.
SESSION_PATH="$(pivan_python "$DRIVER" --session-path "$ROOT" T0001)"
bridge close-pi-session
bridge click-selector '[aria-label="New AI Session"]'
bridge click-selector 'input[value="resume"]'
bridge wait-for-selector '#new-pi-session-resume-filter:not(:disabled)' 10000
bridge set-input-value '#new-pi-session-resume-filter' "$SESSION_PATH"
bridge wait-for-selector '.new-pi-session-resume-option input' 10000
bridge click-selector '.new-pi-session-resume-option input'
bridge click-selector '.new-pi-session-mode-dialog .primary-button'
bridge wait-for-text 'T0001 — smoke-created' 15000 '.task-cockpit-title'
bridge click-selector '.task-cockpit-tab' 2
bridge wait-for-text 'Finalized T0001 via receipt smoke' 15000
pivan_python "$DRIVER" --verify "$ROOT"
capture() {
  PIVAN_CAPTURE_BRIDGE_PORT="${PIVAN_DEV_BRIDGE_PORT:?}" "$REPO/scripts/capture_app_window.sh" "$ROOT/screenshots/resumed-assignment.png"
}
capture || capture
# Exercise actual attributed completion on the resumed source app's created task.
# This mutation is never retried by bridge(); optional report files remain absent.
bridge click-selector '.task-cockpit-tab' 0
bridge send-pi-input complete
bridge click-selector '.task-cockpit-tab' 4
bridge wait-for-text 'Done' 30000 '.task-cockpit-pane'
pivan_python "$DRIVER" --verify "$ROOT"
PIVAN_CAPTURE_BRIDGE_PORT="${PIVAN_DEV_BRIDGE_PORT:?}" "$REPO/scripts/capture_app_window.sh" "$ROOT/screenshots/completed-without-certification.png"
printf 'PASS: actual creation/work/Resume/attributed completion without certification, separate receipt origins and retained worker facts. Inspect both screenshots.\n'
