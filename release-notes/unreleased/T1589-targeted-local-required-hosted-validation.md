---
task: T1589
pr: pending
category: Changed
release_note_required: true
---

- T1589 — Publish PRs after sufficient targeted local validation, then require applicable hosted checks to succeed on the exact current PR head before merge, including routine release PRs.
  - Technical: Foreground and acknowledged delayed merges share authoritative provider/workflow requirement evaluation; pending, missing, stale and unknown evidence cannot masquerade as success. Prompts, future task contracts and guidance preserve original broad-run failures without demanding a full local retry solely to erase them.
  - Risk/Migration: Rebuild/update Pivan to adopt bundled behavior. Unsupported or unreadable hosted workflow requirements refuse merge. Explicit stronger saved task obligations require deliberate scoped updates; no historical task migration, protection changes, release or installation is performed.
