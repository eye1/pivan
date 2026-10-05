---
task: T1174
pr: pending
category: Fixed
release_note_required: true
---

- T1174 — Local harness Check keeps nested Python helpers on the selected harness interpreter, avoiding intermittent failures caused by older system or project Python.
  - Technical: Invocation-scoped interpreter propagation is shared by app Check and CLI shell dispatch; validation errors still fail normally.
  - Risk/Migration: Adopt through a separately authorized installer upgrade, then verify a fresh installed Check. No global or project Python settings change.
