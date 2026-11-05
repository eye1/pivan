---
task: T1605
pr: pending
category: Changed
release_note_required: true
---

- T1605 — Let repository CI own applicability and GitHub protection own required results, so legitimate workflow changes no longer need an installed classifier/fingerprint update for checked merge.
  - Technical: The repository-owned `Required CI` verdict preserves conditional coverage. The shared foreground merge/wait observer reads authoritative required checks with exact PR/head/source/current-attempt binding, keeping historical alarm/coverage policy separate. Empty or unknown requirements refuse actionably; pending/skipped/neutral is not green.
  - Risk/Migration: `pivan:main` was separately approved and configured to require the GitHub Actions verdict. Other repositories need adequate configured contracts under their own scoped rollout; none are silently onboarded. Older installed helpers can still refuse fingerprints until separately authorized compatible adoption. No install/restart, unattended merge or bypass is included.
