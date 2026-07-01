---
task: T461
pr: pending
category: Fixed
release_note_required: true
---
- T461 — Fixed startup readiness so confirming a valid selected workspace clears the stale Workspace blocker and opens RepoHub using that selected workspace instead of fallback discovery.
  - Technical: hydrates app workspace state from the selected workspace summary and makes persisted workspace selection win over environment/default/ancestor fallback resolution.
  - Risk/Migration: none.
