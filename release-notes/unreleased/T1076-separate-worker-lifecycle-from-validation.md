---
task: T1076
pr: pending
category: Fixed
release_note_required: true
---

- T1076 — Keep authorized task workers able to repair local validation failures without a forced disconnect or duplicate session, while preserving failed-check history and delivery gates.
  - Technical: Separate versioned local evidence from worker execution; support ordinary checks and explicitly labeled shell reports without a prelaunch recovery contract. Kanban and Cockpit distinguish active repair, failed checks and remaining smoke, and use actual RPC connection state instead of missing activity to determine Resume availability.
  - Risk/Migration: Requires coordinated app, packaged-helper and schema adoption. Existing live channels are not upgraded by a source merge; older strict writers refuse the new metadata. No automatic installation, incident reset or failed-check waiver.
