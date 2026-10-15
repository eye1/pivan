---
task: T1354
pr: pending
category: Fixed
release_note_required: true
---

- T1354 — Task worktree setup no longer blocks on unrelated untracked primary files or positively identified operational task state. Primary content and index are preserved; feature checkouts still use the requested committed base.
  - Technical: Bounded, escaped classification diagnostics survive source-setup delegation. Arbitrary tracked edits, conflicts, ongoing Git operations and unsafe targets remain gated.
  - Risk/Migration: Installed consumers need a compatible app/helper update; no primary cleanup or installation is performed by this source change.
