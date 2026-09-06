---
task: T865
pr: pending
category: Fixed
release_note_required: true
---

- T865 — Isolated dev launches now prepare the pinned Pi bundle before starting Tauri, reuse a verified warm bundle, and return preparation failures directly to the caller.
- T865 — Rejected Pi session starts display the original error instead of remaining Connecting, without registering a phantom session or changing another session's selection.
