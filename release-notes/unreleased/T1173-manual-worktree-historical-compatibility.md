---
task: T1173
pr: pending
category: Fixed
release_note_required: true
---

- T1173 — Sources manual worktree removal now understands proven historical start recovery and supported completed schema2/3 archives without requiring archival metadata repair.
  - Technical: Original history remains intact and confirmation-bound; current activity, ownership, references and clean delivered Git checks still protect removal. Automatic retention and executable validation remain unchanged.
  - Risk/Migration: Source delivery only; installed recovery requires separately authorized matching Pivan package adoption. No live worktree or metadata repair is performed.
