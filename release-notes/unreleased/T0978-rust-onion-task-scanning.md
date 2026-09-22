---
task: T0978
pr: pending
category: Internal
release_note_required: true
---

- T0978 — Make task metadata and workspace scanning independently testable without the desktop runtime, preserving existing summaries and tolerant parsing.
  - Technical: Separate pure identity/metadata values and read-only scan orchestration from native filesystem adapters; extend boundary checks and document command wiring.
  - Risk/Migration: No task schema, selector, persisted-data or UI behavior changes; no migration required.
