# Kanban frontend ownership and workflows

T0995 separated execution coordination, presentation and native authority, including
preservation of saved QA/review/deploy HITL gates on explicit Resume.

## Five-stage projection and compatible writes (T1612)

The board projects five ordered stages: Intake, Implementation, Validation,
Delivery and Done. [The task stage guide](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-stages.md)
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

## T1131 restored-flow contract

The tracked tree is restored from pre-T1045 commit
`9b7dab05288c1bb819c70aba09e0dd95fd39e6f6`, with enumerated safety, declaration,
release-history and test-tool exceptions. The checklist carries no duplicated
operational declaration or warning (T1686): current operational lane, state and next action
belong in existing Kanban metadata, while trace retains historical events and the
checklist retains lifecycle and task work. Missing Kanban creates no fallback.
Same-run running updates preserve an explicit lane; checklist percentage is not phase authority.

Tasks use schema1. T1182 converted the selected workspace's 41 completed schema2/3
records through a separately reviewed, reversible data PR, then removed T1140/T1176
historical display and timing projections. Converted records use ordinary task
metadata for Done details, recorded PRs and stored-start analytics. The mapping
preserves failed CI and retained running/blocked scheduler facts; it grants no
Start/Resume, cleanup, ownership, passing-check or release authority.

Unsupported versions retain metadata warnings and strict codec refusal. Native
task-file mutations reread persisted unsupported discriminators and refuse writes,
creation and removal, including nested journals/receipts; raw files stay readable.
No startup, scan or render migration exists. Byte-exact backups outside task
discovery are not executable metadata. Source delivery does not install an update,
replace a worker or authorize another workspace's migration.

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

