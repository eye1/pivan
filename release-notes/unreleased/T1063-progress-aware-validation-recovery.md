---
task: T1063
pr: pending
category: Changed
release_note_required: true
---

- T1063 — Validation recovery can continue beyond three repairs or one hour when retained evidence shows progress and a fresh reassessment identifies a necessary bounded next action, rather than interrupting solely for the default count or age.
  - Technical: The read-only v2 ledger checker requires observed failure elimination and checkpoint receipts; dispatcher prompts and scaffold guidance preserve finite command deadlines, no-progress stops and complete final validation.
  - Risk/Migration: Explicit hard limits and v1 saved episodes remain hard; do not relabel or reset existing recovery history. Packaged prompts/checker/scaffold require a later installer adoption; source tests do not update an installed app or grant native recovery permission.
