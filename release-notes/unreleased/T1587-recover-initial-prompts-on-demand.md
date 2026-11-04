---
task: T1587
pr: pending
category: Fixed
release_note_required: true
---

- T1587 — Recover complete saved initial prompts and operator messages on demand in Session and Debug, including older prompts after reopening a session. Copy prompt preserves the original text; unavailable or ambiguous history stays explicit without retaining every full prompt in memory.
