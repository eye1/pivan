# Kanban frontend ownership and workflows

T0995 separated execution coordination, presentation and native authority, including
preservation of saved QA/review/deploy HITL gates on explicit Resume.

## T1131 restored-flow contract

The tracked tree is restored from pre-T1045 commit
`9b7dab05288c1bb819c70aba09e0dd95fd39e6f6`, with enumerated safety, declaration,
release-history and test-tool exceptions. After checklist/Kanban bookkeeping,
explicitly declare or reaffirm lane, state and next action using the historical
transition helper or the existing fields. Same-run running updates preserve an
explicit lane; checklist percentage is not phase authority. The checklist verifier
warns when a Kanban task has no complete lane/state/next-action declaration.

Fresh source tasks use schema1. Schema2/3 records are not executable by this
restored runtime. T1140 adds a separate `historicalKanban` read-only task-summary
projection for canonical Done checklists with Done/Complete metadata, no task lock
or owner, and an absent/null or succeeded scheduler without Stop/Pause requests.
Completed records show ordinary Done details, original-schema provenance and bounded
repository/PR fields; only validated HTTPS GitHub pull links are clickable. Missing
optional display data is omitted and harmless extra fields are ignored in memory.

Running, blocked, paused/stopped, conflicting, malformed and future-version records
retain the conservative metadata-warning fallback. A Done checklist does not prove
that a retained running claim is stale. No old receipts/journals are executed or
used as native ownership, validation, cleanup or release authority. Strict v1
Start/Resume/serialization codecs remain unchanged; stale historical snapshots are
also rejected. Native task-file mutations reread persisted newer discriminators
and refuse writes, creation and removal, including nested journals/receipts.
Original bytes/unknown fields stay on disk; raw files remain readable, not migrated.
Source delivery does not install the compatibility update or align live guidance.
Do not run these source helpers on a live newer-profile task, migrate records,
replace a live worker, or treat source delivery as runtime/guidance adoption.
Selected HITL gates, Stop/Pause, ownership, actual PR checks and destructive-action
safeguards remain independent. Native ownership guards reject competing workers
and Resume opens the exact saved transcript without a second session switch.

T1176 adds a separate optional `historicalExecutionTiming` summary fact for
read-only execution-time statistics. Canonical Done/Complete schema2/3 records
with no physical lock/owner or Stop/Pause can contribute stored timing even with a
retained running scheduler. This does **not** expand T1140 display admission,
remove its warnings, enable actions/writes or establish lifecycle authority.
Latest valid Done transition precedes trace fallback in canonical `completedAt`;
missing/invalid stored starts remain exclusions, with no scan/render recovery or
historical writes. See [execution-time evidence](execution-time-evidence.md#read-only-historical-analytics-t1176).

The provider-free real-app regression is `python3 scripts/smoke_simple_kanban.py
--scratch <fresh-task-scratch-child> --instance <name> --port <vite-port>
--bridge-port <bridge-port>`. It uses only its marked disposable workspace, explicitly
probes/selects the checkout's source harness, and stops its owned process group.
Pi transport is synthetic; real GitHub delivery, installation and live data adoption
are not certified by this fixture. Inspect the captured PNGs separately.

T1164 narrowly reconciles proven cancellation-only pending replacement in this
schema1 flow; see [the exact observer/terminal contract](monitoring-workflows.md#proven-pending-replacement-t1164).
It retains cancelled history and asynchronous ownership, not synthetic success,
new schema fields, a recovery subsystem or permission to reset failed schedulers.

## Proposed ticket review (T1148)

Durable Proposed tickets appear in Intake even with a creating marker or apparent
100% progress; ordinary transient creating stubs remain hidden. Card and detail
**Review proposal** actions open an ordinary, explicitly user-requested review-only
session, not dispatcher execution. Review rechecks the exact selected workspace and
task identity/status with a fresh native scan before launch. Duplicate pending
gestures coalesce; an existing review tab opened by that editor is focused rather
than duplicated, unless closed, failed, renamed or reassigned. Cancellation and
launch failures retain ordinary shell semantics without changing proposal state.

Review is not approval, finalization, successor consent or Start. Applicable proposal
approval requirements (including E0001 Target layer and Cost estimate) remain in
canonical workspace policy. Genuine later operator approval may authorize proposal
finalization; implementation still requires a separate normal Start. Both pure
Start/dispatcher eligibility and Resume traceability independently refuse Proposed.
Unknown/newer-schema warning records do not gain a Review or execution action.
No approval journal, state migration or automatic task worker is introduced.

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

| Stage                                                                                              | Preserved outcome / authority                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native exclusion claim → fresh scan → eligibility                                                  | Refusal precedes file mutation and worker creation. UI refresh coalescing never substitutes for the transactional scan.                                                                                                                                     |
| Guided/automatic verification                                                                      | Native claimed result and exact task identity remain required; automatic runs use saved gates. Guided ready uses live-origin implementation overrides from fresh native verification (never planning choices); other automatic origins remain default-only. |
| Optional metadata + required trace read → deterministic path + preflight template                  | Optional metadata read retains the existing missing/unreadable fallback. Other failures release only an acquired prelaunch claim.                                                                                                                           |
| Metadata write → trace write → refresh → dispatcher template                                       | Partial writes remain partial; there is no invented rollback or atomicity.                                                                                                                                                                                  |
| Successor begin → connecting → native launch                                                       | Revocation prevents launch. Once launch is attempted, errors are uncertain: retain the exclusion claim, never retry automatically.                                                                                                                          |
| Numeric link write → refresh → name → model/thinking                                               | Link is durable before prompt acceptance; model/thinking fallback warnings remain nonfatal and precede the initial prompt.                                                                                                                                  |
| Connected/registered facts → user landing → task activation → initial prompt/running facts → input | Original publication order remains. Only the outer user adapter translates landing; background reconciliation retains navigation.                                                                                                                           |
| Latest metadata/trace read → running template/write → persistence assertion → refresh → release    | Startup is not reported complete without its existing persistence invariant. Release failure keeps the existing rejection behavior.                                                                                                                         |
| Resume strict saved-record read → local path → interrupted prompt → exact-file launch/history/name | Missing/unsupported metadata or missing local history fails before launching. Existing name is retained; legacy unnamed sessions persist Pi N.                                                                                                              |
| Resume registration/activation → conditional minimal input → metadata/trace write                  | Assistant/question history suppresses auto-input. Otherwise exactly `resume work` follows exact-file launch. Saved gates are preserved (approved correction).                                                                                               |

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
a cockpit ID cannot hide Resume. Delayed lookup results are keyed and cancelled;
remount resolves availability again without modifying task or navigation state.

The Resume thunk freshly scans the task before applying this policy and rechecks
live identity before native launch after asynchronous file lookup. This is frontend
stale-action protection, not a new cross-process claim/transaction protocol. The
existing exact-file continuation, retained name/history, prompt suppression and
saved HITL gates remain authoritative. Connected tests replace only external IO;
disposable visual smoke separately verifies cold-mount availability.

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
