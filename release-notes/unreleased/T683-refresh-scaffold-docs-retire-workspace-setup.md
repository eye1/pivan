---
task: T683
pr: pending
category: Changed
release_note_required: true
---

- T683 — Refreshed the bundled workspace scaffold guidance so new Pivan workspaces point operators to app-managed startup setup, installed `pivan-harness` workflows, root task artifacts, and external canonical repository clones instead of obsolete workspace-local setup instructions.
  - Technical: Preserves scaffold ownership roles: `AGENTS.md` and `docs/kanban-json-schema.md` remain scaffold-owned, `README.md` remains a workspace-mutable seed, and no scaffold `SETUP.md` is added.
  - Risk/Migration: Existing installed builds keep their embedded scaffold until a future released reinstall; no release is part of this task.
