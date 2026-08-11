---
task: T745
pr: pending
category: Fixed
release_note_required: true
---
- T745 — Fixed Remote CI hygiene so path-filtered successful main runs can clear stale failed base-run badges when they cover the required merge SHA.
  - Technical: Missing required job names are tolerated only for successful non-exact covering base runs; returned failed or pending required jobs and unproven compare coverage remain actionable.
  - Risk/Migration: Operators receive the corrected observer behavior after a rebuild/reinstall or release that includes this fragment.
