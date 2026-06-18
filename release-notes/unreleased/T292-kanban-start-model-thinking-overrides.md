---
task: T292
pr: pending
category: Added
release_note_required: true
---
- T292 — Added optional model and thinking-level overrides to Kanban Start task so operators can choose per-run Pi session settings while leaving Pi defaults unchanged by default.
  - Technical: Start now launches the Pi RPC session without an initial prompt, applies selected overrides before sending the canonical Kanban prompt, and falls back to defaults with an operator-visible warning if an override command fails.
  - Risk/Migration: none.
