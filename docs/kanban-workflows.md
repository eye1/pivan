# Kanban frontend ownership and workflows

T0995 separated execution coordination, presentation and native authority. That
extraction changed only explicit Resume preservation of saved QA/review/deploy HITL
gates, including stale displayed snapshots. Later versioned lifecycle/evidence
changes are described in the T1076 section below.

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
- `src/shared/kanban.ts`: one pure versioned v1/v2/v3 contract used by workspace, monitoring,
  cockpit and Kanban. Consumers import it directly; dead root DTO re-exports are gone.
- `src/services/taskReady.ts`, `taskStart.ts`, `taskSuccessor.ts`: typed native invoke
  mechanics remain platform-owned. Claim/verify/begin/finish payloads are unchanged.

Named cross-feature public entrypoints, acyclic dependencies and exact compatibility
edges are checked in `tooling/frontend-ownership.json`. No runtime mega-barrel is
introduced. Prompt rendering stays within Kanban; the obsolete app compatibility
aggregation is removed. Kanban uses public session-launch preference adapters and
session-interaction fact actions.

Remaining exact outer edges are recorded per file: cockpit activation and harness
facts (T0996), workspace refresh/service DTOs (T0997), git projections (T0999), and
shared root/store/platform composition (T1003). The ledger assigns final reconciliation
to T1003; these earlier owners may remove their edges as their public APIs arrive.
Task-created/retention transport and lifetime remain in their existing locations;
this change does not rewrite receipt/recovery or retention protocols.

T1019 exposes only the three Start gesture types through `domain/startIntent.ts` for
app command composition. The mixed scheduler facade and workspace prompt builders
are private to Kanban; obsolete synchronous builders and their alias-only module are removed. Eligibility modules
remain available within Kanban and to direct tests, not as unused foreign permissions.
All real commands/views and native contracts remain unchanged. See [public contracts](frontend-public-contracts.md)
for consumer rationale and repeated protocol/editor probes.

## Await and failure contract

| Stage                                                                                              | Preserved outcome / authority                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Native exclusion claim → fresh scan → eligibility                                                  | Refusal precedes file mutation and worker creation. UI refresh coalescing never substitutes for the transactional scan.                                      |
| Guided/automatic verification                                                                      | Native claimed result and exact task identity remain required; automatic runs use saved gates and no overrides.                                              |
| Optional metadata + required trace read → deterministic path + preflight template                  | Optional metadata read retains the existing missing/unreadable fallback. Other failures release only an acquired prelaunch claim.                            |
| Metadata write → trace write → refresh → dispatcher template                                       | Partial writes remain partial; there is no invented rollback or atomicity.                                                                                   |
| Successor begin → connecting → native launch                                                       | Revocation prevents launch. Once launch is attempted, errors are uncertain: retain the exclusion claim, never retry automatically.                           |
| Numeric link write → refresh → name → model/thinking                                               | Link is durable before prompt acceptance; model/thinking fallback warnings remain nonfatal and precede the initial prompt.                                   |
| Connected/registered facts → user landing → task activation → initial prompt/running facts → input | Original publication order remains. Only the outer user adapter translates landing; background reconciliation retains navigation.                            |
| Latest metadata/trace read → running template/write → persistence assertion → refresh → release    | Startup is not reported complete without its existing persistence invariant. Release failure keeps the existing rejection behavior.                          |
| Resume snapshot read → local path → interrupted prompt → launch/history → confirmed switch/name    | Missing local history fails before launching. Existing name is retained; legacy unnamed sessions persist Pi N.                                               |
| Resume registration/activation → conditional minimal input → metadata/trace write                  | Assistant/question history suppresses auto-input. Otherwise exactly `resume work` follows confirmed switch. Saved gates are preserved (approved correction). |

Fresh Start and explicit Resume are deliberately not a new transactional protocol.
An interrupted native launch, partial filesystem write or stale cross-process edit
still requires existing native recovery/operator evidence. Frontend fakes cannot
prove disk atomicity, consent validity or a live provider outcome.

## Explicit checklist phase checkpoints

The [schema-v3 task-state contract](task-state.md) separates the explicit phase,
work condition, declaration freshness, app connection and recorded worker outcome.
Only first Start initializes phase; v3 Resume/settlement and CI observation preserve
it. Generic physical facts preserve authoritative policy/gates and checkpoint
explanations rather than replaying a stale card. Tuple/prose inference remains
legacy-only. Checkpoints can declare blocked/backward/reaffirmed work without
worker recovery, but never clear underlying evidence/approval gates. New production
creation remains legacy until the evidence/close contracts and adoption compose.
No live migration or installed-channel upgrade is implied.

