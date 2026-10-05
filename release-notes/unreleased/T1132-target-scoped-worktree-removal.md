---
task: T1132
pr: pending
category: Fixed
release_note_required: true
---

- T1132 — Remove a proven terminal task worktree from Sources even while unrelated sessions remain connected; use Recheck after a refusal without reopening the dialog.
  - Technical: Selected-target metadata checks, positive receipt-less legacy association, receipt-backed branch drift and verified historical null-branch nonownership retain dirty/shared/active/undelivered/alias refusals. Branches, task documents and scratch remain untouched.
  - Risk/Migration: No automatic cleanup policy change, receipt adoption or task-state migration. Requires matching app and packaged harness delivery; source changes do not update the installed runtime.
