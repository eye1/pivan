---
task: T1246
pr: pending
category: Changed
release_note_required: true
---

- T1246 — Pivan, not the coding model, now owns automatic task-worktree disposal: Done/Cancelled tasks with positively satisfied applicable CI can be cleaned at the next safe scheduler opportunity.
  - Technical: Terminal leftovers use a seven-day physical-creation-age fallback independent of CI; legacy exclusive worktrees receive durable first-observed grace. Reopen/reuse never resets physical age. Committed lifecycle/CI hints, due deadlines and workspace startup feed the existing serial scheduler. Scratch expiry and confirmed manual removal remain separate.
  - Risk/Migration: Eligible worktrees are discarded entirely, including dirty, untracked, ignored, unmerged and unpushed contents; rollback cannot restore them. Genuine live use and ownership/path/admission uncertainty defer disposal. Branch refs, primary clones, task state, scratch and CI failure/history/enrollment are preserved. Requires a later matching app/runtime update; source delivery does not install or restart Pivan.
