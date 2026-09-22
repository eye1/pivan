# Kanban frontend ownership and workflows

T0995 separates execution coordination, presentation and native authority. The only
approved behavior change is that explicit Resume preserves saved QA/review/deploy
HITL gates, including when the displayed task snapshot is stale. No backend, harness,
command payload, schema, prompt text or recovery protocol changes are included.

## Public routing

- `src/features/kanban/application/runWorkflows.ts`: `createKanbanRunWorkflows` owns
  Start/Resume sequencing. `runCapabilities.ts` describes the outbound capabilities;
  `domain/runContract.ts` is the narrow task snapshot (identity, status, creation
  state, metadata). Neither application nor domain imports React, Redux or services.
- `features/kanban/domain/`: eligibility, task labels and scheduler input contracts.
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
