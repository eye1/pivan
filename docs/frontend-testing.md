# Frontend testing

Prove each behavior once, at the lowest level that can detect its failure. [Validation](development-testing.md#validation) owns which checks to run; [state testing](state-architecture.md#testing-strategy) owns Redux and selector-stability requirements.

Choose a test type by the [layer that owns the behavior](frontend-feature-boundaries.md#allowed-graph):

| Test type     | Layers                                                      | What to prove                                                                                                                                                                                            |
| ------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Journey       | Connected UI and hooks through state/application            | One successful path per user flow with real wiring and fake service ports: the gesture reaches the right effect and the outcome reaches the view.                                                        |
| Orchestration | Application and state                                       | Use a real store for Redux paths and fake service ports. Table-test async outcomes, races, cancellation and rejection of obsolete results; assert effects, final state and effects that must not happen. |
| Domain/model  | Domain and model; also pure reducers and selectors in state | Named `it.each` rows without rendering: inputs, outputs, transitions and boundary cases.                                                                                                                 |
| UI contract   | UI and hooks with prepared state                            | Focus, keyboard, accessibility, tooltips, wording and control order. Use Testing Library; don't replay service failures to manufacture a presentation state.                                             |

Put each branch test at the innermost layer that owns the branch. If a component owns a workflow decision, move that decision inward rather than adding another render story. Keep a connected regression when only the real wiring can fail, such as a gesture or update lost on re-render. Don't repeat an inner decision table through the UI.

## Assert outcomes, not copies of the screen

Query controls by role and accessible name when identifying a control. Assert visibility, enabled state, focus, callback arguments or store effects where those are the contract. Check operator-facing wording that matters in one named table per component; don't make unrelated stories repeat whole messages, tooltip text or accessible descriptions. Keep ongoing safety and absence invariants; retire one-time assertions that a removed element stays removed.

## Reuse fixtures deliberately

Use `src/__tests__/test-utils.tsx` for connected rendering and the typed builders in `src/__tests__/factories/` for stores, workspace data and service responses. Prefer a local, named setup for one suite; add a shared helper when a second suite needs the same setup. Mock the external boundary, not the wiring under test.

## Retire tests with their behavior

When a component or module is rewritten or removed, rewrite or remove its tests in the same PR. When a rule moves inward, move its cases to the cheaper level and keep the story that still proves the wiring. An incident regression goes in the owning table as a named row, or in the existing connected suite if only that level can reproduce it. When deleting a duplicate, name the surviving test; don't replace real assertions with snapshots or hide cases behind skips.
