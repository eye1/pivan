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

`npm run lint` checks the current files and compares legacy enrollment and byte limits against the manifest at `git merge-base origin/main HEAD`, so only changes made on the branch count. If that baseline predates `nonRenderBytes` or `helperBytes`, lint skips the base comparison only for the missing map; exact current records are still required. Fetch `origin/main` before checking locally and unshallow the checkout if Git cannot find the shared commit, or set `FRONTEND_TEST_TYPES_BASE` to pin the intended baseline. Vitest does not check these records, so run `npm run -s lint` before publishing any change under `src/__tests__/`.

Changing `vitest.config.ts`, the `package.json` test scripts or the frontend steps in the CI workflow also needs the contract file `tools/pivan-harness/tests/ci/test_harness_workflow.py`; run it with the [focused runner](development-testing.md#isolated-focused-checks-and-failure-recovery) before publishing (see [Owners](ci-infrastructure.md#owners)).

## Assert outcomes, not copies of the screen

Find controls by role and accessible name; a lookup used to act on a control is not a copy assertion. In behavior tests, assert visibility, enabled state, focus, callback arguments or store effects. Keep wording in one named table per component only when changing it could break something concrete: an action label, an accessible name or a refusal the operator must act on. Don't repeat those checks in other stories. Delete incidental copy checks and one-time tombstones for removed UI; keep ongoing safety and absence invariants ([clean-code](../src-tauri/harness-skills/.agents/skills/clean-code/SKILL.md#tests-and-feedback)).

For prompts and skills, follow [Tests for prompts and guidance](development-testing.md#tests-for-prompts-and-guidance). In `.repo.test.ts`, feed real assets to the renderer or parser with fixture input; keep launch routing and consent behavior in the tests that invoke those paths.

## Timing-sensitive tests

Shared CI runners are slower than an idle laptop, so assert asynchronous effects only after they have happened. Focus restored in an effect cleanup, state set after an awaited handler or anything a later tick produces needs `waitFor` or `findBy*` on the asserted state itself. A closed dialog does not prove that focus has moved. Use fake timers when a timer drives the behavior. Do not use a real sleep as synchronization; it is fine only to show that something does not happen. Repository tests that start processes follow the [harness timing rules](harness-testing.md#timing-sensitive-tests).

## Reuse fixtures deliberately

Use `src/__tests__/test-utils.tsx` for connected rendering and the typed builders in `src/__tests__/factories/` for stores, workspace data and service responses. Prefer a local, named setup for one suite. When a second suite needs the same setup, reuse an existing helper that owns it or add a shared helper. Mock the external boundary, not the wiring under test.

If you add a standalone test helper, run the [production Knip check](development-testing.md#validation) (`npx knip --production`) before pushing. Knip can report a helper imported only by tests as an unused file even when lint and Vitest pass.

## Retire tests with their behavior

When a component or module is rewritten or removed, rewrite or remove its tests in the same PR. When a rule moves inward, move its cases to the cheaper level and keep the story that still proves the wiring. An incident regression goes in the owning table as a named row, or in the existing connected suite if only that level can reproduce it. When deleting a duplicate, name the surviving test; don't replace real assertions with snapshots or hide cases behind skips.

Deleting or renaming a test file also updates its [manifest records](#maintain-the-manifest) and any timing hint for it in `frontend-tooling/vitest-sequencer.ts` ([Test suites](ci-infrastructure.md#test-suites) owns the hints). Lint does not check the hints, so run `src/__tests__/frontendTestScheduling.repo.test.ts` with the [focused runner](development-testing.md#isolated-focused-checks-and-failure-recovery) before publishing.

## Test-type report

Run `node scripts/check_frontend_test_types.mjs --report` for advisory counts and bytes by test type, the test/production ratio and journey counts by feature. The report shows test-file and [helper](#maintain-the-manifest) bytes separately, then counts both toward the test total and ratio. See [Decision placement](frontend-feature-boundaries.md#decision-placement) for the report that pairs untyped render suites with flagged modules.
