---
task: T837
pr: pending
category: Fixed
release_note_required: true
---
- T837 — Treat canonical epic-level `repos.md` catalogs as Pivan harness/control state so native git sync can safely auto-commit them alongside `epic.md` and `INDEX.md`.
  - Technical: keeps the allowlist exact to `epics/E*/repos.md` and preserves task/content/source repository exclusions.
  - Risk/Migration: none.
