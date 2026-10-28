---
task: T1442
pr: pending
category: Fixed
release_note_required: true
---

- T1442 — Scheduled branch cleanup now resolves the selected workspace outside managed clones and recognizes GitHub's explicitly unsupported private-repository rules capability without weakening protection checks.
  - Technical: Fresh repository, branch protection, delivery, ownership and exact-SHA deletion proofs remain required; unknown provider failures preserve branches with sanitized diagnostics.
  - Risk/Migration: Requires a matching packaged app/harness update; source delivery does not update an installed app.
