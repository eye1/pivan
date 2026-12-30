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
  → load Cockpit task artifacts with stale-read rejection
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
[Autostart authority](#autostart-authority) for consent,
and [successors](#explicit-successor-continuation) for continuation. Shared receipt
or origin changes affect these consumers too: read all affected contracts, not only
the wire schema. Choose [publishing](#executable-isolated-app-smoke),
[Autostart](#guided-autostart-fixture) or [nonpublishing dispatch](#nonpublishing-guided-prompt-dispatch-smoke)
fixtures according to behavior under test; fixture reads do not grant execution.

New guided Create RPC launches provision a private native-owned receipt directory and an explicit Pi session path in the normal workspace session directory. `PIVAN_TASK_CREATED_CHANNEL` is inherited by the helper independently of mutable Bash task context. The canonical stub helper writes a receipt only after verified publication (a successful push or fresh remote proof recovering a failed push), with or without `--json`; [publication recovery](cli/task.md#task-publication-recovery) retains the original commit identity. Notification errors remain post-publication warnings and never trigger reservation, rollback, or publication retry.

Wire v1 is shared in `tools/pivan-harness/tests/fixtures/task-created-v1.json`: schema/type, stable publication-commit event ID, native origin capability, canonical workspace root, relative task path and ID, commit, per-origin publication sequence, and publication timestamp. [Managed Git mutation locking](git-workflows.md#managed-git-mutation-locking) orders concurrent helper invocations; atomic receipt replacement prevents partial reads. Native registration binds the capability to the exact workspace and originating Pi session path. [Creator coordination](git-workflows.md#creator-coordination) separates exclusive origin ownership, optional naming, notification and planner ownership. Switching/forking the underlying Pi session invalidates the old creation channel.

The frontend reconciles through typed `pi_rpc_task_created_snapshot` after attaching a private native notification listener, then on `pi-rpc:publication-available` hints. One drain runs at a time with one coalesced dirty hint; there is no periodic receipt/readiness poll. macOS observes only the exact private directory vnode; other platforms use nonrecursive notifications. The source watches final atomic renames and pending publication progression, never treating a hint as publication or Start authority. Native validation rejects malformed/oversized receipts, foreign origins/workspaces, invalid task paths, symlink escapes, expired receipts and unavailable publication objects. It does not parse commands, stdout, transcripts, or HTTP events. Receipt reads and Git object validation run off the UI thread, without holding the global RPC session lock.

Delivery is at least once, not an exactly-once crash transaction. Native retention is 24 hours after channel activity, at most 64 receipts per origin and 16 KiB per receipt; provisioning rejects capacity beyond 256 channel directories and removes expired inactive channels, never Pi history. Preselected Resume starts directly in the normal originating Pi session file, rebinding its retained channel before any helper can run. Redux accepts the latest sequence/event as a session fact retained across artifact clearing; the explicit `pi_rpc_task_created_acknowledge` tail atomically persists acknowledgment and prunes older consumed receipts while retaining the latest. A failed acknowledgment is retried without repeating assignment or naming. Frontend-reset baselines use inspection-only snapshots: no pending Git reconciliation, or acknowledgment. Reopening restores task/artifact facts; ordinary duplicate delivery does not repeat assignment. Later explicit task switching wins over stale creation. Known outstanding work (read/validation failure, pending publication or delayed visibility) has at most 30 drains per recovery episode, one second apart unless a dirty hint requests the coalesced follow-up. Unavailable channels, rejected receipts and exhausted recovery surface correlated notifications. New authoritative record changes, settled idle or explicit reconnect/reattachment re-arm delivery; ordinary Pi/stat events do not. A quiet session does no periodic receipt IO. Silent notification loss without outstanding work recovers on the next idle or supported attachment, not an instantaneous fallback. Directory replacement fails closed. Notification errors/overflow request a bounded rescan; no permanent polling fallback is introduced. No replay selects a task, changes a tab/live session, or opens Cockpit.

Legacy command inference is restricted to native-confirmed unsupported/historical sessions; unknown capability and rejected current receipts fail closed. The installer ships `runtime/task-created-protocol.json` with the helper. Native checks that receipt capability before provisioning a fresh channel. Separately, `task-identity-protocol.json` must declare the four-digit contract before any new Pi writer starts: app and packaged harness must be upgraded together. Retained origins remain event-authoritative within a compatible identity runtime, not a permission to run an old three-digit writer. Plain CLI publication without an app channel remains unchanged. Successful assignment shares shell-context and artifact-loading effects with historical assignment; existing watcher/Pi writes refresh finalized artifacts with stale-read protection.

## Publication assignment, naming and provenance

Read with the [receipt wire/delivery core](#explicit-guided-task-publication-receipts)
when changing assignment, identity, planner provenance or automatic naming.

Temporary [creator names](task-create-session.md#temporary-creator-name) use one
separate 512-byte `creator-name.json` slot on the same origin. Native advertises
`creatorName:1` only with a matching producer capability and a naming lease held
by a new creator; it drops the lease on identity change or close and doesn't
restore it on Resume. The 24-hour lease, exact directory and origin, schema and
slug are checked before projecting the latest slot through the same availability
hint and snapshot. The slot carries no publication or Start evidence. A valid
slug can rename only a still-app-owned session, before assignment; a receipt
or operator rename takes precedence.

Accepted explicit assignment also updates a provably app-owned guided Create name to `Create task · <ticket> · <slug>` for future accepted publications; existing saved names are not migrated. Startup establishes authority only after Pi confirms the initial name and session file; prefix resemblance alone grants no authority. Naming checks the accepted event, workspace, task and session identity across awaits, persists through correlated Pi RPC, then projects the confirmed registered label even for background sessions. Operator `/name` revokes automatic authority immediately and is serialized after any already-issued automatic write; underlying session changes invalidate pending naming. Duplicate receipts do not retry names or notifications. Naming failure leaves assignment/artifacts and acknowledgment intact and emits a bounded warning. Reopened/unknown ownership is preserved rather than backfilled; the already saved name survives Resume.

Planner provenance is captured before the original helper publication attempt, not by this asynchronous receipt consumer. Native provisioning publishes a narrow exact-context `planner-history.json` observation marker while owning the origin lock, and session identity invalidation removes it before transport changes. Missing, invalid or inactive binding stays Unknown without preventing ordinary creation. Receipts, acknowledgments, assignment, naming and pending/Start authority are unchanged; delayed delivery never samples a later current model. The [schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance) owns the value and reading rules.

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
renames a session, selects UI or starts implementation from
pending evidence. Genuine fresh publication still emits and follows the unchanged
same-origin receipt/acknowledgment and independent Autostart admission. Creation
also retains original precommit attempt provenance before directory exposure. The
creator's exact attempt reconciliation observes initial artifact/directory/Git proof,
then emits only the existing known-commit pending request or verified receipt. Native
readers never infer publication from attempt files, matching paths or generic sync
commits. Helper/native managed mutation shares a Git-local flock; the dev gate still applies and unmanaged interference still refuses safely. Creator
reconciliation after safe preparation can observe later ordinary sync publication;
no request is resubmitted or task ID reallocated to recover it. Source fixtures do
not establish historical root cause or installed adoption.

## Autostart authority

**Autostart implementation** is unchecked by default and remembered app-wide. Create shows it when Duty is on or a live assistant of the selected epic is chosen. The remembered preference alone grants nothing. Launch records the choice in the app-owned session watch store before the planning prompt. Each accepted native publication receives it with the original planner and task directory identity, before receipt acknowledgment. It survives restart and creator close; fork, clone, new and switch do not inherit it. Workspace files cannot opt a task in.

Guided Create only publishes and finalizes. Finish checks, writes and the creation sweep before setting `finalized`. [Finalize the initial chain member last](task-successors.md#guided-creation-recipe). A watching live epic assistant checks intent, chooses a worker model and starts the task. Otherwise opted-in tasks can reach [Duty](session-event-workflows.md#duty); with no eligible owner they wait for manual Start. The app never starts a worker from planning settlement. A settled planner does not own the worker slot and need not be closed.

Authorized starts share ordinary dispatcher, saved gates, startup exclusion, confirmation and recovery with [task Start](task-successors.md#operator-directed-coding-requests). Do not clear a retained claim or retry an uncertain start just because a planner finished. Existing tasks waiting for the retired creation handoff are not backfilled; inspect worker evidence and use normal Start if none exists.

## Looked after by

A task created in the New AI Session dialog is looked after from its first planning turn by the chosen live assistant, otherwise by the epic's [Duty](session-event-workflows.md#duty) while Duty is on. With Duty off and no assistant chosen, nobody is. It applies with Autostart on or off and to every ticket of that creator. Delegated creations ([`task-create-session`](task-create-session.md)) keep their delegator instead.

When the selected epic has open epic assistants, Create offers **Looked after by**. Choose a specific assistant, including an open Duty conversation, or leave automatic Duty pickup selected (labeled **Duty (off)** when disabled). The choice is not remembered. Native launch confirms the selected conversation is still a live assistant for that epic in the workspace; if not, it warns and falls back to automatic Duty pickup.

The record lives in the app-owned session watch store and survives restarts. Automatic pickup belongs to Duty for the epic, not to one Duty conversation. Workspace files cannot grant it.

- **Turns.** Each settled planner turn reaches the watcher once, as a planning `session.idle` with `creatorRequestId` before publication and the task path after it. Turns that arrive before Duty is ready are delivered when it is.
- **Plan ready.** Once a ticket is finalized and the planner has settled, the watcher gets **Plan ready** with the recorded Autostart choice and the planner's final reply, in place of a second idle event. A task Duty looks after gets no separate "New tasks to start" notice.
- **Opening Duty.** Launch starts the epic's Duty session in the background, even with no open item, or notifies the live one. A failed launch warns; questions stay in the planning tab and the next trigger retries.
- **The operator's input wins.** While the planning tab has unsent input (typed text, an attachment, a started form or a queued message), a watcher's message waits, its receipt says `delivery: "held"` and the tab says the answer is waiting and shows its text. A started form counts whether or not the tab is on screen. Clearing the input delivers it, and so does **Use Duty's answer** (or the coordinator's) there, which clears started forms and keeps typed text. Sending drops it and tells the watcher, as does closing the tab. A watcher that answers after the operator sent something there, before it has heard the planner's next reply, is refused.
- **Partial answers.** A watcher's `Questionnaire answers:` closes each form it answers, wholly or partly, and shows as answered by it; the planner asks the rest again.
- **Closing.** When a watcher closes the planning tab the operator is viewing, the view moves to the watcher's tab, at its newest message.
- **Takeover.** If the chosen assistant is not live when a planner turn settles, or the Duty tab was closed, Duty (if on) opens and takes the planner. A turn goes to one watcher. The operator can always answer in the planning tab.
- **Duty off.** Planner turns and new work are no longer handed to Duty, and creations from before it is turned on again are not picked up. Tickets it already watches still reach it.

The assistant also watches each published ticket and owns review and friction. It checks the plan against the request before Start. If it closes before Start, Duty may take over only when the task qualifies under its normal rules.

## Guided Autostart fixture

Use `tools/pivan-harness/tests/fixtures/task_ready_rpc_driver.py --prepare <new-scratch-root>` and the [disposable launcher](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures) with `--source-harness --rpc-fixture guided-creator`. Verify disposable Git preflight. Compare the Create dialog with Duty off and on. Turn Duty on and publish a synthetic ticket with Autostart selected. Inspect `creator-tickets.jsonl`, the Duty receipt in `duty-commands.jsonl`, `implementation.jsonl`, and Kanban. The creator must remain open and only Duty requests Start. Duty then sends the worker one decision, so `implementation.jsonl` shows the starter line in its first prompt and the decision as it receives it. Use `multi` for multiple tickets or `incomplete` to verify that an unfinished packet cannot start. Only provider/Pi execution is synthetic; this does not prove live-model compliance or installed adoption. For **Looked after by**, use the `task-create-session` fixture and `session-watch-smoke` described in [creator smoke evidence](task-create-session.md#evidence). Use the `ask-first` idea so the fixture planner asks a questionnaire before publishing. With Duty on, the fixture Duty answers the scope question, keeps the other in its brief with its count shown and, after you answer it in the planning tab, closes that tab. Type in the planning tab while `hold-duty-answer` exists to see the answer held. Hold `hold-duty-answer` or `hold-duty-close` beside the fixture workspace to inspect each step. For a chosen assistant, add `session-watch-smoke` at the prepared fixture root, open a matching epic assistant, choose it in Create and check that the planner's question reaches it before publication, then one plan-ready notice with the Autostart value.

## Explicit successor continuation

[Task chains and shared starts](task-successors.md) separate optional Kanban declarations from native snapshot-bound approval. Manual Start offers whole-chain or task-only; a coordinator or Duty approves before starting a chain. Fresh task runs receive a completion channel even without an edge; successful finalizer-tail acknowledgment plus authoritative Pi settlement registers continuation automatically. App-level reconciliation reuses normal background Start and its exclusive claim.

[Authorized coding requests](task-successors.md#operator-directed-coding-requests) bind to the same live conversation; native code owns provenance, directory/snapshot checks, immutable request claims and final RPC commitment. Publication assignment remains independent. Revoked/stopped/failed/uncertain requests fail closed; no background event changes navigation, and [runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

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
`guided-creator` and `task-create-session`, it records the entire observed RPC prompt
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
