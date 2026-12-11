# Frontend testing

Prove each behavior once, at the lowest level that can detect its failure. [Validation](development-testing.md#validation) owns which checks to run; [state testing](state-architecture.md#testing-strategy) owns Redux and selector-stability requirements.

| Behavior                            | Preferred test                                         | What to assert                                                                             |
| ----------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Pure models, reducers and selectors | Named `it.each` rows, without rendering                | Return values, state transitions and boundary cases                                        |
| Thunks and event handling           | Real store, prepared responses at the service boundary | Dispatched effects, final state and what must not happen after refusal or cancellation     |
| Connected UI and hooks              | Focused Testing Library stories with real providers    | That gestures, focus, async results and errors reach the right state or visible affordance |

Keep a render story when its protection depends on real wiring, timing, focus or keyboard behavior. A pure table cannot replace a connected regression that fails only on re-render. Conversely, don't repeat a selector's entire decision table through its component.

## Assert outcomes, not copies of the screen

Query controls by role and accessible name when identifying a control. Assert visibility, enabled state, focus, callback arguments or store effects where those are the contract. Check operator-facing wording that matters in one named table per component; don't make unrelated stories repeat whole messages, tooltip text or accessible descriptions. Keep ongoing safety and absence invariants; retire one-time assertions that a removed element stays removed.

## Reuse fixtures deliberately

Use `src/__tests__/test-utils.tsx` for connected rendering and the typed builders in `src/__tests__/factories/` for stores, workspace data and service responses. Prefer a local, named setup for one suite; add a shared helper when a second suite needs the same setup. Mock the external boundary, not the wiring under test.

## Retire tests with their behavior

When a component or module is rewritten or removed, rewrite or remove its tests in the same PR. When a rule moves inward, move its cases to the cheaper level and keep the story that still proves the wiring. An incident regression goes in the owning table as a named row, or in the existing connected suite if only that level can reproduce it. When deleting a duplicate, name the surviving test; don't replace real assertions with snapshots or hide cases behind skips.
