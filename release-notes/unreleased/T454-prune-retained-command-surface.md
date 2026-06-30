---
task: T454
pr: pending
category: Removed
release_note_required: true
---

- T454 — Removed the legacy retained command docs for audit, idea, report, and verify from the RepoHub workspace scaffold so newly created workspaces expose only the research and hygiene slash-command docs.
  - Technical: Scaffold harness validation and read-tracking examples now expect the reduced retained command surface.
  - Risk/Migration: Existing workspaces keep their local files until updated manually or through their own workspace maintenance PR.
