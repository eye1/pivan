---
task: T306
pr: pending
category: Fixed
release_note_required: true
---

- T306 — Fixed Kanban Resume task run so the preserved Pi session waits for the session-switch response before sending the exact `resume work` prompt, allowing the resumed run to continue without manual re-entry.
  - Technical: the Resume thunk now waits for the Pi RPC `resume_session`/`switch_session` response before dispatching prompt input.
  - Risk/Migration: none.
