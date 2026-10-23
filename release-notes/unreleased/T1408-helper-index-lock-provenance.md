---
task: T1408
pr: pending
category: Added
release_note_required: true
---

- T1408 — Git diagnostics now retain helper-held index-lock intervals between child commands, including content status/commit and task finalization, without changing lock or completion rules.
  - Technical: Shared canonical records distinguish acquisition, release/replacement, interruption and helper outcome; scoped Git children keep separate references and private-index paths are redacted. Attribution remains candidate-only without live-descriptor inspection.
  - Risk/Migration: Requires compatible app/runtime adoption; no installed upgrade, automatic lock removal or content publication is performed.
