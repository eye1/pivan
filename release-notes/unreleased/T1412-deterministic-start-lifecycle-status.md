---
task: T1412
pr: pending
category: Fixed
release_note_required: true
---

- T1412 — Confirmed task Start now immediately saves In progress and refreshes Cockpit to Active, without waiting for the AI to edit the checklist. Rejected or unconfirmed starts leave lifecycle unchanged; later bookkeeping errors remain visible without rolling back confirmed execution.