Legacy running agents use the packaged `checklist update` contract rather than separate
checklist edits and phase guesses; [schema guidance](../tools/pivan-harness/references/checklist-schema.md#explicit-execution-checkpoints)
owns inputs, rejected/stale updates and incomplete-pair recovery. Python policy
is packaged in `kanban_checkpoint_policy.py`; the source transition wrapper uses
that same declaration matrix. Lifecycle settlement remains a separate verified
path. [Operator-gated live continuation](task-continuation.md) is a distinct native
request, never permission inferred from a checkpoint or live-session presence.
[Local evidence and repair](task-recovery.md) separates schema-v2 validation
observations from worker execution. Ordinary checks need no advance contract;
failed checks remain visible while the exact authorized worker can checkpoint and
repair. Native same-owner reconciliation handles generic legacy local failures
without Start, waiver or finalization authority. Captured-contract recovery remains
an explicit v1 compatibility adapter, not the ordinary path. The frontend phase projection in `model/kanbanPhasePolicy.ts` preserves
historical reading, diagnoses contradictions and never consumes percentages.

Same-run generic running writes retain a valid intermediate phase; fresh Start
and settled outcomes retain lifecycle precedence. Explicit acknowledged Resume
uses a separate internal builder intent: the saved Coding, QA, Review/PR or
Integrate lane from canonical metadata survives, while its lifecycle substate
becomes Running. Review/PR + Running means a resumed session in review, not an
open PR, merge permission or completion. This does not change packaged checkpoint
presets, native eligibility or settlement routing. Native Start/Resume
writes compare the content they read before replacing it, so a newer checkpoint
is a conflict, not a stale overwrite. Task-directory writer leases coordinate
supported native and packaged writers, independently of retention admission;
older/external edits are outside the guarantee. No new navigation, consent,
worker-launch or finalization authority is added.

## Local validation projection (T1076)

Kanban and Cockpit share the local-evidence explanation: active repair can coexist
with failed/incomplete checks, and final success can coexist with missing smoke.
Worker-reported outcomes are not labeled native-executed. Recorded passes still
need current-source and delivery verification. Generic metadata writes preserve
the versioned journal; local check, continuation and repair refusals identify their
operation rather than presenting a new Task start failure. No projection grants
Start, Resume, merge or close, and genuine disconnected Resume retains saved gates.

Live-session presentation uses the exact registered RPC's existing connection or
connecting state, not whether it has emitted tool activity. Local error/idle state
is not a disconnect. An explicit transport disconnect overrides old activity;
legacy activity remains a fallback only when no transport observation exists.
This prevents a repair-capable/no-activity worker from acquiring a spurious Resume
badge. Connected tests exercise refusal before disconnect and saved-history Resume
after actual disconnect facts, rather than treating missing activity as an exit.

## Reading lanes, execution state and action restrictions

Shared Kanban and Cockpit details expose **Why this lane?** beside the current
lane. It separates the projected phase, recorded substate/execution state and
permissions. Explicit `kanban.json` phases come from agent checkpoints or other
supported writers; lifecycle settlement can override them. Checklist progress
never advances a card, and not every task visits every lane.

| Lane      | What the recorded phase means (not an entry gate)                                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QA        | Validation or smoke work; it is not proof that checks passed.                                                                                                         |
| Review/PR | PR work **or** lifecycle routing for needs-operator, blocked, failed validation/CI and pending close evidence. A PR is not universally required to display this lane. |
| Integrate | Integration work; the lane itself grants no merge, deploy or close permission.                                                                                        |

Canonical terminal checklist status overrides stale operational lanes. Missing or
contradictory metadata uses the existing conservative status projection, with its
reason shown. A matching latest transition is labeled as reported evidence, not
proof of an actor or permission. Missing history, stale handoff text and an
explicit lane alone cannot establish who moved a card or why.

**Action context** distinguishes a conditional prerequisite from a current
restriction. A recorded PR-open/runner-merge-pending state without PR metadata
needs task-linked PR evidence before PR-gate work. Other holds retain their own
execution reason; the PR prerequisite is conditional and does not explain the
hold's cause. Mixed repository records remain visible in PR/CI evidence.

The dispatcher eligibility policy excludes Integrate from new dispatcher Start,
including at A3. During an active run this is other-action context, not an order
to stop the worker or start another. Autonomy policy and native admission are
separate boundaries: A3 does not guarantee Start/Resume permission. Selected
QA/review/deploy human gates, failed guardrails, blocked states and unknown safety
reasons remain visible. Equivalent wording in different action/policy scopes is
not deduplicated away. **Raw transitions and warnings** retains original policy
messages with their sources, including contextually reworded restrictions.

No current-action blocker identified is not an all-clear: conditional restrictions,
native admission, saved gates and task/repo policy still apply. These read-only
explanations do not change lane computation, Start/Resume controls, dispatch,
merge/deploy/close permissions or persistence.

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
saved HITL gates remain authoritative. T1064 also preserves the saved execution
stage and first run/start timing on explicit Resume, including interrupted and
succeeded-but-unfinalized runs. Disk stage and policy win over stale card/scan
projections; guardrails, pushback, PR/CI facts, costs and history remain intact.
Obsolete stopped/completion substates become Running even when automatic input
is suppressed; that label reports session lifecycle, not active model processing
or gate resolution. No historical stage is reconstructed if settlement already
overwrote it. Connected tests replace only external IO; disposable visual smoke
separately verifies cold-mount availability and saved-stage presentation.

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
