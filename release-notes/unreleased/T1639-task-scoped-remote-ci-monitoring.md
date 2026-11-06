---
task: T1639
pr: pending
category: Fixed
release_note_required: true
---

- T1639 — Remote CI now follows repositories referenced by open tasks or tasks closed within 72 hours, rather than treating old inaccessible repositories as current outages.
  - Scheduled, manual and pull-request workflows have independent context and recovery evidence. Explicit saved no-CI setup is neutral N/A; freshness advances with exact timestamps available in details and Copy.
  - Inactive unresolved failures and history remain available. Monitoring does not restart tasks, approve merges or change remote settings.
  - Risk/Migration: matching app/helper adoption is required for the version-2 derived monitoring contract. Existing evidence is preserved; new regressions outside task eligibility are not monitored. Source delivery does not install or restart Pivan.
