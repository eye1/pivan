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
