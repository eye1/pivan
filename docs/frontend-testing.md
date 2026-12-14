# Frontend testing

Prove each behavior once, at the lowest level that can detect its failure. [Validation](development-testing.md#validation) owns which checks to run; [state testing](state-architecture.md#testing-strategy) owns Redux and selector-stability requirements.

## Name each new test by its type

Keep tests in `src/__tests__/`. Choose the suffix by the [layer that owns the behavior](frontend-feature-boundaries.md#allowed-graph):

| Suffix                | Vitest project | What to prove                                                                                                                                                                                     |
| --------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.rules.test.ts`      | Node           | Domain/model rules, pure reducers or selectors: named `it.each` rows for inputs, outputs, transitions and boundaries.                                                                             |
| `.flow.test.ts`       | Node           | Application and state orchestration: use the real store for Redux paths and fake service ports. Cover outcomes, races, cancellation and obsolete results, including effects that must not happen. |
| `.journey.test.ts(x)` | DOM (jsdom)    | One successful path per user flow through connected UI and hooks: the gesture reaches the right effect through fake ports and the outcome reaches the view.                                       |
| `.ui.test.ts(x)`      | DOM (jsdom)    | Focus, keyboard, accessibility, tooltips, wording and control order from prepared state. Use Testing Library; don't replay service failures to manufacture a view state.                          |
| `.repo.test.ts`       | Node           | Repository contracts such as lint rules, CSS, prompts, docs and scripts.                                                                                                                          |

Put each branch test at the innermost layer that owns the branch. If a component owns a workflow decision, move that decision inward rather than adding another render story. Keep a connected regression when only the real wiring can fail, such as a gesture or update lost on re-render. Don't repeat an inner decision table through the UI.

ESLint rejects Testing Library, `test-utils`, `react-dom`, and calls to `render` or `renderHook` in rules, flow and repo tests. Use journey/UI for behavior that requires a browser or move the decision inward. Do not narrow the shared store or mock browser dependencies merely to run a flow in Node; the real store and fake ports work there for browser-free orchestration.

## Maintain the manifest

[`frontend-test-types.json`](../frontend-tooling/frontend-test-types.json) records legacy files and their existing projects. Existing infixes such as `.component`, `.connected`, `.integration` and `.maintenance` are not types. Do not add legacy records or change their project. When you delete or type a legacy test, remove its `legacy` and byte records in the same PR.

- **Legacy tests:** An untyped test importing `@testing-library/react` or `./test-utils` belongs in `renderBytes`; other untyped legacy tests belong in `nonRenderBytes`. If a test starts or stops rendering, move its record to the other map. The same file keeps its previous limit across the move.
- **Helpers:** Every non-test file under `src/__tests__/`, including snapshots and binary fixtures, belongs in `helperBytes` except `src/__tests__/factories/README.md`. Tests and tracked helpers must not be symbolic links. Remove the old record when a helper is deleted or renamed.
- **Journeys:** Register each journey's path in `journeys` against one feature key from [`frontend-ownership.json`](../frontend-tooling/frontend-ownership.json) (`owners`). A feature can have at most three journeys. Remove the registry entry when retiring a journey.

Byte records must match the current file exactly. Lower the recorded size when a file shrinks. For a new helper or a necessary increase, use `{ "bytes": <actual bytes>, "reason": "<why the addition or growth is necessary>" }`. Each increase needs a non-empty reason different from the one in the base record.

`npm run lint` checks the current files and compares legacy enrollment and byte limits against the manifest at `git merge-base origin/main HEAD`, so only changes made on the branch count. If that baseline predates `nonRenderBytes` or `helperBytes`, lint skips the base comparison only for the missing map; exact current records are still required. Fetch `origin/main` before checking locally and unshallow the checkout if Git cannot find the shared commit, or set `FRONTEND_TEST_TYPES_BASE` to pin the intended baseline.

Changing `vitest.config.ts`, the `package.json` test scripts or the frontend steps in the CI workflow also needs the contract file `tools/pivan-harness/tests/ci/test_harness_workflow.py`; run it with the [focused runner](development-testing.md#isolated-focused-checks-and-failure-recovery) before publishing (see [Owners](ci-infrastructure.md#owners)).

## Assert outcomes, not copies of the screen

Query controls by role and accessible name when identifying a control. Assert visibility, enabled state, focus, callback arguments or store effects where those are the contract. Check operator-facing wording that matters in one named table per component; don't make unrelated stories repeat whole messages, tooltip text or accessible descriptions. Keep ongoing safety and absence invariants; retire one-time assertions that a removed element stays removed.

## Reuse fixtures deliberately

Use `src/__tests__/test-utils.tsx` for connected rendering and the typed builders in `src/__tests__/factories/` for stores, workspace data and service responses. Prefer a local, named setup for one suite; add a shared helper when a second suite needs the same setup. Mock the external boundary, not the wiring under test.

## Retire tests with their behavior

When a component or module is rewritten or removed, rewrite or remove its tests in the same PR. When a rule moves inward, move its cases to the cheaper level and keep the story that still proves the wiring. An incident regression goes in the owning table as a named row, or in the existing connected suite if only that level can reproduce it. When deleting a duplicate, name the surviving test; don't replace real assertions with snapshots or hide cases behind skips.

## Ranked migration plan

Run `node scripts/check_frontend_test_types.mjs --report` for advisory counts and bytes, the test/production ratio, journey counts and milestone status. The report shows test-file and [helper](#maintain-the-manifest) bytes separately, then counts both toward the test total and ratio. Missing a milestone does not fail CI.

The manifest and report own the dates and numerical targets for A (1–4), B (5–8) and C (9–13). The ratio targets assume roughly 30% savings per slice, not a per-suite quota. Give priority to heavy render suites where the component still owns decisions. Extract the decision or effect policy before rewriting its tests; keep the connected proof that only wiring can supply. Where policy already has a cheaper owner, move cases there rather than creating another layer. Re-measure net test bytes, including new suites and helpers. Budget one PR and one hosted-CI repair round per slice.

| #   | Suite                         | Prerequisite for the typed rewrite                                                                                                                                  |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `KanbanBoardPane`             | Separate board eligibility, filter and refresh decisions from the pane. Keep connected filter and board interaction proof.                                          |
| 2   | `PiHarnessPanel`              | Separate session-owned status and effect routing from the connected panel. Keep one proof that live status reaches the session bar.                                 |
| 3   | `PiSessionPanel`              | Put pin/group and reopen/launch decisions in their owning model or workflow. Keep one sidebar gesture-to-session proof.                                             |
| 4   | `EditorArea`                  | Separate surface selection and resource lifetimes from layout. Keep connected navigation, memory and log-refresh lifetime proof where it is unique.                 |
| 5   | `usePiHarnessInputController` | Move prompt history and send/compact sequencing behind testable decisions and fake ports. Keep caret, focus and keyboard checks at the hook/UI boundary.            |
| 6   | `TaskCockpitPane.component`   | Separate creator/task projection and activity selection from the pane. Keep connected intake-to-assignment proof.                                                   |
| 7   | `toolLogPreview`              | Separate preview admission and fallback from card rendering and editor effects. Keep event-to-card-to-editor wiring proof.                                          |
| 8   | `usePiRpcEvents`              | Give routing, stale-result and reconnect handling an application owner with fake event ports. Keep subscription and representative end-to-view proof.               |
| 9   | `sessionEventWorkflow`        | Split the non-rendering suite by pure correlation/validity rules versus recovery and event orchestration.                                                           |
| 10  | `guidedTaskCreation`          | Split the non-rendering suite by intake/target rules versus prompt and repository contracts.                                                                        |
| 11  | `MemoryIndicator`             | Isolate sample freshness and visibility decisions from the graph and popover; retain native collection, focus and accessibility checks at the appropriate boundary. |
| 12  | `ActivityFeed`                | Isolate pairing, suppression and status classification in the render model. Keep layout, accessible controls and callback routing in UI or journey tests.           |
| 13  | `KanbanTaskDetailContent`     | Isolate metadata and change-size projection from the view. Keep layout, overflow navigation and accessible wording in UI tests.                                     |
