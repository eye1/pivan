# Frontend feature boundaries

Feature ownership and the whole-frontend composition boundary are enforced across the browser inventory.
The machine-readable owner declarations, outside-feature file assignments and public
contracts live in `frontend-tooling/frontend-ownership.json`, with no temporary cross-owner
exemptions. Files under `src/features/<name>/` derive ownership from a declared
feature owner; app/platform/shared are not feature declarations. Every browser
production file (including CSS, assets and ambient types) has one owner.
Tests and `src/piExtensions/**` are explicitly outside the browser inventory.
[App composition](frontend-app-composition.md) owns the final app/platform/shared
map, type/runtime distinction, connected evidence and change-impact probes.

<a id="public-contract-contraction-t1019"></a>

## Public contract contraction

[Public contracts](frontend-public-contracts.md) owns retained modules' actual foreign
consumer rationale. Start intent has three type-only definitions, not a public scheduler
facade. Modules and owner admissions without actual foreign consumers are private;
direct feature UI/provider/state composition remains supported.
Inventory tests require actual foreign consumers and exact observed owner dependencies,
with real-config rejection fixtures for all retired paths. No runtime wrapper or
behavior change is introduced.

<a id="session-events-t0991"></a>

## Session events

Session event routing and reconciliation live behind the framework-independent
`src/features/session-events/application/index.ts` API, with explicit outer adapters
at `src/features/session-events/index.ts`. See [session event workflows](session-event-workflows.md)
for state lifetimes, capability contracts, protected behavioral evidence, approved
stale-completion correction and exact successor compatibility responsibilities.

<a id="session-launch-t0992"></a>

## Session launch

[Session launch workflows](session-launch-workflows.md) owns ordinary/guided launch,
close/readiness lifetimes, preference sequencing, naming adapters and intake/prompt
routing. Its application/domain contracts are framework-free. The operator-approved
late-start-after-close correction suppresses frontend follow-ups only; native ownership
and all other compatibility remain unchanged. Exact public modules and successor
composition edges are recorded in the ownership inventory. Two narrow public
consumers support background creator delegation: app-mounted `useCreatorRequests` and notification-gesture
`openCreatorSession`. Request reconciliation stays launch-owned/private; the
notification is a serialized session target, not a generic action framework.

<a id="session-interaction-t0993"></a>

## Session interaction

[Session interaction](session-interaction.md) owns input/auth/hydration workflows,
transcript/questionnaire view models, local UI/hooks and the original Redux session
state. Shared activity records no longer depend on Redux types. Cancellation during
pending auth listener registration suppresses late startup and disposes its
listener under explicit operator approval; already-admitted credential operations
retain their semantics. Existing connected stories, direct workflow tests and
native-adapter contract fixtures distinguish frontend evidence from native authority.

<a id="kanban-workflows-t0995"></a>

## Kanban workflows

[Kanban workflows](kanban-workflows.md) owns Start/Resume coordination, narrow
capabilities, real codecs, feature-local board/state/event adapters, exact await
failure semantics and connected/durable evidence boundaries. Saved Resume HITL gates
are preserved under explicit operator approval. Native admission remains unchanged.

<a id="cockpit-projections-t0996"></a>

## Cockpit projections

[Cockpit projections](cockpit-projections.md) owns artifact reads/activation capabilities,
pure parsing/activity/inspection projections, feature-local UI and explicit user commands.
Shared session/diff facts retain one state owner; app composition binds workspace,
receipt, naming and Kanban effects without a public feature cycle. The only approved
behavior correction rejects late activation after origin removal or RPC remapping.

<a id="workspace-browsing-t0997"></a>

## Workspace browsing

[Workspace browsing](workspace-browsing.md) owns Workspace/Sources UI, file-entry and
selection state, public refresh/reveal commands, pure watcher routes and keyed
scheduling. Typed subscriptions remain platform; cross-feature watcher dispatch and
selected-workspace retention lifetime are app composition. Operator-approved
instance cleanup cancels queued work and isolates stale disposers; no other behavior
or native authority changes. Exact successor edges remain in the checked inventory.

<a id="editor-documents-t0998"></a>

## Editor documents

[Editor documents](editor-documents.md) owns document capability workflows, pure
routing/view models, tabs/recents state and document UI. Shared parsers/renderers and
tab DTOs eliminate reverse feature dependencies; EditorArea remains app composition.
The operator-approved autosave correction preserves newer local text/dirty state when
an older save completes. Connected, use-case and native-adapter evidence remain distinct
from disposable native smoke. Exact compatibility edges and public APIs are checked.

<a id="git-workflows-t0999"></a>

## Git workflows

[Git workflows](git-workflows.md) owns explicit status/sync/scheduling capabilities,
feature-local Redux/UI and pure inventory/failure policy. Native services and stale
process cleanup remain platform-owned; shared Git contracts and app-level file-entry
composition keep the public graph acyclic. Existing timing, diagnostics, mutation
gates, state lifetimes and protected connected outcomes are unchanged.

