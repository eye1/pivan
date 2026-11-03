#!/bin/bash
# Actual helper + native receipt + consent-gated dispatcher; provider transport only is synthetic.
# Prepare task-ready fixture, launch --source-harness --rpc-fixture task-ready, sync Off.
set -euo pipefail
ROOT="${1:?absolute disposable task-ready smoke root required}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/scripts/python_runtime.sh"
bridge() { "$REPO/scripts/dev_bridge.sh" "$@"; }
bridge get-about-info
bridge wait-for-text E9999 15000
# WebKit may retain the prior disposable origin's remembered checkbox choice.
# Establish an explicit opt-out preference, then use the real dialog gesture below.
bridge dispatch '{"type":"uiPrefs/guidedCreateAutostartChosen","payload":false}'
bridge click-selector '[aria-label="New AI Session"]'
bridge click-selector 'input[value="create-task"]'
bridge set-input-value '[role="combobox"][aria-label="Epic"]' E9999
bridge click-selector '[role="listbox"] [role="option"]'
bridge set-input-value '#guided-task-idea' 'attempt-recovery: preserve exact precommit identity and hand off once.'
bridge click-selector '.kanban-start-stay-choice input[type="checkbox"]'
bridge assert-selector '.kanban-start-stay-choice input[type="checkbox"]:checked'
bridge click-selector '.new-pi-session-mode-dialog .primary-button'
pivan_python - "$ROOT" <<'PY'
import json
from pathlib import Path
import sys
import time
root = Path(sys.argv[1])
deadline = time.monotonic() + 90
while not (root / "replay.jsonl").exists():
    if (root / "fixture-errors.jsonl").exists():
        raise SystemExit((root / "fixture-errors.jsonl").read_text())
    if time.monotonic() > deadline:
        raise SystemExit("Exact-attempt fixture deadline; inspect retained logs and native state")
    time.sleep(.1)
read = lambda name: [json.loads(line) for line in (root / name).read_text().splitlines()]
proof = json.loads((root / "attempt-proof.json").read_text())
assert proof["preparationPreserved"] and proof["receiptCountAfterReplay"] == 1
assert proof["workerBeforeHandoff"] == 0
handoff, replay, workers = read("handoff.jsonl"), read("replay.jsonl"), read("implementation.jsonl")
assert len(handoff) == len(replay) == len(workers) == 1
assert handoff[0]["status"] == "started", handoff
assert replay[0]["status"] == "started", replay
assert handoff[0] == replay[0], (handoff, replay)
assert "T0001" in workers[0]["prompt"]
print(json.dumps({"result": "passed", "proof": proof, "handoff": handoff[0], "workerCount": len(workers)}, indent=2))
PY
printf 'PASS: exact-attempt recovery, original preparation/failure, one native receipt, captured-consent handoff and replay without duplicate worker. Screenshot N/A: nonvisual Git/origin/worker invariants.\n'