This schema1 flow reconciles only proven cancellation-only pending replacement (T1164); see [the exact observer/terminal contract](monitoring-workflows.md#proven-pending-replacement-t1164).
It retains cancelled history and asynchronous ownership, not synthetic success,
new schema fields, a recovery subsystem or permission to reset failed schedulers.

## Schema-v1 additive compatibility (T1281)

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

## Current QA failure projection (T1629)

The QA failed card badge reflects a current failed guardrail status or the explicit
current substates `QA failed`, `Validation failed`, `Failed guardrail`, and
`Failed guardrail — Needs operator` (case and whitespace normalized). Narrative
handoff, history and worker outcomes do not establish a current QA failure; absence
of the badge does not mean QA passed. CI, worker, guardrail details and continuation
retain their independent facts and controls.

## Card hints and deliberate details (T1530)

Cards use the concise **Open task details.** hint instead of concatenating Goal,
Notes, next action, lane/status or internal paths into hover prose. Nested slug and
lock/open-PR hints do not restore the dump; full ownership and delivery facts remain
in accessible status text and the existing Details/artifact route. The task-specific
card summary and its source projections are unchanged. Card opening, independent
Start/Resume/Review controls and their safety gates retain their owners and behavior.

## Task Details and version provenance (T1502)

Both Details consumers show the complete selected brief from the additive native
`briefSources` candidates (T1715), using the existing excerpt-based source choice
and normalization. Board cards keep their compact summaries; older summaries
without full candidates retain their available text. Details omit only the Run
state display, preserving scheduler facts, costs, execution time and controls.
Resource rows use local compact spacing; each repository branch record uses the
shared Details box treatment without duplicating detailed PR/CI evidence.

Same-repository allocations (T1793) are ordinary metadata rows with one name and
distinct literal feature branches. Details derive a presentation-only allocation
identity from that pair (never persisted): branch records and PR/CI evidence keep
their own base and PRs, qualified by branch only when a name repeats. Task resources
shows one primary clone per repository and each exactly corroborated worktree with
a visible branch line; a missing allocation stays unavailable rather than borrowing
a sibling or primary path. Workspace context replaces the singular root/confidence
fields with allocation coverage and a per-allocation list; a task-wide clean/dirty
state requires a complete same-repository observation, never a partial or failed one.

Both Kanban and Cockpit use the shared Details renderer: **General info** retains the former Operator next step contents and adds **Created with Pivan** and **Implemented with Pivan**. The unchanged Task resources section now immediately precedes Workspace context. Missing version evidence displays Unknown; there is no read-time mutation or historical backfill.

The [schema contract](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md#pivan-version-provenance-t1502) owns both optional nullable root strings. Creation captures the creating harness distribution once; confirmed Start and successful explicit exact-session Resume obtain the running app's native About.version through the existing outer service composition. First known values survive later runs and ordinary writers. A newly observed legacy Resume is prospective provenance, not proof of its original historical implementation. These facts grant no lifecycle/start/merge authority; existing ownership, controls, expected-content and partial-write semantics remain unchanged.

## Planner model and clean model labels (T1509)

Shared Kanban/Cockpit General info adds **Planner model** beside **Execution model**. Known values show only `provider/model`; absent/unresolvable evidence shows Unknown. The presentation recognizes only the existing App Settings default, explicit Start override and Pi current model suffixes, preserving punctuation in real IDs. Raw execution facts/warnings remain unchanged. The model fields share a responsive row when space permits and stack when narrow; long values wrap. Adjacent version/info/resource behavior remains unchanged.

The [planner schema contract](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md#planner-model-provenance-t1509) owns the optional nullable field, original-attempt capture and live native binding. Canonical creation snapshots the exact guided session's actual model before reservation/publication retries, then the original committed object retains it across delayed receipts, pending reconciliation, cost updates and later model switches/Start/Resume. No read-time default/backfill, model-selection change, approval or Start effect is introduced; old/unavailable evidence remains Unknown. Source merge is not installed adoption.

## New-task configuration validation (T1469)

Generic schema validation intentionally accepts nullable historical workflow and
autonomy fields. New creators separately run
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
New bundled instructions/flags require compatible installed adoption separately.

## Recorded PR delivery feedback (T1280)

Canonical Done cards with explicitly recorded `open`/`OPEN` PRs show one persistent
**Done · PR open** badge. Its accessible label/tooltip lists repository/PR identities
and explains these are local records, not newly verified GitHub state. Null, unknown,
closed and merged states do not count; URLs, CI and merge delegation cannot infer open.
Acknowledgement never hides the badge or changes lifecycle/PR facts.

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
matching participants are required, and installing/restarting remains separately authorized.

## Checklist progress reminders (T1751)

Task runs should tick each checklist item as soon as it is finished
([rh-task → Active execution rhythm](../src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md#active-execution-rhythm)).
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

## Proposed ticket review (T1148)

This is **legacy-only inspection/recovery** for existing Proposed records. T1381
retired new Proposed publication and intake ceremony; improvement sessions now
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

## Exact queued merge controls (T1230)

Task Details has no merge inspection/delegation/revocation controls (T1425).
It retains repository PR/check links, remote runs/history, pending ownership,
revoked and in-flight/unknown facts without calling every registered PR queued.
Raw errors remain visible. No Pivan acknowledgment means the authorized delivery
session still owns the next action, not an invented operator approval step.

There is no unattended merge production or execution (retired by T1602). The authorized delivery
session keeps ownership through useful bounded `task-ci-wait` observations,
checked merge and provider confirmation, then normal completion. A progressing
timeout is not a mandatory session end or operator gate; main CI stays asynchronous.
[Legacy compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230)
keeps strict v1/v2 history/in-flight facts readable and authorized revoke available,
without replay, migration or an executable runner promise. No replacement advanced
panel is added. Stop/Pause and all independent gates remain. Facts never navigate,
grant, launch or certify delivery.

## Dispatcher instruction hierarchy (T1484)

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
[rh-task material-scope boundary](../src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md#material-scope-changes-require-operator-approval).
The session judges materiality and obtains scoped operator consent through existing
operator input/needs-operator controls; there is no new classifier, schema or approval
state machine. Bounded adaptation/diagnosis/necessary repair remains autonomous inside
the approved outcome and independent gates. Rendered-contract tests prove routing and
compatibility, not future model obedience or installed adoption.

`prompts/kanbanDispatcherPrompt.ts` owns feature-local context and stage guidance.
The native corpus supplies `src-tauri/harness-prompts/kanban-dispatcher.md` for actual
Start dispatch. The synchronous compatibility renderer keeps a feature-local fixed shell to
respect the frontend/native import boundary. Both share context/stage guidance and
one strict single-pass composer; real-asset equality tests prevent shell drift.
Neither uses workspace fallback reads. Real-asset/parity tests plus disposable actual dispatch protect the
seam. Other prompts and historical transcripts are unchanged; source delivery does
not update the installed app. Resource prose follows the current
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
- `features/kanban/model/` and `prompts/`: existing serializers/projections/renderers.
  These are outer modules, not falsely declared pure domain: they include Date/Intl,
  git/workspace DTO projections and workspace template IO. Former lib helpers retain
  their non-React/JSX restrictions. Prompt literals and legacy deadline handling remain.
- `src/shared/kanban.ts`: one pure schema-v1 contract used by workspace, monitoring,
  cockpit and Kanban. Consumers import it directly; dead root DTO re-exports are gone.
- `src/services/taskReady.ts`, `taskStart.ts`, `taskSuccessor.ts`: typed native invoke
  mechanics remain platform-owned. Claim/verify/begin/finish payloads are unchanged.

Named cross-feature public entrypoints, acyclic dependencies and exact compatibility
edges are checked in `tooling/frontend-ownership.json`. No runtime mega-barrel is
introduced. The existing prompt compatibility aggregation is app composition rather
than a reverse session-launch → Kanban feature dependency. Kanban uses public session
launch preference adapters and session interaction fact actions.

Remaining exact outer edges are recorded per file: cockpit activation and harness
facts (T0996), workspace refresh/service DTOs (T0997), git projections (T0999), and
shared root/store/platform composition (T1003). The ledger assigns final reconciliation
to T1003; these earlier owners may remove their edges as their public APIs arrive.
Task-created/retention transport and lifetime remain in their existing locations;
this change does not rewrite receipt/recovery or retention protocols.

T1019 exposes only the three Start gesture types through `domain/startIntent.ts` for
app command composition. The mixed scheduler facade is private; its duplicate prompt
builder alias is removed in favor of the existing template owner. Eligibility modules
remain available within Kanban and to direct tests, not as unused foreign permissions.
All real commands/views and native contracts remain unchanged. See [public contracts](frontend-public-contracts.md)
for consumer rationale and repeated protocol/editor probes.

## Await and failure contract

| Stage                                                                                                         | Preserved outcome / authority                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native exclusion claim → fresh scan → eligibility                                                             | Refusal precedes file mutation and worker creation. UI refresh coalescing never substitutes for the transactional scan.                                                                                                                                                                                         |
| Guided/automatic verification                                                                                 | Native claimed result and exact task identity remain required; automatic runs use saved gates. Guided ready uses live-origin implementation overrides from fresh native verification (never planning choices); operator-message starts use only fresh native-bound choices, and successors remain default-only. |
| Optional metadata + required trace read → deterministic path + preflight template                             | Optional metadata read retains the existing missing/unreadable fallback. Other failures release only an acquired prelaunch claim.                                                                                                                                                                               |
| Metadata write → trace write → refresh → dispatcher template                                                  | Partial writes remain partial; there is no invented rollback or atomicity.                                                                                                                                                                                                                                      |
| Successor begin → connecting → native launch                                                                  | Revocation prevents launch. Once launch is attempted, errors are uncertain: retain the exclusion claim, never retry automatically.                                                                                                                                                                              |
| Numeric link write → refresh → name → model/thinking                                                          | Link is durable before prompt acceptance. Operator-message explicit choices require positive acknowledgements and effective-state confirmation or stop before task input; other origins and omitted defaults retain nonfatal fallback warnings.                                                                 |
| Connected/registered facts → user landing → task activation → initial prompt/running facts → input            | Original publication order remains. Only the outer user adapter translates landing; background reconciliation retains navigation.                                                                                                                                                                               |
| Correlated positive initial prompt preflight → guarded checklist lifecycle write → workspace/artifact refresh | T1412: confirmed Start promotes the current root checklist to In progress before later bookkeeping, without a model edit/watcher. Rejected/unconfirmed input never promotes.                                                                                                                                    |
| Latest metadata/trace read → running template/write → persistence assertion → refresh → release               | Startup is not reported complete without its existing persistence invariant. Release failure keeps the existing rejection behavior.                                                                                                                                                                             |
| Resume strict saved-record read → local path → interrupted prompt → exact-file launch/history/name            | Missing/unsupported metadata or missing local history fails before launching. Existing name is retained; legacy unnamed sessions persist Pi N.                                                                                                                                                                  |
| Resume registration/activation → conditional minimal input → metadata/trace write                             | Assistant/question history suppresses auto-input. Otherwise exactly `Continue from where you left off.` follows exact-file launch. Saved gates are preserved (approved correction).                                                                                                                             |

Task Resume captures the existing history reply's read-only `savedSettings` before native exact-file startup. The shared Resume-only preference adapter retains Pi-restored current-branch model/thinking, silently applies configured App defaults only to absent/unusable values, and confirms effective settings before registration or the conditional `Continue from where you left off.`. This is not fresh Start override precedence: saved gates, controls, identity/name, observations and input suppression remain independent. Provider authentication is observed separately from the catalog; no global preferences or alternate session store are written. Startup, state and transport failures still reject continuation.

Resume publishes the preserved transcript plus its successful edit companion through
the same history fact adapter as selected-picker Resume, after session registration
and before awaiting task artifacts or sending continuation input. The fresh workspace
scan supplies relative-path resolution. Kanban keeps its explicit task assignment;
it does not use picker task inference or reconstruct diffs from current disk/Git.

### Confirmed Start lifecycle (T1412)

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

## Behavioral evidence

Baseline source: `70c1c115e298ee170baa1f02cca6ee7071c427e9`. The original seven required
suites passed 179 tests before extraction. No existing behavioral expectation was
weakened; moved imports and synthetic graph probe paths were adapted.

| Evidence                                                  | Real boundary                                                                                                                                         | Replacements / limits                                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kanbanConnectedWorkflow.test.ts`                         | Start → saved metadata/activity/task assignment → explicit Resume; actual eligibility, serializers, session preferences, cockpit activation and Redux | Native/RPC/filesystem/template services only; simulated files, not disk proof. Original pre-extraction failing HITL assertion retained and now passes; all eight combinations cover stale UI projections. Refusal and uncertain startup preserve facts/identity/claim behavior. |
| `kanbanRunWorkflows.test.ts`                              | Store-free workflows, real eligibility/codecs/session preference collaborators                                                                        | IO, clocks and fact sinks. Pre/post-launch await failures, templates, partial writes, successor revocation, automatic gate ownership, release and Resume failures; no native/durable claim.                                                                                     |
| Existing thunk/board/dialog/navigation/shared-start tests | Existing policy, UI confirmation/cancel and state anchors                                                                                             | Existing declared service doubles unchanged; old thunk suite still replaces cockpit activation, so the stronger connected suite is complementary.                                                                                                                               |
| `kanbanAdmissionAdapters.test.ts` and existing RPC tests  | Actual typed transport wrappers and outcome/error mapping                                                                                             | Invoke transport replaced; verifies compatibility with capability doubles, not authority behind native commands.                                                                                                                                                                |
| `frontendFeatureBoundaries.test.ts` / architecture suites | Real ESLint config, all file ownership, exact public graph and rejected/valid controls                                                                | Static resolved imports, not whole-program effect proof. Migrated model React, event UI-intent, application outward imports and UI raw invoke probes are enforced.                                                                                                              |
| Isolated dev smoke                                        | Native admission/scan/file writes, Redux/UI and persisted task/session state                                                                          | Only raw Pi transport/provider execution substituted; never operator tasks, credentials or chains. Actual run evidence is recorded in task state/PR.                                                                                                                            |

The pre-extraction connected test discovered Resume clearing selected human gates.
The operator explicitly approved preserving saved gates; this is not an expectation
rewrite to accommodate refactoring. Native/durable evidence remains a separate gate.

## Unfinished-task Resume availability (T1025)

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
Resume allocates new RPC/cockpit IDs without rewriting scheduler metadata (T1746).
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

## Action-scoped explicit continuation (T1231)

Explicit Start (including a native operator-message request) does not use blocked
engineering status, failed guardrails, missing delivery approval or past attempt
counts as a worker veto. Automatic guided/successor paths retain bounded automatic
eligibility. The shared ready helper accepts finalized unfinished Not started,
In progress and Blocked tasks; remaining packet-quality checks belong to T1232.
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

Matched app/helper/guidance source is required for this behavior. Older participants
can retain their former semantic refusal; no source merge installs, rewrites history,
clears claims or adopts a live session. Rollback preserves transcripts and current
controls and must reconcile any live/uncertain worker first; prefer a compatible
forward fix rather than erase observations to satisfy an old reader.

## Plain-language stop explanations (T1260)

When a task session intentionally stops unfinished or needs operator input, its
explanation assumes the operator has not read the trace. It leads with the task's
purpose, relevant progress and remaining work, then explains the actual issue,
practical impact and diagnostic attempts, distinguishing facts from unknowns.
The operator gets a concrete action or decision, why it is needed and what can
continue afterward. App/runner/external waits name the owner and say when no
operator action is needed; they do not invent an approval gate.

Use ordinary language, define necessary jargon and keep detail proportionate.
An unfinished final reply puts this context before `Terminal handoff`; that
section still starts with `PR: <url>` or `PR: N/A — <reason>` and retains its
technical evidence. Mid-session questions supply context without a terminal
summary or changes to questionnaire transport. Successful completion reporting,
current controls and authorized diagnosis/repair are unchanged.

This guidance ships in the app-owned dispatcher corpus and its synchronous
renderer. Rendering tests and dev-app prompt inspection establish delivery, not
a guarantee of future model compliance. Already-delivered prompts/transcripts
remain historical; source merge does not update the installed operator app.

## Mechanical launch readiness (T1232)

The shared app/helper verifier checks the canonical target and actual consumed
file/representation safety, not packet completeness. Optional plan/trace/spec,
navigation and generated INDEX/progress may be missing, empty or stale under
explicit targeted repair. Checklist/plan lint remains separately invoked advisory
feedback. The directory-binding digest does not certify prose or validation.
Immutable publication, native message/chain consent, active creator/lifecycle/lock
exclusions, claims and current Stop/Pause remain separate owners; ready never
starts a worker. Missing trace is created by exclusive native bookkeeping
creation before Start/Resume, which refuses existing unreadable/nonregular or
concurrently added files rather than overwriting them. No installed adoption or
historical request migration follows from a source merge.

Provider-free real-app coverage adds `--mechanical-readiness` to
`scripts/smoke_simple_kanban.py`: public CLI/app verify/inspect preserve incomplete
packet bytes and digest, then actual Start creates missing trace and exact-session
Resume retains adjacent unsupported records. Inspect captures separately.

## Semantic session compatibility (T1017)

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

Baseline at `84063272272f449eda5aa3ca228c354b65e7fdd1`: 14 protected workflow,
connected, transport, UI and architecture/composition suites passed 478 tests.
`kanbanSessionOperations.test.ts` runs the real adapter **and** RPC service with only
native invoke/listen and time replaced. It checks payloads, aliases, parsed values,
rejections, default/explicit timeouts and listener cleanup. Direct workflow tests now
use semantic model/name values; their existing failure outcomes remain protected.
The connected Start → Resume test keeps the production adapter and verifies exact
session-command order/count alongside saved gates, Redux facts and task identity.
Its service/filesystem replacements still do not prove native admission or disk durability.

### Follow-up change-impact probes

- **Response envelope field:** before, inspect/edit `runWorkflows.ts` for model/name
  `.data` parsing and `runCapabilities.ts` for the transport DTO, then update direct
  workflow wire fixtures in addition to service tests. Now the Kanban edit surface is
  `adapters/sessionOperations.ts` plus `kanbanSessionOperations.test.ts` compatibility
  fixtures. The application contract/workflow/direct fixtures need no envelope knowledge.
  A global protocol change still requires the platform service and unrelated consumers;
  this is isolation of Kanban's seam, not a universal RPC migration.
- **Start/Resume policy:** read `application/runWorkflows.ts`, its semantic capability
  signatures and `kanbanRunWorkflows.test.ts`. The new fallback/order/naming-confirmation
  fixtures require only model/name values and acknowledged/rejected operations, not
  serialization or accepted response names. Eligibility remains in domain; metadata
  JSON and existing diagnostic text remain legitimate workflow knowledge. Policy-only
  changes do not edit the adapter. Connected Redux/UI and disposable native smoke
  setup are unchanged costs. The added cost is one explicit stateless adapter binding
  and a dedicated wire-compatibility suite, not another state owner or generic RPC bus.

## Change-impact probe and obsolete paths

Probe: add an explanatory start-policy rejection without changing admission.
Before, follow the mixed 700-line thunk through scheduler, metadata, prompt, session
preferences and Redux navigation. Whole-store setup and an activation double obscured
which failures were domain decisions versus transport uncertainty.
After, inspect the domain eligibility contract and the Start sequence in the
application module. The narrow task input and capability signatures expose effects,
errors and the irreversible launch boundary; no Redux implementation is required.
Direct workflow fixtures reuse production codecs/preferences with small external
capabilities. UI connected tests remain necessary, not replaced by port assertions.
A new input still needs an outer projection change, but unrelated session/store
implementations need not be read or edited. Codecs retain their outer dependencies;
this is explicit boundary isolation, not a claim that every projection became pure.

All consumers of moved files (including mocks, typed tests and literal enforcement
routes) migrate in the same change. Inventory completeness/stale-edge tests, TypeScript,
resolved-import scans and production knip verify old lib/UI/thunk paths and obsolete
creation-state/type/label compatibility paths before removal. Existing prompt aliases
still used by compatibility checks are retained at their feature-owned locations.
Rollback is one source revert before successors integrate; afterward use reverse-order
rollback or a compatible forward fix. There is no data migration.

## Kanban record operations and history

Moved here from the bundled schema guide (T1743) so [`rh-task/kanban-json-schema.md`](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md) stays the field contract. Content unchanged.

### Supported-only validation after T1182

Strict and local Check sweeps require schema1. Schema2/3 archives no longer have a separate validator, in-memory projection or manual-removal admission path. The selected workspace's 41 completed legacy records were converted through a reviewed data PR before runtime retirement, preserving failed CI, scheduler claims, starts, transitions, policies and PRs. Full preimages and hash-bound rollback mapping remain outside task discovery under `archives/kanban/T1182/`; they are not current execution or delivery evidence.

Unsupported versions and malformed known records fail closed regardless of terminal status, scope or local-check noise policy. Unknown fields alone are compatible. A discriminator-only change cannot admit legacy journals or overrides as v1 authority. No automatic migration or evidence rewriting occurs. `historicalExecutionEvidence[].value` remains opaque retained v1 evidence.

The v1 reader also accepts optional `remoteCi.runHistory[].coverage` with required `{version: 1, requiredSha, createdAt, requiredChecks}` and optional `merge: {featureRequestId, featureSha, featureBranch, mergeSha, prUrl}`, plus opaque additions. SHA/identity fields remain nonempty strings, checks an array of strings, timestamps valid zoned calendar instants, and PR URLs canonical. Recognized versions/types and all original remote-CI checks remain enforced. Exact `mergeDelegation` controls retain known generation/history/origin/state consistency checks; extras supply no consent. Version 1 retains operator UI/chat history. Version 2 requires an explicit `handoff` / `task-session` event with null messageId and native `session` provenance (rpcSessionId, runId, sessionPath, taskIdentity, submissionId, pendingRefusal). Genuine chat revoke preserves the version/history; old strict v1 participants reject v2. Registration, observation and lifecycle never create a handoff. The packaged JSON schema describes structural keys/types; canonical runtime validators additionally own calendar and control-consistency checks.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal uses strict supported metadata and committed provenance to assess manual settlement. Unsupported versions refuse. Preserved running/blocked v1 scheduler claims remain conservative protection, not permission to erase them. Independent current locks/owner/Stop/Pause/Remote CI, file/cwd use, unique ownership/association, reference/alias and clean delivered Git proofs remain mandatory through final pre-effect revalidation. This assessment grants no automatic-retention clock, writer, Resume, launch, delivery-assessment or finalizer authority.

For schema1, the exact T0969 and T0994 checklist-created historical start-recovery suffixes can supply manual nonownership only with committed prior terminal history and a verified source-checklist digest, creation line and time at their introduction commit. T0969 retains its implementation/null/Coding suffix and typed relative source fact; T0994 requires its no-phase/null/null suffix, exact absolute same-task checklist path and original opaque evidence string. No on-disk sorting, generic unordered-history exception or automatic clock relaxation is performed. Genuine reopens, uncertain provenance and task-specific admission after retained settlement refuse. Workspace-only admission is a freshness input, not task-specific reopen proof; both scopes' original bytes/identity are bound through confirmation and final revalidation.

Receipt-less manual targets require an independently unique concrete task association and current physical Git repository/registration/branch proof before any explicit-null claimant can be excluded through committed terminal nonownership and current absence of use. Unknown/missing/malformed identities, invalid existing receipts and competing aliases/claims still refuse. No receipt is adopted and automatic callers retain their existing strict ownership and aggregate admission semantics.

### Lossless updates and compatible participants

Unrelated writes preserve opaque JSON values at their original object paths. Same-identity repository/PR updates retain additions even when reordered; removing a PR explicitly removes that targeted object only. Cost, lane/scheduler, remote-CI and attributed-finalization paths preserve unaffected data and adverse facts. Receipt updates never backfill omitted known coverage from older observations. Read/scan is non-mutating. Retired `scheduler.deadline` is known inert input with its existing omission contract, not an unknown extension.

App/native/frontend and packaged helper consumers must ship together. Older strict readers may reject extensions; older serializers may drop them. Inspect extended persisted state before a rollback and use a reviewed compatible strategy, never automatic extension deletion or installed-byte patching. Shared extension/known-invalid fixtures are under `tests/fixtures/kanban-v1-{extensions,invalid}.json`.

### Supported adoption

A merged source PR does not update `/Library/Pivan/harness`. The unified installer packages the `tools/pivan-harness` source directory. Runtime adoption requires a separately approved supported release/installation; never patch installed tools to obtain a green Check. Any further data migration needs its own reviewed manifest, compatible installed readers, coordinated writers and byte-exact rollback. After authorized adoption, verify `pivan-harness doctor --json` and payload provenance, then rerun the live toolbar Check (or `pivan-harness validate-harness --local-check-noise-policy`). Source or copied-payload smoke is not proof of installed adoption. Rollback uses supported delivery, never evidence deletion.
