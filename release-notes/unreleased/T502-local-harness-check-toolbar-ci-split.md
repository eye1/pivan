---
task: T502
pr: 371
category: Changed
release_note_required: true
---
- T502 — The editor toolbar workspace health indicator now reports local RepoHub harness checks instead of GitHub Actions harness/control runs, with GitHub PR CI monitoring preserved separately.
  - Technical: local checks run harness validation plus script tests from the selected workspace with coalesced file-change triggers, no overlapping runs, and a minimum one-minute scheduler backoff.
  - Risk/Migration: workspace harness-state health is now local-first; the km-repo-tasks GitHub workflow is reduced to script-test coverage for script/workflow changes.
