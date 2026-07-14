---
task: T570
pr: pending
category: Fixed
release_note_required: true
---
- T570 — Pivan worktree creation now keeps repository-specific setup out of generic guidance, and worktree audits correctly recognize registered worktrees whose primary clones live under the canonical repositories root.
  - Technical: unifies external primary-clone resolution, qualifies safe cleanup commands, and renames the Pivan repository's dependency bootstrap to `scripts/prepare_dev_checkout.sh`.
  - Risk/Migration: Pivan contributors should use the renamed development-checkout preparation command; generic repositories need no matching setup script.
