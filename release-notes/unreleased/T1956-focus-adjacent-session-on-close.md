---
task: T1956
category: Changed
release_note_required: true
---

- T1956 — Closing the selected AI Session now activates the session directly below it in the Sidebar list (crossing into the next group if needed), or the one above when none is below, instead of jumping to the last row.
  - Technical: `planPiSessionClose` in `src/features/session-launch/domain/shellModel.ts` uses the displayed row order.
  - Risk/Migration: none.
