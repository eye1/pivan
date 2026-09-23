---
task: T1017
pr: pending
category: Internal
release_note_required: true
---

- T1017 — Document and isolate Kanban session transport from Start/Resume workflow policy, preserving existing names, model fallbacks and saved human gates.
  - Technical: Semantic session capabilities and production-adapter compatibility tests keep RPC encoding, response aliases and timeouts outside application workflows.
  - Risk/Migration: No protocol, persisted-format or operator workflow changes; no migration required.
