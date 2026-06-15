---
task: T218
pr: pending
category: Changed
release_note_required: true
---
- T218 — Documented the new-machine two-repo onboarding path for `km-repo-tasks` plus the dedicated `repohub-gui` source clone.
  - Technical: Points operators to the harness-side bootstrap helper and clarifies that `repos/repohub-gui` is a normal nested clone, not a submodule.
  - Risk/Migration: Existing checkouts keep working; new machines should follow the harness-first bootstrap flow.
