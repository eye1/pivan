---
task: T1239
pr: pending
category: Fixed
release_note_required: true
---

- T1239 — Reduce stale workspace retention in AI session callbacks during workspace and session-label updates.
  - Technical: Isolate open and rename callback captures instead of linking old provider render scopes. Preserve launch/resume preferences, naming, cancellation and native session ownership.
  - Risk/Migration: No migration or automatic restart. This fixes one observed reference path; total memory savings and overnight WebKit termination prevention remain unverified.
