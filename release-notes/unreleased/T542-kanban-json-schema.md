---
task: T542
pr: pending
category: Changed
release_note_required: true
---
- T542 — Kanban operational state now uses a versioned validated schema with independent repository, branch, deployment, and multiple-PR records.
  - Technical: adds schema-v1 normalization, typed timestamps/flags/transitions through deterministic task close, canonical nested-PR terminal verification, multi-PR CI monitoring and detail rendering, strict workspace migration, and scaffold drift enforcement.
  - Risk/Migration: existing workspaces must run `python3 scripts/agent/rh-kanban-json-migrate.py . --write`; ambiguous historical prose is retained as audit evidence rather than treated as active execution state.
