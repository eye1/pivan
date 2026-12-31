# Session event workflows

The session-events feature owns frontend event ingestion and reconciliation, not session launch, native
admission, task creation, Git operations or UI navigation authority.

## Public API and state ownership

Read this API core, [attachment](#listener-readiness-and-reset-attachment),
[streams and quiet settlement](#streams-and-quiet-settlement) and
[disposal](#subscription-disposal-and-failed-setup) for subscription/event changes.
Compaction work adds [compaction reconciliation](#compaction-reconciliation);
publication work adds [receipt notification/recovery](#receipt-notification-and-recovery).
Shared router/lifetime changes include both consumers. The [Pi event read map](integration-event-sources.md#pi-rpc-cockpit-events)
selects native/wire and shared settlement obligations; this map does not replace them.

- `src/features/session-events/application/index.ts` exposes
  `createSessionEventWorkflow`, `createSessionEventMemory` and narrow clock, event
  source, facts, presentation and foreign-effect contracts. It imports no React,
  Redux, Tauri, browser globals or mixed root DTOs, including through type imports.
- `src/features/session-events/index.ts` is the outer composition API. Its event
  adapters map facts to existing Redux actions, presentation outcomes to existing
  local callbacks, and outbound requests to existing typed services/thunks.
- `src/hooks/usePiRpcEvents.ts` retains mount/cleanup, current readiness callback and
  the existing deterministic command-source merge. It does not own reconciliation.
- Application `workflow.ts` owns one subscription lifetime: buffering, quiet-state
  reconciliation, receipt backpressure, Git retry scheduling and disposal. `router.ts`
  owns event policy/turn state, and `response.ts` owns response projection. Neither
  takes an entire store, React ref/setter collection or DOM handle.
- Tool metadata remains panel-lifetime memory across effect
  reconnections, matching the previous hook refs. Turn/compaction/liveness/buffers,
  receipt counters, listeners and retry handles are new for each subscription lifetime.
  Redux is still the sole owner of rendered session/activity state.

## Listener readiness and reset attachment

Ordinary launch response readiness follows response-listener registration, before
other listeners and initial refresh. [Frontend-reset attachment](frontend-reset-recovery.md)
uses a separate full-listener barrier and native original-history cut: history is
hydrated without live effects, current routing safety facts are seeded, and only
newer buffered events are released. Receipt reconciliation waits for attachment
and retains pre-reset publication/ready exclusions across panel remounts.

## Streams and quiet settlement

Text/thinking and cumulative tool arguments batch on a frame (16 ms fallback)
while Pivan is visible and focused. Otherwise the browser adapter coalesces them on
a 250 ms timer, subject to WebView throttling; a pending frame switches to a timer
when presentation becomes inactive. Boundary events still flush accepted streams
first. Streaming measurements remain latest-only with original receipt calibration. The session timing owner
observes accepted phases at reducer application time, consistently with stream/tool
actions, rather than replaying buffered receipt timestamps as backwards-clock
evidence. The actual wall-clock reversal guard remains intact. Agent-end remains
nonterminal. Done/idle settlement stays deduplicated; quiet reconciliation retains its
20-second silence threshold and 15-second check interval. Each quiet `get_state`
probe uses an opaque request ID and a 15-second response deadline. Send rejection,
failed/invalid reply or deadline expiry releases the attempt; retries are spaced
at least 15 seconds apart. Three uncertain attempts produce one visible session
diagnostic (Stop/Escape, then a new message) and become dormant until real activity
or a new run. A successful complete active snapshot re-arms quiet checks without
settling. Ordinary metadata/status refreshes and response measurements do not
reset quiet time or acquire settlement authority. Routine checking notices remain
filtered from the Session feed.

Only a matching successful unexpired snapshot with explicit boolean
`isStreaming: false`, boolean `isCompacting: false`, and nonnegative integer
`pendingMessageCount: 0` can reconcile through normal done routing. New activity
invalidates outstanding correlation even at the same clock timestamp. Outstanding
questions, executing tools and local compaction exclude settlement; tool results
alone are nonterminal. Terminal events and disposal clear probe timers and safety
state; late replies/send failures never affect newer work. Quiet probes never automatically
abort, reconnect, replay prompts or request a model. Git flush retry stays 150ms.

The separate native [wake/network continuation](integration-event-sources.md#wake-and-connectivity-recovery)
owner covers open sessions independently of this subscription lifetime. Its
`connection_recovery` notices replace one live Session status (waiting or resuming),
without inventing Running/settlement, resetting quiet time or changing UI intent.
The first transient assistant error remains in the Session feed. Later connection
errors and provider retry details are retained in [Debug](cockpit-projections.md#debug-activity-browsing),
not duplicated in Session; non-transient errors and manual fallback stay visible.

## Compaction reconciliation

Manual composer compaction uses one panel-lifetime request ID/completed-bit tracker
for IO correlation, not rendered session state. A matching response and its end
event publish one concise outcome; uncorrelated replies cannot clear a newer episode.
Current native `recoverySequence` fences reject stale/duplicate compaction receipts;
legacy unsequenced events require a current matching start/end. Automatic exhausted
overflow recovery may report a sequenced failure without a new start. Missing result
metadata is visible as unavailable, never fabricated success. Start/progress chatter
stays filtered, while compacted/cancelled/failed outcomes remain in the transcript.

Accepted successful compaction also invalidates the session's context percentage in
Redux. The shared bar shows `?` beside the unchanged model capacity, without a numeric
ARIA value or proportional fill, until a fresh valid sample (including zero) arrives.
Ordinary missing/failed/null reads still retain the last known value; null alone is
not invalidation. App-issued state/stats reads carry monotonic IO request IDs. The
accepted compaction's read boundary and latest reply fence pre-compaction, duplicate
and reordered measurements across effect reconnections; they confer no run-settlement
authority. The composition read batch remains a separate owner.

Manual end (including failure/cancel) promptly requests the same bounded correlated
inactivity check instead of waiting for the quiet interval. Tools, questions, retry,
new activity and complete active snapshots still exclude settlement. Compaction
cancellation is not a run-terminal fact; automatic retry remains Running. Normal
settlement, statistics and turn-done Git effects remain deduplicated. Disconnect,
disposal and authoritative settlement discard request correlation. This is frontend
reconciliation, not an extra compact request, provider retry or installed-app proof.

## Receipt notification and recovery

Settled creator idle and private native publication notifications share the same receipt
and readiness drain. There is no receipt/readiness interval or Scheduler producer. A private native
channel-directory owner emits `pi-rpc:publication-available` hints (session identity and
availability only), never receipts or Start permission. The listener is installed before
the initial drain; native installs its watcher before authoritative reconciliation. One
drain runs at a time, with one dirty latch for intervening hints. Accepted facts explicitly
persist acknowledgment via `pi_rpc_task_created_acknowledge`, without admitting another
pending Git effect or waiting for a future notification. The pending publication owner retains admission and at-most-once effects.

A recovery episode permits at most 30 drains, with one-second retries only while reads
fail or known work remains (validation, task visibility or pending publication). Exhaustion
is an originating-session warning. New relevant native hints, idle settlement or explicit
reattachment can re-arm; ordinary Pi activity and statistics cannot. A hint or settlement during a drain latches one follow-up. There is no periodic work
while a session stays idle. Notification failure requests a bounded authoritative rescan; failed
setup is unavailable, never unsupported success or a permanent fallback poll. macOS watches
one directory vnode, no ancestor/recursive watch; portable notification is nonrecursive.
Directory identity, lifetime teardown and a 512-entry change-only inventory bound resources;
ack/config/temporary writes cannot feed an acknowledgment loop. The portable adapter drops
read-access noise before its single dirty-wake slot; errors/rescan flags live in a separate
monotonic latch so saturation cannot swallow them or the only directory-move hint. Both
portable callback ordering and the unchanged two-second replacement assertion are tested;
macOS tests compile this exact inbox through a dev-only dependency, not a runtime watcher.

Scheduler presents **Quiet-turn status checks** only. Per-session current/prior failures,
unknowns and disclosure/focus behavior remain observation-only. Publication/handoff failures
stay in originating Session diagnostics, not a fabricated recurring job. Older apps keep
their old polling behavior; publication-v1 helper records and standalone CLI are unchanged.
[Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies
to the new native/frontend commands; consent is never backfilled.

## Watch a task and message its session

Any live Pivan conversation can use the watch commands. Only an [epic assistant](#epic-assistant-authority), including [Duty](#duty), can send a message:

```bash
pivan-harness task-subscribe epics/E0005-pivan/T0123-example
pivan-harness task-subscriptions
pivan-harness task-message epics/E0005-pivan/T0123-example --role implementation --stdin
pivan-harness task-unsubscribe epics/E0005-pivan/T0123-example
```

A watch belongs to the calling conversation and targets a task in the same workspace, not a particular worker. It survives app restarts, reopening the same conversation and replacement workers. A new, forked or cloned conversation does not inherit watches. `task-subscriptions` marks task watches with `creator: false` and reports missing task paths as `stale` while the watches are still saved. A watched delegated creator appears with `creator: true` and its `creatorRequestId` until publication binds the watch to the task. This entry describes the saved watch, not whether the creator is live. Creators launched with `--no-subscribe` are not listed. Older apps need an upgrade.

See [retention](#watch-retention) and [quiet watches](#quiet-watches).

The [Sidebar Open view](session-launch-workflows.md#open-ai-sessions) uses the creator and watch links for display only.

Native settlement emits `session.idle` after ordinary activity or a `task-message`, including a delivery mixed with watch events. It reports the reply to the latest `task-message` rather than the earlier turn's reply. A watch-event follow-up does not replace a real reply, and a turn that only reacts to watch events emits nothing, so mutual watches do not bounce notices back and forth. A message-started turn can settle a finalized task and release its approved successor just like an operator-started turn.

The versioned JSON envelope records `id`, `time`, `source` (task path and ID, session ID and role: `planning`, `implementation`, [`review`](task-successors.md#reviewer-launch) or [`friction`](task-successors.md#friction-launch)) and `payload` (lane, `endedWith`, `lastResponse`, `truncated` and transcript path). Before a watched delegated creator publishes, its role is `planning`, the task fields are empty and `source.creatorRequestId` names the request. `endedWith` reflects Pi settlement and assistant error facts, not an interpretation of the reply. The response is unchanged up to 8192 UTF-8 bytes; the transcript has the rest. The source conversation never receives its own event. Only watch tasks whose replies belong in the receiving conversation.

Only Done and Cancelled implementation events add `payload.recordedFacts`: saved PR, size, CI and friction facts, bounded separately from the reply. Unavailable data is explicit; no `friction.md` means zero entries. These are not live checks. See [Session feed display](#watch-events-in-the-session-feed).

Idle receivers get one prompt: events by time, then pending messages. For a busy receiver, Pi steers messages in after the current turn's tool calls, before the next model call. Watch events remain time-ordered follow-ups grouped over a short merge window; they don't replace queued operator input. When both are pending for a busy receiver, messages go first. Only one delivery is in flight at a time.

Clearing Pi's queue re-queues cleared event follow-ups and drops cleared steered messages. Neither becomes draft text. A diagnostic names the sender in the receiving session only. For closed subscribers, Pivan keeps the latest undelivered event per task and role and groups them on reopen. Failed delivery is a session diagnostic. Filesystem changes notify the private command inbox; there's no polling.

`task-message` reads up to 8192 UTF-8 bytes from stdin and queues them for exactly one live session. Omit `--role` only when there is a single live target. Before publication, use `pivan-harness task-message --creator <requestId> --stdin` from the creator's watching conversation. After publication, use the task path. An opted-out, closed or unconfirmed creator has no message route. A planner's watcher can also get `delivery: "held"`; see [the operator's input wins](guided-publication-events.md#looked-after-by). The `delivery: "queued"` receipt reports the route at acceptance: `route: "prompt"` for idle or `route: "steer"` for busy. The actual route uses the receiver's state at send time. For delivery confirmation, check the worker's `session.idle` reply or the receiving Session feed's delivery card. Messages never replay to a replacement session or start or reopen one. Inspect an unknown outcome before sending again.

An epic assistant can add `--model provider/model` and/or `--thinking-level level` to `task-message`. Use these options only for a settled idle worker or watched creator in scope. Pivan checks its authority, Stop/Pause, session identity, pending activity and available choices before proceeding. Pi must acknowledge the changes and report the requested settings before the message is queued. A successful receipt includes `applied.model` and `applied.thinkingLevel` from Pi.

If a settings acknowledgement is missing, Pivan checks the actual settings once. The rejected receipt says `delivery: "withheld"` and reports `selectionStatus` as `switched` when the requested settings are observed, `unchanged` when the original settings are observed instead, or `unknown` when the read-back fails or establishes neither. The `observed` fields give the model and thinking level when available, including a partial change. Read-back is a snapshot, not a guarantee against a late change. Even `switched` does not mean the message was sent. Check the result before choosing a next action; Pivan never retries the switch or sends the text in this case. Attempted switches are attributed in the target Session feed and, for published tasks, in the task trace. Option-bearing messages need matching app and runtime versions.

Neither watch events nor messages become native chat references.

## Watch events in the Session feed

The Session feed folds work started only by watch events into one row per delivery, both live and after reopening. The row names the tasks, shows Error or Stop when applicable, and shows **Working…** while the turn runs or the final reply when it fits on one Markdown line. The line can wrap. Every completed assistant reply with a line break stays below the row, even if a shorter reply follows. Questionnaires, questions and visible notices also stay below the row. Expand it to see the folded entries indented in their original order. Each event message names its sender (worker, planner, reviewer or friction session), shows the lane when known and signals an unusual ending. The message shows the task unless the enclosing turn already identifies that one task. Expand a message for local time, reply and **Raw event**.

Operator turns and deliveries that include a message stay unfolded. Decision cards show the sender and render Markdown, including questionnaire answers. Saved direction-only messages still display without decision authority. Native supplies structured `delivery` on live `task_session_delivery` progress and on history entries decoded from saved prompts. Unrecognized or broken text remains a plain notice; cards never parse model-facing prompts.

## Watch retention

Pivan makes room only when a write would exceed a limit. It drops links to missing conversations or task folders first, then the oldest closed tasks without undelivered events, then the oldest closed tasks with them. Open tasks and tasks whose status cannot be confirmed aren’t removed to make room unless their conversation or task folder is gone. At the 128-watch conversation limit, only that conversation’s watch links are removed; creator ownership stays. If a watch was dropped and you reopen the task, subscribe again to receive its events. A write still fails if there is not enough room to reclaim.

## Needs-you notifications

```text
pivan-harness notify --stdin [--task <task-dir>] [--session <session-id>]
```

Any live Pivan session with a matching app and runtime can send one notification
on macOS 10.14 or later. Write a nonblank reason (up to 256
UTF-8 bytes) to stdin. Control characters become spaces; overlong input is
rejected, not truncated. Keep secrets out of reasons: macOS can show them on the
lock screen. `--session` selects an exact live session in the caller's workspace
and defaults to the calling session. The notification uses the selected session's
task, if any, unless `--task` names a different existing task in that workspace.
Pivan shows the linked ticket number on screen. The reason may be read aloud
without that prefix; see `pivan-harness notify --help` for wording guidance.

The command writes one JSON object with `status` and `message`. It exits 0 only
for `delivered` (macOS accepted the request; this does not mean anyone saw it).

| Status          | Meaning                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `delivered`     | macOS accepted the notification.                                                                                                        |
| `suppressed`    | The [Pivan setting](preferences-diagnostics.md#needs-you-notifications) is off. Nothing was posted.                                     |
| `not-permitted` | macOS has not granted permission. Pivan requests permission on first use if macOS has not decided; it does not post that request later. |
| `unknown`       | Acceptance could not be confirmed, for example on an unbundled dev build.                                                               |
| `rejected`      | The input, live app channel or explicit target was invalid or unavailable. Nothing was posted.                                          |

Pivan does not retry. Clicking a notification brings Pivan forward and selects
its live session, else the task. This also applies to a notification from an earlier
run when Pivan is already running with that workspace open. If neither destination
exists, no selection changes. Clicks never start or reopen sessions; a click that
cold-launches Pivan does not navigate.

## Attach an epic assistant to its epic

An epic assistant started with **No epic yet** runs this once its epic is created or chosen:

```bash
pivan-harness session-epic E0014
```

The argument is an epic ID or exact folder name in the workspace. The command uses the calling session's private inbox. Native reads that conversation's [saved display identity](session-launch-workflows.md#durable-session-display-identity) and accepts only an epic assistant that has no epic, or already has this one. It writes the epic to the session's shell context, saves it, reads it back and tells the open tab, which moves under the epic with its epic trace. No polling is involved.

The result is one JSON object with `status`: `ok` with `epicId` and `epicPath`, or `rejected` or `unknown` with `message`. Only `ok` exits 0. A refusal or unknown result leaves the epic itself unaffected, and running the command again is safe. There is no move between epics. App and runtime must match.

## Link a brief

In the live session of an epic assistant, including [Duty](#duty), run:

```bash
pivan-harness session-brief epics/E0014-example/briefs/plan.md
```

An assistant may add `--open-questions <n>`, the questions on its page that wait
for the operator (`0` for none). Its sidebar row and Brief tab show the last
reported count, including after Resume or restart. The app saves it with the
link rather than reading the page. Omit the option to leave the count unchanged.

A relative path starts in the caller's directory. The resolved file must exist and
be a `.md` file directly inside the session's epic's `briefs/` folder. If an
assistant has no epic yet, run `session-epic` first. For a closed assistant, Resume
that exact saved conversation as the epic assistant, then run `session-brief` there.
Other session types refuse.

The command returns one JSON receipt: `ok` with `path` after saved readback, or
`rejected` or `unknown` with `message`. Only `ok` exits zero. Running it again is
safe; linking another file replaces the previous link. A validation refusal does
not change the link. App and runtime must both support the command.

## Epic assistant authority

To set up a coordinated run, use the [Coordinator assistant template](epic-task-templates.md#epic-assistant-templates). The bundled [epic assistant guide](../src-tauri/harness-skills/.agents/skills/epic/assistant.md) owns when to use the commands in this guide.

Every live epic assistant, Duty included, can start, resume, review, inspect friction, message and close sessions within the tasks its conversation created or watches, and can message the creators it delegated. There is nothing to turn on: this holds from its first message, after Resume, app restart, frontend reload, fork, clone and Stop, and with or without an epic. Ordinary sessions, workers, planners, reviewers and friction sessions never have it.

Native decides this from the [saved session type](session-launch-workflows.md#durable-session-display-identity) and a confirmed conversation. A request, prompt, session name or environment cannot assert it. A new or switched conversation in the same tab has it only if that conversation is saved as an epic assistant or Duty. The saved type is a file in Pi's agent folder, so a process that can write there can make a conversation an epic assistant on its next Resume, as it can already write task state.

Native gives each confirmed conversation one grant ID and records it with that conversation's starts and switches. Work already admitted, whether a claim, launch, settings switch or close, is refused once the session has closed or changed conversation. Stop ends only the current response. A saved Stop or Pause on the caller's or the target's task still refuses.

`task-message` from any other session queues and switches nothing. An epic assistant targets a created or watched task, a watched delegated creator or a [dialog creator it was chosen for](guided-publication-events.md#looked-after-by). A delivered message is labeled **Operator decision via coordinator S**, or **via duty session S** from Duty. This includes `Questionnaire answers:` for a waiting worker or creator. Pivan keeps the notice distinct from direct operator chat. Several epic assistants can watch and act on the same task; decisions retain each sender, with no automatic arbitration. For Start and Resume, see [their owning contract](task-successors.md#coordinator-start-and-resume).

## Duty

A duty session is an [epic assistant](#epic-assistant-authority) of its epic that Pivan starts itself, with the same rights and limits. What differs is what Pivan hands it, its **Duty** badge and decision header, and how it starts. It picks up eligible Autostart and finished tasks that no other live epic assistant watches, and failed CI runs on protected branches.

**Cut-off.** Each workspace has one, fixed when the app first opens it and kept across restarts; older finishes, failures and Autostart choices are not picked up. It is saved in `duty.json` in Pivan’s app support folder. With no usable saved value (a missing, damaged or unreadable file) the cut-off is now: it holds until the app quits and is saved if the folder allows, so nothing old arrives. Each Mac keeps its own cut-offs and runs its own Duty, without coordination.

**Open work** is computed when needed, never queued. A task item is a task in any epic that is Done, was closed after the cut-off, still lacks a [`Review decided` entry](../src-tauri/harness-skills/.agents/skills/task/review.md#afterwards) since its last reopening or has [unprocessed friction](../src-tauri/harness-skills/.agents/skills/task/task-state.md#mark-a-friction-entry-processed), and is not watched by a live epic assistant other than the one on duty.

**Watching.** What Pivan hands the session on duty, in its first prompt, a notice, `duty list` or a new repair, it also watches, together with the declared chain of a task to start and the tickets of planners it looks after. An unsubscribe lasts until the task is handed over again. A delegator that cannot send messages [goes quiet](#quiet-watches).

**Brief.** A duty session keeps one page per epic, `briefs/duty.md` for its questions and decisions, and [links it](#link-a-brief) to its Cockpit Brief tab. A later duty session reads and relinks the same file.

**To start.** `toStart` lists tasks with native Autostart recorded after the cut-off, finalized and Not started, without a blocker, prior worker, busy planner, or another live epic assistant's watch. A `- Start held:` trace entry suppresses the item. Each has its planner transcript path.

**Failed runs.** A run item is a run that [Remote CI](monitoring-workflows.md) currently shows as failed on a protected branch. A newer run or attempt of the same workflow and branch replaces it; a refused or missing read keeps it, in memory only. It belongs to one epic: the one with the most task folders among the unfinished epics (`epic.md` not Done or Cancelled) whose `repos.json` lists the repository under `repositories`, the lowest ID on a tie. An unreadable catalog of an epic ahead of that one leaves the run without an owner until it can be read. It counts only when the run was updated after the cut-off. It stops being an item once it is declined for that attempt, or once a repair task exists for the run and has started (checklist no longer Not started, or its board card records an implementation start).

**Starting.** A dialog creation Duty [looks after](guided-publication-events.md#looked-after-by) starts or notifies it at launch. Task changes and creator settlement or close can reveal new eligible tasks. A finished task, a newly failed run or attempt, an epic assistant closing or leaving its conversation, a watch ending, and app start or workspace selection make the app look again. If the app cannot read the run facts, the next check tries again. A run left open does not start a session at the next check. With items and no duty session for the epic it starts one in the background, with the Epic assistant model and thinking defaults; a live one gets one notice per new item. A failed launch warns and waits for the next of those. At most one session per epic is on duty. It stays open and idles between rounds until the operator closes its tab; Stop ends only the current response.

**Coming back.** [Session restore](session-launch-workflows.md#reopening-open-sessions-on-launch), Resume and a pinned entry put the same conversation back on duty when its epic has no other, and open work reaches it as a notice. A fresh one is launched only after restore has finished. A duty conversation that is not on duty, and any fork, clone or new conversation, gets nothing handed to it; a saved duty conversation keeps an epic assistant's rights.

**Unneeded reading.** A closing implementation worker may [note what it read but did not need](../src-tauri/harness-skills/.agents/skills/task/task-state.md#reflect-at-task-close). About weekly, while handling a finished task, Duty ranks its epic's repeats from at least three tasks by current file or section size times task count. It checks only the costliest for a possible fix in its brief and records the rest as waiting for another look. It cuts nothing and creates no task without the operator's yes.

A worker's start prompt and trace name the duty session or epic assistant that started it, by the ID in its decision header. A Resume keeps the prompt; only the trace names the assistant. Operator starts and app-started chain successors name no one.

```bash
pivan-harness duty list
pivan-harness duty repair <run-id>
pivan-harness duty decline <run-id> --reason "<one line, at most 120 characters>"
```

`list` returns `toStart` tasks, open finished task items with their live sessions and the same `recordedFacts` summary as an idle notice, the open `failedRuns` (with any repair task created but not started) live task creators in the epic with their briefs, and the live `planners` it looks after with their transcripts. `repair` creates the run's one repair task in the session's epic through the [repair operations](app-operations.md#remote-ci-repair-operations) without starting a worker, and says whether it already existed. It can take minutes; after an unknown outcome check `list`, and repeating it is safe. It also takes a run this epic declined that is still the current failure, though `list` never shows it again; Duty does that only when the operator asks. `decline` saves the reason in the [repair records](app-operations.md#remote-ci-repair-operations), and Remote CI shows it at the run. Duty commands need matching app and runtime versions.

## Quiet watches

A session that delegated an Autostart ticket, and is not an epic assistant, cannot act on its reports. While an open Duty session watches that ticket, only Duty receives them. The delegator's watch stays saved and listed: once that Duty tab closes or stops watching, the next report reaches it again. Reports already waiting for it are still delivered.

`task-subscribe`, or a `task-start` that subscribes the caller, is an explicit choice and keeps every report. So does a ticket published before Pivan recorded this choice.

## Close a helper tab

After reading the helper's final reply, an epic assistant can close it from that conversation:

```bash
pivan-harness task-session-close epics/E0005-pivan/T0123-example --role implementation
pivan-harness task-session-close epics/E0005-pivan/T0123-example --replaced
pivan-harness task-session-close --creator <requestId>
```

Use `--creator` for a watched planner before publication and the task path afterwards. An unqualified task target requires one live session. `--role implementation` reaches the worker that holds the task, or its exact recorded transcript reopened from Resume.

When workspace policy calls for closing a [replaced worker](task-successors.md#a-second-worker-after-reopening), use `--replaced` only after the recorded follow-up holds the task. This reaches an earlier worker (including a reopened tab), never the follow-up. It refuses to guess between multiple matches; use `--transcript <path>` to select the earlier conversation whose reply you read. Leave any worker with an unanswered question open; Pivan cannot judge chat text. The calling assistant must have created or watched the task. Do not fall back to `--role implementation` on an older app.

`closed` confirms the live session is gone from Open. Closing preserves the transcript, pin, Resume entry and the epic assistant's watch and retained events. It does not start or reopen anything. `refused` explains what prevented closing, such as a running turn, an open Pi dialog, unsent input, a pending watch delivery or the task's Stop/Pause. On `unknown`, inspect the tab and the retained request before trying again; the command never retries. Closing needs matching app and runtime versions.

## Subscription disposal and failed setup

The shared transport releases session handlers and its failed setup promise when a
native listener registration rejects, preserving the original error. A later explicit
subscription can attempt fresh setup; there is no automatic retry loop or uncertain
native unlisten. An old SDK-held callback cannot publish through abandoned handlers.
This removes a conditional JavaScript retention root, not proof of a production leak
or complete SDK/native cleanup after failed registration.

Disposal flushes already accepted streams before closing the lifetime, clears timers
and listeners, and releases late registrations without publishing. The operator-approved
stale-completion correction rejects late start-Git-sync success/failure rather than
clearing or overwriting a newer workspace diagnostic. A disposed receipt request also
cannot start a new readiness reconciliation. This is frontend follow-up suppression,
not cancellation or rollback of native/thunk work already admitted; those owners retain
their identity/stale-read/admission checks.

## Enforced dependencies and current composition

`frontend-tooling/frontend-ownership.json` declares owners, outside-feature assignments and
exact permissions. Session-event files derive ownership from their declared feature
folder and remain in complete browser coverage/graph checks. Domain/application use only
own inward modules and checked pure leaves. Existing reused DTOs/diagnostic/name helpers
are explicitly pure-shared in place; `types/piRpcDiff.ts` owns the diff wire
contract, so `types/piRpc.ts` does not import mixed `types.ts`.
`shared/piThinkingLevel.ts` is the leaf normalization contract. Consumers import
these leaves directly; do not add a root diff re-export or event-router facade.
A14 event-only and transport restrictions apply to event adapters and application
owners; pure-shared files also reject ambient effects.

Exact outer compatibility edges remain, not inward exemptions:

| Adapter                                            | Current owner and wiring                                                                                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facts                                              | Session-interaction owns Pi RPC presentation state; shared harness/session/diff reducers keep their sole owners, registered by app store composition. |
| Effects: receipts/readiness, guided evidence, cost | Session-launch, Kanban and Cockpit public APIs; app-owned harness thunks bind cross-feature effects.                                                  |
| Effects: Git flush/start/status and diagnostics    | Git public commands/state and typed platform transport; shared workspace-sync admission remains separate from Monitoring's CI facts.                  |
| Subscriptions/context                              | Platform typed transport/profiling, app React lifetime and erased Redux contract; the supplied browser clock stays outer.                             |
| Presentation                                       | Session-interaction callbacks and command-response focus acknowledgment.                                                                              |

Inward code cannot import outer adapters; event policy belongs to this feature.
