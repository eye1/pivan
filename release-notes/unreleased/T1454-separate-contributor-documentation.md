---
task: T1454
pr: pending
category: Changed
release_note_required: true
---

- T1454 — Contributors can follow ordinary clone, development, testing and PR instructions without installing Pivan or adopting its task workflow.
  - Technical: Retired the coupled agent workflow guide; repository validation, launch/capture and optional task-helper contracts now route to their responsibility owners with navigation regressions.
  - Risk/Migration: Existing workspace/task policies and release, protection, smoke and install approvals are unchanged; app smoke still needs a compatible runtime workspace or disposable fixture.
