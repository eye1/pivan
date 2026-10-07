---
task: T1219
pr: pending
category: Changed
release_note_required: true
---

- T1219 — Future pasted Create task screenshots are retained in local task scratch `input-images/`, not committed task content or smoke captures.
  - Technical: Both creator prompt builders require per-ticket scratch resolution, verified independent copies, inspected images and task-relative links before readiness or opted-in handoff.
  - Risk/Migration: Images are temporary and not remotely viewable; links expire with existing scratch cleanup. Historical content and retention timing are unchanged. Matching app release/install is required for runtime adoption.
