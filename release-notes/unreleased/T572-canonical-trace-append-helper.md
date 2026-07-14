---
task: T572
pr: pending
category: Added
release_note_required: true
---
- T572 — Added `pivan-harness trace append` so agents can append validated, locally timestamped task-trace entries without manually composing headings.
  - Technical: supports repeated single-line bullets or a shell-safe canonical-bullet body file while preserving historical trace bytes.
  - Risk/Migration: workspace guidance must adopt the command only after this change ships in a normal installed Pivan release.
