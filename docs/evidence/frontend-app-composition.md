# Evidence — Frontend app composition (T1003)

← [Frontend app composition (T1003)](../frontend-app-composition.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Editor composition responsibilities (T1018) — Connected evidence and change-impact probes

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

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/frontend-app-composition.md — Frontend app composition (T1003) (baseline L3)

``````````text
The feature migration is complete. `tooling/frontend-ownership.json` declares feature
owners and explicit assignments outside `src/features/`. Within a declared feature,
the folder determines ownership without per-file entries; unknown feature folders
are rejected. Complete browser enumeration checks every source, CSS asset and ambient
type exactly once, including retained `services/`, `store/`, `hooks/` and `lib/`
modules and feature-owned adapters outside the feature tree. Explicit entries cannot
be duplicate/conflicting, stale or redundant with derived ownership. Named public,
app, state-type and purity permissions remain separate and require existing files. There is no temporary per-caller import ledger. Tests and the
Node/Pi runtime remain separate; this work changes no native implementation.
``````````

### 2. docs/frontend-app-composition.md — Composition and lifetime (baseline L15)

``````````text
- `main.tsx` hydrates the tool guard before mounting the existing React/Redux tree.
  `store/store.ts` creates the single production store with unchanged reducer keys
  and middleware gates. `store/hooks.ts` provides typed Redux adapters, not another
  store. Store types may be imported with **type-only** syntax by outer adapters;
  feature domain/application cannot import them. Value imports of the singleton
  store are restricted to app composition.
- `App.tsx`, Sidebar and EditorArea wire named feature APIs. Native window dragging
  goes through `services/window.ts`; primary-button admission remains in App.
  `useAppListeners`, `useAppLifecycle` and `useShellLayout` retain their mount,
  keyboard, resize and disposal responsibilities. The preferences-owned startup
  workspace drift observer is composed at App lifetime, independently of About.
  No wrapper lifecycle or extra provider was introduced.
- `surfaces/PiSessionPanel.tsx` is the session-launch provider API. Its portal,
  context and draft ownership remain stable across Cockpit/Kanban navigation.
- Cross-feature IO stays in the existing app-owned command/event adapters:
  `app/commands/fileEntryThunks.ts`, `store/thunks/harnessThunks.ts`,
  `store/thunks/piResumeSessionThunks.ts`, and `hooks/usePiRpcEvents.ts`.
  `appEntrypoints` explicitly names these callable outer APIs. Feature UI/state
  adapters may call them; they are not inward domain/application dependencies or
  permission to import App, lifecycle internals, or the store value. They compose
  feature contracts rather than relocating feature policy into the shell.
``````````

### 3. docs/frontend-app-composition.md — Editor composition responsibilities (T1018) (baseline L92)

``````````text
The session provider, its dock/fallback portal switching, draft state, component
keys, DOM wrappers/classes and keyboard/native subscriptions are unchanged.
Board-only Redux reads subscribe with the board adapter; no native subscription
moves. The existing portal changes host across surface navigation, so textarea DOM
identity is not promised; draft continuity is. No new store, persistence or feature
dependency edge was added. The inventory admits only the two new feature views;
Kanban composition remains app-owned rather than a new feature-to-app entrypoint.
``````````

### 4. docs/frontend-app-composition.md — Public contract follow-up (T1019) (baseline L106)

``````````text
EditorKanban now imports the three Start-intent types directly from
`features/kanban/domain/startIntent.ts`, not the mixed scheduler facade. The scheduler
is private after removing a duplicate prompt compatibility import/re-export. No
provider, callback signature, Redux owner or UI markup changed. Unused launch and
Cockpit implementation permissions are revoked while actual public context/provider,
selector, command and view consumers remain valid. See [public contracts](frontend-public-contracts.md)
for the complete retained-consumer rationale, exact removed edges, repeated probes,
abstraction costs and qualitative reassessment.
``````````

### 5. docs/frontend-app-composition.md — Shared and platform ownership (baseline L117)

``````````text
Native invoke/listen wrappers stay under `services/`, now uniformly platform-owned.
Browser storage, profiling, capture and DOM diagnostic sampling are platform
mechanics, not pure policy. Shared UI/hooks may use React/browser mechanics; only
explicit `pureShared` modules are admitted to inward layers and checked as pure.
``````````

### 6. docs/frontend-app-composition.md — Shared and platform ownership (baseline L130)

``````````text
Root `types.ts` now defines workspace/task/browser-tree records only. Consumers use
`shared/editorTabs`, `shared/cockpitFacts`, `shared/git`, `shared/monitoring`,
`shared/onboarding`, `shared/taskArtifacts` and `types/piRpcDiff` directly. The old
mixed parser barrel is removed; consumers use shared document parsers, path/status
helpers or the Workspace public tree model. Runtime/test imports and mocks were
resolved before removal. CSS classes, asset paths, reducer keys, persistence formats,
native commands and public behavior are unchanged.
``````````