<a id="onboarding-workflows-t1000"></a>

## Onboarding workflows

[Onboarding workflows](onboarding-workflows.md) owns pure readiness/action gates,
explicit prepare/confirm capabilities, form/lifecycle adapters and diagnostics.
Review generations reject superseded scaffold results and disposal suppresses
frontend follow-ups under explicit operator approval. Existing native operations,
confirmation, auth distinctions and single form-state ownership remain unchanged.

<a id="monitoring-workflows-t1001"></a>

## Monitoring workflows

[Monitoring workflows](monitoring-workflows.md) owns separate framework-free local
and remote subscription lifetimes, pure diagnostic/view projections and existing
state/UI adapters. Remote lifetime follows selected workspace, not historical task requests; versioned branch health and finite checked results replace task alarm counts. Shared wire contracts preserve native transport with explicit incompatible-participant refusal; public repair
builders feed session-launch without moving launch authority or creating a cycle.
Monitoring UI consumes the public session-interaction override fieldset for its
final Remote CI repair confirmation; that acyclic UI dependency does not move
publication or Start authority. Connected snapshot/recovery/disposal stories and
production-adapter fixtures retain behavior and distinguish frontend history
callbacks from native persistence.

<a id="preferences-and-diagnostics-t1002"></a>

## Preferences and diagnostics

[Preferences and diagnostics](preferences-diagnostics.md) owns pure preference/export
projections, ordinary diagnostic copy and feature-local Settings/About/memory UI.
Shared-consumer projections/codecs live in `shared/diagnostics/`; the single Redux
owner and shared instrumentation/browser/native adapters remain explicit outer
contracts. About offers ordinary diagnostic copy, not memory export or reclaim;
the read-only bridge export has its own bounds and privacy contract.

<a id="pilot-contract-and-authority"></a>

## Eligibility contract and authority

- `src/features/kanban/domain/index.ts`: framework-free eligibility inputs/results,
  ordered reasons and active/operator-gate run classification.
- `src/features/kanban/index.ts`: outer TaskSummary projection for the existing board,
  detail and Start thunk callers. Only this adapter knows the
  mixed legacy task DTO; domain must never import it.
- `src/shared/taskCreation.ts`: pure creation-state contract used by Kanban and guided
  creation. Missing/legacy state remains finalized unless exactly `creating`.
- `features/kanban/model/kanbanScheduler.ts` retains traceability and reconciliation
  projections, not eligibility ownership. The shared creation contract is the sole
  owner; the removed `lib/taskCreationState.ts` must not be recreated.

Eligibility is explanatory UI policy, never native admission. No commands, metadata,
reason strings, selection state, prompts or persisted formats change. The native
claim/launch/recovery authority is unchanged. No application workflow/DI framework is
introduced for this pure decision.

## Allowed graph

The real ESLint config checks resolved imports, type imports, re-exports and literal
lazy imports using the actual TypeScript config. Complete production enumeration
rejects unknown feature folders, unowned outside-tree files, duplicate/conflicting or
stale explicit assignments, and redundant feature listings. Named permissions and
import targets must exist; derived ownership never grants public access. Relative spellings and TypeScript extension/index
resolution cannot evade boundaries. Retained paths follow their checked owner, not
legacy directory exemptions.

- Domain imports only its own domain and explicitly pure shared contracts, no packages,
  UI, state, services, root DTOs or browser/global effects.
- Application imports its own domain/application and pure shared contracts. Outbound
  capability types belong inward, not to adapters. Session and Kanban execution
  workflows use this boundary; outer Kanban codecs remain explicitly outer.
- Model (`features/<feature>/model/`) is a checked projection layer: pure projections,
  serializers and text builders that may read the clock (`Date`) but perform no IO.
  Its runtime imports are limited to its own domain/model, approved pure shared
  contracts and shared-owned `src/lib/` or `src/parsers/` files, never npm packages.
  Type-only imports keep the outer-layer rules. It rejects browser, timer and process
  globals but allows `Date`; domain and application may not import it.
- Outer feature adapters/UI/state may use frameworks and own inward modules. Other
  features use named public entrypoints through an explicitly acyclic public dependency
  list. App composition may wire feature public contracts, never private modules.
- Outer adapters may call the named app command/event entrypoints; pure inward layers
  may not. Only erased type imports may reference the store contract. The actual
  browser runtime graph and the feature public-dependency graph are cycle-checked.
  Shared/platform cannot import feature policy or app implementation.
- Platform owns transport/environment mechanics; shared owns only genuinely reused
  leaf contracts/presentation. A legacy file's location does not prove purity: storage,
  screenshots, performance diagnostics and runtime helpers are classified honestly.

Existing A13–A15 event/effect/store restrictions and typed-transport rules remain;
feature domain/application, UI/hooks/state and event-owner routes extend them when
successors move those responsibilities. No rule or threshold is weakened.

