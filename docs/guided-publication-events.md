# Guided Create Publication, Handoff and Successor Events

**Purpose:** contracts for task assignment and activation, guided Create publication receipts and their consumers: naming, provenance, pending recovery, verified implementation handoff, successor continuation and the smoke fixtures for them. Start with [Unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths) in the event entry guide; Pi RPC events are in [Pi RPC events](integration-event-sources.md#pi-rpc-cockpit-events) and watcher/native sync in [Watcher and native Git sync](watcher-native-sync.md).

## Task assignment and activation

Cockpit task assignment is a per-Pi-RPC-cockpit-session fact stored in `sessionsSlice` and rendered from the selected live session. Explicit Kanban launch context remains a startup fallback, but once `sessionsSlice` has a current task assignment it is the rendered cockpit task for that session. Assignment events never open, hide, retarget, or activate UI surfaces.

Decision matrix:

| Evidence source                                                                  | Assign/switch behavior                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kanban Start/Resume explicit context                                             | Assigns the originating cockpit session before the first prompt and loads the task artifacts.                                                                                                                                         |
| Explicit same-session task activation/switch evidence                            | May replace that same session's previous assignment and clears/reloads task artifacts for the new task.                                                                                                                               |
| Watcher-only `.lock` write                                                       | Assigns only when exactly one registered Pi RPC cockpit session can own the event and there is no conflicting explicit Kanban context; otherwise no-ops rather than guessing.                                                         |
| Guided Create native publication receipt (legacy evidence only when unsupported) | Assigns only the originating guided Create Pi session to the created task, then refreshes artifacts as the stub is finalized.                                                                                                         |
| Resume persisted activity/session metadata                                       | Assigns only a single confident candidate from the resumed session's own initial prompt, validated guided-create evidence, session metadata, or unambiguous activity; conflicting or missing candidates leave the session unassigned. |
| Pi RPC/file-watcher artifact writes                                              | Refresh loaded artifacts only for sessions already assigned to the touched artifact paths; stale async reads are rejected if the session switched tasks.                                                                              |

Cockpit's framework-independent activation/read operations are documented in
[Cockpit projections](cockpit-projections.md). The app adapter revalidates originating
session registration and RPC mapping after the awaited workspace refresh, before
assignment/follow-up effects. This prevents late activation from recreating a removed
session or assigning another mapping; it does not cancel native work or change admission.

Watcher-only task activation flow:

```text
.lock file changes
  → file-watcher listener sees file-changed
  → derive epics/<epic>/<task> from the .lock path
  → continue only if a single registered Pi RPC cockpit session can own the watcher event
  → reject conflicting explicit Kanban context or guided Create ambiguity
  → refresh workspace summary
  → sessionsSlice.taskRemembered(sessionId, taskPath)
  → harnessSlice.taskActivated(sessionId)
  → load cockpit checklist/trace/friction/plan/tech-spec content with stale-read rejection
```

A `.lock` write outside a registered Pi RPC cockpit session, or one that is ambiguous across sessions, does not activate cockpit state.

For guided Create source owners (intake dialog, prompt templates, questionnaire rendering, and deterministic stub association), see [`agent-codebase-guide.md#guided-create-and-questionnaire-source-routing`](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing).

## Background guided creator requests

[Creator delegation](task-create-session.md) owns the request contract: a separate bounded request into the normal guided launcher, never task publication or worker Start. Native live-channel registration/invalidation owns caller/workspace provenance and durable at-most-once attempts. The frontend writes background session facts and actionable failure warnings (no success notification) and changes no tab, live session or cockpit selection until the user selects the creator in Sidebar AI Sessions. Publication receipts below associate only the creator, never its caller. After a Pi-confirmed identity change, native renews only a fresh delegation-only creator capability, linked from the revoked origin. Pending reconciliation reads every origin of a live session, isolated per origin; exact
requests settle and route in the origin that holds them, and nothing is copied or
replayed ([recovery](task-create-session.md#after-fork-new-clone-switch-or-resume)).

## Explicit guided task publication receipts

Publication changes read this wire/delivery core and [assignment and provenance](#publication-assignment-naming-and-provenance).
Add [pending recovery](#recoverable-pending-publication) for preparation/reconciliation,
[verified handoff](#opt-in-verified-implementation-handoff) for readiness/Start/consent,
and [successors](#explicit-successor-continuation) for continuation. Shared receipt
or origin changes affect these consumers too: read all affected contracts, not only
the wire schema. Choose [publishing](#executable-isolated-app-smoke),
[handoff](#verified-handoff-fixture) or [nonpublishing dispatch](#nonpublishing-guided-prompt-dispatch-smoke)
fixtures according to behavior under test; fixture reads do not grant execution.

New guided Create RPC launches provision a private native-owned receipt directory and an explicit Pi session path in the normal workspace session directory. `PIVAN_TASK_CREATED_CHANNEL` is inherited by the helper independently of mutable Bash task context. The canonical stub helper writes a receipt only after verified publication (a successful push or fresh remote proof recovering a failed push), with or without `--json`; [publication recovery](cli/task.md#task-publication-recovery) retains the original commit identity. Notification errors remain post-publication warnings and never trigger reservation, rollback, or publication retry.

Wire v1 is shared in `tools/pivan-harness/tests/fixtures/task-created-v1.json`: schema/type, stable publication-commit event ID, native origin capability, canonical workspace root, relative task path and ID, commit, per-origin publication sequence, and publication timestamp. [Managed Git mutation locking](git-workflows.md#managed-git-mutation-locking) orders concurrent helper invocations; atomic receipt replacement prevents partial reads. Native registration binds the capability to the exact workspace and originating Pi session path. [Creator coordination](git-workflows.md#creator-coordination) separates exclusive origin ownership, optional naming, notification and ready production. Switching/forking the underlying Pi session invalidates the old creation channel.

The frontend reconciles through typed `pi_rpc_task_created_snapshot` after attaching a private native notification listener, then on `pi-rpc:publication-available` hints. One drain runs at a time with one coalesced dirty hint; there is no periodic receipt/readiness poll. macOS observes only the exact private directory vnode; other platforms use nonrecursive notifications. The source watches final atomic renames and pending/ready/result progression, never treating a hint as publication or Start authority. Native validation rejects malformed/oversized receipts, foreign origins/workspaces, invalid task paths, symlink escapes, expired receipts and unavailable publication objects. It does not parse commands, stdout, transcripts, or HTTP events. Receipt reads and Git object validation run off the UI thread, without holding the global RPC session lock.

Delivery is at least once, not an exactly-once crash transaction. Native retention is 24 hours after channel activity, at most 64 receipts per origin and 16 KiB per receipt; provisioning rejects capacity beyond 256 channel directories and removes expired inactive channels, never Pi history. Preselected Resume starts directly in the normal originating Pi session file, rebinding its retained channel before any helper can run. Redux accepts the latest sequence/event as a session fact retained across artifact clearing; the explicit `pi_rpc_task_created_acknowledge` tail atomically persists acknowledgment and prunes older consumed receipts while retaining the latest. A failed acknowledgment is retried without repeating assignment/cost/name effects. Frontend-reset baselines use inspection-only snapshots: no pending Git reconciliation, acknowledgment or ready claim. Reopening restores task/artifact facts without repeating acknowledged planning-cost effects; ordinary duplicate delivery reruns neither cost nor assignment. Later explicit task switching wins over stale creation. Known outstanding work (read/validation failure, pending publication or delayed visibility) has at most 30 drains per recovery episode, one second apart unless a dirty hint requests the coalesced follow-up. Unavailable channels, rejected receipts and exhausted recovery surface correlated notifications. New authoritative record changes, settled idle or explicit reconnect/reattachment re-arm delivery; ordinary Pi/stat events do not. A quiet session does no periodic receipt IO. Silent notification loss without outstanding work recovers on the next idle or supported attachment, not an instantaneous fallback. Directory replacement fails closed. Notification errors/overflow request a bounded rescan; no permanent polling fallback is introduced. No replay selects a task, changes a tab/live session, or opens Cockpit.

Legacy command inference is restricted to native-confirmed unsupported/historical sessions; unknown capability and rejected current receipts fail closed. The installer ships `runtime/task-created-protocol.json` with the helper. Native checks that receipt capability before provisioning a fresh channel. Separately, `task-identity-protocol.json` must declare the four-digit contract before any new Pi writer starts: app and packaged harness must be upgraded together. Retained origins remain event-authoritative within a compatible identity runtime, not a permission to run an old three-digit writer. Plain CLI publication without an app channel remains unchanged. Successful assignment shares shell-context, planning-cost and artifact-loading effects with historical assignment; existing watcher/Pi writes refresh finalized artifacts with stale-read protection.

## Publication assignment, naming and provenance

Read with the [receipt wire/delivery core](#explicit-guided-task-publication-receipts)
when changing assignment, identity, planning cost or automatic naming.

Temporary [creator names](task-create-session.md#temporary-creator-name) use one
separate 512-byte `creator-name.json` slot on the same origin. Native advertises
`creatorName:1` only with a matching producer capability and a naming lease held
by a new creator; it drops the lease on identity change or close and doesn't
restore it on Resume. The 24-hour lease, exact directory and origin, schema and
slug are checked before projecting the latest slot through the same availability
hint and snapshot. The slot carries no publication or Start evidence. A valid
slug can rename only a still-app-owned session, before assignment; a receipt
or operator rename takes precedence.

The task-owned one-time workspace conversion records [historical task identity associations](task-id-migration.md) in `.pivan/task-id-associations.json`. Native validates its exact epic/numeric/slug associations before exposing them as workspace evidence. Original receipt publication paths stay paired with their Git commits; only projected GUI facts change. Resumed-session inference can consult these historical associations without accepting old explicit selectors. File-watcher routing refreshes workspace facts when this sidecar changes.

Accepted explicit assignment also updates a provably app-owned guided Create name to `Create task · <ticket> · <slug>` for future accepted publications; existing saved names are not migrated. Startup establishes authority only after Pi confirms the initial name and session file; prefix resemblance alone grants no authority. Naming checks the accepted event, workspace, task and session identity across awaits, persists through correlated Pi RPC, then projects the confirmed registered label even for background sessions. Operator `/name` revokes automatic authority immediately and is serialized after any already-issued automatic write; underlying session changes invalidate pending naming. Duplicate receipts do not retry names or notifications. Naming failure leaves assignment/artifacts and acknowledgment intact and emits a bounded warning. Reopened/unknown ownership is preserved rather than backfilled; the already saved name survives Resume.

Planner provenance is captured before the original helper publication attempt, not by this asynchronous receipt consumer. Native provisioning publishes a narrow exact-context `planner-history.json` observation marker while owning the origin lock, and session identity invalidation removes it before transport changes. Missing, invalid or inactive binding stays Unknown without preventing ordinary creation. Receipts, acknowledgments, assignment/cost/naming and pending/Start authority are unchanged; delayed delivery never samples a later current model. The [schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance) owns the value and reading rules.

## Recoverable pending publication

The helper's opt-in [typed pending contract](cli/task.md#opt-in-recoverable-pending-publication)
is separate from publication-v1 receipts. Immutable exact requests in the live
creation origin bind original commit/task/directory identity; they permit safe
preparation only. Native `pendingPublication: 1` capability and
`pending-capability.json` explicitly negotiate the new path. No old receipt or
sequence is reused for pending success.

The single-flight native snapshot reconciliation (initial attachment, notification or finite outstanding-work recovery) admits at most one
bounded effect per exact request through the existing workspace Git owner/mutex,
selected-root, generation, resource and dev controls. It does not run broad
cleanup or a second queue/retry scheduler. An unavailable native owner leaves refusal with the creator;
submission/unknown is not acknowledgment. A fsynced exact claim precedes one pinned
push and is never cleared to retry an unknown effect. Reopened origins reconcile
that same claim; ordinary provider failure stays visible with retained ownership.
The app operation is `task.publication-reconcile`, not an arbitrary Git executor.

Snapshots expose typed `pendingPublications` as diagnostic facts. Frontend
consumption may warn about pending/uncertain delivery, but never assigns a task,
records planning cost, renames a session, selects UI or starts implementation from
pending evidence. Genuine fresh publication still emits and follows the unchanged
same-origin receipt/acknowledgment and separately consent-gated Start path. Creation
also retains original precommit attempt provenance before directory exposure. The
creator's exact attempt reconciliation observes initial artifact/directory/Git proof,
then emits only the existing known-commit pending request or verified receipt. Native
readers never infer publication from attempt files, matching paths or generic sync
commits. Helper/native managed mutation shares a Git-local flock; the dev gate still applies and unmanaged interference still refuses safely. Creator
reconciliation after safe preparation can observe later ordinary sync publication;
no request is resubmitted or task ID reallocated to recover it. Source fixtures do
not establish historical root cause or installed adoption.

## Opt-in verified implementation handoff

Guided Create offers **Autostart implementation**, unchecked by default and remembered immediately as one app-wide local preference across workspaces and restarts. Only a stored literal Boolean `true` restores the checked choice; restoring the preference never launches work. Create task also exposes independent **Planning session overrides** and **Implementation autostart overrides**. The implementation controls are disabled until autostart is checked; fresh dialogs begin unset. An opted-in launch saves its consent and strictly validated implementation selection before the creator prompt. Reopening the exact same session, including after an app restart, restores that record only for its original workspace, origin and directory identity within channel retention. Planning choices, later checkbox edits and creator-writable files cannot supply or alter consent. Fork, clone, new and switch revoke it; missing, invalid or expired records grant nothing.

Whenever a live creator settles idle, the app runs the existing receipt and readiness drain, even if another ticket has an open questionnaire. An idle during a drain coalesces into one follow-up. For each eligible same-origin publication without a retained request or outcome, the app verifies the target and chain, runs canonical progress sync and writes the ready request exclusively. A ticket without an explicit `finalized` marker, an explicitly dependent ticket or an otherwise ineligible target is skipped without a new warning. If autostart was on but consent is unavailable, an eligible publication with neither a ready request nor an outcome gets one warning to use **Start** in Kanban. The capability file may indicate opt-in for this diagnostic only. This check creates no launch request. A sync failure or busy producer leaves the ticket intact, warns without looping and can be checked again on a later idle.

Finish all creator writes, checks and the creation sweep before setting `finalized`; never write that ticket again. [Finalize a chain's initial member last](task-successors.md#guided-creation-recipe). Optional early `pivan-harness task-start <absolute-task-path>` uses the same [ready producer and progress sync](cli/task.md#summary-synchronization-and-guided-handoff), not another publication. Packet lint is not Start admission. A bounded CLI wait reports the real native outcome or unknown, even when idle produced the request first. A retained request never syncs again or causes a second worker.

Protocol `taskReady: 1` extends the packaged capability descriptor without changing publication v1. Opted-in channels retain up to 64 publication receipts rather than pruning older assignment facts. Separate immutable `ready-<publication>.json` and native `outcome-<publication>.json` records track every ticket independently. Native revalidates publication/path/readiness, durably claims once, and rechecks the target digest under the shared startup exclusion before launch. Digests bind canonical directory path/device/inode, not checklist/plan/trace/spec editorial bytes or planning-cost Kanban projection. Optional files are not consumed; the dispatcher refreshes current Kanban eligibility under its startup claim. Old content-digest requests remain preserved but incompatible, without conversion or replay. Latest Cockpit assignment/cost/naming semantics remain unchanged.

Manual and automatic Start share exclusive `.pivan/kanban-start-claims/<epic>--<task>` startup claims. The normal dispatcher explicitly receives saved QA/review/deploy gates and suppresses all navigation. It uses only that live origin's implementation model/thinking selection returned by successful native claim and fresh verification under startup exclusion, never planning overrides. Each independently handed-off ticket uses the same captured selection. Unset choices sample the Implementation pair in App Settings at worker launch; model and then actual-model-supported thinking are applied before the prompt with existing warning/fallback behavior. Operator-directed starts may carry independent explicit choices bound to the live native request; rejected or unconfirmed choices stop before task input, while omitted choices use defaults. Downstream successor starts remain default-only. Unique run IDs and a deterministic session path recorded before startup support recovery. Claims release after confirmed startup or a failure before RPC startup; after an uncertain RPC attempt or crash they remain fail-closed. Inspect recorded Kanban/session evidence and use normal Resume for a preserved session. If no session exists, an operator must establish that no worker started before clearing an orphan claim and manually starting; no background retry or ticket republication is performed. The ready ledger never relaunches a consumed request.

Producer refusals from `task-start` carry fixed, secret-safe `reason`, `stage` and `recovery` fields ([refusal fields](cli/task.md#summary-synchronization-and-guided-handoff)); incidental errors use an unclassified fallback, never raw exception text or private channel contents. Early origin/capability/publication refusals perform no progress sync or request write; unsafe new targets are verified before creator writes. A retained request still reads its outcome without a second sync or verification.

Native results and correlated notifications distinguish started, rejected/skipped and uncertain. A failed worker start still warns. After the dispatcher confirms startup, a failure to write `finish started` (for example, because the creator closed) does not warn, mark the start uncertain or retry it. The claim stays consumed and the drain moves to the next ticket. An explicit non-started status returned by `finish` still warns. Missing capability is a coordinated app/runtime upgrade or manual recovery condition, not permission to use HTTP, the smoke bridge or prose parsing. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).

## Verified handoff fixture

Use with the complete [verified handoff contract](#opt-in-verified-implementation-handoff)
and [receipt core](#explicit-guided-task-publication-receipts).

Prepare a new disposable root using `tools/pivan-harness/tests/fixtures/task_ready_rpc_driver.py --prepare <new-scratch-root>` and the [disposable launcher](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures) with `--source-harness --rpc-fixture task-ready`. Confirm the [Git preflight](dev-bridge/disposable-launcher.md#receipt-readiness-and-stop) passed in the ready receipt before opening a creator. Only Pi transport/provider execution is substituted. With autostart on, start one Create session with rough idea `idle-only`, then another with `with-task-start`. The first finalizes and settles without invoking Start; the second invokes the public early handoff and replays its retained outcome before settling. Match `creator-tickets.jsonl` to `implementation.jsonl` and Kanban: one worker per ticket, no duplicate warning, and no CLI result for `idle-only`. Use `multi` for independent tickets or `incomplete` to exercise a `creating` ticket. All logs stay in the disposable root. This is source-fixture evidence, not provider or installed-app evidence.

For restart coverage, use `idle-only hold-before-idle` for two opted-in creators. Wait for both `reattach-checkpoints.jsonl` rows and confirm neither ticket has a worker. Stop the owned instance. For one fixture origin only, remove its consent record from the sibling `task-created-receipts-consent` store in the fixture HOME, leaving the receipt and capability in place. Relaunch the same instance and reattach each exact checkpoint session; if it does not automatically settle, send `settle-only` through its composer. Check the original session paths in `reattached-turns.jsonl`, exactly one implementation for the intact origin with its launch choices, and one Kanban Start warning and no worker for the other. Another idle must not produce either effect again.

## Explicit successor continuation

[Task chains and shared starts](task-successors.md) separate optional Kanban declarations from native snapshot-bound approval. Manual Start offers whole-chain or task-only; an already-authorized planner start approves its unchanged snapshot. Fresh task runs receive a completion channel even without an edge; successful finalizer-tail acknowledgment plus authoritative Pi settlement registers continuation automatically. App-level reconciliation reuses normal background Start and its exclusive claim.

[Authorized coding requests](task-successors.md#operator-directed-coding-requests) bind to the same live conversation; native code owns provenance, directory/snapshot checks, immutable request claims and final RPC commitment. Publication assignment/cost tracking remains independent. Revoked/stopped/failed/uncertain requests fail closed; no background event changes navigation, and [runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

## Executable isolated app smoke

`tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py` replaces only Pi transport/model execution, not the producer, native consumer, workspace scan, Redux assignment, artifact watcher or Resume UI. It publishes through the actual source helper to a disposable local bare Git remote and emits **no Bash/tool metadata or publication output**. It never writes a receipt itself.

From the source worktree, use the [disposable launcher](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures) with a new fixture root under task scratch:

```bash
ROOT=/absolute/workspace/scratch.noindex/E0005/T0123/disposable/receipt-smoke
python3 tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --prepare "$ROOT"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$ROOT" --workspace "$ROOT/scenario/ws" --instance receiptsmoke \
  --port 15866 --hmr-port 16866 --bridge-port 18866 \
  --source-harness --rpc-fixture task-created --timeout 300
```

The driver requires the marked disposable workspace and the launcher does not inherit a provider override. Confirm the [Git preflight](dev-bridge/disposable-launcher.md#receipt-readiness-and-stop) passed in the ready receipt. In the verified instance, open two independent guided Create sessions with autostart off and a sample rough idea. Check that the cockpit assigns `T0001` and `T0002`. Send `finalize` to each fixture session and check its Plan. Close and Resume the first session; check that it restores the same assignment and Plan. Verify the two native receipt origins and acknowledgments, a null scheduler/owner and no terminal evidence in the task files or publication commits:

```bash
PIVAN_TASK_CREATED_SMOKE_HOME="$ROOT/receiptsmoke/home" \
  python3 tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --verify "$ROOT"
```

Capture and inspect any visual evidence using the [capture contract](dev-bridge/screenshots.md#smoke-evidence-contract), then stop with `scripts/launch_dev_smoke.sh stop --run-dir "$ROOT/receiptsmoke"`. This is deterministic integration evidence, not an LLM/provider or historical incident reproduction.

## Nonpublishing guided prompt dispatch smoke

For prompt-layout/attachment dispatch checks that must **not** publish a ticket,
select the separate `guided-prompt-capture` fixture. Unlike `task-created`,
`task-ready` and `task-create-session`, it records the entire observed RPC prompt
request and immediately emits normal settlement events without interpreting the
message, invoking a helper or using a provider. Its private startup record for each
process contains the native append-system-prompt arguments, synthetic session path,
and the byte count and hash (not the text) of any shared task guidance. `complete`,
`finalize`, `replay`, questionnaire answers and helper-looking strings are inert
data. This proves compiled Create-dialog dispatch and startup arguments, not Pi's
interpretation, creator behavior, image decoding, publication, implementation
completion or autostart authority.

From a prepared source checkout, use a **new** absolute synthetic scratch child:

```bash
ROOT=/absolute/workspace/scratch.noindex/E0001/T0202/capture-smoke
python3 tools/pivan-harness/tests/fixtures/guided_prompt_capture_rpc_driver.py --prepare "$ROOT"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$ROOT" --workspace "$ROOT/scenario/ws" --instance captureapp \
  --port 15902 --hmr-port 16902 --bridge-port 18902 \
  --source-harness --rpc-fixture guided-prompt-capture --timeout 900
python3 scripts/smoke_guided_prompt_capture.py "$ROOT" --instance captureapp
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir "$ROOT/captureapp"
```

Preparation initializes only an empty local Git scaffold/bare origin and one
synthetic literal template. The repeatable scenario uses the actual Create dialog
for General opt-out, literal template plus operator additions, synthetic PNG plus
autostart opt-in, an inert follow-up, and a later ordinary-composer image send.
A [fresh disposable start](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures)
resets WebView preferences; relaunch keeps them. Fixture setup still seeds autostart
Off through the bridge before asserting the opt-in gesture. Native-generated guided and ordinary
source manifests are checked literally for canonical/no-symlink components, intact
inline bytes and independent source ownership. It checks exact payloads and unchanged
workspace/remote Git, no tasks, receipts, Start/delegation requests or worker
sessions. Native provisioning of an empty receipt channel and its
`ready-capability.json` descriptor is allowed, not a ready/Start request. The
scenario checks plain idle and selected Resume without a prompt, crosses the existing
second-precision guided-ID boundary between launches, retains three guided idle actors
until supervisor shutdown, and does not certify the
separate per-session Close UI. The fixture defers initial settlement until the existing post-subscription
`get_state` refresh, so real subscribers are attached without a fixed startup sleep.
Later prompts settle immediately; finite-stream CLI fixtures settle at EOF.
Always run owned `stop`, including after a failed scenario; never retry session-creating
commands blindly. Inspect retained `prompt-smoke.jsonl`, launcher logs and captures
on failure. Captured RPC/DOM/memory plus Git/channel evidence is stronger than a
screenshot for this nonvisual transport contract; it is not visual UI certification.

Private records are mode-0600 files under `<run>/captures/<captureSessionId>/request-NNNN.json`, atomically visible without overwrite, holding the complete request (including supplied image data) with schema-v1 fields defined by `guided_prompt_capture_rpc_driver.py`, whose constants own the size, prompt and session-count limits. A capture-session ID distinguishes process restarts. Captures are synthetic, local-only and never committed or uploaded. Overflow, malformed or nonserializable data and write errors are rejected, never truncated: the fixture answers with an unsuccessful response, settles and exits nonzero, never falling back to publication or a provider. A successful settlement means capture only; read the actual artifact and the independent no-effect assertions before claiming a successful smoke. The publishing smoke above remains independently required when its behavior is affected.
