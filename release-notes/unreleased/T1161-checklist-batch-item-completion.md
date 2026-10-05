---
task: T1161
pr: pending
category: Added
release_note_required: true
---

- T1161 — Agents can list phase checklist item addresses and complete selected batches with inspectable item results, without large Markdown edits.
  - Technical: Fence-aware label/item indexing includes independent parent and nested checkboxes; invalid or cancelled selections reject the whole batch. Byte-preserving atomic edits detect stale snapshots, and already-done checks avoid rewriting.
  - Risk/Migration: Source-only delivery; a later approved compatible installer is required. Item completion never authorizes task Done or replaces verification and task-state upkeep.
