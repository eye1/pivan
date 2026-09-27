---
task: T1047
pr: pending
category: Fixed
release_note_required: true
---

- T1047 — Sources worktree removal now offers **Recheck** after temporary admission refusals or errors, with actionable busy guidance and no automatic removal.
  - Technical: Fresh checks clear obsolete eligibility, reject late catalog results and preserve genuine resource-use, ownership and Git safety refusals. This improves recovery; it does not establish the cause of historical no-session busy reports.
  - Risk/Migration: Requires matching packaged app/helper delivery. Connected idle sessions still retain protection; no retention timing, branch deletion or ownership policy changes.
