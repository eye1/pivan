---
task: T2257
category: Fixed
release_note_required: true
---

- T2257 — Failed Pi readiness checks now clean up their helper processes. Unexpected cleanup and reply failures leave diagnostics without exposing private paths or changing the messages shown in the app.
