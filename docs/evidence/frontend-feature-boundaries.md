# Evidence — Frontend feature boundaries

← [Frontend feature boundaries](../frontend-feature-boundaries.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence and protected anchors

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

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/frontend-feature-boundaries.md — Frontend feature boundaries (baseline L3)

``````````text
T0977 established the feature foundation; T1003 closes the whole-frontend migration.
The machine-readable owner declarations, outside-feature file assignments and public
contracts live in `tooling/frontend-ownership.json`, with no temporary cross-owner
exemptions. Files under `src/features/<name>/` derive ownership from a declared
feature owner; app/platform/shared are not feature declarations. Every browser
production file (including CSS, assets and ambient types) has one owner.
Tests and `src/piExtensions/**` are explicitly outside the browser inventory.
[App composition](frontend-app-composition.md) owns the final app/platform/shared
map, type/runtime distinction, connected evidence and change-impact probes.
``````````

### 2. docs/frontend-feature-boundaries.md — Public contract contraction (T1019) (baseline L15)

``````````text
[Public contracts](frontend-public-contracts.md) records every retained module's actual
foreign consumer class/rationale, the 131 → 111 permission contraction and repeated
chain probes. Start intent now has three type-only definitions instead of exposing
the scheduler facade. Twenty unused public modules and two unused owner admissions
are private again; direct feature UI/provider/state composition remains supported.
Inventory tests require actual foreign consumers and exact observed owner dependencies,
with real-config rejection fixtures for all retired paths. No runtime wrapper or
behavior change is introduced.
``````````

### 3. docs/frontend-feature-boundaries.md — Session events (T0991) (baseline L26)

``````````text
Session event routing and reconciliation now live behind the framework-independent
`src/features/session-events/application/index.ts` API, with explicit outer adapters
at `src/features/session-events/index.ts`. See [session event workflows](session-event-workflows.md)
for state lifetimes, capability contracts, protected behavioral evidence, approved
stale-completion correction and exact successor compatibility responsibilities.
``````````

### 4. docs/frontend-feature-boundaries.md — Session launch (T0992) (baseline L34)

``````````text
[Session launch workflows](session-launch-workflows.md) owns ordinary/guided launch,
close/readiness lifetimes, preference sequencing, naming adapters and intake/prompt
routing. Its application/domain contracts are framework-free. The operator-approved
late-start-after-close correction suppresses frontend follow-ups only; native ownership
and all other compatibility remain unchanged. Exact public modules and successor
composition edges are recorded in the ownership inventory. T1443 adds two narrow
public consumers: app-mounted `useCreatorRequests` and notification-gesture
`openCreatorSession`. Request reconciliation stays launch-owned/private; the
notification is a serialized session target, not a generic action framework.
``````````

### 5. docs/frontend-feature-boundaries.md — Session interaction (T0993) (baseline L46)

``````````text
[Session interaction](session-interaction.md) owns input/auth/hydration workflows,
transcript/questionnaire view models, local UI/hooks and the original Redux session
state. Shared activity records no longer depend on Redux types. Cancellation during
pending auth listener registration now suppresses late startup and disposes its
listener under explicit operator approval; already-admitted credential operations
retain their semantics. Existing connected stories, direct workflow tests and
native-adapter contract fixtures distinguish frontend evidence from native authority.
``````````

### 6. docs/frontend-feature-boundaries.md — Preferences and diagnostics (T1002) (baseline L117)

``````````text
[Preferences and diagnostics](preferences-diagnostics.md) owns pure preference/export
projections, ordinary diagnostic copy and feature-local Settings/About/memory UI.
Shared-consumer projections/codecs live in `shared/diagnostics/`; the single Redux
owner and shared instrumentation/browser/native adapters remain explicit outer
contracts. T1285 removes About-only reclaim/clipboard export workflows; automated
bridge export and explicit Inspector opt-in retain their privacy and native gates.
``````````

### 7. docs/frontend-feature-boundaries.md — Pilot contract and authority (baseline L126)

``````````text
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
``````````

### 8. docs/frontend-feature-boundaries.md — Ongoing maintenance (baseline L194)

``````````text
The terminal composition task removes the migration ledger. Future changes update
feature owner declarations, explicit outside-tree assignments and named public
contracts, and retain connected anchors. Adding a file inside a declared feature
needs no ownership-list edit; all files still enter coverage and graph checks. Owner tickets: session events T0991, session launch
T0992, session interaction T0993, Kanban T0995, cockpit T0996, workspace T0997, editor
T0998, Git T0999, onboarding T1000, monitoring T1001, preferences/diagnostics T1002,
and enumerated app/platform/shared composition T1003. The last ticket is not an
unassigned cleanup bucket. Revert the pilot before consumers land; afterward use
reverse-order rollback or a compatible forward fix. No data migration is needed.
``````````
