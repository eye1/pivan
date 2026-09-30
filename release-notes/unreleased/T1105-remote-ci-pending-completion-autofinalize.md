---
task: T1105
pr: 325
category: Fixed
release_note_required: true
---

- T1105 / PR #325 — Merged, local-green tasks no longer need an operator to watch registered pending hosted CI merely because their release-note decision was recorded in the linked PR.
  - Technical: The terminal verifier recognizes only the Release notes section of the exact registered, task-backlinked merged PR with matching task/repository/branch/head CI provenance. Canonical finalization still requires the originating worker's existing authority; CI observation remains evidence-only.
  - Risk/Migration: Failed CI, explicit gates and missing native local evidence remain blocking. Requires compatible packaged harness adoption; no installed app or live channel is upgraded by source merge.
