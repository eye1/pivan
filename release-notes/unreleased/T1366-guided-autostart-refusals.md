---
task: T1366
pr: pending
category: Fixed
release_note_required: true
---

- T1366 — Guided autostart refusals now identify the failed prerequisite and a safe recovery action without exposing private channel details.
  - Technical: Verified failed-push publication recovery keeps its original receipt through the normal creator handoff; missing originating receipts remain a refusal, not new launch authority.
  - Risk/Migration: Requires compatible app/runtime delivery; no receipt adoption, automatic retry, install or app restart is performed.
