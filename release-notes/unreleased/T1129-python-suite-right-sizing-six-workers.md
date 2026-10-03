---
task: T1129
pr: pending
category: Changed
release_note_required: true
---

- T1129 — Routine Python validation uses six isolated workers and a reviewed fast tier, with complete retained qualification independently scheduled on Linux and macOS.
  - Technical: Explicit routine/exhaustive selection reaches nested unittest cases; cheaper policy fixtures preserve public safety proofs, and readiness waits no longer parse an empty PID file.
  - Risk/Migration: Use `PIVAN_HARNESS_WORKERS=1` for serial or 2–6 for a lower-resource override; `PIVAN_PYTHON_TIER=exhaustive` requests complete retained qualification. Source delivery does not upgrade the installed Python runtime.
