---
task: T1140
pr: pending
category: Fixed
release_note_required: true
---

- T1140 — Completed schema2/3 tasks can display as read-only Done history in the restored Kanban flow, with repository and PR details and clear original-schema provenance.
  - Technical: Historical presentation is separate from executable schema1 metadata. Strict action/serialization guards and native task-file mutation refusal preserve original metadata, journals and receipts.
  - Risk/Migration: No migration or record rewriting. Conflicting running/blocked, paused/stopped, malformed or unknown-version records retain conservative warnings. Release inclusion and installed-runtime adoption remain separate decisions.
