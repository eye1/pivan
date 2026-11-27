---
task: T1881
pr: pending
category: Fixed
release_note_required: true
---

- T1881 — Open AI sessions can resume interrupted work after system wake or restored connectivity when a confirmed temporary provider connection failure has settled, without an extra operator prompt.
  - Recovery stays in the same session, makes one bounded continuation attempt, respects current controls and falls back to manual recovery when safety or connection state cannot be confirmed.
