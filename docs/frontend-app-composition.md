# Frontend app composition (T1003)

The feature migration is complete. `tooling/frontend-ownership.json` assigns every
browser source, CSS asset and ambient type exactly once. Ownership is independent
of directory spelling: retained `services/`, `store/`, `hooks/` and `lib/` modules
are checked too. There is no temporary per-caller import ledger. Tests and the
Node/Pi runtime remain separate; this work changes no native implementation.

## Composition and lifetime

- `main.tsx` hydrates the tool guard before mounting the existing React/Redux tree.
  `store/store.ts` creates the single production store with unchanged reducer keys
  and middleware gates. `store/hooks.ts` provides typed Redux adapters, not another
  store. Store types may be imported with **type-only** syntax by outer adapters;
  feature domain/application cannot import them. Value imports of the singleton
  store are restricted to app composition.
- `App.tsx`, Sidebar and EditorArea wire named feature APIs. Native window dragging
  goes through `services/window.ts`; primary-button admission remains in App.
  `useAppListeners`, `useAppLifecycle` and `useShellLayout` retain their mount,
  keyboard, resize and disposal responsibilities. No wrapper lifecycle or extra
  provider was introduced.
- `surfaces/PiSessionPanel.tsx` is the session-launch provider API. Its portal,
  context and draft ownership remain stable across Cockpit/Kanban navigation.
- Cross-feature IO stays in the existing app-owned command/event adapters:
  `app/commands/fileEntryThunks.ts`, `store/thunks/harnessThunks.ts`,
  `store/thunks/piResumeSessionThunks.ts`, and `hooks/usePiRpcEvents.ts`.
  `appEntrypoints` explicitly names these callable outer APIs. Feature UI/state
  adapters may call them; they are not inward domain/application dependencies or
  permission to import App, lifecycle internals, or the store value. They compose
  feature contracts rather than relocating feature policy into the shell.

The feature public-dependency graph is acyclic. The actual whole-browser runtime
module graph, including lazy imports, providers, app entrypoints and store wiring,
is checked for cycles by `frontendCompositionGraph.test.ts`. Redux's erased inferred
RootState/AppDispatch references are a separate type contract, not runtime edges;
this is not a claim that the entire TypeScript type graph is a DAG. Inward direction
is enforced for type imports and re-exports as well as value imports. Shared and
platform modules cannot depend on feature policy or app implementation (only outer
Redux adapters may reference the erased state contract).

## Shared and platform ownership

Native invoke/listen wrappers stay under `services/`, now uniformly platform-owned.
Browser storage, profiling, capture and DOM diagnostic sampling are platform
mechanics, not pure policy. Shared UI/hooks may use React/browser mechanics; only
explicit `pureShared` modules are admitted to inward layers and checked as pure.

`shared/diagnostics/` owns the genuinely shared preference codecs, action-payload
redaction, memory display/trend and export projections. Consumers include preference
UI/workflows, Redux instrumentation and the dev bridge. They have explicit inputs,
no Redux/native/browser dependencies, and unchanged error/bounds/default semantics.
Settings/About-specific workflows, sparkline/pressure policy and UI remain in the
preferences feature. Shared model/thinking labels no longer reach through launch
adapters to discover their contract.

Root `types.ts` now defines workspace/task/browser-tree records only. Consumers use
`shared/editorTabs`, `shared/cockpitFacts`, `shared/git`, `shared/monitoring`,
`shared/onboarding`, `shared/taskArtifacts` and `types/piRpcDiff` directly. The old
mixed parser barrel is removed; consumers use shared document parsers, path/status
helpers or the Workspace public tree model. Runtime/test imports and mocks were
resolved before removal. CSS classes, asset paths, reducer keys, persistence formats,
native commands and public behavior are unchanged.

## Evidence and limits

Baseline at `a54a0c7`: all 3,868 frontend tests passed, including a new real-App
settings/cancel/stale-result/teardown anchor. Existing feature anchors remain, with
no expected outcome changed to fit the refactor. Mock routes follow moved modules;
the unused panel-resize parser mock was removed because production already uses the
real format helper.

`appComposition.test.tsx` uses production App, features, reducers, selectors,
providers and portals. Only native invoke/listen/window/dialog capabilities are
replaced. The connected story opens a document, registers a simulated connected
session, selects it through the UI, retains an unsent draft across Cockpit/Kanban,
changes a preference, cancels reset, rejects an old workspace response, and disposes
subscriptions. Simulated session facts are not a native launch; simulated storage
is not disk/restart evidence. Existing feature workflow and native-adapter contract
suites complement this story. Disposable dev-app smoke separately checks real native
connections and representative surfaces without provider/task launch or reset.

Boundary fixtures reject shared/platform-to-feature imports, private feature imports,
store value imports, inward framework leaks, computed loading, unclassified targets
and the retired parser path. Complete inventory equality rejects an unclassified new
browser file even when it has no imports. Resolution now reads the real
`tsconfig.json` and fails on a missing config instead of silently using defaults.
These are static import checks, not arbitrary effect/dataflow or native-integrity proof.

## Change-impact probes

- **App-wide subscription:** before, readers had to inspect App plus legacy hooks,
  service assignments and 145 per-source migration records to determine admission.
  Now App identifies the lifecycle owner, native services have one platform rule,
  and the actual graph/connected test establish wiring and teardown. No new wrapper
  or unrelated feature edit is needed for a composition-only subscription.
- **Pilot eligibility rejection:** still start at `features/kanban/domain/index.ts`
  and its TaskSummary adapter. No app or unrelated feature reads/edits are required;
  original connected eligibility/cancel expectations and direct input cases remain.
- **Diagnostic export field:** start at `shared/diagnostics/memoryDiagnosticExport.ts`;
  explicit inputs identify whether an About or dev-bridge sampler must change.
  Moving this genuinely shared projection eliminates reverse feature ownership,
  not the useful capability seam introduced by T1002. Direct projection tests need
  values only; the connected UI test remains. Sampling order and native authority
  are not falsely unified.

No runtime performance or line-count improvement is claimed. Rollback is a source
revert/compatible forward fix; there is no data migration or release operation.
