---
task: T1047
pr: pending
category: Fixed
release_note_required: true
---

- T1047 — Manual Sources worktree removal no longer requires closing unrelated AI sessions. **Recheck** refreshes eligibility after refusals or errors without removing automatically.
  - Technical: Shared workspace participation replaces blanket session/process exclusion for manual removal. Maintenance/task-writer serialization, observed target file/cwd use, ownership, dirty-work and Git-delivery checks remain; stale UI eligibility is cleared. Automatic retention keeps its conservative exclusive admission.
  - Risk/Migration: Requires matching packaged app/helper delivery. Manual checks cannot predict future external writes; no force removal, branch/scratch deletion or retention timing change. This corrects the broad manual policy, not a proven historical no-session lock leak.
