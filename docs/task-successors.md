# Authorized task successors

Automatic continuation is **off by default**. A dependency line is never launch permission. This is a single explicitly authorized edge, not a DAG scheduler or a task-creation channel.

## Operator setup

1. Use compatible app and packaged harness versions declaring `task-successor-protocol.json` with `taskSuccessor: 1`. A source merge alone does not upgrade the installed application. Coordinate installation separately; never restart active workers to acquire this feature.
2. In the predecessor's existing Kanban detail, enter the exact canonical successor task path and select **Authorize successor**. Both tasks must be in this workspace. The predecessor must be unstarted and unlocked. Cycles/self-links are refused. One edge replaces the previous edge with a new consent revision; no fan-out is inferred.
3. Before starting the predecessor, put this final actionable item in its task packet: `pivan-harness task-successor <absolute-successor-task-path>`. Keep all normal validation, PR, smoke and human gates. An already-running predecessor needs coordination, not an in-place consent upgrade. Never edit another worker's packet or restart a finished predecessor to manufacture completion.
4. Start the predecessor normally. Its worker registers the handoff before checking that final item and invoking the ordinary finalizer. `registered` does **not** mean started. At chain end, record that there is no successor; do not call the helper.

Kanban and Cockpit show **Automatic successor** only while a non-Done task has a successor ready now, or when retained authorization/configuration/outcomes need inspection. A task still blocked on its predecessor does not count as ready. Revoked configuration and retained history remain visible even on Done tasks. Loading and read failures remain explicit; **Refresh handoff** retries display reads. These checks use canonical artifact verification and existing dispatcher rules, never grant consent or reserve a launch. A compatible packaged harness supporting read-only `task.ready-inspect` is required; an older runtime produces a visible capability diagnostic, not a false absence.

**Revoke successor** disables pending continuation, including a claim not yet at its final launch check. Stop/Pause/error invalidation also prevents pending launch. Revocation does not terminate a successor that has already started; use that task's ordinary Stop control.

## Completion and startup contract

The native app provisions a separate private worker channel, never guided-creation credentials. Registration binds schema version, canonical workspace/tasks, directory identities, operator revision, immutable request ID, predecessor run/RPC ID and deterministic session path. Helpers must not print the channel or its context in task artifacts/prompts.

The canonical finalizer writes an immutable completion acknowledgment **after** dependent blocker removal/verification, dependent and predecessor progress sync, and predecessor lock removal. Dry-run or a failed tail publishes none. Native reconciliation additionally requires authoritative predecessor Pi settlement. Bare Done text, a removed lock, stdout, or a forged task-ready receipt is insufficient.

The app reconciles the bounded native ledger independently of any creator or worker view. It revalidates current consent, completion/run/release, successor readiness and normal dispatcher eligibility under the shared manual/automatic startup claim. The dispatcher preserves fresh successor HITL gates, app-default model/thinking and background navigation. It records a distinct deterministic run/session before attempting RPC startup. No HTTP or smoke-bridge production launch API is involved.

## Outcomes and recovery

The bounded `.pivan/task-successors/ledger.json` owns authorization and outcomes; per-run directories contain immutable context/request/completion records. It is local operational evidence, not a distributed queue. Do not copy it between workspaces, edit it to grant authority, or delete it to retry. Directory replacement invalidates old task bindings. Kernel locking serializes ledger mutations across app instances; manual and automatic starts share `.pivan/kanban-start-claims`.

- **awaiting-registration / registered:** no launch is claimed. Finish normal work; inspect missing completion/settlement if the predecessor exited.
- **eligible:** verified completion and release permit a fresh readiness evaluation.
- **claimed:** an attempt is durably reserved. A crash here is uncertain, not permission to replay.
- **launching:** native code durably committed the RPC/session identity before spawning, under the same lock as consent revocation. This is an attempt, not confirmed startup; never replay it automatically.
- **started:** the dispatcher confirmed its normal startup. Review the successor's own Kanban/session evidence.
- **rejected / skipped / uncertain:** preserve evidence and inspect the exact task/session/claim. Use normal Resume for a preserved session. Never blindly retry Start or repeat the predecessor. Normal Resume does not acquire new successor authority.

A successor failure never rolls back the predecessor's completed delivery. A crash before settlement acknowledgment leaves registration retained for manual recovery. After restart, a provably released, unattempted eligible request may reconcile; claimed/attempted requests do not replay. Capacity is 128 edges / 256 retained runs; exhaustion fails closed and requires reviewed evidence retention/cleanup, not silent pruning. No automatic expiry or catch-up start of terminal predecessors is implemented.

## Evidence and compatibility

`task-successor` is a worker registration command, **not** an approval command. Missing/incompatible capability rejects with coordinated app/runtime upgrade or manual-recovery guidance. Workspaces without configured edges and guided `task-ready` receipts keep their prior behavior. No new Kanban schema keys are introduced.

Regression fixtures share `tools/pivan-harness/tests/fixtures/task-successor-v1.json`. The isolated `task_successor_rpc_driver.py --prepare <new-task-scratch-root>` prepares a disposable local-remote workspace and substitutes only Pi/provider execution. The real source helper, finalizer, native ledger and ordinary dispatcher still run. Inspect screenshots and retained helper/worker/ledger evidence; never use a live task chain as a scheduler test.
