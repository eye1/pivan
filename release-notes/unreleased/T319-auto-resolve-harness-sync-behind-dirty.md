---
task: T319
pr: pending
category: Fixed
release_note_required: true
---
- T319 — RepoHub now auto-recovers safe behind-and-dirty harness sync states instead of repeatedly warning that native pull was skipped because files are dirty.
  - Technical: Startup and scheduled harness sync fast-forward `origin/main` when Git can preserve local dirty files, regenerate safe generated summaries, and keep `repos/**` excluded.
  - Risk/Migration: True overwrite risks, local commits, non-`main` states, and content conflicts still stop with actionable diagnostics.
