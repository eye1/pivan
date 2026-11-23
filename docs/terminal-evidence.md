# Attributed completion and retired terminal evidence reports

## Attributed completion (T1229)

Completion belongs to the operator or authorized session, not this reporting protocol.
`task-finalize --capabilities` reports the supported operation;
`task-finalize <task> --close-authorized [--judgment <explanation>]` records attribution
without interpreting evidence, checkbox completeness, PR state or rationale wording.
Absent, expired or malformed optional reports/selectors do not veto completion.
Original failed/open/unknown observations, unchecked work, pending next actions and
actual worker outcomes survive. The session must explain accepted unfinished delivery;
Done is neither a passing-test certificate nor a merged-PR claim.

This describes **runtime capability**, not permission for an agent to self-accept
unfinished delivery. [Agent completion policy](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#delivery-before-agent-completion)
requires current confirmation that every agreed delivery PR merged and remaining
agreed work is complete, unless the operator explicitly accepts this particular
unfinished delivery. Record that genuine decision/source and obligations; autonomy,
Start, actor attribution, structural inspection and pending-only handoff do not
supply it. A session may end while its task stays unfinished. No PR-state admission,
rationale parser, report requirement or automatic post-merge closer is added.
Legitimate no-PR tasks gain no PR requirement; ordinary merge need not wait for
post-merge main CI, installation or release. Independent task-specific gates remain.

The internal terminal-state inspection (the `kanban-terminal-state` command was retired in T1743) is read-only structural inspection, not admission. Its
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
or installed adoption follows from source delivery.

First-close pre-write target/representation/foreign-lock failures persist no new lifecycle.
The same is true of current-task content durability refusals: uncommitted or
ignored/untracked recursive `content/`, or unknown/unsafe local Git inspection,
blocks canonical close before effects. Explicit [task-content commit](pivan-harness-cli.md#explicit-local-task-content-commits)
persists only that task's content locally; close never commits/pushes and unrelated
tickets' dirt or unpushed commits do not block clean content. This is a narrow
local durability rule, not report/evidence/worker/PR certification; lifecycle
authority and independent action controls retain their meaning.
New close attempts (including dry-run) also run [bounded warning-first scratch hygiene](task-scratch.md#warning-first-pre-close-hygiene) once before persistence. Only positive substantial generated misplacement without justified recovery refuses; warnings/unknowns never become a generic completion certificate or veto. Optional invocation-scoped recovery declarations bind exact current trees or executable-member groups and write nothing; group recovery does not exempt an enclosing evidence/root directory or another independent positive finding. Already-Done tails and explicit legacy closure resolution skip the diagnostic, preserving accepted lifecycle and clocks. No retention, hold-clearing or cleanup effect follows.
`--dry-run` has no lifecycle, enrollment or acknowledgment effects.
Acknowledgment metadata readers accept bounded task histories up to 1,048,576 encoded
bytes, without widening original context/binding budgets or changing lifecycle order.
Actual overflow, conflicting immutable publication and foreign/paused/stopped bindings
still refuse the tail; persisted lifecycle remains truthful `finalized-partial`.
[Record budgets](task-successors.md#encoded-record-budgets) require matching source
app/runtime adoption, not live acknowledgment replay or installed-byte patching.
Successor acknowledgment still needs its native channel and existing approved edge;
launch waits for real native settlement and independent authorization. Resource retention
separately checks lifecycle/age, exact target and applicable ownership. Scheduled
scratch/worktree disposal ignores activity and dirty contents; manual/legacy
protections remain independent. Done grants no deletion.

| Participants                                     | Supported behavior                                              |
| ------------------------------------------------ | --------------------------------------------------------------- |
| Matching S1 source app + runtime + owned prompts | Attributed completion; independent observations/action controls |
| Old app/runtime or mixed completion consumers    | May recertify or overwrite outcomes; unsupported for S1 claims  |

No task/report migration, installation, release or historical rewrite is performed.
Ordinary new tasks publish no report or selector. Matching current app/runtime
participants use the existing operation-specific identity, publication, Start and
app-operation protocols, not report adequacy. Source tests do not prove installed
adoption. Roll back app/runtime/guidance together only after reviewing
already-authored completion state. Prefer forward-fix if old readers would reinterpret
it; never manufacture passing certificates or delete adverse evidence for rollback.

## Retired terminal evidence reports (T1743)

The optional `pivan-harness terminal-evidence` report protocol (record, validate,
activate, adopt, assess) and its internal modules were removed in T1743: no skill or
prompt used it, completion never depended on it, and only two closed historical tasks
carry `terminal-evidence.json` / `terminal-readiness.json`. Those files remain readable
as plain history; nothing reads or acts on them. Record validation, smoke and delivery
evidence in the task trace and PR instead. The command now refuses without effects.
