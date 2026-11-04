---
task: T1569
pr: pending
category: Added
release_note_required: true
---

- T1569 — Configure four installation-wide cleanup expiration periods in App Settings: task worktrees, disposable scratch, evidence/default scratch and origin feature branches. Defaults remain six hours, six hours, seven days and seven days.
  - Technical: Native atomic persistence and one validated snapshot per ordinary sweep; independent scratch periods preserve an unexpired registered category even when evidence expires sooner. Invalid configuration blocks disposal instead of silently shortening retention.
  - Technical: Hosted Linux dependency source refusals include bounded rejection details without exposing raw URLs/credentials or relaxing source trust, so an affected task can diagnose the runner configuration safely.
  - Risk/Migration: Applies to existing and future closed tasks on subsequent ordinary sweeps. Shortening periods can permanently delete existing resources; saving never runs cleanup. Requires a matching app/helper update; an older runtime can restore hardcoded periods after downgrade. No installed update or live cleanup is performed by this source change.
