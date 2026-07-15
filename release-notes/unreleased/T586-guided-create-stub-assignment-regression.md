---
task: T586
pr: pending
category: Fixed
release_note_required: true
---
- T586 — Fixed guided Create cockpit assignment after successful task stub publication when Pi emits the helper through a safe shell prelude or workspace-absolute epic path.
  - Technical: keeps strict guided-session provenance, workspace containment, and task identity checks before loading the created task artifacts.
  - Risk/Migration: none.
