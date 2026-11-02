---
task: T1494
pr: pending
category: Fixed
release_note_required: true
---

- T1494 — Smoke now remembers the selected screenshot independently for each open session when changing Cockpit tabs, hiding Cockpit, or switching sessions. Closing a session or changing its task discards that position; images remain loaded only while Smoke is active.
