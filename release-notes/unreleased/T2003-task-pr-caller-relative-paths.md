---
task: T2003
category: Fixed
release_note_required: true
---

- T2003 — `pivan-harness task-pr` now resolves a relative `--repo`, `--body-file` and `--task` against the directory you ran it from, so running it from a task worktree opens the PR for that worktree's branch. Refusals name the repository path and branch they checked.
  - Technical: `cli.py` passes the invoker directory in `PIVAN_INVOKER_CWD`; `rh-task-pr.sh` uses it as `CALLER_DIR`. Subprocess cwd stays the workspace.
  - Risk/Migration: none. Absolute paths behave as before.
