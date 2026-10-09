---
task: T1281
pr: pending
category: Fixed
release_note_required: true
---

- T1281 — Kanban tasks accept additional schema-v1 metadata without appearing corrupt, and keep that opaque data through unrelated updates. Known fields, saved controls and safety refusals remain enforced.
  - Risk/Migration: No migration or automatic rewrite. App and helper readers/writers must ship together; older versions may reject extended records or discard extensions. Installation and any compatible rollback remain separately reviewed.
