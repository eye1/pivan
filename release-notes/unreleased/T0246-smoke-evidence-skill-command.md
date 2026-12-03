---
task: T0246
category: Fixed
release_note_required: true
---

- T0246 — The smoke-testing skill now tells agents to record screenshot evidence with `pivan-harness smoke-evidence`, the name shown in the command catalog, not the retired name `pr-smoke-assets`.
  - Technical: Edits the bundled `smoke-testing/SKILL.md` only. The `pr-smoke-assets` alias still works.
  - Risk/Migration: none.
