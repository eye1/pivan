---
task: T0202
pr: pending
category: Added
release_note_required: true
---

- T0202 — Developers can smoke-test real guided Create prompt and attachment dispatch with an explicit disposable capture fixture, without temporary source edits, ticket publication or provider calls.
  - Technical: Bounded private request records preserve exact synthetic payloads and session correlation; the repeatable scenario verifies dispatch and absence of publication/Start effects. Existing publishing fixtures remain unchanged.
  - Risk/Migration: Source-only opt-in tooling; no production recording or installed-app change.
