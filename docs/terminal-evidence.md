# Attributed completion and retired terminal evidence reports

<a id="attributed-completion-t1229"></a>

## Attributed completion

Completion belongs to the operator or authorized session, not this reporting protocol.
`task-finalize --capabilities` reports the supported operation;
`task-finalize <task> --close-authorized [--judgment <explanation>]` records attribution
without interpreting evidence, checkbox completeness, PR state or rationale wording.
Absent, expired or malformed optional reports/selectors do not veto completion.
Original failed/open/unknown observations, unchecked work, pending next actions and
actual worker outcomes survive. The session must explain accepted unfinished delivery;
Done is neither a passing-test certificate nor a merged-PR claim.

This describes **runtime capability**. For agent close authority, including
merged delivery, operator-accepted unfinished work and legitimate no-PR outcomes,
apply [task's delivery-before-completion policy](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#delivery-before-agent-completion).
It is not a runtime PR-state admission check, rationale parser, required report or
automatic post-merge closer.

The internal terminal-state inspection (the `kanban-terminal-state` command is retired) is read-only structural inspection, not admission. Its
legacy `RESULT: close-eligible` spelling means supported saved representation only.
The finalizer does not call it. Frontend handoff records no longer classify prose or
require PR sentences/selectors. Unattended merging is retired. Bounded foreground CI observation and checked
foreground merge do not assess terminal reports; head/check/protection gates remain.

Finalization records one actual closure instant and identity in checklist metadata
(`Closed at` / `Closure ID`) alongside status, including non-Kanban completion.
Repeated close/tail recovery preserves this fact; genuine reopen/reclose replaces it.
Kanban projects the same instant, so asynchronous persistence cannot create a second
closure clock. Legacy already-terminal completion never stamps a fabricated current
date; [explicit evidence-backed resolution](task-scratch.md#scratch-closure-diagnostics-and-explicit-legacy-resolution)
is separate and inspection remains read-only.

Finalization serializes cooperating writers, checks canonical identity and snapshots,
and atomically replaces each owned file. It is not a multi-file transaction:
`finalized-partial` (exit 2) means lifecycle persisted with a named pending/refused tail;
inspect/reconcile that effect rather than undoing completion or repeating successful actions.
For an already-Done task, these refusals retain the prior accepted lifecycle; they
never mean that earlier completion was rolled back. Output distinguishes
`Lifecycle preexisting`, `Lifecycle written this invocation`, completed tails and
the pending/refused tail. Original checklist attribution/judgment and current-lifecycle
close identity survive tail-only recovery, including recovery by a different caller.

After inspecting current target/ownership/Stop/Pause and resolving the named refusal,
use the existing authorized operation for the exact task:

```bash
pivan-harness task-finalize /absolute/workspace/epics/E000N-epic/TNNNN-task --close-authorized
```

This reconciles missing Kanban/summary/lock/native tails; it does not rerun task work,
merge, Start or fabricate an absent/foreign native channel. Completed native publications
remain immutable idempotent no-ops with current binding checks. A stale/foreign channel
still refuses its own tail after lifecycle persistence. No live historical reconciliation
follows; apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).

First-close pre-write target/representation/foreign-lock failures persist no new
lifecycle. The [finalizer command contract](pivan-harness-cli.md#attributed-task-completion)
owns current Git admission, dry-run effects and recovery options; retired attachment
content is not a close-cleanliness requirement. [Warning-first scratch hygiene](task-scratch.md#warning-first-pre-close-hygiene)
owns the independent placement check and exact recovery bindings. [Encoded record
budgets](task-successors.md#encoded-record-budgets) own acknowledgment limits;
overflow, conflicting immutable publication and foreign/paused/stopped bindings
still refuse the tail, retaining a persisted lifecycle as `finalized-partial`.
Successor acknowledgment still needs its native channel and existing approved edge;
launch waits for real native settlement and independent authorization. Resource retention
separately checks lifecycle/age, exact target and applicable ownership. Scheduled
scratch/worktree disposal ignores activity and dirty contents; manual/legacy
protections remain independent. Done grants no deletion.

| Participants                                     | Supported behavior                                              |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Matching S1 source app + runtime + owned prompts | Attributed completion; independent observations/action controls |
| Old app/runtime or mixed completion consumers    | May recertify or overwrite outcomes; unsupported for S1 claims  |

No task/report migration or historical rewrite is performed. Ordinary new tasks
publish no report or selector. Matching current app/runtime participants use the
existing operation-specific identity, publication, Start and app-operation protocols,
not report adequacy. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery);
roll back app/runtime/guidance together only after reviewing already-authored
completion state. Prefer forward-fix if old readers would reinterpret
it; never manufacture passing certificates or delete adverse evidence for rollback.

<a id="retired-terminal-evidence-reports-t1743"></a>

## Retired terminal evidence reports

The optional `pivan-harness terminal-evidence` report protocol (record, validate,
activate, adopt, assess) and its internal modules are removed. Existing
`terminal-evidence.json` / `terminal-readiness.json` files remain readable as plain
history; nothing reads or acts on them and completion does not depend on them. Record validation, smoke and delivery
evidence in the task trace and PR instead. The command refuses without effects.
