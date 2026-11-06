# Frontend feature boundaries

T0977 established the feature foundation; T1003 closes the whole-frontend migration.
The machine-readable ownership inventory and public contracts live in
`tooling/frontend-ownership.json`, with no temporary cross-owner exemptions. Every
browser production file (including CSS, assets and ambient types) has one owner.
Tests and `src/piExtensions/**` are explicitly outside the browser inventory.
[App composition](frontend-app-composition.md) owns the final app/platform/shared
map, type/runtime distinction, connected evidence and change-impact probes.

## Public contract contraction (T1019)

[Public contracts](frontend-public-contracts.md) records every retained module's actual
foreign consumer class/rationale, the 131 → 111 permission contraction and repeated
chain probes. Start intent now has three type-only definitions instead of exposing
the scheduler facade. Twenty unused public modules and two unused owner admissions
are private again; direct feature UI/provider/state composition remains supported.
Inventory tests require actual foreign consumers and exact observed owner dependencies,
with real-config rejection fixtures for all retired paths. No runtime wrapper or
behavior change is introduced.

## Session events (T0991)

Session event routing and reconciliation now live behind the framework-independent
`src/features/session-events/application/index.ts` API, with explicit outer adapters
at `src/features/session-events/index.ts`. See [session event workflows](session-event-workflows.md)
for state lifetimes, capability contracts, protected behavioral evidence, approved
stale-completion correction and exact successor compatibility responsibilities.

## Session launch (T0992)

[Session launch workflows](session-launch-workflows.md) owns ordinary/guided launch,
close/readiness lifetimes, preference sequencing, naming adapters and intake/prompt
routing. Its application/domain contracts are framework-free. The operator-approved
late-start-after-close correction suppresses frontend follow-ups only; native ownership
and all other compatibility remain unchanged. Exact public modules and successor
composition edges are recorded in the ownership inventory. T1443 adds two narrow
public consumers: app-mounted `useCreatorRequests` and notification-gesture
`openCreatorSession`. Request reconciliation stays launch-owned/private; the
notification is a serialized session target, not a generic action framework.

## Session interaction (T0993)

[Session interaction](session-interaction.md) owns input/auth/hydration workflows,
transcript/questionnaire view models, local UI/hooks and the original Redux session
state. Shared activity records no longer depend on Redux types. Cancellation during
pending auth listener registration now suppresses late startup and disposes its
listener under explicit operator approval; already-admitted credential operations
retain their semantics. Existing connected stories, direct workflow tests and
native-adapter contract fixtures distinguish frontend evidence from native authority.

## Kanban workflows (T0995)

[Kanban workflows](kanban-workflows.md) owns Start/Resume coordination, narrow
capabilities, real codecs, feature-local board/state/event adapters, exact await
failure semantics and connected/durable evidence boundaries. Saved Resume HITL gates
are preserved under explicit operator approval. Native admission remains unchanged.

## Cockpit projections (T0996)

[Cockpit projections](cockpit-projections.md) owns artifact reads/activation capabilities,
pure parsing/activity/inspection projections, feature-local UI and explicit user commands.
Shared session/diff facts retain one state owner; app composition binds workspace,
receipt, naming and Kanban effects without a public feature cycle. The only approved
behavior correction rejects late activation after origin removal or RPC remapping.

## Workspace browsing (T0997)

[Workspace browsing](workspace-browsing.md) owns Workspace/Sources UI, file-entry and
selection state, public refresh/reveal commands, pure watcher routes and keyed
scheduling. Typed subscriptions remain platform; cross-feature watcher dispatch and
selected-workspace retention lifetime are app composition. Operator-approved
instance cleanup cancels queued work and isolates stale disposers; no other behavior
or native authority changes. Exact successor edges remain in the checked inventory.

## Editor documents (T0998)

