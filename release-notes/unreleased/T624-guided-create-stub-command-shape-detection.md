---
task: T624
pr: pending
category: Fixed
release_note_required: true
---
- T624 — Fixed guided Create task assignment so Cockpit recognizes successful `pivan-harness create-task-stub --json` runs wrapped in safe preludes, workspace `cd` lines, simple epic variables, or `--workspace`.
  - Technical: Keeps assignment fail-closed by preserving exact workspace, epic, slug, returned task path, version, commit, and pushed-result validation.
  - Risk/Migration: none.
