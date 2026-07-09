## Summary

Recognize task-local `vN/friction.md` as harness/task-state for the auto-commit rule. This follows the introduction of `friction.md` as canonical task-state for retrospective friction/learning findings (E0001/T121).

## Changes

- **`src-tauri/src/git_ops.rs`**: Added `"friction.md"` to the `is_versioned_task_state_path()` allowlist alongside `checklist.md`, `plan.md`, `trace.md`, `kanban.json`.
- Added positive test case for `v3/friction.md` in `test_is_harness_path_classification()`.

## Validation

- All 243 cargo tests pass (49 git_ops tests, including the updated classification test)
- All 1352 frontend tests pass (134 test files)
- Format, lint, clippy all clean
- No visual surface change — no dev-app screenshot required

## Pivan task

- Task: T388 — friction-md-harness-autocommit
- Checklist: /Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T388-friction-md-harness-autocommit/v1/checklist.md
- Task folder: /Users/eyeone/IdeaProjects/km-repo-tasks/epics/E0007-repohub-gui/T388-friction-md-harness-autocommit
