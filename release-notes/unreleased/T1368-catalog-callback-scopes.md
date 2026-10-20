---
task: T1368
pr: pending
category: Fixed
release_note_required: true
---

- T1368 — Remove unnecessary workspace-catalog captures from session controls, Sidebar file actions and the Editor keyboard shortcut.
  - Technical: isolate catalog projection, session context construction and bridge subscription scopes; preserve render-sampled session launch inputs, drafts, close behavior and listener disposal.
  - Limits: targeted callback regressions establish scope isolation, not quantified physical-memory savings or prevention of overnight termination. Matched live-versus-Resume memory acceptance remains unresolved.
