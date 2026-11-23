# Evidence — Kanban frontend ownership and workflows

← [Kanban frontend ownership and workflows](../kanban-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence

| Evidence                                                  | Real boundary                                                                                                                                         | Replacements / limits                                                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kanbanConnectedWorkflow.test.ts`                         | Start → saved metadata/activity/task assignment → explicit Resume; actual eligibility, serializers, session preferences, cockpit activation and Redux | Native/RPC/filesystem/template services only; simulated files, not disk proof. Original pre-extraction failing HITL assertion retained and now passes; all eight combinations cover stale UI projections. Refusal and uncertain startup preserve facts/identity/claim behavior. |
| `kanbanRunWorkflows.test.ts`                              | Store-free workflows, real eligibility/codecs/session preference collaborators                                                                        | IO, clocks and fact sinks. Pre/post-launch await failures, templates, partial writes, successor revocation, automatic gate ownership, release and Resume failures; no native/durable claim.                                                                                     |
| Existing thunk/board/dialog/navigation/shared-start tests | Existing policy, UI confirmation/cancel and state anchors                                                                                             | Existing declared service doubles unchanged; old thunk suite still replaces cockpit activation, so the stronger connected suite is complementary.                                                                                                                               |
| `kanbanAdmissionAdapters.test.ts` and existing RPC tests  | Actual typed transport wrappers and outcome/error mapping                                                                                             | Invoke transport replaced; verifies compatibility with capability doubles, not authority behind native commands.                                                                                                                                                                |
| `frontendFeatureBoundaries.test.ts` / architecture suites | Real ESLint config, all file ownership, exact public graph and rejected/valid controls                                                                | Static resolved imports, not whole-program effect proof. Migrated model React, event UI-intent, application outward imports and UI raw invoke probes are enforced.                                                                                                              |
| Isolated dev smoke                                        | Native admission/scan/file writes, Redux/UI and persisted task/session state                                                                          | Only raw Pi transport/provider execution substituted; never operator tasks, credentials or chains. Actual run evidence is recorded in task state/PR.                                                                                                                            |

Resume preserves saved human gates (operator-approved); the connected test protects it.
Native/durable evidence remains a separate gate.

## Semantic session compatibility (T1017) — Follow-up change-impact probes

- **Response envelope field:** the Kanban edit surface is `adapters/sessionOperations.ts`
  plus `kanbanSessionOperations.test.ts` compatibility fixtures; the application
  contract/workflow/direct fixtures need no envelope knowledge. A global protocol change
  also needs the platform service and its other consumers.
- **Start/Resume policy:** read `application/runWorkflows.ts`, its semantic capability
  signatures and `kanbanRunWorkflows.test.ts`. The new fallback/order/naming-confirmation
  fixtures require only model/name values and acknowledged/rejected operations, not
  serialization or accepted response names. Eligibility remains in domain; metadata
  JSON and existing diagnostic text remain legitimate workflow knowledge. Policy-only
  changes do not edit the adapter.

## Change-impact probe and obsolete paths

To change start policy (for example an explanatory rejection), inspect the domain
eligibility contract and the Start sequence in the application module. The narrow task
input and capability signatures expose effects, errors and the irreversible launch
boundary. Direct workflow fixtures reuse production codecs/preferences with small
external capabilities; UI connected tests remain necessary. A new input needs an outer
projection change. Codecs keep their outer dependencies.

Inventory completeness/stale-edge tests, TypeScript, resolved-import scans and production
knip guard against reintroducing removed lib/UI/thunk paths. Prompt aliases still used by
compatibility checks live at their feature-owned locations.

## Historical provenance

Historical provenance only, not a prerequisite or a source of execution authority.
The current guide owns behavior and compatibility requirements.

### Execution ownership

T0995 separated execution coordination, presentation and native authority, including
preservation of saved QA/review/deploy HITL gates on explicit Resume.

### Schema restoration and selected-workspace migration

T1131 restored the tracked tree from pre-T1045 commit
`9b7dab05288c1bb819c70aba09e0dd95fd39e6f6`, with enumerated safety, declaration,
release-history and test-tool exceptions.

T1182 converted the selected workspace's 41 completed schema2/3 records through a
separately reviewed, reversible data PR, then removed T1140/T1176 historical display
and timing projections. Converted records used ordinary task metadata for Done
details, recorded PRs and stored-start analytics. The mapping preserved failed CI
and retained running/blocked scheduler facts; it granted no Start/Resume, cleanup,
ownership, passing-check or release authority.

T1686 removed duplicated operational declarations and warnings from checklists.
The current ownership split is stated in
[Task state and schema compatibility](../kanban-workflows.md#task-state-and-schema-compatibility).

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/kanban-workflows.md — Task Details and version provenance (T1502) (baseline L128)

``````````text
Both Details consumers show the complete selected brief from the additive native
`briefSources` candidates (T1715), using the existing excerpt-based source choice
and normalization. Board cards keep their compact summaries; older summaries
without full candidates retain their available text. Details omit only the Run
state display, preserving scheduler facts, costs, execution time and controls.
The Task brief's eight summary boxes and the final four General info boxes (Last
updated, Run ID, Created with Pivan, Implemented with Pivan) are two content-sized
box groups shared by both consumers. A group keeps every title on one line and sizes
each box row independently from its own content, rather than in equal tracks, using
one row when its pane allows and otherwise at most two. Values wrap inside their
boxes. Below the group's two-row minimum width only that group scrolls horizontally
(keyboard-focusable while it overflows), never the whole Details pane. The group
minimums in `100-kanban.css` come from measured title widths; recheck them when a
title changes. Last outcome, AI session and Evidence keep their own full/medium
layout. The AI session value carries a compact **Resume** button (Kanban and Cockpit
Details; absent outside a session shell) that launches the recorded
`scheduler.piSessionPath` exactly like New AI Session → Resume (same ordinary
launch, preferences and Session landing). It is a history resume, independent of
**Resume task run** and task lifecycle. It is disabled with an accessible reason
while the exact-file lookup runs (**Checking…**), when the history is already open in
any tab (**Already open**), or when the file is missing or the lookup fails
(**Session file unavailable**, **Session lookup failed**); click rechecks both before
launching, and one launch is in flight per recorded file.
``````````

### 2. docs/kanban-workflows.md — Task Details and version provenance (T1502) (baseline L152)

``````````text
Resource rows use local compact spacing. Same-repository allocations (T1793) are
ordinary metadata rows with one name and distinct literal feature branches. Details
derive a presentation-only allocation identity from that pair (never persisted): PR/CI
evidence keeps each record's own base and PRs, qualified by branch only when a name
repeats. Task resources shows one primary clone per repository and each exactly
corroborated worktree with a visible branch line; a missing allocation stays unavailable
rather than borrowing a sibling or primary path.
``````````

### 3. docs/kanban-workflows.md — Task Details and version provenance (T1502) (baseline L160)

``````````text
**Workspace and branch context** (T1822) is the single section after Task resources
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
``````````

### 4. docs/kanban-workflows.md — Proposed ticket review (T1148) (baseline L252)

``````````text
This is **legacy-only inspection/recovery** for existing Proposed records. T1381
retired new Proposed publication and intake ceremony; improvement sessions now
publish ordinary finalized Not started tasks. No review action originates a new
proposal or automatically converts/approves a historical one.
``````````

### 5. docs/kanban-workflows.md — Exact queued merge controls (T1230) (baseline L284)

``````````text
Task Details has no merge inspection/delegation/revocation controls (T1425).
It retains repository PR/check links, remote runs/history, pending ownership,
revoked and in-flight/unknown facts without calling every registered PR queued.
Raw errors remain visible. No Pivan acknowledgment means the authorized delivery
session still owns the next action, not an invented operator approval step.
``````````

### 6. docs/kanban-workflows.md — Exact queued merge controls (T1230) (baseline L290)

``````````text
There is no unattended merge production or execution (retired by T1602). The authorized delivery
session keeps ownership through useful bounded `task-ci-wait` observations,
checked merge and provider confirmation, then normal completion. A progressing
timeout is not a mandatory session end or operator gate; main CI stays asynchronous.
[Legacy compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230)
keeps strict v1/v2 history/in-flight facts readable and authorized revoke available,
without replay, migration or an executable runner promise. No replacement advanced
panel is added. Stop/Pause and all independent gates remain. Facts never navigate,
grant, launch or certify delivery.
``````````

### 7. docs/kanban-workflows.md — Public routing (baseline L339)

``````````text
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
- `features/kanban/prompts/`: outer renderers that read workspace templates. Prompt
  literals and legacy deadline handling remain.
- `src/shared/kanban.ts`: one pure schema-v1 contract used by workspace, monitoring,
  cockpit and Kanban. Consumers import it directly; dead root DTO re-exports are gone.
- `src/services/taskReady.ts`, `taskStart.ts`, `taskSuccessor.ts`: typed native invoke
  mechanics remain platform-owned. Claim/verify/begin/finish payloads are unchanged.
``````````

### 8. docs/kanban-workflows.md — Public routing (baseline L373)

``````````text
Remaining exact outer edges are recorded per file: cockpit activation and harness
facts (T0996), workspace refresh/service DTOs (T0997), git projections (T0999), and
shared root/store/platform composition (T1003). The ledger assigns final reconciliation
to T1003; these earlier owners may remove their edges as their public APIs arrive.
Task-created/retention transport and lifetime remain in their existing locations;
this change does not rewrite receipt/recovery or retention protocols.
``````````

### 9. docs/kanban-workflows.md — Public routing (baseline L380)

``````````text
T1019 exposes only the three Start gesture types through `domain/startIntent.ts` for
app command composition. The mixed scheduler facade is private; its duplicate prompt
builder alias is removed in favor of the existing template owner. Eligibility modules
remain available within Kanban and to direct tests, not as unused foreign permissions.
All real commands/views and native contracts remain unchanged. See [public contracts](frontend-public-contracts.md)
for consumer rationale and repeated protocol/editor probes.
``````````

### 10. docs/kanban-workflows.md — Await and failure contract (baseline L389)

``````````text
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
``````````

### 11. docs/kanban-workflows.md — Unfinished-task Resume availability (T1025) (baseline L445)

``````````text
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
``````````

### 12. docs/kanban-workflows.md — Action-scoped explicit continuation (T1231) (baseline L488)

``````````text
Explicit Start (including a native operator-message request) does not use blocked
engineering status, failed guardrails, missing delivery approval or past attempt
counts as a worker veto. Automatic guided/successor paths retain bounded automatic
eligibility. The shared ready helper accepts finalized unfinished Not started,
In progress and Blocked tasks; remaining packet-quality checks belong to T1232.
No repair keyword, bypass flag or action classifier exists.
``````````

### 13. docs/kanban-workflows.md — Semantic session compatibility (T1017) (baseline L565)

``````````text
Baseline at `84063272272f449eda5aa3ca228c354b65e7fdd1`: 14 protected workflow,
connected, transport, UI and architecture/composition suites passed 478 tests.
`kanbanSessionOperations.test.ts` runs the real adapter **and** RPC service with only
native invoke/listen and time replaced. It checks payloads, aliases, parsed values,
rejections, default/explicit timeouts and listener cleanup. Direct workflow tests now
use semantic model/name values; their existing failure outcomes remain protected.
The connected Start → Resume test keeps the production adapter and verifies exact
session-command order/count alongside saved gates, Redux facts and task identity.
Its service/filesystem replacements still do not prove native admission or disk durability.
``````````

### 14. docs/kanban-workflows.md — Supported-only validation after T1182 (baseline L589)

``````````text
Strict and local Check sweeps require schema1. Schema2/3 archives no longer have a separate validator, in-memory projection or manual-removal admission path. The selected workspace's 41 completed legacy records were converted through a reviewed data PR before runtime retirement, preserving failed CI, scheduler claims, starts, transitions, policies and PRs. Full preimages and hash-bound rollback mapping remain outside task discovery under `archives/kanban/T1182/`; they are not current execution or delivery evidence.
``````````
