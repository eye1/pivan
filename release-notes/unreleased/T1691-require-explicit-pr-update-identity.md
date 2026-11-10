---
task: T1691
pr: pending
category: Fixed
release_note_required: true
---

- T1691 — Kanban PR updates now require an explicit, unambiguous PR number or GitHub URL, preventing status-only updates from creating misleading PR records. Identified partial updates preserve omitted fields instead of clearing saved PR details.
  - Risk/Migration: identity-less or contradictory incoming updates now refuse before writing; retained history is not migrated. Install a matching app/harness release to adopt the correction.
