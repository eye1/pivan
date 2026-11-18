---
task: T1802
pr: pending
category: Changed
release_note_required: true
---

- T1802 — Repository documentation now states each rule as it currently applies instead of as a sequence of "task X prospectively replaces/adds" amendments, and the source guide adds reading routes for docs-only, task/CLI and remote-CI-monitoring work.
  - Technical: Documentation only. Monitoring, dev-bridge fixture, backend, frontend-lint, response-measurement, session, app-operation and CLI guides are rewritten in place; task IDs remain as authority references; headings and anchors are unchanged. The source guide links to the managed CI/merge contract instead of restating it.
  - Risk/Migration: none; no behavior, command, permission or gate changes.
