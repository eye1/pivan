---
task: T1055
pr: pending
category: Changed
release_note_required: true
---

- T1055 — Local validation failures can receive bounded, evidence-backed diagnosis and necessary localized repairs without repeated permission, while final validation and safety gates remain mandatory.
  - Technical: Recovery guidance caps each episode at three corrective attempts or one hour, rejects unchanged retries, documents supported Vitest worker throttling and adequate caller deadlines, and adds a read-only recovery-record checker.
  - Risk/Migration: Narrower task restrictions remain binding. Repository tooling is source-local; packaged prompts and scaffold guidance require a later installer update. No automatic retries, test weakening, release or restart authority is added.
