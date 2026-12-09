# 0020. An effect that may have happened is observed, never replayed

## Context

Writes to Git, to disk and to child processes can fail after taking effect: a post-commit hook can fail a commit that exists, a write error can still deliver a file, a spawn failure can follow a committed intent.

## Decision

When an effect may have happened, code observes the real state and reports it. It does not replay the effect, invent a rollback or claim success or failure from the exception alone.

- A refused publish child may still have committed, so the result never claims rollback or no effect merely because the caller got no success.
- An interrupted Git index-lock effect is observed, never replayed.
- A write or flush error can be an uncertain acceptance. Readable sources are kept until disposal rather than deleting files already advertised to a running model.
- An uncertain native close of a guided creation is not permission to launch a duplicate.
- A successor launch returns a nested result on purpose: a spawn failure must still commit uncertain state through the native transaction, while a failed precondition must not.

## Consequences

- New effectful code returns an explicit uncertain state when it can.

## Code location

- `tools/pivan-harness/runtime/agent/rh-workspace-publish.py`
- `tools/pivan-harness/git_index_lock.py`
- `src-tauri/src/pi_attachments.rs`
- `src/features/session-launch/state/guidedTaskCreationThunks.ts`
- `src-tauri/crates/pivan-application/src/task_authority/successor.rs` — `launch`
