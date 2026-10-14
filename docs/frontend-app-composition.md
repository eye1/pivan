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

## Native Edit menu routing (T1337)

The existing app lifecycle installs `hooks/nativeEditMenu.ts`. Working predefined
Cut/Copy/Paste remain native, including the composer’s normal paste/attachment
path. Only Select All is routed through `services/nativeEditMenu.ts`:
`native-edit-menu-action` accepts `selectAll`, and `native-edit-menu-state`
contains two booleans: `selectAll` and `browserHistoryShortcuts`. `src-tauri/src/native_edit_menu.rs`
validates that shape and emits only to the focused main webview.

Native Undo/Redo rows are deliberately hidden. Their original predefined responder
actions and key equivalents remain registered: public AppKit `hidden` and
`allowsKeyEquivalentWhenHidden` preserve shortcuts without exposing those rows.
Hidden native key equivalents are enabled only for a writable DOM text field;
Monaco/read-only/no-target admission is false so model-owned keys are not
intercepted. No shortcut masks/actions are changed. `native_edit_menu.m`
configures only this app's two Edit items at main-thread setup (disabled by
default), fails startup if they cannot be configured, and updates only their
enabled flags on the main thread. WebKit form history is shared:
invoking document Undo in a fresh empty textarea can change the previous input,
and `canUndo` cannot prove which field the next history entry affects. A safe
per-field native history redesign or parallel stack is outside this repair.
Existing browser and Monaco keyboard history owners are unchanged; native
shortcut smoke must prove Cmd+Z/Cmd+Shift+Z as well as Cmd+A/C/X/V remain usable.
System-provided macOS extras are unchanged. No new invoke command, clipboard
payload, persisted preference, undo stack or synthetic keyboard event is added.

Each Select All click resolves live focus again. `TabEditorPane` registers a
disposable selection callback for its actual mounted model; release, preview-only
mode and focus movement reject stale editors. Fields select their own text;
read-only selection stays within its Markdown preview or dialog, not unrelated
navigation. Static inventories, focused tests and macOS native actions provide
distinct evidence. Complete history checks before DOM self-capture: its cloned
document/iframe can perturb WebKit history, so capture is not a neutral history
observation.

## Editor composition responsibilities (T1018)

`surfaces/EditorArea.tsx` still composes the shell, active keyed tab, shortcuts,
launch dialogs and status/preferences surfaces. It no longer implements diff rows
or board commands/toolbar markup:

- `features/git/ui/GitDiffViewer.tsx` owns selected-file text/image/loading/notice
  presentation. Its explicit values include `GitPreview`; it needs no Redux store,
  Kanban or session context. The shell retains Git selection and cleanup lifetime.
- `features/editor/ui/AgentDiffViewer.tsx` owns the agent-tab edit strip and preview.
  It receives the existing typed tab plus select/shift callbacks. Pagination and
  contiguous-total policy come directly from `shared/editWindow`, not Cockpit.
  EditorArea still dispatches tab selection/window updates to their sole owner.
- `app/EditorKanban.tsx` owns the board's cross-feature Redux reads and explicit
  task/artifact/Start/Resume commands, and exports the filter/velocity toolbar.
  Only hide-board, filter publication and remote-repair intent cross its shell
  boundary. Start/Resume still unwrap and propagate rejections; feature workflows
  and the confirmation dialog retain all admission and launch policy.
- `app/hooks/useEditorKanban.ts` owns the landing anchor, filter-toolbar publication
  and velocity visibility at the unconditional EditorArea lifetime. The anchor
  still includes activation request identity: repeated explicit navigation leaves
  the board, external facts do not. Actual filter values, including task age, stay
  inside the existing board. Velocity is still rendered directly at its original
  shell position, with no pass-through overlay component or additional provider.

The session provider, its dock/fallback portal switching, draft state, component
keys, DOM wrappers/classes and keyboard/native subscriptions are unchanged.
Board-only Redux reads subscribe with the board adapter; no native subscription
moves. The existing portal changes host across surface navigation, so textarea DOM
identity is not promised; draft continuity is. No new store, persistence or feature
dependency edge was added. The inventory admits only the two new feature views;
Kanban composition remains app-owned rather than a new feature-to-app entrypoint.

### Connected evidence and change-impact probes

At `419f94c9`, the protected baseline passed 10 suites / 278 tests. The extended
`appComposition.test.tsx` passes against both original and extracted EditorArea:
real App/store/provider/portal, toolbar/filter/velocity, confirmation/cancel,
removed-task/empty-board state, artifact navigation, edit window/total selection,
Git preview/refresh identity, draft/selection continuity and teardown. Only native
invoke/listen/window/dialog boundaries are replaced. Git reads use production
adapters; no extracted collaborator is mocked. These simulated session facts are
not native launch or durable filesystem proof. `editorDiffPresentation.test.tsx`
adds real-renderer empty/loading/image/fallback/stale/Pi-tool hunk cases with no
store or session setup. Existing focused tests remain supplemental and unchanged.

- **Diff presentation:** before, read/edit the mixed 827-line shell, with Kanban,
  launch and monitoring dependencies, plus shared rendering. After, presentation
  changes require the corresponding Git/editor view and its focused contract test;
  shared renderer/pagination remain relevant only when that behavior changes.
  There are no unrelated feature edges in either view. Cost: two explicit feature
  view imports and one preview prop; shell input/selection changes still need shell
  inspection. This is separation of change context, not merely reduced line count.
- **Toolbar/artifact navigation:** before, inspect shell diff rendering and all
  shell selectors to trace a board action. After, `app/EditorKanban.tsx` names the
  real board/editor/workspace APIs; the hook is needed only for visibility/lifetime
  changes. Toolbar markup or artifact-command changes require no diff internals.
  Cost: one board adapter boundary, three callback props and the small state hook;
  full connected confidence still needs real App/native fixtures. Cross-surface
  shortcut/provider changes deliberately remain shell work. No universal controller
  or pass-through hook was introduced.

## Public contract follow-up (T1019)

EditorKanban now imports the three Start-intent types directly from
`features/kanban/domain/startIntent.ts`, not the mixed scheduler facade. The scheduler
is private after removing a duplicate prompt compatibility import/re-export. No
provider, callback signature, Redux owner or UI markup changed. Unused launch and
Cockpit implementation permissions are revoked while actual public context/provider,
selector, command and view consumers remain valid. See [public contracts](frontend-public-contracts.md)
for the complete retained-consumer rationale, exact removed edges, repeated probes,
abstraction costs and qualitative reassessment.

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
