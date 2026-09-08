---
task: T0888
pr: 93
category: Changed
release_note_required: true
---

- T0888 / PR #93 — Standardized task identities on T0001–T9999, with strict validation, safe allocator exhaustion and explicit migration diagnostics.
  - Technical: Adds guarded offline planning/apply/recovery and scoped historical associations that preserve original receipt commits/paths, sessions, archived execution evidence, opaque CI/event correlation IDs and existing Git-ref identities. Qualified references retain their epic boundary across Markdown/prose punctuation. Recorded narrative identifiers and artifact/repository-worktree locators remain intact without exempting canonical task bindings or their moving task ancestors.
  - Risk/Migration: Breaking workspace format change. Upgrade the app and harness together, review the migration manifest, prove recovery and pause all writers before coordinated workspace cutover. Legacy workspaces are not migrated automatically; see `docs/task-id-migration.md`.