[Editor documents](editor-documents.md) owns document capability workflows, pure
routing/view models, tabs/recents state and document UI. Shared parsers/renderers and
tab DTOs eliminate reverse feature dependencies; EditorArea remains app composition.
The operator-approved autosave correction preserves newer local text/dirty state when
an older save completes. Connected, use-case and native-adapter evidence remain distinct
from disposable native smoke. Exact compatibility edges and public APIs are checked.

## Git workflows (T0999)

[Git workflows](git-workflows.md) owns explicit status/sync/scheduling capabilities,
feature-local Redux/UI and pure inventory/failure policy. Native services and stale
process cleanup remain platform-owned; shared Git contracts and app-level file-entry
composition keep the public graph acyclic. Existing timing, diagnostics, mutation
gates, state lifetimes and protected connected outcomes are unchanged.

## Onboarding workflows (T1000)

[Onboarding workflows](onboarding-workflows.md) owns pure readiness/action gates,
explicit prepare/confirm capabilities, form/lifecycle adapters and diagnostics.
Review generations reject superseded scaffold results and disposal suppresses
frontend follow-ups under explicit operator approval. Existing native operations,
confirmation, auth distinctions and single form-state ownership remain unchanged.

## Monitoring workflows (T1001)

[Monitoring workflows](monitoring-workflows.md) owns separate framework-free local
and remote subscription lifetimes, pure diagnostic/view projections and existing
state/UI adapters. Remote lifetime follows selected workspace, not historical task requests; versioned branch health and finite checked results replace task alarm counts. Shared wire contracts preserve native transport with explicit incompatible-participant refusal; public repair
builders feed session-launch without moving launch authority or creating a cycle.
Connected snapshot/recovery/disposal stories and production-adapter fixtures retain
behavior and distinguish frontend history callbacks from native persistence.

## Preferences and diagnostics (T1002)

[Preferences and diagnostics](preferences-diagnostics.md) owns pure preference/export
projections, ordinary diagnostic copy and feature-local Settings/About/memory UI.
Shared-consumer projections/codecs live in `shared/diagnostics/`; the single Redux
owner and shared instrumentation/browser/native adapters remain explicit outer
contracts. T1285 removes About-only reclaim/clipboard export workflows; automated
bridge export and explicit Inspector opt-in retain their privacy and native gates.

## Pilot contract and authority

- `src/features/kanban/domain/index.ts`: framework-free eligibility inputs/results,
  ordered reasons and active/operator-gate run classification.
- `src/features/kanban/index.ts`: outer TaskSummary projection for the existing board,
  detail and Start thunk callers. Only this adapter knows the
  mixed legacy task DTO; domain must never import it.
- `src/shared/taskCreation.ts`: pure creation-state contract used by Kanban and guided
  creation. Missing/legacy state remains finalized unless exactly `creating`.
- `features/kanban/model/kanbanScheduler.ts` retains traceability and reconciliation
  projections, not eligibility ownership. T0995 migrated the remaining workflow owners
  and removed `lib/taskCreationState.ts` after all consumers switched to the shared contract.

Eligibility is explanatory UI policy, never native admission. No commands, metadata,
reason strings, selection state, prompts or persisted formats change. The native
claim/launch/recovery authority is unchanged. No application workflow/DI framework is
introduced for this pure decision.

## Allowed graph

The real ESLint config checks resolved imports, type imports, re-exports and literal
lazy imports using the actual TypeScript config. The inventory test rejects missing,
duplicate or stale ownership. Relative spellings and TypeScript extension/index
resolution cannot evade boundaries. Retained paths follow their checked owner, not
legacy directory exemptions.

- Domain imports only its own domain and explicitly pure shared contracts, no packages,
  UI, state, services, root DTOs or browser/global effects.
- Application imports its own domain/application and pure shared contracts. Outbound
  capability types belong inward, not to adapters. Session and Kanban execution
  workflows use this boundary; outer Kanban codecs/projections remain explicitly outer.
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

## Behavioral evidence and protected anchors

Baseline source: `d56d4c404d4ab51f0d26cd35a156dad9fcb57d82`.
Before extraction, six suites passed (357 tests): kanbanScheduler,
eslintArchitectureRules, eslintArchitectureBoundaries, KanbanStartTaskDialog,
KanbanBoardPane and kanbanThunks.

