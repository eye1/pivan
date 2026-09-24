---
task: T1024
pr: pending
category: Fixed
release_note_required: true
---

- T1024 — Largest files read now retains exact returned-text sizes when resuming sessions, including compacted history, instead of incorrectly reporting those reads as size unavailable.
  - Technical: Recover UTF-8 byte metadata from authoritative persisted text results without rereading files or changing ranking thresholds. Missing and multimodal historical results remain unavailable.
  - Risk/Migration: No session rewrite or migration required.
