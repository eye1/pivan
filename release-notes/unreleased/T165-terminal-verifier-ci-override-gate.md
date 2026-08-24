---
task: T165
pr: pending
category: Fixed
release_note_required: true
---
- T165 — Terminal verification and finalization now recognize a recorded operator-approved hosted-CI override for an already-merged PR when local validation/smoke and release-note evidence are present, while still blocking open PRs, failed local checks, protected-branch bypasses, and non-hosted guardrail failures.
