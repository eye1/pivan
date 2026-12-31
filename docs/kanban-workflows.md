# Kanban frontend ownership and workflows

The board projects task facts; the workflow composes launch/session operations; native code owns admission and exact-session exclusion. Use the [stage and record rules](#five-stage-projection-and-compatible-writes) for board or metadata changes, [Start/Resume sequencing](#await-and-failure-contract) for execution, and [record operations](#kanban-record-operations-and-history) for validation, manual settlement and adoption.

## Five-stage projection and compatible writes

The board shows Intake, Implementation, Validation, Delivery and Done. The [stage guide](../src-tauri/harness-skills/.agents/skills/task/kanban-stages.md) owns semantic selection and [the CLI](cli/kanban.md#kanban-transition) owns accepted phase aliases, operational presets and bookkeeping.

Wire `Coding` maps to Implementation, `QA` to Validation, `Review/PR` and legacy `Integrate` to Delivery. Cancelled groups with Done but retains cancellation identity. Board IDs stay `intake/coding/qa/review-pr/done`; saved `integrate` filter selections normalize to `review-pr` and deduplicate. Missing-metadata percentage bands retain derived provenance, mapping old Review/Integrate into Delivery. Projection does not rewrite records or history. Worker observations and same-run running updates preserve selected stage, ownership and controls; fresh Start enters Implementation. Checklist percentage never chooses a lane.

<a id="t1131-restored-flow-contract"></a>

## Task state and schema compatibility

Kanban owns operational lane/state/next action, checklist owns lifecycle and work, trace owns history. A missing record does not acquire one. Done details, PR facts and stored-start analytics use ordinary v1 metadata; [timing for converted records](execution-time-evidence.md#migrated-records-use-ordinary-v1-timing) owns completion and exclusion of missing/invalid starts, not read-time repair. Failed CI and worker settlement are independent. Only proven cancellation-only pending replacement reconciles via [retained monitoring facts](monitoring-workflows.md#current-revision-and-retained-failure), without discarding cancelled history or inventing success.

Metadata badges and Details diagnostics show current read errors, including unsupported versions or PR fallback errors. Stored `warnings` are separate notes. Native mutations reread persisted discriminators and refuse unsupported targets, including create/remove and nested journal/receipt writes. Raw files remain readable; backup bytes outside discovery are not executable metadata. See [supported adoption](#supported-adoption).

[Launch-time reopen](session-launch-workflows.md#reopening-open-sessions-on-launch) uses the same Resume workflow in the background with the optionally input-free `restore` option. Native exact-transcript exclusion and saved approvals still bind. For provider-free app evidence use `python3 scripts/smoke_simple_kanban.py --scratch <fresh-task-scratch-child> --instance <name> --port <vite-port> --bridge-port <bridge-port>`: its marked disposable workspace probes/selects the checkout harness and stops its owned process group. Inspect captures separately. Synthetic Pi cannot certify GitHub delivery, installation or live-data adoption.

## Schema-v1 additive compatibility

[The schema guide](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md) owns field/profile rules and [ADR 0018](adr/0018-kanban-json-wire-handling.md#decision) owns opaque extension round-tripping and required nullable controls. Compatibility applies to every v1 lifecycle, including nested objects and additional HITL names; extra data alone produces no corruption warning. [Lossless updates](#lossless-updates-and-compatible-participants) covers explicit replacement and retired deadline handling. Other protocols are unaffected.

Python, Rust and TypeScript share `kanban-v1-{extensions,invalid,profiles}.json` under `tools/pivan-harness/tests/fixtures/`; the frontend also checks the Draft 2020-12 schema against the corpus. Structural, runtime and deliberate projection/profile cases are distinct. Shape validity is not writer or action admission. Use [matching participants](#supported-adoption); older writers may drop extras and older readers may reject them. Inspect persisted data before rollback, never delete unknown fields or patch an installation.

## Task-run duration

Runs have no Pivan wall-clock deadline. Unfinished work, interruption, Stop/Pause and policy govern Start/Resume; request/process/network/bridge/CI-probe timeouts still apply. Stopped tasks require explicit Resume.

## Current QA failure projection

Done and Cancelled show neither **blocked** nor **QA failed**. For unfinished tasks, **QA failed** means a current failed guardrail or explicit `QA failed`, `Validation failed`, `Failed guardrail` or `Failed guardrail — Needs operator` substate (case/whitespace normalized). Handoff prose, history and worker outcomes do not establish it; no badge is not a pass. CI, worker, guardrail and continuation facts remain independent.

## Card hints and deliberate details

The card hint is **Open task details.**, with independent nested slug and assignment/open-PR hints. Full facts are in accessible status and Details/artifact routes, not concatenated Goal/Notes/next action/status/internal paths. Folder assignment displays **Assigned to** (card, Details **Task files**, Start reason), never running; [live worker ownership](git-workflows.md#worker-and-startup-coordination) is independent.

Outside clicks dismiss Details without swallowing the action; card/Details buttons open or replace it. Inside/portaled dialog interaction does not dismiss; keyboard close is available. Cockpit/editor navigation preserves the target unless dismissed, and Start/Resume do not open it. Card summary and separate execution/review affordances keep their own facts.

## Task Details and version provenance

Kanban and Cockpit share the renderer. Details uses the full selected `briefSources` text via the existing excerpt selection/normalization, falling back to available older text; cards stay compact.

After the brief, **Sessions**, task **CI time** and **Change size** sit in neutral framed boxes, beside each other when the pane is wide enough and stacked in that order at narrower widths. Missing measurements are omitted. The PR list follows in the same frame, with no bullets: one line per PR with its number (the link opens the PR; the full URL shows on hover), state and CI result. A repository name leads the line only when the task's PRs span distinct repositories, not just different branches. Only known failure and pending statuses get colour; historical CI notes stay neutral. CI monitor and historical evidence follow below it.

Task CI time shows result time (slowest for several runs), runner minutes used and run count on one line. For one PR, the line opens to its run attempts. For several PRs, the task CI time shows its PR coverage. Each PR with measurements shows runner minutes used and run count on its row; open that summary for result time and run attempts.

Change size is not shown per PR; the combined Change size in Task results covers all of them. It is a sum of the recorded PR sizes, not a net diff: a file changed in two PRs counts twice. The [recorded breakdown](cli/source.md#pr-change-size-breakdown) offers **Characters** (the default) and **Lines**, with expandable language rows. Your last choice is shared across tasks and restored after restart. The widget stays open. Below the chart, a footnote appears only when the figures are incomplete or a single PR measurement fell back to default rules. The bottom row shows Change size, file count and PR coverage on the left, and the selected view's total on the right.

General info shows next action, execution fields, actionable blockers, engineering observations and **Resume task run** when available, for all task states. Plain Done or Cancelled dispatch ineligibility is not a blocker. General info does not display Run state or change scheduler facts. Resources, branch context, files, evidence and transition history follow in that order. Resource and Git inventory errors stay beside their controls; stored warnings and notes appear in **Raw transitions and warnings**. **Created with Pivan** and **Implemented with Pivan** follow Last updated and Run ID. The [version fields and producer rules](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#pivan-version-provenance) own first-known capture and prospective exact Resume; unknown displays **Unknown**, without write or backfill.

Task brief fields use one row: Status, Progress, Lane, Review and Friction when known or applicable, and Type and Area when classified. Review and Friction are read-only; the files remain accessible from the workspace file list and applicable Cockpit tabs. Friction shows the processed count with a warning while any entries remain unprocessed; it is omitted when there are no entries or the unprocessed count is unknown. The final four General info boxes use one row where possible and at most two. Titles stay on one line and values wrap. Below each group's minimum width, only that group scrolls horizontally and is keyboard-focusable. Last outcome and AI session span the metadata grid and wrap locally.

Task signals appear beside the ticket and slug. The shared Cockpit header uses its own progress indicator and leaves the friction count on its tab; Kanban shows both signals in its Details header.

**Evidence** is after Task files, above Raw transitions and warnings. Its one box renders one row per item by line breaks and `; `, without editing saved bytes; absence falls back to last outcome or empty state. A session-shell **Resume** uses the exact scheduler transcript through ordinary New AI Session → Resume preferences and Session landing, not task-run continuation. In Kanban it sits next to Close when a session is recorded, with feedback below the header. In Cockpit it sits in the Sessions header for finished tasks or inside the AI session field on unfinished tasks. The button exposes **Checking…**, **Already open**, **Session file unavailable** or **Session lookup failed** as applicable, rechecks on click and admits one launch per recorded file.

Resource rows are compact. Same-repo allocations are keyed by literal repository/feature pair for display, not persisted; retain each base and PR/CI, qualifying by branch when a name repeats. Task resources shows one primary per repository plus each corroborated worktree with its branch; an unavailable allocation never borrows primary or sibling paths.

**Workspace and branch context** follows Task resources, with one Refresh Git context control and shared error/freshness state. Every allocation shows repo, literal feature, base, PR count/no PR and its Git observation matched by identity, not position. Show actual clean/dirty count or explicit uncertainty, plus matched root/upstream when observed; missing/ambiguous/unscanned remains unconfirmed and retained facts after failure are last known. No task-wide clean status, second branch list, Working tree/Coverage summary or duplicate PR detail.

## Task sessions

The **Sessions** block lists planning, implementation, review and **Follow-up**. Each row gives the model, turns, working time and cost, with separate rows when a session uses multiple models or a worker continues after the first reopening. A turn is one assistant message, counted in the same row as its time and cost. Unlike the [AI Sessions badge](session-launch-workflows.md#open-ai-sessions), the **Follow-up** row also counts work done after reopening by a worker that was already running. Model labels show `provider/model` without legacy selection annotations; saved values stay unchanged. Working time includes replies and tools, not time waiting for the next prompt. The final Total row adds the rows rather than showing elapsed task time, with each metric in the same column as the session rows. Turns, time and cost are totaled and marked unknown independently; a measured zero is not unknown. With no sessions the box says **No sessions recorded.**

The **Review** summary field shows the recorded verdict (**Keep**, **Follow up** or **Reconsider**), or **Reviewed** when a review file or reviewer reply is recorded. Otherwise it shows **Not needed** when the current trace has a `Review decided` heading after any last reopening, **Unknown** when a saved worker transcript or session details are unavailable, and **Not reviewed** otherwise. Cancelled tasks omit Unknown and Not reviewed.

Details reads local Pi transcripts on opening and again when any AI session settles or the task's Kanban record or trace changes. Going idle does not save costs. A missing or unreadable [planner transcript](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance) falls back to saved planning facts.

Each session is one file name, wherever it ran. The card uses the file on this Mac while it can be read, otherwise the task's [saved copy](#saved-session-copies), otherwise the older saved fields. A copied review counts as a reviewer reply, and a copied worker is not missing. Without either file or copy, a missing worker can show the saved model and cost for that file; old records may contain a cost inherited from another run. Those rows have unknown turns and working time, and reviews cannot be recovered from saved worker metadata.

### Saved session copies

After each [hourly cleanup](preferences-diagnostics.md#scheduler-execution-visibility), whatever its outcome, the app copies session facts into `kanban.json` so that Details can still show them after a session file is deleted.

Each `savedSessions` entry is `{file, bytes, rows}`: the session's file name (its identity across Macs), the file size the copy was taken at, and the card's rows. A row is `{kind, model, knownCostUsd, incomplete, turns, workingMs, timeIncomplete, started}`; `started` is in epoch milliseconds, an unknown value is null and a partial sum keeps its `incomplete` mark. Older copies without `turns` show unknown turns when their transcript is unavailable. Empty `rows` means the session had no model reply. Entries are ordered by file name, and the card ignores a malformed one.

- **Eligible:** checklist and lane are both Done or both Cancelled, the saved run state is not active with a heartbeat in the last six hours, and no session on the task or its files is mid-turn. An open idle session does not block.
- **What is read:** a session with no copy, or whose file grew. A missing turn count alone does not trigger a refresh. A file smaller than its copy, unreadable, or changed while being read leaves the copy as it is. The older saved fields are never copied.
- **Limit:** about 30 seconds per run and always at least one session, newest closed first; sessions that failed last time go last.
- **Writing:** only the `savedSessions` list changes. There is no trace entry, summary sync, commit or `lastUpdated` change; ordinary workspace sync picks the files up. A busy or changed task is skipped until a later run. Failures and counts go to the app log.

A copy is never dropped because its file is missing. A task renumbered after its sessions ran is not matched to them by file name, so it may have no copy; check for the copy before deleting any session file.

## Daily session cost

[Analytics](features.md) reads one saved file per workspace in the app data directory (`session-cost/`), not the transcripts. It holds file names, dates, types, model names and amounts, never transcript text. The [owner](backend-architecture.md#daily-session-cost) updates it when the dialog opens, when an AI session settles while it is open, and after each hourly cleanup.

Cost counts once per reply, on its local calendar day, and to the model the Sessions card names for it: the reply's own, else its usage record's, else the session's current one. A fork's replies from before the fork are left out. The first type that applies wins:

1. A review or friction run's file name gives **Review** or **Friction**.
2. A task worker's file name gives **Implementation**, or **Follow-up** from the task's first reopening on.
3. A guided Create file name gives **Planning**.
4. Otherwise the session's saved role gives **Epic assistant**, **Duty**, **Friction**, **Review**, **Planning** or **Implementation**.
5. Anything else is **Other**.

The chart splits by **Session type**, **Model** or **Epic**. Session type combines Duty and Epic assistant as **Epic assistant** without changing saved costs. Model and Epic name the eight costliest in the period, name a lone remaining entry or group multiple remaining entries under Other, and show **Unknown model** or **No epic** separately. Complete zero costs are hidden. A model takes the longest-unused of twelve colours on its first day of cost; of two shown sharing one, the earlier wins. History read later can move colours.

An epic is from a task run's file name, else the task naming it in `plannerSessionPath`, else the saved session record. Both charts share thirteen epic colours. If shown epics claim the same colour in the cost chart, a current epic beats a removed one; otherwise first cost wins.

A deleted transcript keeps its saved cost, but only what was read: delete one only once its cost is saved at its current size. A file that cannot be read keeps its earlier figures, is counted in the dialog and is tried again. Until every file has been read once, the dialog names the date from which the days are complete.

## New-task configuration validation

[Classification](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#required-classification) is mandatory when a record exists. [Creation readiness](cli/task.md#creation-readiness-and-scoped-diagnostics) is a separate read-only `pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready` check before claiming a new configuration verified. Present metadata uses Dispatcher-managed/A3 defaults or explicit supported values, retains HITL choices and has no active scheduler/owner/run identity. Historical nullable mode/autonomy are valid to the generic validator, not readiness; descriptive handoff text does not excuse nulls.

Finalized dependency-blocked tasks keep lifecycle/blockers; creating, Proposed, active and terminal tasks do not qualify. Stay Not started without Start consent, not by nulling configuration. Readiness is neither native admission nor a requirement to add records just for bookkeeping. [Bundled guidance](bundled-harness-skills.md#bundled-harness-skills) requires separate adoption.

### Classify existing tasks

Before adopting, validate and fill both fields on reported records, then recheck anything created during mixed-version use. Where retained, run workspace-root `classify_kanban.py coverage`, `classify <epic-id> --areas <area-list> --out <results-file>`, then `write <epic-id> --results <results-file>`. It adds classification only and skips active/locked tasks; wait for release, never clear locks. Without that script arrange an equivalent classification-only update. Revalidate with `kanban-json-validate`; no automatic migration.

## Friction on the board

Cards and Details show the workspace summary’s unprocessed friction count when positive. A task with unprocessed friction passes the age filter regardless of closure time; other filters still apply. Otherwise the age filter admits nonterminal tasks and dated terminal tasks within the window; Show all also includes undated terminal tasks.

## Recorded PR delivery feedback

For 72 hours after known closure, Done and Cancelled cards consider explicitly recorded-open PRs. **Done · PR open** means GitHub confirmed an open candidate; **Done · PR open?** means not confirmed, including an observation failure. Hide when all are confirmed merged/closed. Tooltip names candidates/results and Details keeps recorded and observed facts separate. Undated/older tasks show no badge. Check each candidate at most once per app session during workspace load/refresh, without polling, write-back or changing CI monitoring.

Successful `sync-progress` prints unresolved Done/open or nonterminal QA/open hints and one reconciliation reminder. Done wins over stale QA. Deduplicate per repository and PR number/canonical URL each call; no network or writes from the advisory. Invalid optional metadata reports unavailable, not overall failure. [PR delivery disposition](cli/kanban.md#pr-delivery-disposition) owns the exact descriptive patch, compatibility and acknowledgement scope; it suppresses only that unresolved-intent advisory, not the card badge, QA, lifecycle or provider facts.

## Checklist progress reminders

[Task execution](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#active-execution-rhythm) owns when to tick. On `🟡 In progress` with Kanban and readable eligible checkbox leaves, `kanban-transition`, `trace append`, `task-pr` after a PR result, and `task-finalize` print:

```text
CHECKLIST: <ticked>/<total> ticked; next <phase>/<item> "<text>"; checklist.md last changed <age>.
```

Counts match derived progress; next text is one short line. Warn on moves to Validation/Delivery or a PR result with zero ticked, and `--phase done`/finalize with unchecked work (record truthful unfinished disposition, never tick to pass). Trace and bookkeeping are progress-only. Finalize reads pre-close state. Missing/non-UTF-8/unaddressable checklists are silent; internal errors give at most one stderr note. No exit/state effect or change to machine output (`task-finalize --capabilities`, `task-pr --dry-run`), checklist or sync commands.

In a native task worker (Start, Resume, successor or repair), Pi can also append the progress line to an ordinary tool result after 15 model turns without a checklist change or a visible reminder. It ends with a note from Pivan asking the worker to tick only finished items using `pivan-harness checklist check <checklist> <phase>/<item>`, or carry on if none are finished. A reminder requires unchecked work and a source change since that interval started: a changed task worktree commit or dirty path, or a successful `edit` or `write` outside the task packet and scratch. Git and the checklist helper are probed only once the turn threshold is reached. Shell-only changes outside task worktrees are not detected. Worktree detection uses timestamps; for a missing dirty path it uses the nearest surviving directory.

Planning, review, friction, Duty, ordinary sessions and saved conversations opened from the Sidebar do not enable this reminder. It adds no separate message and never ticks, writes or blocks on the checklist.

## Proposed ticket review

Legacy-only review of existing Proposed, never new Proposed publication, automatic conversion or execution. Show durable Proposed in Intake despite a creating marker or apparent 100%; hide ordinary transient stubs. **Review proposal** requests an ordinary review session after fresh native workspace/task/status verification, never for unsupported warning records. Duplicate pending gestures coalesce; focus an existing usable editor-opened review. Card and Details hide the action while that exact tab is connecting, connected, running or idle, even if not selected; find it in AI Sessions. Close/error/disconnect/rename/reassignment restores eligibility. The editor's reactive provenance plus shell/assignment facts own usability, not remounts or scheduler state. Cancellation/launch failure leaves the proposal unchanged.

Historical packet/legacy helper approval requirements (including saved E0001 Target layer/Cost estimate gates) still apply to finalization. Neither review nor later genuine approval of finalization grants Start/Resume/successor consent; pure eligibility, dispatcher and traceability refuse Proposed. No migration or approval journal.

## Exact queued merge controls

Details shows PR/check links, remote runs/history, pending ownership, revocation, in-flight/unknown state and raw errors, without merge-delegation or revocation controls. Registration is not queueing. With no acknowledgement the authorized worker retains delivery; [foreground CI and merge policy](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract) and [unattended history compatibility](monitoring-workflows.md#exact-revocable-unattended-merge) own the separate cases. Observations grant no action or delivery certification.

## Dispatcher instruction hierarchy

The [dispatcher template](../src-tauri/harness-prompts/kanban-dispatcher.md) owns instructions for the already-started worker, from saved controls and immediate packet work to recovery, delivery, real stops and attributed completion. Preparation/progress or a progressing CI wait is not a handoff. [Task policy](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#material-scope-changes-require-operator-approval) owns cumulative scope judgment and operator consent, not a classifier or a new state machine. [Current closure](task-scratch.md#current-closure-policy) owns resource age.

`prompts/kanbanDispatcherPrompt.ts` selects feature context; the async Start composer renders the app-owned template once, strictly and without workspace fallback. Tests exercise the actual asset and refusal, with disposable app dispatch for the native seam. Rendering is not model obedience or installed adoption; delivered transcripts stay as delivered. See [bundled guidance](bundled-harness-skills.md#bundled-harness-skills).

## Public routing

[Frontend ownership](frontend-public-contracts.md) and its [enforced inventory](../frontend-tooling/frontend-ownership.json) own allowed entrypoints and edges. In Kanban, application sequences Start/Resume on narrow snapshots and acknowledged capabilities, not React/Redux, service envelopes or RPC command lists. The platform adapter owns RPC/native invocation and codecs are reusable outside the store, not persistence authority. Redux binds adapters, preferences, clock and fact publication; only the outer user-origin composition controls landing. Ready/Start/successor listeners reconcile with non-overlap lifetime and do not navigate. Model projections can use clock/Intl but not IO or React/JSX; UI owns presentation.

`src/shared/kanban.ts` is the pure v1 contract; task readiness/Start/successor transports retain their platform owners. App composition uses declared public Workspace, Git, cockpit, preference and session fact contracts. Only the three Start gesture types cross via `domain/startIntent.ts`; the mixed scheduler remains private, and prompt compatibility aggregation belongs to app composition, not a reverse session-launch dependency. Task-created receipt/recovery and retention use their own transport and lifetimes.

## Start approval selection

The [Kanban Settings switch](user-guide.md#starting-a-task-and-following-it) controls visibility only (default off). Use the fresh post-claim record unless visible choices are edited and Start confirmed; explicit all-off clears the three optional approvals for that run, Cancel never writes. Guided/shared/successor Starts send no gate override. Absent saved choices mean no optional approvals, not a policy waiver.

The confirmation stays open for chain checks, closes at handoff and saves Stay in Kanban. Pending Start disables card execution through navigation and holds one shell failure. This dialog origin uses its modal, not a workspace error banner. Reopen Start only after checking current workspace/task/session eligibility, never as automatic retry or weakened native admission.

## Await and failure contract

| Step                                                                                  | Authority and failure handling                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native exclusion → fresh scan → eligibility                                           | Refuse before mutation/launch; UI coalescing cannot replace the scan.                                                                                                                                                                                                                              |
| Guided/automatic verification                                                         | Require native claim and exact task. Automatic uses saved gates; guided overrides come from fresh live-origin implementation verification, not planning. Operator-message choices are native-bound; successors use defaults.                                                                       |
| Optional metadata, required trace → path/preflight                                    | Missing/unreadable optional metadata retains fallback. Other prelaunch failure releases only an acquired claim.                                                                                                                                                                                    |
| Metadata → trace → refresh → dispatcher template                                      | Partial writes stay partial, not atomic or rolled back.                                                                                                                                                                                                                                            |
| Successor begin → connecting → native launch                                          | Revocation prevents launch. After launch is attempted, errors are uncertain: retain claim, never auto-retry.                                                                                                                                                                                       |
| Numeric link write → refresh → name/model/thinking                                    | Link is durable before prompt acceptance. All explicit models follow [launch confirmation](session-launch-workflows.md#launch-preference-precedence); a refusal closes the unprompted worker and records failed startup. Thinking confirmation and default fallbacks keep their existing behavior. |
| Connected/registered → landing → task activation → prompt/running/input               | Only outer user adapter translates [eligible landing](session-launch-workflows.md#behavior-matrix); background preserves navigation.                                                                                                                                                               |
| Correlated prompt acceptance → checklist → refresh                                    | Promote exact root checklist before later bookkeeping; see [lifecycle](#confirmed-start-lifecycle).                                                                                                                                                                                                |
| Latest metadata/trace → running write/assertion → refresh/release                     | Startup complete requires persistence. Release failure retains rejection semantics.                                                                                                                                                                                                                |
| Resume saved record → exact local transcript → interrupted prompt/launch/history/name | Missing/unsupported metadata or missing file refuses before launch; keep name, otherwise persist legacy `Pi N`. See [Resume context and input](#resume-context-and-input).                                                                                                                         |

### Confirmed Start lifecycle

All Start origins in `runWorkflows.ts` await the exact session/command/request-ID Pi `prompt` with `success: true` after preflight, without waiting for model output. Allocation, stdin flush and optimistic Running are not confirmation. Rejection, timeout or malformed acceptance preserves lifecycle and claim recovery; never replay to force success.

Once confirmed, read current checklist and recheck run/RPC/cockpit/path, then use the expected-content writer to promote one supported Not started/Blocked heading. Active is idempotent. Terminal/unsupported status, changed ownership, edits or write failure refuse without stale replacement; preserve surrounding bytes/line endings. Refresh workspace and assigned-session artifact facts using stale-read rejection, not watcher or model edits. Later metadata, trace, refresh or release failure cannot undo confirmed execution; a later Stop/Pause prevents continuation, not the already-required promotion. Preserve persistence failure, bytes and claim evidence. Passive planning, creation, enrichment and lane changes never enter this owner. Native launch and filesystem edits are not one transaction; frontend fakes cannot prove disk atomicity, consent or live provider effects.

## Resume context and input

Before native exact-file startup, capture read-only `savedSettings` from history. The shared Resume adapter keeps Pi's current-branch model/thinking, applies Implementation defaults silently only for absent/unusable values and verifies effective settings before registration/input. Provider authentication is a separate observation; no global preferences or alternate store writes. Failure in startup, state or transport rejects. Resume preserves identity/name, saved gates/controls and changes no fresh-Start precedence.

After registration, publish transcript and successful edit companion through the shared history fact adapter before awaiting artifacts or sending continuation. Fresh workspace scan resolves relative paths; Kanban keeps explicit assignment (no picker inference or reconstructed current-disk diffs). Registration/activation precedes input and metadata/trace writes. Preserved assistant/question history suppresses auto-input; otherwise send exactly `Continue from where you left off.` after exact-file launch.

## Unfinished-task Resume availability

Use unfinished lifecycle, valid recorded linkage and absence of the linked live worker, not interruption prose or scheduler-outcome allowlists. Settled success before finalization can resume; explicit cancellation cannot. The shared resolver (board, Cockpit Details, dispatcher and both Resume admissions) uses live registered RPC/cockpit identity or exactly one connected registration with the matching native-observed absolute transcript path. Ordinary picker Resume gives new IDs without changing scheduler metadata. Known different current transcript invalidates a stale link; foreign/forked/ambiguous candidates, basename, labels, assignment, path aliases, selected tabs and stale activity do not prove liveness. Idle/no-turn connections can still exclude fresh Start and replacement Resume, including blocked requests; Details and explicit session navigation remain. Native task/file exclusion is separate; history never fabricates activity.

Resolve only the recorded local file. Key delayed lookups by path and current identity, cancel stale work, and remount without task/navigation effects. Fresh scan before Resume and recheck live identity after lookup; this is frontend stale-action defense, not a cross-process transaction. Resumable footers show **Resume task**, including in blocked/QA-failed or unfinished-success states, without fallback to Start when unwired. Resume uses the board workflow, not confirmation or forced Details retargeting. Disable duplicate execution while pending and show refusal even with Details closed. No gate or failed-check clearing. Connected tests replace external IO; disposable visual smoke checks cold-mount availability.

## Action-scoped explicit continuation

Explicit Start (including native operator-message) may launch a finalized unfinished Not started/In progress/Blocked task for authorized work; engineering blockers, failed guardrails, delivery approvals and prior attempt counts do not by themselves veto the worker. Automatic guided/successor admission remains bounded. No repair keyword, bypass flag or semantic classifier. [Mechanical readiness](#mechanical-launch-readiness) proves target/file safety, not completeness.

Native exact task/transcript leases and uncertain startup claims apply; reread Stop/Pause before native startup, and linkage/controls before launch/input. Report/observe independently. Expected-content writes guard concurrent changes. Resume preserves current identity, unchanged or explicitly updated controls, repository/guardrail/provider facts and prior scheduler outcomes in historical execution evidence. Worker running/settled proves neither engineering success nor Done. Uncertain launch or post-launch failure retains worker/claim for recovery, not retry. Resolve live/uncertain workers before any rollback; preserve controls/transcripts and use compatible adoption, never erase evidence or clear claims to satisfy older readers.

## Plain-language stop explanations

[Shared stop messages](../src-tauri/harness-prompts/operator-stop-messages.md) and [dispatcher reporting](../src-tauri/harness-prompts/kanban-dispatcher.md#5-stopping-and-reporting) own model output (including clarification, the Done/Cancelled heading and the LLM turns table). [Idle notices](session-event-workflows.md#watch-a-task-and-message-its-session) carry the saved facts separately. Only actual Done/Cancelled judgments get a handoff; unfinished delivery stays visible in one reply without a handoff/disclosure. The token expresses presentation, not lifecycle or permission. Technical evidence stays in Cockpit Git, Checklist, Trace and Smoke; nonblocking warnings stay in trace.

Session Markdown recognizes the heading, default-expanded for known Done/Cancelled and collapsed for bare/unknown, ending at the next H1/H2. It leaves quoted/fenced examples, raw/streaming output, initial prompts and Debug access alone. Manual toggles survive ordinary rerenders; no retroactive task-status lookup for old replies. No handoff body means no disclosure.

The chat shows the handoff text, not the recorded PR chart or friction indicators. Old embedded size records remain readable as ordinary fenced code, and legacy friction links are ordinary Markdown links. Open [Task Details](#task-details-and-version-provenance) for current delivery and review facts.

## Stopped workers

A worker that stops stays stopped until the operator or a watching [coordinator](session-event-workflows.md#epic-assistant-authority) acts. [Transition](cli/kanban.md#kanban-transition) records blockers, decisions, failed checks and merge waits.

## Mechanical launch readiness

Verifier checks canonical target and consumed file representation, not packet quality. Optional plan/trace/spec, navigation and generated INDEX/progress may be absent, empty or stale in targeted repair. Lint is separate advisory; directory digest certifies neither prose nor validation. Publication, native message/chain consent, active creator/lifecycle/lock controls, claims and Stop/Pause are independent. Ready never launches. Before Start/Resume, create missing trace exclusively via native bookkeeping; unreadable/nonregular/concurrently added files refuse rather than overwrite. No migration of old requests.

With `scripts/smoke_simple_kanban.py --mechanical-readiness`, disposable app/CLI verify and inspect preserve incomplete bytes/digest, actual Start creates missing trace and exact Resume retains adjacent unsupported records. Inspect captures separately.

## Semantic session compatibility

The adapter exposes `readCurrentModel`, `setModel`, `setSessionName`, `resumeSession` and `readSessionName`. Model read uses 3 s vs default 10 s, `id ?? modelId`, and accepts usable model data without a success assertion. Resume name confirms without explicit failure, trims nonempty names and returns absence for legacy unnamed sessions. Accept `resume_session` and `switch_session` acknowledgements; preserve transport error identity/context. The workflow (not the adapter) chooses `Pi N`, fallback labels/warnings, thinking order and continuation. No extra confirmation/retry protocol.

## Kanban record operations and history

The [schema guide](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md) owns known fields and profiles. See [coverage compatibility](monitoring-workflows.md#canonical-coverage-reader-compatibility) and [exact merge history](monitoring-workflows.md#exact-revocable-unattended-merge) for authority. The [runtime schema](../tools/pivan-harness/runtime/agent/kanban_schema.py) and [delegation validator](../tools/pivan-harness/runtime/agent/merge_delegation.py) own exact coverage bindings and calendar/generation/history/origin/state checks beyond structural validation. Retained v1 uses operator UI/chat provenance; v2 requires an explicit `handoff` / `task-session` event with null `messageId` and native session provenance. Strict v1 readers reject v2; registration, observation and lifecycle never originate a handoff. An unsupported discriminator cannot be edited into v1 to admit legacy journals or overrides. No separate schema2/3 projections, validators or manual-removal admission.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal requires supported metadata, committed provenance and [manual activity protections](task-scratch.md#activity-coordination-and-manual-separation), plus independent file/cwd use, ownership/association, ref/alias and clean delivered Git proof at final revalidation. It grants no scheduled clock, task writer, launch, delivery judgment or close authority.

Only two checklist-created forms in [`task_manual_settlement.py`](../tools/pivan-harness/runtime/agent/task_manual_settlement.py) can establish v1 manual nonownership. Both need committed prior terminal history plus source checklist digest, creation line/time at introduction. Implementation requires the implementation/null/Coding suffix and typed relative source; phase-less requires no-phase/null/null, the absolute same-task checklist path and original opaque evidence. No sorting or generic unordered-history waiver. Genuine reopen, uncertain provenance and task-specific admission after retained settlement refuse. Workspace freshness is not task-specific reopen proof; bind both scopes' original bytes/identity through confirmation/effect.

Receipt-less targets require independent unique concrete task attribution and current physical Git repo/registration/branch proof before excluding an explicit-null claimant through committed terminal nonownership and no current use. Invalid/missing identity, invalid existing receipts or competing aliases/claims refuse. No receipt adoption or relaxation of automatic ownership/aggregate admission.

### Lossless updates and compatible participants

Follow [ADR 0018](adr/0018-kanban-json-wire-handling.md#decision). Unrelated writes and same-identity repository/PR (including reorder), cost, scheduler, remote-CI and finalization preserve extensions and adverse facts. Explicit removal/replacement is scoped to its target; omitted known coverage is not restored from older receipts. Reads/scans do not mutate. Historical execution evidence stays opaque and non-authoritative.

### Supported adoption

Use [matching installed helpers](cli/runtime.md#installed-helper-compatibility) and the [package layout](cli/runtime.md#canonical-package-layout). No startup/scan/render migration; any further conversion needs a reviewed manifest, compatible readers, coordinated writers and byte-exact rollback. After authorized adoption check `pivan-harness doctor --json` and payload provenance, then live toolbar Check or `pivan-harness validate-harness --local-check-noise-policy`. Source/copied smoke is not installed adoption; no runtime patch, evidence deletion, worker replacement or other-workspace migration.
