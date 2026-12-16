# Frontend lint enforcement

`npm run lint` checks `src/` with the real flat config in `eslint.config.mjs`.
The [lint enforcement](../src/__tests__/frontendLintEnforcement.repo.test.ts) and
[architecture](../src/__tests__/eslintArchitectureRules.repo.test.ts) suites exercise
rejected and valid controls and file routing through ESLint; they run in the normal
Vitest CI shards. A green source baseline alone does not prove rejection.

Production files follow the [production file-size rule](development-testing.md#production-file-sizes).
The separate ESLint `max-lines` limit for `src/__tests__/` still applies.

## A12 frontend test enforcement

In `src/__tests__/`, `no-restricted-syntax` rejects `skip`, `skipIf`, `runIf`, `todo`,
`only` and `fails` as test or suite modifiers or keys in a literal options argument.
Fix the test or delete it and record why in the task trace. Inline ESLint directives
cannot waive the rule. Only `src/__tests__/bundledPiToolPromptWording.repo.test.ts` may use
`.skipIf` to run only when the Pi bundle is present; its other restrictions still apply.

`@typescript-eslint/ban-ts-comment` rejects `@ts-nocheck` and `@ts-ignore`; fix the
underlying types. Use a described `@ts-expect-error` only to assert an intentional type
error. `frontendTestDiscovery.test.ts` checks that `tsconfig.json` includes test sources
and keeps type checking enabled.

The syntax check recognizes `it`, `test`, `describe` and `suite`, including static
qualified names and their `concurrent`, `sequential` and `shuffle` chains. It does not
resolve aliases or computed names, follow option variables or spreads, or inspect Vitest
configuration.

<a id="resolved-feature-ownership-t0977"></a>

## Resolved feature ownership

`frontend-boundaries/imports` in the real flat config checks browser production imports
against `frontend-tooling/frontend-ownership.json`, including type-only imports, re-exports,
import types, literal dynamic imports and relative/index resolution via TypeScript.
Named re-exports written as `export type { RootState }` or
`export { type RootState }` (including aliases and multiple all-type specifiers)
share the erased store-type allowance for outer adapters. Mixed/value and empty
re-export lists do not gain that allowance; inward domain/application and
cross-feature private-access restrictions still apply to both type syntaxes.
The pure Kanban domain and application routes reject outward/root DTO/package imports;
only explicitly pure shared contracts are allowed. `model/` is a checked layer in
every feature: its runtime imports may target only its own `domain/` or `model/`,
approved pure shared contracts and shared-owned `src/lib/` or `src/parsers/` files,
with no runtime package imports. Type-only model imports follow the ordinary outer
rules, and domain/application still may not import `model/`. Migrated code rejects computed
module loading. Cross-feature private paths are forbidden, public dependencies must
be declared acyclic, and exact legacy cross-owner edges have named removal tickets.
Ownership under `src/features/<name>/` derives from a declared feature owner in that
JSON, including modules, styles, assets and ambient types. `app`, `platform` and
`shared` are outer owners, not valid feature-folder declarations. New files inside a
declared feature need no per-file entry; unknown folders (even import-free files) and
unregistered files outside features fail. Outside-tree assignments stay explicit,
including feature-owned adapters. Duplicate/conflicting/stale explicit assignments
and redundant feature listings fail rather than creating a second authority.

`frontendFeatureBoundaries.repo.test.ts` enumerates the browser production tree
except tests/Pi runtime, then reuses the same resolver as ESLint and the runtime graph
suite. It exercises positive/negative real-config probes, complete ownership, CSS
edges, public dependency cycles and stale exceptions. Import targets and named
permissions must exist: folder ownership is not permission to import a missing or
private module. Public/purity/app/type permissions remain independently explicit;
public modules need foreign production consumers and dependencies must match exactly.

Feature `ui/hooks/events`, `state`, and `domain/application` roots also retain existing
transport, effect, event-only, view-handle and React/JSX checks. Pure roots additionally
reject common ambient browser/time/process globals. `model/` roots reject the same
globals except `Date`, since projections may read the clock. Existing legacy routes and limits
are unchanged. This is bounded static enforcement, not whole-program effect analysis;
see [feature boundaries](frontend-feature-boundaries.md) for APIs, inventory rationale,
exact migration debt and connected behavioral evidence. The exact development-only
`frontend-tooling/frontend-boundaries.mjs` is excluded from production knip, not source code.

Per-feature enforcement:

**Session:** real-config session domain/application type/barrel rejection probes and
valid pure DTO/domain controls. Every session event adapter and application owner is
covered by the event-only rule. Approved pure-shared leaves inherit ambient-effect
and React/JSX restrictions directly from the checked inventory; no blanket exemption
was added. The old response complexity hotspot was removed after separating state
projection. See [session workflows](session-event-workflows.md) for exact ownership.

**Interaction:** inward type/barrel and private-import rejection with valid
shared/domain controls. Relocated UI/hooks/state keep A13–A15/transport/view-handle
checks; image attachment preparation retains its old non-React helper restriction.
The activity feed and its entry renderers use the default cyclomatic and cognitive
complexity limits. Shared pure activity/model contracts inherit ambient-effect and
React/JSX checks.

**Kanban:** real-config application outward/type-import rejection, event-only
ready/start/successor reconciliation controls and relocated UI raw-transport probes.
Feature model helpers retain their previous non-React/JSX restrictions without claiming
ambient-effect purity. Shared schema contracts are pure leaves; native admission wrappers
remain platform services. See [Kanban workflows](kanban-workflows.md).

**Workspace:** domain/application type/barrel rejection and valid narrow
route/capability controls. Workspace UI/state/models retain previous transport,
A13–A15, view-handle and non-React restrictions. The exact relocated
`app/events/fileWatcher.ts` retains whole-file fact-only enforcement. Shared epic
colours and task identity inherit pure-shared effect restrictions; no thresholds
or directory exclusions were weakened. See [Workspace browsing](workspace-browsing.md).

**Editor:** domain/application/private-IO rejection with valid command/model
controls. Moved shared UI keeps component-export and raw-transport guards; shared
rendering keeps non-React/JSX restrictions. Shared tab DTOs, document parsers and
path/edit-window models inherit inward/ambient-effect checks. The editor public graph
has no reverse dependency on its feature consumers. See [Editor documents](editor-documents.md).

**Monitoring:** domain/application type/re-export/private-import rejection
and valid shared-wire/pure-projection controls. Moved UI/hooks/state retain existing
transport, A13–A15 and component-export checks; monitoring domain gains inward and
ambient-effect checks rather than merely retaining the former non-React rule.
Native services remain platform adapters. Exact named shell/platform/shared edges
are inventoried, not blanket exclusions. See [Monitoring workflows](monitoring-workflows.md).

**Preferences:** domain/application outward/type/re-export/browser rejection
and valid shared-diagnostic controls, plus private workflow and relocated UI transport
probes. Pure memory/payload helpers gain inward enforcement; Settings/About/indicators
retain existing UI rules. Browser sampling/instrumentation remains explicitly outer,
not falsely classified pure. See [Preferences and diagnostics](preferences-diagnostics.md).

**Public entrypoints:** no unused public-entrypoint or owner-dependency permissions. The inventory
suite requires a foreign production consumer for every admitted public module and
exact equality between declared and resolved feature dependencies. Real-config probes
reject each retired module through type/value imports, type/value re-exports, import
types, lazy imports and normalized extension/index paths; positive direct view/provider
and Start-intent controls remain. Tests may still access feature internals without
making them public. See [public contracts](frontend-public-contracts.md) for rationale.

## Effect-state decisions

`react-hooks/set-state-in-effect` is an error: new synchronous effect-state updates
fail lint unless locally justified. Prefer a small behavior-preserving correction
when timing, cancellation, focus and saved intent remain equivalent. Intentional
request-lifetime synchronization, external-clock refresh or identity invalidation
may instead use a narrow `eslint-disable-next-line react-hooks/set-state-in-effect -- <specific reason>`
at the reported diagnostic. Explain the particular lifetime/order requirement, not
just “intentional effect”. Do not use file/directory exemptions, blanket
baselines, or move work to layout effects/timers merely to hide
a diagnostic. The real-config suite checks an unsuppressed error, a legitimate
gesture control and a reasoned local exception.

## Custom architecture checks

| Rule ID                                               | Routing                                                                                                                                                                  | Supported enforcement                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-user-action-in-effect/no-user-dispatch-in-effect` | TS/TSX except `src/__tests__/` and store TS                                                                                                                              | User-intent dispatch in React effects violates A14/A15.                                                                                                                                   |
| `no-harness-ui-dispatch/no-harness-ui-dispatch`       | `store/thunks/harnessThunks.ts`, `app/events/**/*.{ts,tsx}`, `hooks/usePiRpcEvents.ts`, `features/session-events/application/**/*.ts`, `features/*/events/**/*.{ts,tsx}` | External events write domain facts, not user-intent actions/thunks.                                                                                                                       |
| `no-app-tsx-prop-relay/no-app-tsx-prop-relay`         | `src/App.tsx` only                                                                                                                                                       | No React useEffect; use the app lifecycle hook. Inline handler objects are not rejected by this rule.                                                                                     |
| `no-component-export/no-component-export`             | Component/surface TSX                                                                                                                                                    | No lowercase runtime named helper/value exports; use feature domain/application/model by responsibility or genuinely shared contracts. Components and explicit type exports remain valid. |

The effect/App checks resolve **lexical imports from React**: named `useEffect`,
named aliases, default/namespace imports, and static `.useEffect`/`['useEffect']`.
Shadowed names and unrelated imports are not React hooks. Unbound globals,
CommonJS imports, reassigned/local hook aliases and other hooks such as
`useLayoutEffect` are not analyzed.

Effect execution includes inline block/expression callbacks and nested control
flow, direct IIFEs, and inline cleanup functions directly returned by the effect.
A callback referenced by a local immutable `const` function or unreassigned
function declaration is also resolved. Direct callback arguments wrapped in one
or nested TypeScript `as` assertions resolve identically, without following
callback aliases or adding other assertion families. Merely creating/registering a nested
handler does not execute it: gesture handlers and deferred callbacks stay valid.
Returning a handler from an IIFE factory is not mistaken for React cleanup.
Mutable/reassigned callbacks, callback aliases, imported callbacks, referenced
cleanup functions, `.call`/`.apply`, and indirect helper calls are deliberately
outside this bounded analysis. It is not an interprocedural execution proof.

Both dispatch rules recognize `dispatch(...)` or a static member
`.dispatch(...)`/`['dispatch'](...)`, whose first argument calls either a
`user[A-Z]...` action/thunk or a name in the shared explicit `userIntentNames` set
in [`frontend-tooling/eslint/architecture.mjs`](../frontend-tooling/eslint/architecture.mjs).
The [A14.2 inventory](state-architecture.md#a142--event-contract-what-external-events-may-and-may-not-do)
covers raw slice spellings, navigation, document viewing, reveals, inspection and
known direct gesture commands. Named imported aliases and static member action
names are recognized identically at both boundaries. Local dispatch/action aliases,
dynamic property names and preconstructed action objects are not tracked. Member
recognition is syntactic, not Redux type inference; it reserves these names at the
enforced boundaries, without following arbitrary thunk bodies or helper calls.
Domain facts, loads and content refreshes remain valid; durable preference setters,
IO commands and external-OS file opening are not classified just for affecting
something visible. Explicit `export type`/`export { type ... }` is
supported; implicit type re-exports, export-star, default-helper exports and
destructuring exports are not whole-module type/dataflow analyzed.

The focused module `frontend-tooling/eslint/architecture.mjs` owns shared lexical binding
and dispatch analysis; the flat config still owns plugin IDs and routing. No
runtime code imports tooling, and no dependency upgrade or app behavior change
is required. `.knip.json` excludes this exact development-only module from
`knip --production`, like the existing development scripts: ESLint config is a
development entrypoint, not a production import root. The real-config Vitest
suite executes the module and would fail if its registration/import broke;
production source dead-code checks remain unchanged.

<a id="pure-logic-and-transport-boundaries-t875"></a>

## Pure logic and transport boundaries

`no-restricted-imports` rejects `react` and `react/*` (including automatic JSX
runtime subpaths and type-only imports) in `src/{lib,parsers}/**/*.{ts,tsx}` and
the flat config's routed feature domain/application/model layers, pure adapters
and shared rendering/contracts. `no-restricted-syntax` rejects JSX elements and
fragments in those same routes, including JSX without explicit React imports.
Non-React pure logic remains valid;
this is not an import-graph or general side-effect purity proof. Existing
imperative React/view-library handle import restrictions in store TS cover React
refs, react-arborist and Monaco. Their overlapping routes remain enforced; this is
not a general ban on every package that could expose a view handle.

`no-raw-tauri-invoke/no-raw-tauri-invoke` applies to
`src/{components,surfaces,hooks}/**/*.{ts,tsx}`. It resolves lexical imports from
`@tauri-apps/api/core`: named `invoke`, named import aliases, and namespace
`.invoke` / `['invoke']` calls. Generic, awaited, void and nested calls are covered.
Each call produces one transport diagnostic. Shadowed parameters/locals,
unrelated imports, unbound/local functions named `invoke`, and arbitrary
`client.invoke` are not mistaken for Tauri transport. Services and store transport
remain permitted; central `src/__tests__` fixtures retain their existing routing.

Local aliases (including immutable alias chains and destructuring), reassignment,
dynamic member names, CommonJS/dynamic imports, global Tauri bridges and cross-file
re-exports/call graphs are deliberately not tracked. This bounded lexical rule
replaces the old name-only component selector; there is no name-only fallback.
Use typed services rather than exploiting analysis limits.

<a id="external-event-ownership-t875"></a>

## External-event ownership

The harness thunk route, `app/events/**/*.{ts,tsx}`, Pi RPC subscription → event
router → response handler chain and feature event directories listed above are
whole-file event-only owners. The app event directory contains the file watcher
and remote-CI notification session subscriber; both write facts/refreshes, not
navigation. Deferred notification callbacks are covered even when they are outside
effect execution. Domain facts such as session connection/registration and task
memory remain allowed; explicit UI intent uses the shared spelling inventory above.
Ordinary user-gesture hooks/thunks, async user continuations and mixed dev-bridge
controls are not blanket-classified as external events. Other event owners require
evidence-based routing; this is not a whole-app event call graph.

`src/app/frontendRecovery.ts` is deliberately not an A14.2 event-only owner. It is
app-lifetime bootstrap composition that applies validated prior navigation through
existing state owners, under the narrow [T1393 same-native reset exception](state-architecture.md#same-native-frontend-reset)
and [recovery ownership contract](frontend-reset-recovery.md#owners-and-lifetimes).
This exemption neither allows ordinary Pi/watcher/notification navigation nor
disables its other applicable lint rules, including the React effect rule.
Recovery-specific application actions are not ordinary gesture names.

Actual-config tests check every owner and valid control, as well as overlapping
Pi RPC effect/transport/event restrictions and store import restrictions. Config
arrays must not overwrite another applicable restriction. A regression reads the
actual exported flat config and checks that literal file routes exist, including
nested pattern arrays. It skips negations and glob/brace/character-class patterns;
it does not prove that globs match every current owner.

`useDevBridge.captureSelfScreenshot` delegates transport
to `writeSelfScreenshot` in the existing `services/devBridgeEvents.ts` owner.
DOM capture stays in the hook; command, payload, result, rejection and loading
behavior are preserved. Contract tests and live `capture-self` smoke cover this
path. Source lint needs no exceptions or broad refactor deferrals for these
boundaries. There is no production dead-code exclusion.

<a id="t873-incremental-candidate-measurement"></a>

## Production lint and warning policy

`npm run lint` fails on any error or warning, including `react-hooks/exhaustive-deps`
and warnings inherited from presets. Unused ESLint disable directives are errors.
Every production `eslint-disable`, `eslint-disable-line` and
`eslint-disable-next-line` needs a non-empty ` -- <reason>` description. Use the
narrowest applicable directive; test files don't allow inline configuration.

TypeScript project service checks production `src/` TypeScript and TSX (including
Pi extensions, excluding `src/__tests__/`). `no-floating-promises` and
`no-misused-promises` require awaiting ordered work, handling rejection, or explicitly
detaching work that already handles its errors. Synchronous event callbacks must
not return promises. `switch-exhaustiveness-check` requires union cases to be
handled explicitly or by an intentional default.

Production functions have cyclomatic complexity at most 55 and cognitive
complexity at most 60. The production SonarJS rules also reject inverted boolean
checks and element overwrites. Adopt or tighten rules at zero findings without
baseline suppressions or raised thresholds.
