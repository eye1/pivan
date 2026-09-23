---
task: T1019
pr: pending
category: Internal
release_note_required: true
---

- T1019 — Make frontend feature boundaries easier to maintain without changing Kanban, editor or session behavior.
  - Technical: Replace scheduler exposure with a three-type Start-intent contract, remove unused public permissions and enforce consumer-backed feature APIs; document retained composition APIs and architectural limits.
  - Risk/Migration: Internal frontend imports only; no persisted-data or native protocol migration.
