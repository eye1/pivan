---
task: T426
pr: pending
category: Changed
release_note_required: true
---

- T426 — Startup readiness no longer checks App identity or blocks launch when RepoHub is running from a non-stable app path.
  - Technical: the backend prerequisite report stops emitting `app-identity`, and the startup wizard copy/policy now focus on workspace, Git/GitHub, Pi, and harness readiness.
  - Risk/Migration: Screen Recording/TCC troubleshooting still uses the separate production identity helpers; no action is required for normal startup.
