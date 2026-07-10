---
task: T147
pr: pending
category: Changed
release_note_required: true
---
- T147 — Added a deploy/release approval option to Kanban Start so ordinary checked PR merges and their configured push-triggered CI/CD can run autonomously when no applicable HITL gate or policy prohibition is selected.
  - Technical: preserves explicit no-deploy rules and manual production, fleet rollout, failed-check, conflict, unsafe-branch, credential, direct-push, and bypass stops; older Kanban metadata defaults the new gate to off.
  - Risk/Migration: none; operators can opt into a persisted deploy/release approval default in App Settings.
