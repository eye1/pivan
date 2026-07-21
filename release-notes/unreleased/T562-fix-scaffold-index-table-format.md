---
task: T562
pr: pending
category: Fixed
release_note_required: true
---
- T562 — Fixed the embedded workspace scaffold so newly created workspaces seed a canonical completed example task and pass current harness index validation.
  - Technical: Renames the seed task to example wording, moves task state to root-level artifacts including an example tech spec, and guards against stale table/terminology regressions.
  - Risk/Migration: affects newly scaffolded workspaces after the updated app ships; existing workspaces are not migrated automatically.
