# 0007. Retention and scratch effects need fresh proof and exclusion

Related guide: [task scratch](../task-scratch.md).

## Context

The scheduler deletes closed tasks' scratch, worktrees and origin branches. A wrong deletion is unrecoverable, and old receipts, names, timestamps and running processes can all mislead.

## Decision

- **Observation is not permission.** A planned row, a name, a receipt or an earlier observation is a hint. Every effect is gated by fresh, independent proof of exact identity (inode, type and birth, never the saved device number), lifecycle and ownership, taken at the effect.
- **Clocks.** Terminal age comes only from the owner-written terminal timestamp of the current closure. mtime, display dates, commit time and board position are never a clock. Git provenance only distinguishes generations. Reopen or reclose, and any new resource admission after the recorded terminal epoch, earns a fresh grace period. Missing or reopened identities keep bounded tombstones so a restored task cannot resurrect an expired clock.
- **Exclusion.** Participants hold a shared lease on the workspace directory inode; a task's scratch effects additionally hold an exclusive lease on its own inode, taken in the order shared workspace then exclusive task. Maintenance has its own single-flight inode. Allocators never take it and never wait on an active setup. Participant activity and long-lived shared holders are not an expiry veto, but a disappearing or uninspectable process is uncertainty, not permission, and the whole selected workspace stays protected.
- **Two-phase effects.** The root stamp is dirtied before any effect so a partial mutation or lost reply cannot be mistaken for a clean sample. Started effects are journaled, survive missing links, receipts and registrations, and are reconciled rather than repeated. An absent worktree name is reserved atomically with a journaled regular inode and only pinned registration descriptors are operated on, because Git's worktree removal can delete a recreated directory. A partial registration transaction cannot unblock origin deletion.
- **Scope only narrows.** A scope or smoke filter may exclude candidates, never add one, and never narrows the uncertainty feeding origin safety.
- **Configuration** is resolved once before planning and never replaced by a fallback after an unreadable saved policy.
- **Origin refs** are removed by compare-and-delete of one exact SHA against the observed origin and physical clone, with no local ref, config or protection bypass, and uncertain attempts are reconciled without same-sweep replay.
- **Locked worktrees** need force twice; scheduled retention uses that, and nothing else (no unlock, process signal, ref deletion or manual waiver).
- **Scratch categories** are positively allocated and never inferred for existing data. They record same-user filesystem provenance, not authentication against a malicious owner.
- **Closure proof** accepts owner close events in the current cycle. A pre-close Done lane alone is not a close, and later owner closes while the checklist stays terminal reaffirm rather than reset age.
- **Source worktree destruction** coordinates with every exact common-directory advisory file, in stable acquisition order and released in reverse. This does not serialize external Git clients that ignore the advisory protocol. Task leases, history, receipt ownership, dirty files and running processes are deliberately not authorization inputs.
- **Completion writes** are mechanical. They hold the commit lock only briefly, never across provider or close tails, and take no evidence or policy decision.

## Consequences

- A new retention input must say which of the proofs above it feeds and may never become a standalone deletion permission.
- Fixtures that exercise races must use deterministic handshakes, not sleeps.

## Code location

- `tools/pivan-harness/runtime/agent/task_resource_fence.py`
- `tools/pivan-harness/runtime/agent/task_completion.py`
- `tools/pivan-harness/runtime/agent/source_worktree_destructive.py`
- `tools/pivan-harness/runtime/agent/task_retention.py`
- `tools/pivan-harness/runtime/agent/task_retention_branches.py`
- `tools/pivan-harness/runtime/agent/task_retention_discovery.py`
- `tools/pivan-harness/runtime/agent/task_retention_identity.py`
- `tools/pivan-harness/runtime/agent/task_retention_objects.py`
- `tools/pivan-harness/runtime/agent/task_retention_orphans.py`
- `tools/pivan-harness/runtime/agent/task_retention_policy.py`
- `tools/pivan-harness/runtime/agent/task_retention_processes.py`
- `tools/pivan-harness/runtime/agent/task_retention_progress.py`
- `tools/pivan-harness/runtime/agent/task_retention_provenance.py`
- `tools/pivan-harness/runtime/agent/task_retention_scheduled.py`
- `tools/pivan-harness/runtime/agent/task_retention_smoke_scope.py`
- `tools/pivan-harness/runtime/agent/task_retention_worktrees.py`
- `tools/pivan-harness/runtime/agent/task_scratch.py`
- `tools/pivan-harness/runtime/agent/task_scratch_categories.py`
- `tools/pivan-harness/runtime/agent/task_scratch_closure.py`
- `tools/pivan-harness/runtime/agent/task_scratch_hygiene.py`
- `tools/pivan-harness/runtime/agent/rh-task-scratch.py`
