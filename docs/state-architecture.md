# Pivan — State Architecture

**Date:** 2026-06-22
Current state, event and persistence contracts.

This is the canonical agent-facing guide for Pivan Redux/state work. Read Quick rules and A10–A15 before changing state, then only the touched boundary and applicable selector/action/persistence/backpressure/testing sections selected by the [quickstart](pivan-overview.md#behavior-routes-and-code-evidence). Cross-cutting or uncertain state ownership expands to all relevant sections, then the complete guide if needed. The feature boundary sections here canonically own state constraints; specialist links own feature contracts. Open current source and matching tests for field-level truth, not a prose inventory. Code/doc disagreement requires investigation.

---

## Quick rules for state-touching agents

1. **One value, one home.** A value is Redux, component-local, or an imperative ref — never shadowed in two places.
2. **Classify new state before coding.** Cross-component, async lifecycle, persisted preference, or app-domain data usually belongs in Redux. Single-surface UI mechanics stay local.
3. **Source truth lives in code.** For exact fields and reducers, inspect `src/store/store.ts`, `src/store/slices/*Slice.ts`, and the matching selectors/thunks/listeners.
4. **One logical event → one action.** Do not fix invariants by dispatching action chains from many sites; derive cross-cutting state in selectors.
5. **External events write facts only.** Pi RPC, file watcher, native git, and backend events never express UI intent such as opening/closing/activating views.
6. **User gestures own UI intent.** Selecting tasks, switching tabs, choosing the live session, and showing/hiding cockpit are user actions.
7. **Controlled views sync one-way from Redux.** Libraries with internal state (react-arborist, Monaco) are projections of Redux, not alternate sources of truth.
8. **Every kept field must have a reader.** Add or keep a slice field only with at least one selector/component reader.
9. **Keep reducers/selectors cheap.** Anything likely to exceed a frame or trigger bursty filesystem/backend work needs throttling, debouncing, cancellation, or backend async work.
10. **Tests stay typed and real.** Do not exclude tests from TypeScript or skip failures to land a state refactor.

## Read-on-demand source map

| Need                                         | Open                                                                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registered slices / root state shape         | `src/store/store.ts`                                                                                                                                                         |
| Exact fields, reducers, action names         | `src/store/slices/*Slice.ts`                                                                                                                                                 |
| Read models and derived state                | `src/store/selectors/*Selectors.ts`, plus local selectors near the surface when no dedicated module exists                                                                   |
| IO and multi-step transactions               | `src/store/thunks/*Thunks.ts`                                                                                                                                                |
| File watcher routing/backpressure            | `src/app/events/fileWatcher.ts`, `src/features/workspace/domain/fileWatcherRoutes.ts`                                                                                        |
| Pi RPC event routing                         | `src/hooks/usePiRpcEvents.ts`, `src/features/session-events/application/`, `src/services/piRpcEvents.ts`                                                                     |
| Event-source catalog                         | [`integration-event-sources.md`](integration-event-sources.md)                                                                                                               |
| Performance diagnostics and watcher policies | [Backpressure](#side-effects-and-event-backpressure), [perf trace](#action-log-and-perf-trace), [UI-blocking profiler](dev-bridge/diagnostics.md#ui-blocking-profiler-smoke) |
| Codebase/surface ownership                   | [`agent-codebase-guide.md`](agent-codebase-guide.md)                                                                                                                         |

---

## Architecture rules A10-A15

See [frontend lint enforcement](frontend-lint-enforcement.md) for tested ESLint
coverage, exact file routing, supported syntax/bindings and deliberate analysis
limitations. Ownership policy is broader than mechanical detection.

### A10 — Single-cell rule

Every state value has exactly one home. If a value is in a slice, no component keeps a parallel `useState`; if it is local state, no slice shadows it. Drift is a bug.

### A11 — Redux-or-local boundary routing

This document owns the slice/local ownership boundary at a stable level. It intentionally routes field-level truth to source files because fields change frequently. When adding state:

- classify it as Redux, local `useState`, or `useRef`/imperative handle before implementation;
- update the slice/local ownership tables here only when the new state changes the boundary, adds a slice, or creates a new cross-surface category;
- otherwise update the source file, selector, tests, and any focused docs that own the feature.

### A12 — Tests are typed

No `tsconfig` exclusion of `src/__tests__`. No `it.skip` to dodge breakage. If a test breaks during a refactor, fix it or delete it with rationale.

### A13 — One action per logical event; derivation over orchestration

Thunks may dispatch multiple actions only for multi-fact IO transactions, such as `loadStarted → loadLoaded/loadFailed` or “write a diff record, mark the file edited, then refresh touched tabs.” Cross-cutting invariants belong in selectors, not repeated dispatch chains.

`extraReducers` are for intra-slice reactions only: a slice may react to a foreign action because its own state needs cleanup or UX adjustment. They must not orchestrate another slice.

**Pattern:** the live cockpit tab/marker is derived from user visibility and live session data. Event handlers write session facts; selectors decide what the UI can render.

<a id="a14--harness-updates-per-session-data-user-updates-ui-state-the-two-layers-never-cross-t057"></a>

### A14 — Harness updates per-session data; user updates UI state. The two layers never cross.

Pi RPC, file-watcher, native git, and backend events write only domain/session facts such as:

- `harnessSlice.sessionStatuses`, `sessionActivity`, Pi RPC session registration/context;
- `sessionsSlice` cockpit task path, diff selected path, checklist/trace/friction/plan content;
- `piRpcSlice` connection, running, activity, active question, and error facts;
- `diffRecordsSlice`, `workspaceSlice`, `tabsSlice` content refreshes, and `gitSlice` status/diff/native-sync facts;
- `ciMonitorSlice` local Check/legacy PR facts and `remoteCiMonitorSlice` versioned protected-branch health plus finite task checked-result facts; historical requests are read-only, not active alarms.

User gestures own UI intent:

- sidebar/task selection: `selectionSlice` user actions;
- active/open tabs and markdown mode: `tabsSlice` user actions;
- live session: `harnessSlice.liveCockpitSessionId` via `userLiveSessionChanged`;
- cockpit visibility, rail panel and the nonpersisted App Settings subsection route: `uiPrefsSlice` user actions. The toolbar and `/settings` share this route; only user gestures open/close it.
- AI Trace inspection: `uiPrefsSlice` owns one nonpersisted session/item pin (null means Latest). Session tool-badge and Assistant/Thinking control activation atomically opens AI Trace, enables only the target category, and pins its canonical ID. Message identity is assigned at frontend activity ingestion and preserved through finalization/compaction; replacing history invalidates old pins. The Session dock stays mounted while hidden across cockpit tab switches so navigation does not remount native/lazy disclosure state. The browser hook derives live content from that pin without shadow state or navigation effects; missing/foreign-session pins show unavailable rather than selecting another record. Browse/filter/Latest gestures update the same owner.

External events may keep data warm in the background. They must not open, hide, retarget, or activate a UI surface. When the user opens the cockpit, selectors derive current content from the live session and task artifacts.

#### A14.1 — Slice-field-must-have-reader subrule

Every slice field added or kept must have at least one selector or component reader. Delete orphan fields before close. This prevents reducer-only drift.

#### A14.2 — Event contract: what external events may and may not do

1. **External events may write domain/session facts only.** They may dispatch data writes for harness/session/workspace/tabs content/git/Pi RPC/CI facts.
2. **External events must not dispatch UI intent actions/thunks.** The two [lint boundaries](frontend-lint-enforcement.md#custom-architecture-checks) recognize `user[A-Z]...` names (including public aliases and `userOpenCockpit`, `userToggleCockpit`, `userOpenLogPreview`) plus the following exhaustive explicit spellings, owned by the shared `userIntentNames` set in [`tooling/eslint/architecture.mjs`](../tooling/eslint/architecture.mjs):
   - Raw members of actions with user-prefixed aliases: `tabActivated`, `tabClosed`, `editorOpened`, `cockpitShown`, `cockpitHidden`, `recentsPickerShown`, `recentsPickerHidden`, `liveSessionChanged`, `taskOpened`, `selectionCleared`.
   - Sidebar, settings, selection and detail navigation: `sidebarViewChanged`, `filesSubtabChanged`, `cockpitRailPanelSet`, `appSettingsOpened`, `appSettingsClosed`, `epicSelected`, `taskBrowsed`, `kanbanDetailOpened`, `kanbanDetailClosed`, `sidebarHiddenSet`.
   - Document viewing/rendering: `tabOpened`, `logPreviewOpened`, `gitDiffTabOpened`, `agentDiffTabOpened`, `tabMarkdownModeChanged`, `globalMarkdownModeChanged`.
   - Explicit browser reveals: `gitRepositoryRevealed`, `gitRepositoryRevealDismissed`, `fileBrowserRevealRequested`, `fileBrowserDirectoryRevealed`, `workspaceBrowserRevealed`.
   - Inspection choices: `cockpitAiToolInspected`, `cockpitAiMessageInspected`, `cockpitAiSelectionChanged`, `cockpitAiActivityCategoryEnabledSet`, `cockpitDiffCategoryToggled`, `smokeScreenshotSelected`.
   - Known direct gesture commands: `openFile`, `openBuiltInAsset`, `openTaskArtifactForTask`, `openTaskByPath`, `revealDirectoryInFileBrowser`, `revealFileInProjectBrowser`, `chooseSmokeScreenshot`. This names direct calls; it does not follow arbitrary thunk bodies.
3. **Derived UI changes happen through selectors.** If new facts should affect what appears, derive it from state; do not imperatively dispatch UI actions from the event handler.
4. **Only user gestures originate UI intent.** Clicks, keyboard shortcuts, and explicit surface controls are the source of UI intent. Nested gesture handlers registered by an effect are not effect execution. The narrow [T1393 same-native frontend reset exception](#same-native-frontend-reset) lets `src/app/frontendRecovery.ts` apply validated prior intent as [bootstrap composition](frontend-reset-recovery.md#owners-and-lifetimes); it is deliberately outside whole-file event-only routing, not a general event or effect exemption.

Facts/loads/content refreshes such as `sessionUpdated`, notification connection/registration,
`taskRemembered`, `tabContentLoaded`, `tabsRefreshedFromDisk` and watcher refresh thunks
remain valid. Recovery application actions (`recoveryIntentApplied`/`recoveryTabsApplied`)
are not ordinary gesture names. Durable preference setters, save/refresh IO and external-OS
file opening are not added merely because they affect something visible. Naming checks
are bounded syntactic enforcement, not whole-app semantic or interprocedural analysis.

Violating this contract creates mystery cascades: an external event changes a view the user did not request, a component effect reacts, and more dispatches follow. Keep the boundary strict.

<a id="a15--controlled-view-pattern-view-libraries-are-driven-one-way-from-redux-t080"></a>

### A15 — Controlled-view pattern: view libraries are driven one-way from Redux

View libraries with internal state are controlled projections of Redux.

1. Redux owns domain state such as `workspace.expandedPaths`, `workspace.projectSelectedPath`, or tab content metadata.
2. A single `useEffect` computes a diff from previous Redux state and calls view-library imperative methods (`open`, `close`, `setValue`, `select`) only to reconcile the projection.
3. View-library callbacks (`onToggle`, `onChange`, `onScroll`) never dispatch Redux actions. Omit them or make them no-ops unless they are truly local.
4. User gestures dispatch to Redux from component event handlers; Redux changes then flow one way back into the view library.

This avoids feedback loops where a programmatic `treeRef.open()` fires `onToggle`, dispatches to Redux, and fights the sync effect.

---

## Onboarding form and workflow boundary

[Onboarding workflows](onboarding-workflows.md) retains local form/review/readiness
values in the React controller. A per-mount application workflow owns only review
validity generations and disposal, never shadow form values. It returns native
selection/setup facts before success callbacks. App's root-keyed startup/Continue
anyway gate and workspace Redux integration remain unchanged; no persistence added.

## App composition boundary

[App composition](frontend-app-composition.md) records the single store/provider graph,
outer cross-feature command APIs and erased RootState/AppDispatch contract. Shared
Redux adapters retain existing state homes; inward feature layers cannot import them.
Runtime module cycles and private cross-feature imports are checked without legacy
exemptions. Shared preference/diagnostic projections do not depend on feature policy.

## Preference and diagnostic boundary

The automatic workspace sync preference is a native-persisted value with one
`uiPrefs.workspaceAutoSync` projection (selected root, acknowledged snapshot,
request ID and apply/error facts). `workspaceAutoSyncThunks` owns IO; the shared
selector denies unresolved/applying/error/wrong-root state and combines the choice
with the dev safety gate. Async native get/set is not a reducer/localStorage write.
Request identities reject late results; switching roots cannot reuse another root's
choice. Settings, watcher and explicit Pi effects consume this same projection.

The Claude Code enable choice has one app-wide native-persisted value and one
`uiPrefs.claudeCode` acknowledgment/request/operation/error projection. It is not
browser-persisted or workspace-scoped. Passive Settings reads return the native
lifetime's startup presence observation, not a new CLI/auth/catalog probe. Explicit
unavailable-only Recheck and confirmed revision-checked saves use typed thunk IO;
late replies cannot retire newer requests. Failed saves preserve the acknowledgment,
not phantom success. Toggle changes never express model/session/task UI intent.

Cleanup expiration has one installation-wide `uiPrefs.cleanup` acknowledged
native policy/revision and request/operation/error projection. It is not browser-persisted
or scoped to the selected workspace. Typed service/thunk IO owns read/save; request
identity rejects stale reads, and an in-flight save excludes overlapping IO. A failed
save retains the last acknowledgment; a failed read exposes unavailable rather than
inventing saved defaults. Only incomplete unsaved field text is local. Settings mounts
perform a passive configuration read, never scheduler start/stop or cleanup. The helper
captures one immutable file snapshot at the next ordinary sweep admission.

[Preferences and diagnostics](preferences-diagnostics.md) retains uiPrefs as the sole
Redux preference owner with unchanged keys/defaults and initialization timing. Pure
JSON and diagnostic projections live inward. About owns its ordinary copy status,
not memory-export subscriptions or reclaim lifetime. Automated export remains in
the bridge; instrumentation and DOM/storage sampling remain outer with unchanged
disabled gates and bounds.

## Feature eligibility boundary

Kanban eligibility is a pure read-only decision through
`features/kanban/domain/index.ts`, with a narrow TaskSummary projection in
`features/kanban/index.ts`. Board/detail/Start callers share this policy; it neither
owns Redux state nor replaces native admission. See
[feature boundaries](frontend-feature-boundaries.md) for the tested dependency graph,
real/replaced story boundary and current composition owners. A13–A15 restrictions also route
through feature UI/hooks/state/event directories; domain cannot import the store.

Kanban Start/Resume sequencing lives in `features/kanban/application/` behind
narrow capabilities. `features/kanban/state/kanbanThunks.ts` composes existing state
owners and translates user landing; `features/kanban/events/` never dispatches UI
intent. See [Kanban workflows](kanban-workflows.md) for failure ordering and the
operator-approved saved-HITL preservation fix. No new slice or persisted selection
is introduced.

## Cockpit read-model boundary

Diff category choice is app-run-wide nonpersisted `uiPrefs` intent, independent of
session lifecycle. Its selected path remains per-session `sessions` state; no Diff
follow flag is kept. [Captured Diff categories](cockpit-projections.md#captured-diff-categories-t1634)
owns classification, capability-read lifetime and stable fallback semantics.

[Cockpit projections](cockpit-projections.md) owns framework-free artifact reads,
activation and activity/inspection projections. Redux adapters in
`features/cockpit/state/` consume existing shared session/harness/diff owners; no
additional slice or persisted selection is introduced. App composition supplies
read/fact capabilities, never root state to inward workflows. Late activation rejects
an unregistered or remapped origin before assignment; artifact generation semantics
and explicit/user-versus-external intent remain unchanged.

## Workspace browsing boundary

[Workspace browsing](workspace-browsing.md) owns feature-local workspace/Sources,
selection and modal slices without changing root reducer names or persistence.
The public command API separates fact refresh from explicit reveal/hydration intent.
Pure route policy uses a narrow snapshot, transport subscribes through platform,
and app composition owns Git/Cockpit/CI effects. Instance disposal cancels queued
frontend refreshes and cannot stop a replacement; already-started native work is
not cancelled. Retention stays an app selected-workspace lifetime adapter.

`workspace.storageUsage` is the sole transient frontend projection of
native measured-content-read-only storage snapshots and transport errors. The app-lifetime passive
reader rejects disposed/foreign/old-generation IO; panes only render it. Native
workspace lifetime, not React mounts or observation reads, owns scans and the
scope-bound derived cache/lifecycle policy. Renderer state remains transient; no UI
refresh or persistence scheduler is introduced. Details:
[Files storage estimates](workspace-browsing.md#files-storage-estimates-t1512).

## Editor document boundary

[Editor documents](editor-documents.md) owns tabs/recents reducers, selectors and public
commands under `features/editor/`. Framework-independent document operations receive
narrow capabilities, never RootState. Live text remains in Monaco; transient dirty
revisions distinguish newer edits from an older save completion. No text-per-keystroke
Redux mirror or persistence is added. The existing Workspace modal owner is unchanged.

## Git workflow boundary

[Git workflows](git-workflows.md) owns framework-free status/explicit sync runtimes
and fact-only projection of the Rust-owned automatic Git lifecycle. The existing `git` Redux slice remains
the single home for visible status, selected diff, pending paths and diagnostics.
Cockpit comparison contexts additionally own semantic root/path/rename/scope selection,
bounded observations, accepted-content provenance and stale-result identities;
they never overwrite the Sidebar's path-only diff. The same Git owner retains a
byte/entry-bounded data-only selected-result LRU; a hit preserves original provenance
and still requires fresh native validation. Independent local and target request
identities let local reads settle without provider waits or stale target publication.
Both local/committed groups are
visible; selected entry scope, not a display mode, routes reads. Four recent reviews
retain facts and collapse/pagination plus detached viewport snapshots across task
and surface remount. Live DOM owns scroll; a component-local imperative fallback
records its last measurable viewport for hidden-layout detach, including visible
zeros. Layout detach transfers current measurable offsets or that fallback to the
existing review; semantic selection changes invalidate viewer fallback. Measurable
visible populated layout restores once, with no scroll callback dispatch loop.
The lazily mounted same-task Git panel still retains its DOM across tab switches.
The selected Cockpit task's context acquires existing narrow metadata interest even
with Git closed, while selected file content remains Git-visible and on demand.
Only active contexts acquire metadata; initial/return and explicit Refresh acquire target facts,
while relevant admitted edit/metadata hints
coalesce local observations without unconditional focus/provider churn. Same-signature
native Git access-time hints are not mutations. Only active contexts refresh;
task changes detach the context and retire pending requests without discarding the
recent review. Exact association replacement for the same task and workspace reset
invalidate incompatible records; root reorder does not. Eviction permits cold return.
This adds neither source watching nor a persistence/cache framework.
App-session live runtime lifetime, workspace generation, request IDs and watcher teardown
semantics are preserved; native execution and process cleanup remain outside policy.
The same slice separately owns bounded mounted Details observations and their explicit
read phase/error/request identity. They are last-accepted manual observations, not a
shadow of live inventory; closing removes them. Resources remains on live inventory.

## Monitoring boundary

[Monitoring workflows](monitoring-workflows.md) owns the existing local Check,
and remote CI slices under `features/monitoring/state/`. There is no transient
network outage/recovery slice after removing its timer and badge; original failures
remain in Git/CI diagnostics rather than a global connectivity projection. Independent capability
lifetimes publish facts only; hooks own React/clock integration. The selected-workspace remote lifetime is independent of old active-request keys;
transport errors retain last-known receipt/time while projecting unavailable, and
workspace switches clear foreign facts. Git-private branch-health persistence owns
durable failures/history separately from task/scratch lifetime. Native schedulers
and local history remain authoritative. Repair confirmation/navigation remains user intent
composed with session-launch, never a snapshot effect.

## Slice boundaries

Current root reducer entries are registered in `src/store/store.ts`. The table below names ownership at a stable level; inspect each slice file for exact fields/actions.

| Slice             | Owns                                                                                                                                                                                 | Primary source                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `harness`         | Cockpit session statuses/activity, live session id, Pi RPC cockpit-id mappings, dispatcher/Kanban context                                                                            | `src/store/slices/harnessSlice.ts`, `src/store/selectors/harnessSelectors.ts`                                                            |
| `sessions`        | Per-cockpit task path, cockpit diff selected path, task artifact content paths/text, including optional `tech-spec.md`                                                               | `src/store/slices/sessionsSlice.ts`, `src/features/cockpit/state/sessionsSelectors.ts`, `src/features/cockpit/state/cockpitSelectors.ts` |
| `selection`       | Selected epic/task and browsed task path                                                                                                                                             | `src/features/workspace/state/selectionSlice.ts`, `src/features/workspace/state/selectionSelectors.ts`                                   |
| `tabs`            | Open tabs/order, active tab, activation request sequence, markdown modes, editor view snapshots, tab content metadata                                                                | `src/features/editor/state/tabsSlice.ts`, `src/features/editor/state/tabsSelectors.ts`                                                   |
| `git`             | Multi-repo status, selected diff, diff payload text, loading/notice state, native git sync queue/in-flight state                                                                     | `src/features/git/state/gitSlice.ts`, `src/features/git/state/gitSelectors.ts`, public `src/features/git/commands.ts`                    |
| `workspace`       | Workspace summary, directory entries/loading, expanded paths, controlled project-tree selection                                                                                      | `src/features/workspace/state/workspaceSlice.ts`, public `src/features/workspace/index.ts`                                               |
| `uiPrefs`         | User preferences and UI intent: sidebar view/width/hidden state, hide-done, cockpit rail/visibility, model/thinking defaults, picker visibility, notifications, workspace error      | `src/store/slices/uiPrefsSlice.ts`, `src/store/selectors/uiPrefsSelectors.ts`                                                            |
| `recents`         | Bounded recent file entries and positions                                                                                                                                            | `src/features/editor/state/recentsSlice.ts`, `src/features/editor/state/recentsSelectors.ts`                                             |
| `modal`           | Create/delete file-entry modal requests                                                                                                                                              | `src/features/workspace/state/modalSlice.ts`                                                                                             |
| `piRpc`           | Pi RPC connection/running status, activity log, selected/effective model and thinking facts, selected-model thinking capabilities, streaming text/thinking/tool/question/error state | `src/features/session-interaction/state/piRpcSlice.ts`, `src/features/session-interaction/state/piRpcSelectors.ts`                       |
| `diffRecords`     | Full before/after edit records keyed by id with session/path indexes                                                                                                                 | `src/store/slices/diffRecordsSlice.ts`, `src/shared/diffRecords.ts`                                                                      |
| `ciMonitor`       | Existing task PR records plus the local harness Check snapshot and local sweep status/error                                                                                          | `src/features/monitoring/state/ciMonitorSlice.ts`, `src/features/monitoring/state/ciMonitorSelectors.ts`                                 |
| `remoteCiMonitor` | Versioned protected-branch facts, finite task results, last-known receipt and remote sweep/error lifecycle                                                                           | `src/features/monitoring/state/remoteCiMonitorSlice.ts`, `src/features/monitoring/state/remoteCiMonitorSelectors.ts`                     |

The `sourceBrowser` slice independently owns the nonpersisted Sources catalog, shallow listings, request/error/generation lifecycle and controlled expansion/selection. It resets on workspace identity changes and has no watcher listeners. See [Sources browser](sources-browser.md) for refresh and capability ownership.

### Model-choice preparation resource

Future-process catalog preparation has one imperative external-store home in
`features/session-interaction/adapters/modelChoices.ts`, directly subscribed through
`useModelChoices`. This bounded on-demand resource co-locates native request interests
and reusable facts; it is not mirrored in Redux or component state. Successful
per-source facts survive compatible openings/time for the frontend app session;
refresh-needed is separate from incompatible discard. No persistent/context map or
timer is added. Redux retains
workspace/acknowledged integration context, and React retains explicit local choices.
See [model choices](session-interaction.md#model-choices-and-authentication-presentation-t1727)
for lifetime, invalidation and the separation from live-worker/readiness authority.

### Local-state boundary

Keep state local when it is single-surface, transient, or an imperative handle with no cross-component reader. Current categories include:

- editor keystroke buffer and Monaco refs/view states;
- Pi session shell UI controls that are local to the harness panel seam;
- file search query/results/visibility;
- diff-view collapse/expand presentation state;
- edit dialog paging/window state;
- button-local notices/in-flight flags;
- panel resize drag state;
- DOM/input/tree refs and other imperative handles.

If local state later gains cross-surface readers, classify it again and move it to Redux in one task.

---

## Action naming and cross-slice reactions

Action names use `<slice>/<eventVerbed>`: past tense for facts that happened, imperative only for commands not yet committed.

Examples:

```text
selection/taskOpened      git/statusLoaded
tabs/activated            tabs/contentSaved
sessions/cockpitContentLoaded
harness/agentBusy         workspace/directoryLoaded
uiPrefs/sidebarViewChanged
ciMonitor/ciMonitorSnapshotReceived
```

Current `extraReducers` are intentionally minimal:

| Slice          | Listens to                                                | Why                                                                                                                  |
| -------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `tabsSlice`    | `workspace/workspaceLoaded`, `workspace/summaryRefreshed` | Invalidate transient Editor document/log recall on authoritative root mismatch only; never change active navigation. |
| `uiPrefsSlice` | `selection/taskOpened`                                    | UX reaction: keep the Sidebar on the Tasks view when a task is opened. The user can switch views again.              |
| `uiPrefsSlice` | `workspace/workspaceLoaded`, `workspace/summaryRefreshed` | Invalidate only the New AI Session intake default on an authoritative root mismatch; never activate navigation.      |

Do not add `extraReducers` to coordinate UI flows. Prefer selectors for invariants and explicit thunks only for IO transactions.

## Selectors

- Put reusable derived reads in `src/store/selectors/` or a focused surface selector module.
- Use trivial inline selectors only for direct reads that are not shared.
- Use `createSelector` for derived objects/arrays or policies that would otherwise live in component effects.
- View-model selectors should expose render-ready decisions, for example `selectCommitButton(state) → { disabled, label, busy }`.
- Components should render selector output verbatim; avoid duplicating disabled/visibility predicates across components.
- If a slice has no selector module, check current call sites before adding one; create the module when the read becomes shared or derived.

**Pattern from cockpit diff auto-select:** pure policy lives in a selector; a thin hook compares desired vs current and dispatches one domain action when they differ. Do not keep policy in refs and effects spread across a component.

## Editor content rule

- In-progress editor text is local to the editor component.
- Debounced autosave dispatches `tabs/tabContentSaved({ tabId, content, editRevision })`; a stale revision acknowledges saved text without overwriting newer local/released text or clearing dirty.
- Disk open/refresh dispatches `tabs/contentLoaded`/refresh actions.
- Dirty state is derived locally by comparing local content to saved tab content; never store `isDirty` in Redux.

---

## Side effects and event backpressure

- Tauri `invoke` calls belong in thunks or typed service wrappers called by thunks/hooks.
- Tauri event subscriptions belong in listener/hook modules (`fileWatcherListener.ts`, `usePiRpcEvents.ts`, service event wrappers), not in render components.
- Reducers, selectors, and synchronous event handlers should stay within one UI frame (~16ms).
- Backend commands expected to exceed ~50ms, traverse large trees, spawn processes, parse large files, or hit the network must be async and run blocking work via `tauri::async_runtime::spawn_blocking`.
- Backend/file-watcher bursts require named backpressure: coalesce, debounce, throttle, latest-only result publication, cancellation where supported, or a bounded queue.
- Watcher-heavy routes must never dispatch unbounded expensive thunks directly; expensive routes need an explicit throttle/debounce policy and tests.
- Manual user actions may be immediate but must still move long-running work to backend jobs or thunks with loading/error state.

For current event routing, see [integration event sources](integration-event-sources.md) and the source map above. Investigate measured stalls with [opt-in tracing](#action-log-and-perf-trace) or the [UI-blocking profiler](dev-bridge/diagnostics.md#ui-blocking-profiler-smoke), rather than treating historical audit candidates as an outstanding work queue.

File search already runs recursive traversal through an async `search_workspace_files` command with `spawn_blocking`. `useFileSearch` debounces requests, limits results, and rejects stale completions by generation, query, visibility, and enabled state. This prevents stale UI publication; it does **not** abort backend traversal already in progress.

## File watcher facts

Rust emits `file-changed`, `directory-changed`, and `git-metadata-changed` events with noisy paths filtered in the backend. The frontend listener then plans routes and dispatches data updates only.

Current frontend routes include:

| Event/match                                                                                                           | Data action                                                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Workspace file change eligible for native Pi git sync                                                                 | mark Pi pending git sync path; native watcher independently hints automatic Git cleanup     |
| `.git` metadata while diff surface is live                                                                            | debounced `loadAllGitStatus({ background: true })` and selected diff reload                 |
| Open clean tab's file changed                                                                                         | refresh tab content from disk                                                               |
| Task artifacts (`checklist.md`, `trace.md`, `friction.md`, `plan.md`, optional `tech-spec.md`, `kanban.json`) changed | refresh workspace summary / loaded live or path-matched registered cockpit artifact content |
| Selected-workspace file changed while diff surface is live                                                            | debounced git status and selected diff reload                                               |
| External canonical repository/worktree `.git` metadata changed while diff surface is live                             | debounced git status and selected diff reload                                               |
| Directory changed under expanded project tree                                                                         | reload the affected directory                                                               |
| `.lock` changed for live registered Pi RPC session                                                                    | remember/activate the task for that live session unless explicit Kanban context conflicts   |

A14 applies: watcher routes update workspace/tabs/git/session facts, not UI intent. Canonical repository/worktree source-file churn is intentionally not a watcher route. Diff visibility, git-diff tabs and mounted Cockpit comparisons derive transient native Git interest; manual-only Details observations and Sources do not. macOS uses explicit vnode paths and directory-only topology interest, not FSEvents ancestors. Scope changes preserve Workspace descriptors, reject stale ownership and never change tabs/selection/session intent. Exact open Workspace scratch files may retain freshness without recursive scratch/alias observation. Current observer failures publish error facts. Metadata/topology refresh remains automatic while Git is live; arbitrary external unstaged edits remain mount/focus/manual-refresh-driven. See the [native/control contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).

## Pi RPC event facts

[Session event workflows](session-event-workflows.md) own framework-independent routing,
response projection, buffering and reconciliation. The hook owns mount/cleanup and
outer adapters publish facts to existing single state owners. Pure application code
accepts explicit capabilities, never AppDispatch or React setters. Disposal rejects
late Git completion and new receipt follow-up effects without cancelling native work.

`usePiRpcEvents.ts` subscribes to typed Pi RPC events through service wrappers. It writes Pi runtime facts, harness session activity, diff records, cockpit content, and git-sync outcomes. It may notify users about git-sync issues. It must not open/close/activate tabs or cockpit; Pi session row clicks and cockpit controls are user gestures.

Successful Pi `edit`/`write` completion rereads matching task artifacts through the numeric originating cockpit session, including optional `tech-spec.md`, while watcher-only writes use bounded loaded-path matching for all registered sessions and the live-session fallback. Both routes write session facts only and retain stale-read rejection; neither may change live-session or other UI intent.

Cockpit task assignment is also session fact, not UI intent. `sessionsSlice.byId[sessionId].taskPath` is the current rendered assignment for that cockpit session; explicit Kanban session context is a launch-time fallback and scheduler metadata source, not a permanent override after the same session emits explicit task-switch evidence. Initial artifact loads and later artifact refreshes must both reject stale reads when a newer assignment has replaced the task.

Pi's persisted display name (`get_state.sessionName`) is the naming source of truth for a connected Pi session. The local Pi-tab label and `harness.piRpcSessionLabelByCockpitId` are projections updated through the confirmed-name callback: new sessions persist their human-friendly initial label first, successful app-owned renames refresh Pi state, and session-changing commands refresh state before an existing name is displayed. Task association and Kanban scheduler metadata may propose a brand-new session's initial name but must not rename resumed sessions. A legacy unnamed session receives a persisted generated `Pi N` name.

## Same-native frontend reset

[T1393 frontend recovery](frontend-reset-recovery.md) is a narrow native-lifetime
exception, not general persistence: existing live identities, up to 20 recents/
positions and validated prior navigation can recover after a document replacement.
The app coordinator applies explicit prior intent through existing owners; ordinary
Pi/watcher events still cannot navigate. New user intent and current workspace
leases win. Sidebar/Files/rail tab intent uses the existing preference owner with
per-owner gesture generations, including away-and-back gestures; selection restores
before tab intent. Up to 64 bounded numeric timing observations recover only for
matching live RPC/path/native-generation identities. Open clock boundaries never
survive: uncaptured/reset gaps remain unmeasured and pending Idle is not completion.
This same-native checkpoint adds no disk/localStorage state or measurement accumulator.
A separate numeric timing sidecar restores trustworthy saved-session coverage on
explicit Resume, not navigation; Unknown remains a derived session-activity-Total remainder.
No drafts or physical file tabs reopen, no replacement worker is
started, and full native restart remains blank. Recovery also suppresses automatic
naming and pre-reset publication/start effects; native authority stays unchanged.

Memory-chart diagnostics have a separate native-process-memory owner: bounded numeric
samples and reload events survive document replacement, not full native restart or
workspace selection. The component is a read projection of an existing serialized
snapshot cut; no checkpoint/storage migration, timer or reset-policy authority is
added. See [memory lifetime and caps](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347).

## localStorage persistence

Persisted Redux state is intentionally limited to preference-like `uiPrefs` values such as sidebar width, hidden sidebar, hide-done, default Pi model, and default thinking level. New AI Session also keeps one validated `{ workspaceRoot, epicId }` intake default: authoritative workspace load/refresh clears a mismatched root, and the selector requires current epic membership. It is not active navigation or permission to launch. Active task/epic/session selection and cockpit visibility are not persisted; startup should not resurrect phantom context.

The current persistence helper lives in `uiPrefsSlice.ts` (`loadPref`/`persistPref`). Inline localStorage writes in reducers are an intentional, synchronous preference shortcut; do not generalize them to domain/session facts.

---

## Action log and perf trace

The action log is a debug aid, not a runtime requirement. It is separate from the production-enabled, bounded [`local-ci-history.md`](local-ci-history.md) stream for failed/unavailable local-harness Check occurrences and same-session recoveries.

- `actionLogMiddleware` registers only when dev/default settings or explicit localStorage override enable it.
- Backend log append is debug-build gated.
- Logs write JSONL under `<workspace_root>/.pivan-state-log/` and rotate around 10 MB.
- Pure payload projections and metadata-only fallback live in `src/shared/diagnostics/actionLogPayload.ts`, directly characterized by `actionLogPayload.test.ts`; middleware owns digest assembly, buffering, and best-effort writes.
- Superseded/no-op workspace refreshes may fulfill with a null summary. The payload projection uses its existing missing-summary defaults (`root: "?"`, zero counts), so the fulfilled event is still logged rather than lost to a serialization exception. This does not change or clear the current workspace, and the placeholder is not evidence of an empty catalog.
- High-frequency Pi RPC stream actions are coalesced before writing.
- Each slice may register a lightweight `logDigest` when useful.

Manual overrides:

```js
localStorage.setItem("pivan.state-log", "force-on");
localStorage.setItem("pivan.state-log", "force-off");
localStorage.setItem("pivan.perf-trace", "on");
```

When investigating freezes or watcher/action storms, inspect the raw `perf/*` trace records. Perf tracing is permanent but opt-in: file writes of `perf/*` records require the flag and a workspace root, and the trace stall monitor does not start with tracing disabled. Full Redux logging has its separate override above; keep production diagnostics explicitly gated.

For ranked event/action durations without browser devtools, use the [UI-blocking profiler](dev-bridge/diagnostics.md#ui-blocking-profiler-smoke). It is independently enabled and can aggregate timing points without enabling file-based perf tracing.

## Testing strategy

- Reducer tests: pure `(state, action) → newState`.
- Selector tests: fixtures in, derived value out.
- Thunk tests: mock Tauri/service calls and assert action sequence/final state.
- Component/hook tests: use `renderWithProviders` / `renderHookWithProviders` from `src/__tests__/test-utils.tsx` when Redux is involved. Both helpers and custom test Providers use `stabilityCheck="always"` so selectors that become unstable after mount are checked too. A specialized Provider must preserve this setting; any intentional override needs a narrow, evidenced reason.
- Shared test setup fails Node and DOM tests on react-redux selector-stability diagnostics regardless of selector name, and on Reselect input-selector instability. It preserves the original diagnostic text and forwards unrelated warnings normally. Warning spies must forward through the guard rather than silently replace it. React-redux's equality function still defines stability; these Provider props do not configure Reselect's separate input checks. Identity-function checks retain their framework defaults and are not stability failures; intentional Reselect pass-through identity opt-outs remain valid. Production Provider settings are unchanged.
- Connected Session and Cockpit regressions mount stable activity, then ingest a tool result backed by a canonical diff record (not an inline payload) and unrelated store traffic. They exercise real selector wiring and assert hydrated projections; direct selector tests alone do not protect this render-time failure mode.
- Integration smoke: use app/dev bridge only for runtime behavior Redux-only tests cannot cover.
- Never use skipped tests or TypeScript exclusions as state-refactor escape hatches.

## Adding or changing state checklist

Before close, a state-touching task should be able to answer:

- Where is the single home for the value?
- Is it Redux, local, or an imperative ref, and why?
- Which selector/component reads every new slice field?
- Is any UI change derived rather than orchestrated by external event dispatch?
- Are Pi RPC/file-watcher/native-git handlers free of UI intent actions?
- Are controlled-view callbacks firewalled from Redux dispatch?
- Are expensive routes throttled/debounced/coalesced and tested where practical?
- Did you update this guide only for durable boundary/rule changes and route volatile field details back to source?
