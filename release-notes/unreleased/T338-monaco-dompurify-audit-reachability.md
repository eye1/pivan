---
task: T338
pr: pending
category: Security
release_note_required: true
---
- T338 — Patched Monaco's transitive DOMPurify dependency to clear production npm audit findings.
  - Technical: keeps `monaco-editor` on the current latest release and uses a narrow npm override for DOMPurify `3.4.11` until Monaco publishes the patched transitive dependency directly.
  - Risk/Migration: none.
