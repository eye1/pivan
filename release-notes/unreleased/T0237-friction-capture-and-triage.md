---
task: T0237
pr: pending
category: Changed
release_note_required: true
---

- T0237 — Friction entries are shorter, record where a fix belongs and link earlier matches. Sweeps also review the session's own failed calls. The Friction scan groups repeated findings across tasks and checks whether an existing fix has shipped.
  - Technical: `task-state.md` Step 0 adds `Type`, `Layer` and `Recurs` and makes `Routed to` optional. `pi-session-friction-scan` adds `--session-file` and `--recent-entries` and parses the new fields. The wrench and Friction scan prompts add recurrence, shipped-owner and layer-routing checks.
  - Risk/Migration: existing entries stay valid and are never relabeled; older parsers ignore the new fields.
