---
task: T410
pr: pending
category: Fixed
release_note_required: true
---

- T410 — Fixed Cockpit General's Largest tool results widget so compacted older non-read Pi RPC tool results keep exact byte metadata and remain eligible for the session-wide top 10.
  - Technical: stores a tiny exact byte count before result bodies are compacted instead of retaining full historical outputs.
  - Risk/Migration: existing already-compacted results without exact metadata remain unavailable.
