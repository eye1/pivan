---
task: T268
pr: pending
category: Added
release_note_required: true
---
- T268 — Added a Pi readiness panel in first-run setup and App Settings so operators can see Pi CLI, RPC, model/auth, default-model, and safe next-action status before starting an AI session.
  - Technical: runs bounded read-only checks, including an offline/no-resource Pi RPC `get_available_models` request, without writing Pi global secrets or config.
  - Risk/Migration: none.
