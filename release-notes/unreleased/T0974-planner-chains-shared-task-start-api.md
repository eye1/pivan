---
task: T0974
pr: pending
category: Added
release_note_required: true
---

- T0974 — Prepare linear task chains in Kanban metadata, approve the whole chain once at Start, or start only the initial task. Authorized planner starts approve the declared chain automatically.
  - Technical: The shared `task-start` helper also accepts coding-model interpretation of explicit operator chat, bound to native session/message provenance. Running successor changes and revocation retain readiness, saved gates, exclusive startup and finalizer/settlement checks.
  - Risk/Migration: Upgrade app and packaged runtime together before using declarations or session starts. Existing consent/outcome records remain; old or uncertain sessions are never adopted or blindly replayed. Source merge does not install, restart or activate live chains.
