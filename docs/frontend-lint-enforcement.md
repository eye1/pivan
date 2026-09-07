# Frontend lint enforcement

`npm run lint` checks `src/` with the real flat config in `eslint.config.mjs`.
`npm test -- src/__tests__/eslintArchitectureRules.test.ts` exercises detection,
valid controls and file routing through ESLint itself; the same tests run in the
normal Vitest CI shards. A green source baseline alone does not prove rejection.

## Custom architecture checks

| Rule ID                                               | Routing                                                                                     | Supported enforcement                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `no-user-action-in-effect/no-user-dispatch-in-effect` | TS/TSX except `src/__tests__/` and store TS                                                 | User-intent dispatch in React effects violates A14/A15.                                                                 |
| `no-harness-ui-dispatch/no-harness-ui-dispatch`       | `store/thunks/harnessThunks.ts`, `store/harnessListener.ts`, `store/fileWatcherListener.ts` | External events write domain facts, not user-intent actions/thunks.                                                     |
| `no-app-tsx-prop-relay/no-app-tsx-prop-relay`         | `src/App.tsx` only                                                                          | No React useEffect or literal `handlers={{...}}` relay objects; use lifecycle hooks and direct surface dispatch.        |
| `no-component-export/no-component-export`             | Component/surface TSX                                                                       | No lowercase runtime named exports of helpers/values. Component exports and explicit TS type-only exports remain valid. |

The effect/App checks resolve **lexical imports from React**: named `useEffect`,
named aliases, default/namespace imports, and static `.useEffect`/`['useEffect']`.
Shadowed names and unrelated imports are not React hooks. Unbound globals,
CommonJS imports, reassigned/local hook aliases and other hooks such as
`useLayoutEffect` are not analyzed.

Effect execution includes inline block/expression callbacks and nested control
flow, direct IIFEs, and inline cleanup functions directly returned by the effect.
A callback referenced by a local immutable `const` function or unreassigned
function declaration is also resolved. Merely creating/registering a nested
handler does not execute it: gesture handlers and deferred callbacks stay valid.
Returning a handler from an IIFE factory is not mistaken for React cleanup.
Mutable/reassigned callbacks, callback aliases, imported callbacks, referenced
cleanup functions, `.call`/`.apply`, and indirect helper calls are deliberately
outside this bounded analysis. It is not an interprocedural execution proof.

Dispatch recognition follows the existing naming contract: `dispatch(...)` or a
static member `.dispatch(...)`/`['dispatch'](...)`, whose first argument calls a
`user[A-Z]...` action/thunk. Named imported action aliases and static member action
names are recognized. Local dispatch/action aliases, dynamic property names and
preconstructed action objects are not tracked. Member recognition is syntactic,
not Redux type inference; it reserves those names at the enforced boundaries.
Domain-fact actions remain valid. Explicit `export type`/`export { type ... }` is
supported; implicit type re-exports, export-star, default-helper exports and
destructuring exports are not whole-module type/dataflow analyzed.

The focused module `tooling/eslint/architecture.mjs` owns shared lexical binding
and dispatch analysis; the flat config still owns plugin IDs and routing. No
runtime code imports tooling, and no dependency upgrade or app behavior change
is required. `.knip.json` excludes this exact development-only module from
`knip --production`, like the existing development scripts: ESLint config is a
development entrypoint, not a production import root. The real-config Vitest
suite executes the module and would fail if its registration/import broke;
production source dead-code checks remain unchanged.

## Built-in boundaries and deliberately unchanged gaps

Regression tests verify the current restrictions: imperative React/view-library
handle imports in store TS; React imports and JSX in lib TS/TSX; direct raw
`invoke()` calls in components TS/TSX. Services remain the transport owner.
These checks are narrower than the ownership policy in
[agent-codebase-guide.md](agent-codebase-guide.md) and
[state-architecture.md](state-architecture.md):

- `src/harness/` and `src/parsers/` pure-logic ownership is not covered by the
  lib-only React restriction. Synthetic React-import probes pass there.
- Surfaces/hooks are not covered by the component-only raw-invoke selector;
  aliased/member invoke calls are not resolved by that selector.
- Other external-event owners are not covered by the three-file harness rule.

These are explicit enforcement limitations, not permission to cross ownership
boundaries. A follow-up should inventory real imports/event entrypoints and
measure alias-aware routing before broadening restrictions. T873 preserves these
existing routes rather than silently creating a new architecture policy.

## T873 incremental candidate measurement

Measured with installed ESLint 10 / typescript-eslint 8 / SonarJS 4 against base
`3cc84279375be90faaf349056b37015be21a2a56` plus the custom-rule repair. ESLint read
492 source/test files; candidate rules applied to production TS/TSX only, with
`src/__tests__/` excluded. Each candidate used `error` and default options.
No existing thresholds or hotspot overrides were raised.

| Candidate                           | Findings | Decision and review                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sonarjs/no-inverted-boolean-check` |        0 | Enable: makes negated equality checks explicit; focused rejected/accepted fixtures verify actual enforcement, not only configuration.                                                                                                                                                                                     |
| `sonarjs/no-element-overwrite`      |        0 | Enable: catches consecutive repeated collection keys/indices, a plausible copy/paste data-loss bug; positive/negative fixtures verify it.                                                                                                                                                                                 |
| `no-promise-executor-return`        |        2 | Defer: both are intentional timer scheduling expressions whose timer IDs are ignored, not failed Promise resolution. `useCommitAndPushAction.ts:52` (`handleCommitAndPushAll`) and `useDevBridge.ts:33` (`sleep`). Braced callbacks could remove the style findings in a future focused change; no behavior defect found. |
| `no-template-curly-in-string`       |        6 | Reject for this repo-wide pass: intentional shell interpolation text at `pivanToolBoundaryGuard.ts:572` (two), `:587`, and `kanbanDispatcherPrompt.ts:35`, `:51`, `:106`. These are literal command/prompt placeholders, not missed JS interpolation.                                                                     |
| `sonarjs/no-identical-functions`    |        1 | Defer: `CockpitGeneralWidgets.tsx:36` (`LongestToolCallBody`) repeats `LargestToolResultBody` at line 21. True duplicated JSX, no broken ownership or runtime defect established. A focused shared-body extraction could reduce duplication, but is not necessary to repair architecture enforcement.                     |
| `sonarjs/no-nested-switch`          |        0 | Defer: blanket syntax restriction without a demonstrated defect or maintainability benefit in current source.                                                                                                                                                                                                             |

Zero findings does not establish universal absence of noise. The two enabled
rules have focused controls, no baseline suppressions and no remediation cost.
No runtime source changes or app-window screenshot are needed: final smoke uses
real forbidden/allowed ESLint snippets plus clean source lint. Revert the
config/tooling/test change to roll back enforcement; no migration is involved.
