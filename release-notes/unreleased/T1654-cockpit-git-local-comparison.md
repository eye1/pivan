---
task: T1654
pr: pending
category: Fixed
release_note_required: true
---

- T1654 — Cockpit Git can compare unpublished implementation branches with their recorded local base, distinguishes unavailable/loading from empty changes, and links directly to Uncommitted changes.
  - Technical: Reuse origin-bound edit facts and relevant Git metadata without polling, unrelated refreshes or macOS read-access feedback loops; preserve review selection and content during refresh.
  - Risk/Migration: No fetch, source-watch expansion, installation or Git mutation. Remote currency remains unknown; external edits without an admitted event still require Refresh Git.
