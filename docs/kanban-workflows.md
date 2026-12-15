# Kanban frontend ownership and workflows

Execution coordination, presentation and native authority have separate owners.
Explicit Resume preserves saved QA/review/deploy HITL gates.

<a id="five-stage-projection-and-compatible-writes-t1612"></a>

## Five-stage projection and compatible writes

The board projects five ordered stages: Intake, Implementation, Validation,
Delivery and Done. [The task stage guide](../src-tauri/harness-skills/.agents/skills/task/kanban-stages.md)
owns semantic selection and boundary examples; planner/Create/spec, execution,
Resume and review routes load it conditionally for Kanban work.

Schema-v1 wire vocabulary is unchanged: Coding → Implementation, QA → Validation,
Review/PR and legacy Integrate → Delivery, Done → Done. Cancelled groups with Done
but retains cancellation identity. Board IDs remain intake/coding/qa/review-pr/done;
persisted integrate filter selections normalize to review-pr and deduplicate.
Projection/filter normalization never rewrites task records or historical transitions.
Missing-metadata percentage bands keep their derived provenance and map their old
Review/Integrate groups into Delivery without adding inference or writes.

Canonical `kanban-transition` adds validation/delivery phase aliases for QA/Review/PR;
legacy qa/review-pr remain accepted. Operational presets preserve currentLane while
updating their existing substate/run-state. Bookkeeping remains same-lane and cannot
change execution or PR metadata. The pre-close done preset is not finalization.
Scheduler observations (including failed/succeeded settlement and Resume) preserve
selected stage/ownership/controls; explicit fresh Start retains Implementation entry.
Strict malformed-known-field/unsupported-version refusals and opaque extensions
are unchanged. No schema migration or scan-time mutation occurs; old installed
helpers may retain old preset semantics until separately authorized adoption.

<a id="t1131-restored-flow-contract"></a>

## Task state and schema compatibility

Current operational lane, state and next action belong in existing Kanban metadata.
The checklist holds lifecycle and task work, not a duplicate operational declaration
or warning; trace holds historical events. Missing Kanban creates no fallback.
Same-run running updates preserve an explicit lane; checklist percentage is not phase authority.

Tasks use schema1. Done details, recorded PRs and stored-start analytics use ordinary
task metadata, including for previously converted records. Failed CI and retained
running/blocked scheduler facts remain independent; conversion grants no Start/Resume,
cleanup, ownership, passing-check or release authority.

The metadata warning badge and Details diagnostics show only errors from the
current read, including unsupported versions and PR fallback failures. Legacy
notes stored in `warnings` are preserved but shown separately as notes. Unsupported
versions retain strict codec refusal. Native task-file mutations reread persisted unsupported discriminators and refuse writes,
creation and removal, including nested journals/receipts; raw files stay readable.
No startup, scan or render migration exists. Byte-exact backups outside task
discovery are not executable metadata. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery);
no worker replacement or other-workspace migration is authorized.

