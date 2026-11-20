---
task: T1827
pr: pending
category: Fixed
release_note_required: true
---

- T1827 — Session and cockpit activity no longer re-render every time unrelated sessions stream or unrelated diffs change, while fresh activity and diffs still appear immediately.
  - Technical: hydrated activity logs and untouched entries keep stable references until their own log or referenced diff record changes.
  - Risk/Migration: none.