This is a bounded static graph, not whole-program effect/dataflow proof. Computed
imports are rejected across registered browser code; reflective access and arbitrary
hidden effects in third-party code are not purity proofs. TypeScript
and runtime tests remain necessary. Production may not import test/Node/Pi runtime
modules. CSS assets have owners; CSS import ownership is checked by inventory tests.

## Decision placement

Keep business rules and reusable pure projections in the owning feature's domain or model. Put workflow decisions in application code behind named capabilities; let outer adapters execute store, service and transport effects. Components and hooks render, wire user intent and manage local UI mechanics such as focus, measurement and subscription cleanup. Do not move those mechanics or create a new layer just to remove a report flag.

When a change edits a decision rule or workflow inside a component or hook, extract it in the same PR if the extraction is small. Move its tests to the [cheapest appropriate level](frontend-testing.md#name-each-new-test-by-its-type). If the extraction is large, leave the code in place and note it in the PR. Leave untouched code and local UI mechanics alone.

`npm run lint` fails when a UI or hook module has substantial top-level pure rules or workflow code unless the [decision manifest](../frontend-tooling/frontend-decisions.json) has a reviewed, file-specific allowance for that flag. Remove the allowance when the flag clears. Each allowlisted file has one exact on-disk size record; remove it with the last allowance. If the file shrinks, lower the record. If it grows, move the added decision code out or raise the record with a reviewed reason. If the file also has a [production size record](../scripts/production-file-sizes.json), both must match the on-disk size.

From the repository root, run `node scripts/check_frontend_decisions.mjs --report` to see flags and allowances, untyped render suites that import flagged modules directly or through a same-named component's hook, and the heaviest suites with their production owners even when unflagged. The check uses syntax, not data flow: indirect calls through props can be missed, and local layout logic can be flagged. Read the owner before choosing what to extract. Milestone targets in the manifest are report-only.

### Ranked slices

Rank slices by expected test savings against effort and risk. Extract the decision first, then move its test cases to the cheapest appropriate level and update the [test manifest](frontend-testing.md#maintain-the-manifest) in the same PR. Keep connected proof of behavior that only wiring can supply. The estimates are for suites to rewrite, not guaranteed net savings; re-measure including replacement tests and helpers. Budget one PR and one hosted-CI repair round per slice.

|   # | Slice                      | Owners                                                                                              | Estimated rewrite |
| --: | -------------------------- | --------------------------------------------------------------------------------------------------- | ----------------: |
|   1 | Git state tab              | `TaskCockpitGitStateTab`, `TaskCockpitShell`                                                        |   5 tests, 127 KB |
|   2 | App settings               | `AppSettingsModal`                                                                                  |    3 tests, 78 KB |
|   3 | Workspace setup flow       | `useWorkspaceSetupFlow`                                                                             |     1 test, 44 KB |
|   4 | Kanban velocity            | `KanbanVelocityDialog`                                                                              |     1 test, 32 KB |
|   5 | Cockpit actions            | `useCockpitWidgetAnalysisAction`, `useCockpitFrictionProposalAction`, `useCockpitActivityHydration` |    5 tests, 57 KB |
|   6 | Tab editor pane            | `TabEditorPane`                                                                                     |    3 tests, 51 KB |
|   7 | Session restore and launch | `useOpenSessionRestore`, `useEditorPiSessionLaunchActions`, `NewPiSessionModeDialog`                |    5 tests, 54 KB |
|   8 | Pi auth dialog             | `usePiAuthDialogController`                                                                         |    2 tests, 36 KB |
|   9 | Pi harness panel           | `PiHarnessPanel`, `usePiHarnessInputController`                                                     |    3 tests, 48 KB |
|  10 | Remote CI repair           | `RemoteCiRepairDialog`, `useRemoteCiRepair`                                                         |     1 test, 10 KB |
|  11 | Recents picker             | `RecentsPickerModal`                                                                                |    2 tests, 16 KB |
|  12 | App lifecycle              | `useAppLifecycle`, `nativeEditMenu`                                                                 |     1 test, 13 KB |

`storageUsage`, `SchedulerDialog`, `CockpitAiTracePane` and `AboutDialog` are heavy suites but not separate slices: their owners have little or no decision code to extract. `AboutDialog` pairs because the suite also imports `AppSettingsModal`.

## Ongoing maintenance

Update feature owner declarations, explicit outside-tree assignments and named
public contracts, and retain connected anchors. Adding a file inside a declared
feature needs no ownership-list edit; all files still enter coverage and graph checks.
The named feature owners above own their contracts. App owns bootstrap/store/provider
and cross-feature wiring; platform owns transport/environment mechanics; shared owns
reused leaves. None is an unassigned cleanup bucket, and no temporary migration ledger
remains. Roll back dependent source changes in reverse order or use a compatible
forward fix; do not migrate persisted data for a source-ownership change.
