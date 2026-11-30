---
task: T0240
pr: pending
category: Fixed
release_note_required: true
---

- T0240 — `scripts/capture_app_window.sh` now captures the same Pivan instance as `dev_bridge.sh` when only `PIVAN_DEV_BRIDGE_PORT` is set, prints the selected port, and treats `-h`/`--help` as usage instead of an output file.
  - Technical: port order is `PIVAN_CAPTURE_BRIDGE_PORT`, `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_PROD_BRIDGE_PORT`, `PIVAN_SMOKE_BRIDGE_PORT`, `17654`.
  - Risk/Migration: a stale dev port in the environment now selects the dev instance; set `PIVAN_CAPTURE_BRIDGE_PORT` to override.
