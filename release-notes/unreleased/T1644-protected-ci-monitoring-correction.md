---
task: T1644
pr: pending
category: Fixed
release_note_required: true
---

- T1644 — Remote CI monitors protected branches only, without alarms from old feature or PR runs. Undated closed tasks no longer leave archival repositories in permanent uncertainty. Compact status keeps useful protected CI results and coverage gaps clear, omitting unconfigured CI and internal provenance.
  - Technical: Reuse trusted catalog reads within each bounded observation; retain original failure history and separate task delivery checks.
  - Risk/Migration: Source delivery does not install the correction or rewrite historical task records.
