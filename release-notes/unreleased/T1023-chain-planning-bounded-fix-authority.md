---
task: T1023
pr: pending
category: Changed
release_note_required: true
---

- T1023 — Future chain plans explicitly scope small, task-needed bugfixes and flaky-test repairs, including pre-existing defects, so eligible repairs do not require redundant approval.
  - Technical: Built-in and workspace-template planning share the same bounded contract, evidence requirements and rejected cases, with or without autostart.
  - Risk/Migration: Prospective only; existing tickets, explicit exclusions, execution consent and safety/HITL gates remain unchanged. Source delivery does not update the installed app.