Launch-time [session restore](session-launch-workflows.md#reopening-open-sessions-on-launch)
reuses this Resume path with a background, optionally input-free `restore` option;
manual Resume is unchanged.

Selected HITL gates, Stop/Pause, ownership, actual PR checks and destructive-action
safeguards remain independent. Native ownership guards reject competing workers
and Resume opens the exact saved transcript without a second session switch.
Latest valid v1 Done transition precedes trace fallback; missing/invalid stored
starts remain exclusions, without scan/render recovery. See
[execution-time evidence](execution-time-evidence.md#migrated-records-use-ordinary-v1-timing-t1182).

The provider-free real-app regression is `python3 scripts/smoke_simple_kanban.py
--scratch <fresh-task-scratch-child> --instance <name> --port <vite-port>
--bridge-port <bridge-port>`. It uses only its marked disposable workspace, explicitly
probes/selects the checkout's source harness, and stops its owned process group.
Pi transport is synthetic; real GitHub delivery, installation and live data adoption
are not certified by this fixture. Inspect the captured PNGs separately.

This schema1 flow reconciles only proven cancellation-only pending replacement; see [pending and retained failure facts](monitoring-workflows.md#current-revision-and-retained-failure).
It retains cancelled history and asynchronous ownership, not synthetic success,
new schema fields, a recovery subsystem or permission to reset failed schedulers.

<a id="schema-v1-additive-compatibility-t1281"></a>

## Schema-v1 additive compatibility

Supported v1 readers validate required known keys and recognized values, not an
exact key set. Additional keys at the root and recognized nested objects are
opaque JSON of any shape, including extra HITL gate names. They are not policy,
approval, execution intent or successful observations. Unsupported versions,
malformed known fields, native ownership, Stop/Pause and writer admission still
refuse independently. This applies to active, not-started and terminal records;
no read/scan migration or schema-corruption warning is emitted for extras alone.

Python writers retain raw documents; TypeScript projections copy own properties
before overwriting validated known fields; native serde uses flattened extension
maps. Unrelated writes and same-identity repository/PR, cost, scheduler and
remote-CI updates retain opaque values at their original paths. Explicit removal
or replacement may remove the targeted object only. Optional known coverage is
never resurrected from a prior receipt. Inert legacy `scheduler.deadline` retains
its existing read/omit contract, not extension status. Other JSON protocols are
unchanged.

Cross-language fixtures live in
`tools/pivan-harness/tests/fixtures/kanban-v1-{extensions,invalid}.json`; codec,
writer, native metadata and refusal tests enroll them. Shipping requires matching
app/helper consumers. Older strict readers may reject extended records and older
serializers may discard them: installation is separately authorized, and rollback
needs inspected persisted state plus a reviewed compatible strategy. Never delete
unknown data automatically or patch installed runtimes to force compatibility.

## Task-run duration and legacy deadline

Task runs have no Pivan-imposed wall-clock deadline. Start and explicit Resume are governed by unfinished work, real interruption/recovery, Stop/Pause and policy gates, not elapsed task duration. Request, process, network, bridge and CI-probe timeouts remain technical safeguards.

Schema-v1 `scheduler.deadline` is optional inert legacy input (including malformed values), never an active metadata field. Normal frontend, native and helper metadata serialization omits it; validation does not mutate files. Historical timeout outcomes, traces and execution evidence remain unchanged and readable, and stopped tasks require explicit Resume rather than automatic restart.

The dispatcher renderer rejects obsolete constraints in the app-owned compiled corpus with a source-correction/rebuild diagnostic. It never aligns or edits workspace prompt copies. Already-delivered session prompts and historical tasks remain unchanged; operators receive new corpus bytes through a subsequent app update.

<a id="current-qa-failure-projection-t1629"></a>

## Current QA failure projection

Done and Cancelled cards do not show **blocked** or **QA failed**. On unfinished
cards, **QA failed** reflects a current failed guardrail status or the explicit
current substates `QA failed`, `Validation failed`, `Failed guardrail`, and
`Failed guardrail — Needs operator` (case and whitespace normalized). Narrative
handoff, history and worker outcomes do not establish a current QA failure; absence
of the badge does not mean QA passed. CI, worker, guardrail details and continuation
retain their independent facts and controls.

<a id="card-hints-and-deliberate-details-t1530"></a>

## Card hints and deliberate details

Cards use the concise **Open task details.** hint instead of concatenating Goal,
Notes, next action, lane/status or internal paths into hover prose. Nested slug and
assignment/open-PR hints do not restore the dump; full ownership and delivery facts remain
in accessible status text and the existing Details/artifact route. A task-folder
assignment shows as **Assigned to** with its owner (card indicator label, Details
**Task files**, Start eligibility reason), never as running: only the live-worker
lease and session linkage say a worker exists ([ownership terms](git-workflows.md#worker-and-startup-coordination)). The task-specific
card summary and its source projections are unchanged. Card opening, independent
Start/Resume/Review controls and their safety gates retain their owners and behavior.

Clicking elsewhere on the board dismisses the Details rail without blocking the
clicked control's action. Card and Details buttons open or replace the target;
interactions inside the rail or its portaled dialogs do not dismiss it. Close remains
available by keyboard. Navigation to Cockpit or an editor artifact retains the target
unless it was deliberately dismissed; Start/Resume never force Details open.

<a id="task-details-and-version-provenance-t1502"></a>

## Task Details and version provenance

Both Details consumers show the complete selected brief from the additive native
`briefSources` candidates, using the existing excerpt-based source choice
and normalization. Board cards keep their compact summaries; older summaries
without full candidates retain their available text. Details omit only the Run
state display, preserving scheduler facts, costs, execution time and controls.
The Task brief summary includes **Type** and **Area** after the two model fields
when a valid Kanban record supplies them. Tasks without metadata omit the fields;
unreadable records use the existing warning. The Task brief summary always uses
two balanced rows in field order: five boxes per row with Type and Area, four
without. The final four General info boxes (Last updated, Run ID, Created with
Pivan, Implemented with Pivan) keep one row when the pane allows and otherwise
at most two. Both groups keep titles on one line and size each row independently
from its own content, rather than using equal tracks. Surplus width favors longer
values, with a bounded preference for long identifiers. Values can wrap inside
their boxes. Below a group's two-row minimum width, only that group scrolls
horizontally (keyboard-focusable while overflowing), never the whole Details
pane. Recheck the minimums in `100-kanban.css` against measured titles when a
title changes. Last outcome and AI session each span the available metadata grid width;
the session identifier and Resume status wrap locally when needed. Evidence
is its own low-priority section after Task files, just above Raw transitions and
warnings, in both consumers. Its single box lists one row per recorded item, split
for display only on line breaks and `; ` (stored evidence is unchanged); without
handoff evidence it shows the last outcome or an empty-state row. The AI session
value carries a compact **Resume** button (Kanban and Cockpit Details; absent
outside a session shell) that launches the recorded
`scheduler.piSessionPath` exactly like New AI Session → Resume (same ordinary
launch, preferences and Session landing). It is a history resume, independent of
**Resume task run** and task lifecycle. It is disabled with an accessible reason
while the exact-file lookup runs (**Checking…**), when the history is already open in
any tab (**Already open**), or when the file is missing or the lookup fails
(**Session file unavailable**, **Session lookup failed**); click rechecks both before
launching, and one launch is in flight per recorded file.

Resource rows use local compact spacing. Same-repository allocations are
ordinary metadata rows with one name and distinct literal feature branches. Details
derive a presentation-only allocation identity from that pair (never persisted): PR/CI
evidence keeps each record's own base and PRs, qualified by branch only when a name
repeats. Task resources shows one primary clone per repository and each exactly
corroborated worktree with a visible branch line; a missing allocation stays unavailable
rather than borrowing a sibling or primary path.

**Workspace and branch context** is the single section after Task resources
for zero, one or many allocations. It has one Refresh Git context control and shared
freshness/error status, then one entry per recorded allocation using the same structure
regardless of count: repository and literal feature branch, base branch and PR count
(or no PR, without repeating detailed PR/CI evidence), and that allocation's own Git
observation. The observation is matched by literal repository name and feature branch,
never array position, and shows clean, a dirty-file count or an explicit uncertainty,
with the matched root and upstream comparison when observed. There are no Working
tree/Coverage boxes, task-wide status claim, singular root/confidence fields or second
branch list. A missing, ambiguous or unscanned allocation stays visibly unconfirmed,
and a failed refresh marks retained facts last known; neither becomes clean or zero.

Both Kanban and Cockpit use the shared Details renderer: **General info** retains the former Operator next step contents and places **Created with Pivan** and **Implemented with Pivan** after Last updated and Run ID. The unchanged Task resources section immediately precedes Workspace and branch context. Missing version evidence displays Unknown; there is no read-time mutation or historical backfill.

The [schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#pivan-version-provenance-t1502) owns both optional nullable root strings. Creation captures the creating harness distribution once; confirmed Start and successful explicit exact-session Resume obtain the running app's native About.version through the existing outer service composition. First known values survive later runs and ordinary writers. A newly observed legacy Resume is prospective provenance, not proof of its original historical implementation. These facts grant no lifecycle/start/merge authority; existing ownership, controls, expected-content and partial-write semantics remain unchanged.

<a id="planner-model-and-clean-model-labels-t1509"></a>

## Planner model and clean model labels

The shared Kanban/Cockpit Task brief summary places **Planner model** then **Execution model** after the Execution field. Known values show only `provider/model`; absent/unresolvable evidence shows Unknown. The presentation recognizes only the existing App Settings default, explicit Start override and Pi current model suffixes, preserving punctuation in real IDs. Raw execution facts/warnings remain unchanged. The summary reflows with pane width and long values wrap. Adjacent version/info/resource behavior remains unchanged.

The [planner schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance-t1509) owns the optional nullable field, original-attempt capture and live native binding. Canonical creation snapshots the exact guided session's actual model before reservation/publication retries, then the original committed object retains it across delayed receipts, pending reconciliation, cost updates and later model switches/Start/Resume. No read-time default/backfill, model-selection change, approval or Start effect is introduced; old/unavailable evidence remains Unknown. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

<a id="new-task-configuration-validation-t1469"></a>

## New-task configuration validation

Every present `kanban.json` needs [classification](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#required-classification),
including terminal and Proposed records. Local Check and strict validation treat
missing or invalid classification as a failure, not a warning. A task folder
without a Kanban file is not an error and does not get one automatically.

Generic schema validation still accepts nullable historical workflow and autonomy
fields. New creators separately run
`pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready`
before claiming verification success or handing off. Present new metadata uses
Dispatcher-managed / A3 defaults (or explicit supported choices), preserving HITL
gates and absent/null scheduler/owner/run identity. Customized descriptive handoff
text does not excuse null configuration; pristine planning-cost repair remains
unchanged. No Kanban record is required merely for descriptive bookkeeping.

This read-only check validates configuration, not Start eligibility or consent.
Finalized dependency-blocked tickets retain their lifecycle/blockers; creating,
Proposed, active and terminal targets are inapplicable. Keep implementation
unstarted through Not started status and no Start without captured consent, not
by nulling configuration. Native claims, Stop/Pause, worker exclusion and all
saved gates remain independent. See [CLI contract](pivan-harness-cli.md).
See [bundled-guidance adoption](bundled-harness-skills.md#bundled-harness-skills) for new instructions/flags.

### Classify existing tasks

Before upgrading, validate the workspace with the new runtime's `kanban-json-validate`
and fill in both fields on reported records. Older runtimes can create unclassified
tasks until upgraded, so recheck any tasks created during the changeover.

Where a workspace has a retained classification backfill, run its `classify_kanban.py`
from the workspace root: use `coverage` to identify stragglers, `classify <epic-id>
--areas <area-list> --out <results-file>` to prepare values, then `write <epic-id>
--results <results-file>` to add the classification without altering other fields.
The script skips active or locked tasks. Wait for their owners to release them and
rerun; do not clear a lock to force classification. For workspaces without the
backfill, coordinate an equivalent classification-only update before adoption.
Rerun `kanban-json-validate` to verify the result. There is no automatic migration.

<a id="recorded-pr-delivery-feedback-t1280"></a>

## Recorded PR delivery feedback

Done and Cancelled cards are eligible for a PR badge for 72 hours after a known
closure, and only for PRs explicitly recorded as open. **Done · PR open** means
GitHub confirmed at least one is open. **Done · PR open?** means open is not yet
confirmed; it also covers failed checks. The badge is hidden once GitHub reports
all candidates merged or closed. The tooltip names the PRs and their results;
Details keeps the recorded PRs and shows GitHub's separate result or error when checked.
Older or undated cards are not checked and show no PR badge.

Each candidate PR is checked at most once per app session as the workspace loads
or refreshes. There is no polling, write-back, or change to CI monitoring.
Acknowledgement does not affect the badge or change lifecycle/PR facts.

Each successful `sync-progress` prints unresolved Done/open delivery advisories or
nonterminal QA/open lane hints, followed by one reconciliation reminder. Done wins
against stale QA metadata. Messages repeat on each call, deduplicate per repository
and PR number/canonical URL, and make no network calls or state/control changes.
Invalid optional metadata produces an unavailable diagnostic, never an otherwise
successful sync failure; checklist verify remains unchanged.

Optional `repositories[].pullRequests[].deliveryDisposition` is null/absent or
`{ "kind": "accepted-unmerged", "reason": "Nonempty human-readable reason" }`.
Known fields are validated across Python/TypeScript/native readers; opaque additions
remain retained. This acknowledges intentionally unfinished delivery, not evidence,
content approval or unattended merge consent. Same-identity ordinary refreshes retain
it unless explicitly replaced/cleared. Use the supported [descriptive CLI writer](pivan-harness-cli.md#pr-delivery-disposition)
for one existing repository/PR, including after Done. No migration/backfill occurs;
[matching-participant adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

<a id="checklist-progress-reminders-t1751"></a>

## Checklist progress reminders

Task runs should tick each checklist item as soon as it is finished
([task → Active execution rhythm](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#active-execution-rhythm)).
To make drift visible, `kanban-transition`, `trace append`, `task-pr` (after it
reports a PR) and `task-finalize` print an advisory after their own result, but only
for a `🟡 In progress` task with `kanban.json` and a readable checklist with eligible
phase items:

- `CHECKLIST: <ticked>/<total> ticked; next <phase>/<item> "<text>"; checklist.md last changed <age>.`
  Counting matches derived progress; the item text is truncated to one short line.
- `WARN:` when a stage moves to Validation or Delivery (`validation`, `qa`, `delivery`,
  `review-pr`) or `task-pr` reports a PR while **no** item is ticked, or when
  `kanban-transition --phase done` or `task-finalize` runs while items remain
  unchecked. The close warning asks for a truthful disposition (tick finished
  work, leave and explain unfinished work), never ticking just to pass.

`trace append` and `--bookkeeping` print progress only. The reminder is output only:
it never refuses, changes exit codes, writes files or stores state, and machine
output (`task-finalize --capabilities`, `task-pr --dry-run`) stays unchanged.
`task-finalize` reads the checklist before writing lifecycle, so the reminder
reflects the pre-close state. Missing, non-UTF-8 or unaddressable checklists are
silent; an internal error is at most one stderr note. `checklist`, `sync-progress`
and `checklist verify` are unchanged.

<a id="proposed-ticket-review-t1148"></a>

## Proposed ticket review

This is **legacy-only inspection/recovery** for existing Proposed records. New
Proposed publication and its intake ceremony are retired; improvement sessions
publish ordinary finalized Not started tasks. No review action originates a new
proposal or automatically converts/approves a historical one.

Durable Proposed tickets appear in Intake even with a creating marker or apparent
100% progress; ordinary transient creating stubs remain hidden. Card and detail
**Review proposal** actions open an ordinary, explicitly user-requested review-only
session, not dispatcher execution. Review rechecks the exact selected workspace and
task identity/status with a fresh native scan before launch. Duplicate pending
gestures coalesce; an existing review tab opened by that editor is focused rather
than duplicated, unless closed, failed, renamed or reassigned. Both card and detail
hide Review proposal while that exact editor-opened review tab remains usable,
including connecting, connected, running and idle states, whether selected or not.
AI Sessions remains the way to return to it. Closing, error/disconnection, rename
or reassignment restores the action subject to proposal eligibility. The editor's
reactive provenance registry identifies reviews; current shell tabs and cockpit
assignments determine usability, not task progress or scheduler state. Board/detail
remounts do not reset that editor-owned association. Cancellation and launch failures
retain ordinary shell semantics without changing proposal state.

Review is not approval, finalization, successor consent or Start. Applicable proposal
approval requirements (including any saved E0001 Target layer and Cost estimate
gate) remain binding in the historical packet and legacy-only bundled helper.
They are not new-task requirements. Genuine later operator approval may authorize proposal
finalization; implementation still requires a separate normal Start. Both pure
Start/dispatcher eligibility and Resume traceability independently refuse Proposed.
Unknown/newer-schema warning records do not gain a Review or execution action.
No approval journal, state migration or automatic task worker is introduced.

<a id="exact-queued-merge-controls-t1230"></a>

## Exact queued merge controls

Task Details has no merge inspection/delegation/revocation controls.
It retains repository PR/check links, remote runs/history, pending ownership,
revoked and in-flight/unknown facts without calling every registered PR queued.
Raw errors remain visible. No Pivan acknowledgment means the authorized delivery
session still owns the next action, not an invented operator approval step.

For delivery-session ownership and foreground CI/merge, apply [task's run
contract](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).
[Legacy compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230)
keeps strict v1/v2 history and in-flight facts readable, with no control operation,
replay or migration. No replacement advanced
panel is added. Stop/Pause and all independent gates remain. Facts never navigate,
grant, launch or certify delivery.

<a id="dispatcher-instruction-hierarchy-t1484"></a>

## Dispatcher instruction hierarchy

The dispatcher presents six stages: current run/controls, packet and immediate work,
conditional validation/recovery, conditional delivery, boundary-only stops/reporting,
and completion/resources. Current saved controls and task/epic/repo policy still
win; headings grant no action authority. Bounded foreground CI observation and checked merge stay
in delivery, while optional reports, attributed completion and scheduler-owned
resources are finishing guidance, not startup checkpoints.

The already-started implementation worker continues with the next unfinished authorized
action in the same session after prereads, planning, setup, inspection and progress
updates. Preparation-only/no-blocker summaries, phase checkpoints, safe routine repair
and useful progressing CI waits are not terminal boundaries or requests for Continue.
Before voluntarily ending unfinished, identify a real applicable blocker/decision or
operator-directed stop/disposition; otherwise keep executing. Terminal reporting is
conditional on that genuine boundary or legitimate completion, never permission to end.
Current Stop/Pause, exclusion and independent gates still bind only affected actions;
all agreed delivery and explicit unfinished-acceptance requirements remain unchanged.

Normal execution routes cumulative scope/workflow decisions to the already-required
[task material-scope boundary](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#material-scope-changes-require-operator-approval).
The session judges materiality and obtains scoped operator consent through existing
operator input/needs-operator controls; there is no new classifier, schema or approval
state machine. Bounded adaptation/diagnosis/necessary repair remains autonomous inside
the approved outcome and independent gates. Rendered-contract tests prove routing and
compatibility, not future model obedience or installed adoption.

`prompts/kanbanDispatcherPrompt.ts` owns feature-local context and stage guidance.
The native corpus supplies `src-tauri/harness-prompts/kanban-dispatcher.md` for
Start dispatch. The async builder uses one strict single-pass composer, without
workspace fallback reads. Tests exercise that builder with the real asset and
reject invalid templates; disposable dispatch can exercise the native seam.
Other prompts and historical transcripts are unchanged; [guidance adoption](bundled-harness-skills.md#bundled-harness-skills)
applies. Resource prose follows the current
[Closed at-only retention authority](task-scratch.md#current-closure-policy).

## Public routing

- `src/features/kanban/application/runWorkflows.ts`: `createKanbanRunWorkflows` owns
  Start/Resume sequencing. `runCapabilities.ts` describes the outbound capabilities;
  `domain/runContract.ts` is the narrow task snapshot (identity, status, creation
  state, metadata). Neither application nor domain imports React, Redux or services.
- `features/kanban/domain/`: eligibility, task labels and scheduler input contracts.
- `features/kanban/adapters/sessionOperations.ts`: real session RPC adapter for the
  application-owned `KanbanSessionOperations` contract. Workflows receive model/name
  values and acknowledged operations, never JSON commands, response envelopes or
  expected-command lists. The existing thunk binds this stateless adapter once per
  capability composition; launch, text input, native authority and state owners stay separate.
- `features/kanban/adapters/runCodecs.ts`: real metadata/prompt/shell-context wiring,
  reusable without a store. Codecs are not native persistence or transaction authority.
- `features/kanban/state/kanbanThunks.ts`: Redux fact publication, preference reads,
  clock/UUID/native composition and user-requested landing. Existing action names,
  single state owners, thunk arguments and rejection semantics are retained.
- `features/kanban/events/`: ready/start/successor reconciliation and its non-overlap
  React lifetime. Native claims remain authoritative; background starts never navigate.
- `features/kanban/ui/`: board, filters, detail, Start confirmation and velocity views.
- `features/kanban/model/`: checked projection layer for serializers, projections and
  text builders such as the handoff prompts. The clock and Intl are allowed; IO is not.
  It is not pure domain, and its non-React/JSX restrictions apply.
- `features/kanban/prompts/`: outer renderers for the app-owned compiled corpus and
  synchronous compatibility shell described above. Workspace prompt copies are not
  fallback templates; legacy deadline diagnostics retain their owner.
- `src/shared/kanban.ts`: one pure schema-v1 contract used by workspace, monitoring,
  cockpit and Kanban. Consumers import it directly; dead root DTO re-exports are gone.
- `src/services/taskReady.ts`, `taskStart.ts`, `taskSuccessor.ts`: typed native invoke
  mechanics remain platform-owned. Claim/verify/begin/finish payloads are unchanged.

Named cross-feature public entrypoints, acyclic dependencies and exact compatibility
edges are checked in `frontend-tooling/frontend-ownership.json`. No runtime mega-barrel is
introduced. The existing prompt compatibility aggregation is app composition rather
than a reverse session-launch → Kanban feature dependency. Kanban uses public session
launch preference adapters and session interaction fact actions.

App composition binds cockpit activation and shared harness facts, Workspace's public
refresh API, Git projections and platform services through the checked named public
contracts. Shared root/store contracts and platform transport have explicit owners in
`frontend-tooling/frontend-ownership.json`; there is no pending migration ledger. Task-created
receipt/recovery and retention protocols retain their own transport and lifetime owners.

Kanban exposes only the three Start gesture types through `domain/startIntent.ts` for
app command composition. The mixed scheduler facade is private; its duplicate prompt
builder alias is removed in favor of the existing template owner. Eligibility modules
remain available within Kanban and to direct tests, not as unused foreign permissions.
All real commands/views and native contracts remain unchanged. See [public contracts](frontend-public-contracts.md)
for consumer rationale and repeated protocol/editor probes.

## Start approval selection

The [Kanban Settings switch](user-guide.md#starting-a-task-and-following-it) controls
visibility only and defaults to off. Start uses the approval values from the fresh
post-claim task scan unless the operator edits the visible choices and confirms Start.
An explicit all-off selection clears the three optional approvals for that run;
Cancel never writes them. Guided, shared and successor Starts send no gate override.
Absent saved choices mean no optional approvals, not an exemption from required policy.

The confirmation stays open for chain checks. At handoff the board closes it and
saves the workspace's Stay in Kanban choice. The transient start state disables
card Start and Resume through navigation and holds one failure for the app shell.
For this explicit dialog origin, the launch failure uses the modal instead of the
workspace-error banner. Other origins keep their own reporting. The modal only
offers to reopen Start after checking current workspace/task and session eligibility;
it does not retry or relax native admission.

## Await and failure contract

| Stage                                                                                                         | Preserved outcome / authority                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native exclusion claim → fresh scan → eligibility                                                             | Refusal precedes file mutation and worker creation. UI refresh coalescing never substitutes for the transactional scan.                                                                                                                                                                                         |
| Guided/automatic verification                                                                                 | Native claimed result and exact task identity remain required; automatic runs use saved gates. Guided ready uses live-origin implementation overrides from fresh native verification (never planning choices); operator-message starts use only fresh native-bound choices, and successors remain default-only. |
| Optional metadata + required trace read → deterministic path + preflight template                             | Optional metadata read retains the existing missing/unreadable fallback. Other failures release only an acquired prelaunch claim.                                                                                                                                                                               |
| Metadata write → trace write → refresh → dispatcher template                                                  | Partial writes remain partial; there is no invented rollback or atomicity.                                                                                                                                                                                                                                      |
| Successor begin → connecting → native launch                                                                  | Revocation prevents launch. Once launch is attempted, errors are uncertain: retain the exclusion claim, never retry automatically.                                                                                                                                                                              |
| Numeric link write → refresh → name → model/thinking                                                          | Link is durable before prompt acceptance. Operator-message explicit choices require positive acknowledgements and effective-state confirmation or stop before task input; other origins and omitted defaults retain nonfatal fallback warnings.                                                                 |
| Connected/registered facts → user landing → task activation → initial prompt/running facts → input            | Only the outer user adapter translates [eligible landing](session-launch-workflows.md#behavior-matrix); background reconciliation retains navigation.                                                                                                                                                           |
| Correlated positive initial prompt preflight → guarded checklist lifecycle write → workspace/artifact refresh | Confirmed Start promotes the current root checklist to In progress before later bookkeeping, without a model edit/watcher. Rejected/unconfirmed input never promotes.                                                                                                                                           |
| Latest metadata/trace read → running template/write → persistence assertion → refresh → release               | Startup is not reported complete without its existing persistence invariant. Release failure keeps the existing rejection behavior.                                                                                                                                                                             |
| Resume strict saved-record read → local path → interrupted prompt → exact-file launch/history/name            | Missing/unsupported metadata or missing local history fails before launching. Existing name is retained; legacy unnamed sessions persist Pi N.                                                                                                                                                                  |
| Resume registration/activation → conditional minimal input → metadata/trace write                             | Assistant/question history suppresses auto-input. Otherwise exactly `Continue from where you left off.` follows exact-file launch. Saved gates are preserved (approved correction).                                                                                                                             |

Task Resume captures the existing history reply's read-only `savedSettings` before native exact-file startup. The shared Resume-only preference adapter retains Pi-restored current-branch model/thinking, silently applies configured App defaults only to absent/unusable values, and confirms effective settings before registration or the conditional `Continue from where you left off.`. This is not fresh Start override precedence: saved gates, controls, identity/name, observations and input suppression remain independent. Provider authentication is observed separately from the catalog; no global preferences or alternate session store are written. Startup, state and transport failures still reject continuation.

Resume publishes the preserved transcript plus its successful edit companion through
the same history fact adapter as selected-picker Resume, after session registration
and before awaiting task artifacts or sending continuation input. The fresh workspace
scan supplies relative-path resolution. Kanban keeps its explicit task assignment;
it does not use picker task inference or reconstruct diffs from current disk/Git.

<a id="confirmed-start-lifecycle-t1412"></a>

### Confirmed Start lifecycle

All manual, guided, shared and successor Starts use one lifecycle promotion owner in
`runWorkflows.ts`. The session adapter waits for the exact session/command/request-ID
Pi `prompt` response with `success: true`; Pi emits it after prompt preflight, without
waiting for model output. Stdin flush, session allocation and optimistic Running do
not qualify. Rejection, timeout or malformed acceptance preserves lifecycle and the
existing uncertain-session/claim recovery; never replay to manufacture confirmation.

After acceptance, the workflow reads current checklist bytes, rechecks exact run,
RPC/cockpit/session-path linkage and promotes one supported Not started/Blocked status
heading through the canonical expected-content writer. Active is an idempotent no-op.
Terminal/unsupported status, changed ownership, concurrent edits or write failure
remain explicit errors without stale replacement. Unrelated content/line endings
survive. Both workspace and assigned-session artifact facts refresh explicitly using
existing stale-read rejection, with no new UI intent or writable status store.

Later metadata/trace/refresh/release failure cannot roll back confirmed execution.
A post-confirmation Stop/Pause remains saved and blocks further continuation, not the
already-required promotion. Preserve actual persistence failures/current bytes and
session/claim evidence. Passive creation/planning/enrichment/lane actions never enter
this owner; Resume keeps its existing exact-session and input semantics.

Fresh Start and explicit Resume are deliberately not a new transactional protocol.
An interrupted native launch, partial filesystem write or stale cross-process edit
still requires existing native recovery/operator evidence. Frontend fakes cannot
prove disk atomicity, consent validity or a live provider outcome.

<a id="unfinished-task-resume-availability-t1025"></a>

## Unfinished-task Resume availability

Resume candidates use task lifecycle, valid recorded linkage and absence of the
linked live worker, not interruption prose or a scheduler-outcome allowlist.
A succeeded run remains resumable until task finalization; explicit run cancellation
remains excluded. Board lookup resolves only the recorded local file. Card/detail
share the same policy and registered RPC identity, so an unrelated worker reusing
a cockpit ID cannot hide Resume. Current connection facts, joined to that registration,
establish liveness even for an idle/no-turn Resume with no harness activity status.
Retained tabs or stale activity alone do not establish liveness after disconnection.
An exact live linked session suppresses both fresh card Start and replacement Resume,
including idle/no-turn connections whose saved scheduler is blocked or needs-operator.
Details and explicit session-dot navigation remain available; no activity, selected-tab
or local-history lookup is required to exclude fresh Start. This does not prohibit
manual continuation of blocked tasks after genuine disconnection or replace native admission.
The board, Cockpit detail, dispatcher status/navigation and both Resume admission
checks share the current-worker resolver. Besides the recorded RPC/cockpit link,
it recognizes one connected registration whose current native-observed absolute
transcript path exactly equals the task's recorded path. Ordinary selected-file
Resume allocates new RPC/cockpit IDs without rewriting scheduler metadata.
No basename, label, assignment, selected-tab or path-alias inference is used;
foreign/forked paths and ambiguous registrations do not establish a live link.
A known different current transcript also invalidates an otherwise matching stale
RPC link. Native exact-file/task exclusion remains independent. History restoration
never fabricates activity. Delayed lookup results are keyed to recorded path and
current identity facts and cancelled; remount resolves availability again without
modifying task or navigation state.

Resumable card footers offer **Resume task** instead of fresh **Start task**, using
that same resolved-path traceability even in blocked/QA-failed or unfinished-success
states. Missing Resume wiring never falls back to Start for a resumable card.
Card clicks use the existing board Resume workflow without opening Start confirmation
or opening/retargeting Details. Pending dispatcher submission disables card execution
and coalesces duplicate gestures; rejection is visible with Details closed. Availability
and continuation do not clear failed checks or saved gates.

The Resume thunk freshly scans the task before applying this policy and rechecks
live identity before native launch after asynchronous file lookup. This is frontend
stale-action protection, not a new cross-process claim/transaction protocol. The
existing exact-file continuation, retained name/history, prompt suppression and
saved HITL gates remain authoritative. Connected tests replace only external IO;
disposable visual smoke separately verifies cold-mount availability.

<a id="action-scoped-explicit-continuation-t1231"></a>

## Action-scoped explicit continuation

Explicit Start (including a native operator-message request) does not use blocked
engineering status, failed guardrails, missing delivery approval or past attempt
counts as a worker veto. Automatic guided/successor paths retain bounded automatic
eligibility. The shared ready helper accepts finalized unfinished Not started,
In progress and Blocked tasks; [mechanical launch readiness](#mechanical-launch-readiness) owns target/file safety rather than packet quality.
No repair keyword, bypass flag or action classifier exists.

Native exact task/transcript leases and uncertain startup claims are unchanged.
Stop/Pause is reread at native startup; reports/notification-only observation remain
available. Start/Resume rereads linkage and controls before launch/input and uses
existing expected-content writes rather than overwriting a concurrent edit. Resume
uses current recorded session identity and preserves unchanged or explicitly changed
controls, repositories, guardrails and provider observations. Prior scheduler outcomes
are retained in existing historicalExecutionEvidence before replacement. Worker
running/settled is not engineering success or lifecycle Done. An uncertain launch or
post-launch failure keeps the worker/claim for reconciliation, never an automatic retry.

[Matching-participant adoption](components-overview.md#runtime-dependencies-and-delivery)
applies; older participants can retain their former semantic refusal. No claims
are cleared or live sessions adopted. Rollback preserves transcripts and current
controls and must reconcile any live/uncertain worker first; prefer a compatible
forward fix rather than erase observations to satisfy an old reader.

<a id="plain-language-stop-explanations-t1260"></a>

## Plain-language stop explanations

Use the [shared GUI rule](../src-tauri/harness-prompts/operator-stop-messages.md)
for whether to ask and how to explain a mid-work stop. The dispatcher adds only the
Kanban specifics: an unfinished final reply is one concise visible reply, without
a separate **Task handoff** heading, presentation token or disclosure. It carries
no routine technical/N/A inventory, retains a relevant PR link or failed-check
fact when it helps the decision and keeps remaining delivery obligations visible;
technical evidence remains in task/PR state. Clarification keeps the existing
questionnaire-only transport, without an appended handoff.

Only an actual Done or Cancelled judgment includes a handoff. The
[dispatcher](../src-tauri/harness-prompts/kanban-dispatcher.md#5-stopping-and-reporting)
opens it with `## Task handoff <!-- pivan-task-handoff: done -->` on its own line
(`cancelled` for cancellation), making the handoff expanded by default. Below the
heading come the outcome, a linked grid of all PRs and their states (or a reason
there is no PR), what changed, and **Needs you**. When [`task-finalize`](pivan-harness-cli.md#attributed-task-completion)
prints a positive friction count, a Done handoff then shows one
**Friction recorded: N entries** line linked to `friction.md`. Cancelled handoffs
omit the line. **Worth knowing** follows only for consequential exceptions.
A Done handoff ends with a plain **Change size** label and one visible
[breakdown](pivan-harness-cli.md#pr-change-size-breakdown) per merged PR with a
recorded measurement, titled by number. The handoff has no toggle for the entire
breakdown; Task Details still does. Pivan reads the records from the session task's
saved `kanban.json`; the worker prints nothing. In either surface, switch between
**Characters** (default), **Lines** and **Table**. Expand a category with several
languages to see their file counts and amounts. Categories start collapsed and
stay expanded when switching views; neither choice is saved.
The total, the "Not in total" categories and the rules, fallback, truncation, rename
and binary notes stay visible in every view. A handoff message that embeds a legacy
`pivan-change-size` block renders that block instead. Because records are read when
rendering, a reopened task's earlier Done handoffs show its later merged PRs too. The
automatically attached section is absent without records, without a session task
and on Cancelled handoffs. Failures, unknowns and open obligations stay visible.
Read the cockpit's Git, Checklist, Trace and Smoke tabs for technical evidence;
non-blocking warnings stay in the trace. Cancellation implies neither Done nor
successful delivery. The token describes presentation, not canonical lifecycle or
permission. Session Markdown recognizes
this heading (bare/unknown context defaults collapsed), ends it at the next
level-one/two heading, and leaves quoted/fenced examples, raw/streaming output,
initial prompts and Debug access unchanged. Without handoff text, the disclosure
is omitted and valid Change size records render on their own. Manual toggles survive
ordinary rerenders. Task status is not looked up retroactively for old replies; a session
ending, phase completion or merged PR does not establish Done. Current controls,
completion requirements and authorized diagnosis/repair are unchanged.

This guidance ships in the app-owned dispatcher corpus and its synchronous
renderer. Rendering tests and dev-app prompt inspection establish delivery, not
a guarantee of future model compliance. Already-delivered prompts/transcripts
remain historical; [guidance adoption](bundled-harness-skills.md#bundled-harness-skills) applies.

## Automatic continuation after an unrecorded stop

A healthy Kanban task worker can get `Continue from where you left off.` in the same live session when its turn ends and the card still shows a running Implementation, Validation or Delivery phase. Record a blocker, operator decision, failed check or runner merge wait through `kanban-transition`, and close finished work with `task-finalize`, so the app does not mistake it for an unrecorded stop. Closing moves the card to Done without writing a worker outcome.

Tasks with human approval gates, Stop/Pause, questions, queued input, active tools, compaction, session errors or changed ownership are excluded. The app does not restart a worker or treat its automatic message as consent. An operator message resets the limit. After the regular continues, one optional escalation uses the selected model and keeps it for the rest of the session. If no further continuation is available, the Session feed and the card's last outcome show why the app stopped. Each automatic continue is recorded in task state and trace; neither the notice nor the count changes the worker outcome or task lifecycle.

The feature is off by default. See [Kanban settings](preferences-diagnostics.md#kanban-auto-continue) to enable it. Manual Resume is unchanged.

<a id="mechanical-launch-readiness-t1232"></a>

## Mechanical launch readiness

The shared app/helper verifier checks the canonical target and actual consumed
file/representation safety, not packet completeness. Optional plan/trace/spec,
navigation and generated INDEX/progress may be missing, empty or stale under
explicit targeted repair. Checklist/plan lint remains separately invoked advisory
feedback. The directory-binding digest does not certify prose or validation.
Immutable publication, native message/chain consent, active creator/lifecycle/lock
exclusions, claims and current Stop/Pause remain separate owners; ready never
starts a worker. Missing trace is created by exclusive native bookkeeping
creation before Start/Resume, which refuses existing unreadable/nonregular or
concurrently added files rather than overwriting them. Historical requests are not
migrated; [runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

Provider-free real-app coverage adds `--mechanical-readiness` to
`scripts/smoke_simple_kanban.py`: public CLI/app verify/inspect preserve incomplete
packet bytes and digest, then actual Start creates missing trace and exact-session
Resume retains adjacent unsupported records. Inspect captures separately.

<a id="semantic-session-compatibility-t1017"></a>

## Semantic session compatibility

Five operations cover the existing wire seam: `readCurrentModel`, `setModel`,
`setSessionName`, `resumeSession` and `readSessionName`. The adapter preserves the
3-second model query versus default 10-second operations, `id ?? modelId` legacy
projection and the model query's existing leniency about response success. Resume
name confirmation instead rejects explicit failure, trims nonempty names and returns
absence for legacy unnamed sessions. The workflow still chooses `Pi N`, model fallback
labels/warnings, thinking order and whether to send continuation input. No extra
confirmation request, retry or recovery behavior was introduced. Resume accepts both
`resume_session` and `switch_session` acknowledgements. Transport rejection context
and error identity remain unchanged.

## Kanban record operations and history

[`task/kanban-json-schema.md`](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md) owns the field contract; this section owns record operations and history.

<a id="supported-only-validation-after-t1182"></a>

### Supported-only validation

Strict and local Check sweeps require schema1. Schema2/3 archives have no separate validator, in-memory projection or manual-removal admission path.

Unsupported versions and malformed known records fail closed regardless of terminal status, scope or local-check noise policy. Unknown fields alone are compatible. A discriminator-only change cannot admit legacy journals or overrides as v1 authority. No automatic migration or evidence rewriting occurs. `historicalExecutionEvidence[].value` remains opaque retained v1 evidence.

The v1 reader also accepts optional `remoteCi.runHistory[].coverage` with required `{version: 1, requiredSha, createdAt, requiredChecks}` and optional `merge: {featureRequestId, featureSha, featureBranch, mergeSha, prUrl}`, plus opaque additions. SHA/identity fields remain nonempty strings, checks an array of strings, timestamps valid zoned calendar instants, and PR URLs canonical. Recognized versions/types and all original remote-CI checks remain enforced. Exact `mergeDelegation` controls retain known generation/history/origin/state consistency checks; extras supply no consent. Version 1 retains operator UI/chat history. Version 2 requires an explicit `handoff` / `task-session` event with null messageId and native `session` provenance (rpcSessionId, runId, sessionPath, taskIdentity, submissionId, pendingRefusal). Old strict v1 participants reject v2. Registration, observation and lifecycle never create a handoff. The packaged JSON schema describes structural keys/types; canonical runtime validators additionally own calendar and control-consistency checks.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal uses strict supported metadata and committed provenance to assess manual settlement. Unsupported versions refuse. The [manual activity protections](task-scratch.md#activity-coordination-and-manual-separation) distinguish a live worker from a stale saved claim without erasing history. File/cwd use, unique ownership/association, reference/alias and clean delivered Git proofs also remain mandatory through final pre-effect revalidation. This assessment grants no automatic-retention clock, writer, Resume, launch, delivery-assessment or finalizer authority.

For schema1, the exact T0969 and T0994 checklist-created historical start-recovery suffixes can supply manual nonownership only with committed prior terminal history and a verified source-checklist digest, creation line and time at their introduction commit. T0969 retains its implementation/null/Coding suffix and typed relative source fact; T0994 requires its no-phase/null/null suffix, exact absolute same-task checklist path and original opaque evidence string. No on-disk sorting, generic unordered-history exception or automatic clock relaxation is performed. Genuine reopens, uncertain provenance and task-specific admission after retained settlement refuse. Workspace-only admission is a freshness input, not task-specific reopen proof; both scopes' original bytes/identity are bound through confirmation and final revalidation.

Receipt-less manual targets require an independently unique concrete task association and current physical Git repository/registration/branch proof before any explicit-null claimant can be excluded through committed terminal nonownership and current absence of use. Unknown/missing/malformed identities, invalid existing receipts and competing aliases/claims still refuse. No receipt is adopted and automatic callers retain their existing strict ownership and aggregate admission semantics.

### Lossless updates and compatible participants

Unrelated writes preserve opaque JSON values at their original object paths. Same-identity repository/PR updates retain additions even when reordered; removing a PR explicitly removes that targeted object only. Cost, lane/scheduler, remote-CI and attributed-finalization paths preserve unaffected data and adverse facts. Receipt updates never backfill omitted known coverage from older observations. Read/scan is non-mutating. Retired `scheduler.deadline` is known inert input with its existing omission contract, not an unknown extension.

App/native/frontend and packaged helper consumers must ship together. Older strict readers may reject extensions; older serializers may drop them. Inspect extended persisted state before a rollback and use a reviewed compatible strategy, never automatic extension deletion or installed-byte patching. Shared extension/known-invalid fixtures are under `tests/fixtures/kanban-v1-{extensions,invalid}.json`.

### Supported adoption

Apply [installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest)
and the [installer layout](pivan-harness-cli.md#canonical-package-layout) before
expecting a changed live Check result. Any further data migration needs its own reviewed manifest, compatible installed readers, coordinated writers and byte-exact rollback. After authorized adoption, verify `pivan-harness doctor --json` and payload provenance, then rerun the live toolbar Check (or `pivan-harness validate-harness --local-check-noise-policy`). Source or copied-payload smoke is not proof of installed adoption. Rollback uses supported delivery, never evidence deletion.
