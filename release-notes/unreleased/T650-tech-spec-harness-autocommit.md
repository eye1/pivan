---
task: T650
pr: pending
category: Fixed
release_note_required: true
---
- T650 — Pivan's native git-sync operational-state classifiers now recognize root task `tech-spec.md` files symmetrically alongside checklist, plan, trace, friction, kanban.json, and .lock artifacts. New or changed technical specifications are auto-committed and pushed through the existing direct-main operational sync path on Pi turn completion, scheduled harness cleanup, and primary checkout alignment.
  - Technical: extended the frontend `isOperationalStateSyncPath()` classifier and the Rust `is_root_task_state_path()` predicate to include `tech-spec.md`; both layers independently validate root task depth and reject nested, epic-level, and arbitrary paths.
  - Risk/Migration: existing dirty root task `tech-spec.md` files become eligible for auto-commit when a Pivan build containing this fix runs native operational cleanup. No task migration or config change is required.
