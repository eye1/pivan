---
task: T1532
pr: pending
category: Fixed
release_note_required: true
---

- T1532 — Debug now shows retained compact Bash output before size counts and can explicitly recover saved originals even when older activity lacks a reference. Unavailable originals and retryable errors are visible; browsing releases unused originals without clearing an open Session disclosure.
  - Risk/Migration: no transcript migration or increase in stream, history or rendering limits.
