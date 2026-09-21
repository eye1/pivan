---
task: T0960
pr: pending
category: Added
release_note_required: true
---

- T0960 — Development smoke can explicitly launch a disposable fixture with isolated HOME and workspace selection, checked app identity, separate logs/ports and owned-process shutdown, leaving ordinary launches unchanged.
  - Technical: Use `scripts/launch_dev_smoke.sh` from a source checkout; no app installation or permission changes are needed.
  - Risk/Migration: Fixtures must live inside declared task scratch; this isolates routing and state, not arbitrary fixture code or build tools.
