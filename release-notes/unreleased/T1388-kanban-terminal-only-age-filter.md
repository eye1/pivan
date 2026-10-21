---
task: T1388
pr: pending
category: Fixed
release_note_required: true
---

- T1388 — Kanban Task age now limits only completed/cancelled tasks, keeping unfinished work visible regardless of age. Terminal transitions take precedence, with the latest trace-entry date as fallback; Show all restores older or undated terminal tasks. Existing ranges, preferences and successful-completion metrics are unchanged.
