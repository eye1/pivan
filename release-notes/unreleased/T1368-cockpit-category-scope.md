---
task: T1368
pr: pending
category: Fixed
release_note_required: true
---

- T1368 — Keep Cockpit AI category toggles from capturing unrelated workspace catalog and activity render state.
  - Technical: isolate the stable dispatch-only callback; preserve category selection, browsing and session behavior. Real mounted scope regression and connected coverage protect the change.
  - Risk/Migration: no migration. This targeted retention-path fix does not establish physical-memory savings or completed live-versus-Resume acceptance.