| Boundary                 | Real collaborators                                                                                                                                                                                                                                         | Replacements / limit                                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connected pilot story    | Board/card projection, eligibility, confirmation/cancel wiring, production Redux reducers and selectors                                                                                                                                                    | Model/settings/session lookup service edges; confirmed launch callback is an outbound observation, never invoked by this story. Not native or persisted-state proof.                     |
| Protected outcomes       | Eligible card exposes Start; dialog shows intended task with no start before confirmation; cancellation closes it; creating stubs remain absent; blocked card has no Start; full Redux state, workspace tasks, selection and live session remain unchanged | Added before production movement in `KanbanBoardPane.test.tsx`, test named `protects the connected eligibility → confirmation → cancel story and rejected cards without state mutation`. |
| Policy characterization  | Existing scheduler facade plus new direct pure contract cases: reason ordering, missing fields, mode/lane/autonomy, guardrails, active/gated runs, circuit boundary                                                                                        | No domain doubles; direct policy is complementary to connected story.                                                                                                                    |
| Start orchestration seed | Existing `kanbanThunks.test.ts` real thunk/reducers, policy, native claim rejection and successful Start scenarios                                                                                                                                         | Service edges replaced; harness activation thunk also replaced in that existing suite. Do not claim full connected/native launch from it or weaken it.                                   |
| Adapter contract         | Existing `piRpcService.test.ts` production wrappers and invoke/listen serialization/error tests                                                                                                                                                            | Tauri transport replaced; not live native execution.                                                                                                                                     |
| Architecture             | Real ESLint configuration, resolved positive/negative imports, all production ownership and exact compatibility edges                                                                                                                                      | Synthetic rejected snippets use production resolution, not an alternative fake rule.                                                                                                     |

The connected anchor initially assumed creating cards were rendered without Start;
pre-extraction source inspection established that `deriveKanbanCards` filters them.
The expectation was corrected before extraction and then protected. No existing
expectation or fixture is rewritten to agree with changed production behavior.

T0977 requires no new durable mutation or native invariant: its story intentionally
cancels before launch. Real admitted-start/failure/disk-state evidence remains T0995's
responsibility using supported disposable fixtures. Final dev-app smoke separately
checks eligible/blocked projection without launching operator tasks.

## Representative change-impact probe

Probe (not implemented): explain adding one new rejection condition and its displayed
reason without changing native admission.

Before: begin at card/detail/thunk imports from `lib/kanbanScheduler.ts`; read that
mixed scheduler facade, `kanbanSchedulerPolicy.ts` for normalization, root `types.ts`
for the full DTO, and `taskCreationState.ts`. Prompt/metadata re-exports obscure what
is necessary. Existing characterization uses a whole TaskSummary factory; connected
story requires board/store setup. Native admission is a separate unchanged boundary.

After: use the pure eligibility input/result and ordered decisions through
`features/kanban/domain/index.ts`; inspect the short outer TaskSummary projection only
if a new input field is needed. Existing consumers need no unrelated edits. Direct
cases need only contract literals; the original connected board/store story remains
unchanged. The public module adds one explicit projection seam, not a workflow bus.
The separate domain entrypoint avoids dragging the root DTO/prompt facade into pure
consumers. Narrow input makes absence/defaults and no effects visible; native recovery
is deliberately not explained by this policy.

## Ongoing maintenance

The terminal composition task removes the migration ledger. Future changes update
exact file ownership/public contracts and retain connected anchors. Owner tickets: session events T0991, session launch
T0992, session interaction T0993, Kanban T0995, cockpit T0996, workspace T0997, editor
T0998, Git T0999, onboarding T1000, monitoring T1001, preferences/diagnostics T1002,
and enumerated app/platform/shared composition T1003. The last ticket is not an
unassigned cleanup bucket. Revert the pilot before consumers land; afterward use
reverse-order rollback or a compatible forward fix. No data migration is needed.
