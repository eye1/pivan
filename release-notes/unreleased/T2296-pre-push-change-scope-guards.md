---
task: T2296
category: Changed
release_note_required: true
---

- T2296 — Local pushes report more repository-check failures together, before they cost a CI round. If Ruff is missing, the hook prints how to install it and runs the other checks normally.
