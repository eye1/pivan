---
task: T1622
pr: pending
category: Fixed
release_note_required: true
---

- T1622 — Restore CI after a separately merged Python consumer made one dead-code baseline entry stale.
  - Technical: Remove only the stale disposition and cover Vulture's cross-module name masking with a real-scanner regression. Scanner rules and runtime behavior are unchanged; an absent finding does not prove the old helper is used.
  - Risk/Migration: none.
