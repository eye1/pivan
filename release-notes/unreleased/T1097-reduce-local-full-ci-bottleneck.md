---
task: T1097
pr: pending
category: Changed
release_note_required: true
---

- T1097 — Routes eligible Pivan task runs toward targeted local checks plus task-linked hosted CI instead of always requiring the expensive local-full profile.
  - Technical: Adds dispatcher/runbook contract coverage for local-full-required exclusions, pending hosted CI handling, and final evidence requirements.
  - Risk/Migration: Existing installed sessions keep their current prompts until the source change ships; local-full remains mandatory for workflow, dependency, build/package/release, CI-runner, mixed/unknown, macOS-only, failed, or unregistered cases.
