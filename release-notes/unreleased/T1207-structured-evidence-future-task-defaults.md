---
task: T1207
pr: pending
category: Changed
release_note_required: true
---

- T1207 — New tasks use explicit structured completion evidence, starting incomplete rather than interpreting success or failure from prose. Existing tasks stay unchanged unless deliberately adopted.
  - Technical: Creation publishes task-bound evidence and mode records; compatible app/runtime admission, explicit single-task adoption and product prompts share the existing protocol and preserve publication identity and saved controls. Compatibility refusal also leaves workspace-hosted runtime bytes unchanged when Python bytecode caching is enabled.
  - Risk/Migration: Requires matching app/harness participants. No bulk conversion or live adoption; historical runtimes that ignore selected records are not a supported rollback path.
