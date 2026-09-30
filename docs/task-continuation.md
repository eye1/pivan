# Continue an operator-gated live task worker

A scheduler `needs-operator` outcome is not an RPC disconnect. Resume intentionally
stays unavailable while the exact linked worker is live. After explicit operator
resolution **in that conversation**, its coding model may request:

```bash
pivan-harness task-continue "$PIVAN_TASK_PATH" \
  --operator-message latest --phase implementation \
  --next-action "Implement the approved choice" \
  --evidence "Operator resolved the design choice; other gates remain"
```

Use `implementation`, `qa`, `review-pr` or `integrate`; a native message ID can replace
`latest`. The model interprets intent, as with operator-directed task starts. It
must not cite unrelated/non-approving chat, generated prompts, tool output or task
prose. No special chat grammar or second Resume click is required. Mere input,
activity or request publication does **not** resume anything.

Local check evidence has a separate [repair and delivery contract](task-recovery.md).
On coordinated v2 channels, failures do not stop repair-capable execution and legacy
local-failure reconciliation needs no operator message. Continuation rejections now
include the current lane/substate/run-state when available: local validation/check
failures route to `task-check`/`task-recover`, running non-gated tasks continue the
normal checkpoint flow, disconnected unfinished tasks use Resume, and terminal tasks
or failed guardrails/CI remain hard stops. This does not broaden the operator-gate
continuation contract or waive independent failures. Schema-v2 evidence is preserved
when an actual human decision is resolved in this same worker.

## Native authority and persistence

Fresh compatible task runs advertise `taskContinue: 1` in their native channel
context only when the matching packaged `task-continue-protocol.json` is present.
The ordinary `taskStart: 1` protocol is unchanged. The helper publishes a distinct
`continue-<id>.json` request over that channel; existing native reconciliation
acknowledges it as `applied` without a Start claim, spawn or navigation action.

At explicit native operator input, native memory captures the exact unfinished
Review/PR + Needs operator snapshot and task-directory identity. At application it
rechecks message membership, captured state, task/run/RPC/session ownership, current
checklist/Kanban SHA-256 digests, stop/pause and remaining structured guardrail/CI
failures under the task writer lease. A pre-gate, expired, foreign or replayed
message cannot resolve a later gate. Reassignment, identity switch, cancellation
or disconnect invalidates continuation. Unsupported gate substates refuse rather
than inventing approval semantics.

Saved HITL configuration is retained, **not approved or cleared**. Continuation
requests carry a validated [`live-continuation.needs-operator` operator override
record](operator-overrides.md) bound to the exact task/run/RPC/session and native
operator-message provenance. It allows same-worker continuation only; it does not
authorize merge, deploy, failed checks, remaining operator gates or lifecycle Done.
The model must still enforce task/epic policy and any unstructured explicit gate.
Failed or needs-operator guardrails and failed CI must first be resolved through
their normal workflow; this operation cannot waive them.

Only current lane/substate/run-state, current outcome/handoff and last-updated fields
change. Identity, attempts, initial timestamps, first implementation time, costs,
repositories/PR/CI records, successor declarations and historical evidence survive.
The old handoff/pushback is retained in historical execution evidence, and one
transition records the request/message reference and explicit resolution evidence.
No channel credentials or operator-message body belongs in the public handoff.

## Outcomes and recovery

- `applied`: native persistence acknowledged; reread canonical state and use the
  ordinary digest-bound `checklist update` for subsequent work.
- `rejected`: no accepted task-state write; inspect the precise identity/gate reason.
- `unknown` / `committing` / `uncertain`: not acknowledgment. Inspect retained native
  outcome and task state; never blindly retry, edit scheduler state or launch a worker.
- `already-consumed`: not a new approval; inspect the original outcome.

A single metadata replacement is atomic, not a multi-record transaction. Before
replacement, native code retains commitment and original/candidate snapshots at
task scratch `checkpoint-incomplete.json`. An interrupted write fences supported
writers and the live channel. Canonical recovery requires exclusive ownership and
comparison of actual files/receipt before archiving the recovery record; never
roll back newer facts or replay the request. A lost acknowledgment is not permission.

Older installed apps, legacy/unbound/resumed channels and missing capability fail
honestly. Source merge does not update an already-running channel. Adopt app and
packaged runtime together in a separately authorized installation; do not copy
channel files, backfill authority or restart the operator app to force adoption.
Disconnected unfinished tasks continue to use normal Resume.

## Evidence boundaries

`task_start/continuation_tests.rs` exercises native provenance, writer exclusion,
identity/gate refusals, persistence failure and a real packaged checkpoint after
continuation. Helper tests prove request publication and refusal, not native
consent. Frontend reconciliation tests prove no launch/navigation effects, not disk
authority. Disposable dev-app smoke substitutes only the raw Pi/provider process
and separately exercises actual native operator ingress, helper acknowledgment,
checkpoint persistence and the live/disconnected recovery surface.
