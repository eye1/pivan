---
task: T1845
pr: pending
category: Changed
release_note_required: true
---

- T1845 — Built-in skills now use `epic`, `gh-git`, `resolve-conflicts` and `task`, including Files → Built-ins, helper paths and current guidance. Their workflows are unchanged.
  - Risk/Migration: Supported retained generations keep their original names, bytes and previews. Existing old-name plugin targets remain compatible; independent legacy/custom skills and workspace copies are not rewritten or removed. Source delivery requires a later compatible app update, not an automatic installation.
