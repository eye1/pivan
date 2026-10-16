---
task: T1356
pr: pending
category: Added
release_note_required: true
---

- T1356 — Explicitly retain a task's small textual content with `pivan-harness task-content commit`; canonical close now refuses while that task's content is uncommitted, without involving other tickets' dirt.
  - Technical: Local-only commits preserve unrelated staging; no automatic content sync or push is added. Large/binary retained outputs use the existing ignored `artifacts/` convention with tracked provenance.
  - Risk/Migration: Requires a compatible app/harness update. No existing files are migrated, and source delivery does not install or restart the app.
