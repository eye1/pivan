# RepoHub GUI — State Architecture

**Date:** 2026-05-27
**Task:** T119 — Architecture violations cleanup (current state map refresh)

This document is the canonical reference for the Redux Toolkit state architecture established in T053 and reconciled in T119. Future agents making state-touching changes should consult this before implementation and update the slice/boundary tables when state is added or removed.

---

## Architecture decisions V3 (consistency pass)

- **A10 — Single-cell rule.** Every state value has exactly one home. If a value is in a slice, no component holds a parallel `useState`; if a value is in component-local `useState`, no slice has a field shadowing it. Drift is a bug.
- **A11 — Redux-or-local boundary list.** This document ships a canonical table (§State boundary) categorising every state value as Redux (with slice + reason) or local (with hook/component + reason). Adding state means adding a row.
- **A12 — Tests are typed.** No `tsconfig` exclusion of `src/__tests__`. No `it.skip` to dodge breakage. If a test breaks during a refactor, fix it or delete it with rationale.
- **A13 — One action per logical event; derivation over orchestration.** (T056) Thunks dispatch more than one action only for multi-fact IO transactions (e.g. `loadStarted → loadLoaded/loadFailed`). Cross-cutting invariants live in **selectors**, not at N dispatch sites. `extraReducers` for **intra-slice reactions only** — the slice reacts to a foreign action because its own state needs cleanup, not because it's orchestrating another slice. Listener middleware describes external events (one action per event); does not orchestrate further actions or do IO.

### A13 worked example: cockpit-lifetime invariant (before → after T056)

The invariant: _"the live-cockpit tab exists when a task is selected for the live session, and only then."_

**Before T056** — maintained imperatively at 3+ dispatch sites:

- `harnessThunks.ts:55` — `dispatch(tabClosed(LIVE_COCKPIT_TAB_ID))` on `session-ended`
- `tabsThunks.openTaskCockpit` — `dispatch(tabOpened(cockpitTab))` on task select
- Bug fixes added two more sites (V3 smoke bugs #1, #5)

Forgetting any site broke the invariant. Each fix added fragility.

**After T056** — derived in one selector:

```ts
export const selectLiveCockpitTab = createSelector(
  [selectSelectedTaskPath, (s) => s.harness.liveCockpitSessionId, (s) => s.harness.sessionStatuses],
  (taskPath, liveSid, statuses) => {
    if (!taskPath || liveSid === null || !statuses[liveSid]) return null;
    return makeCockpitTab(taskPath /* content from sessionsSlice */);
  },
);

export const selectVisibleTabs = createSelector(
  [selectOpenTabs, selectLiveCockpitTab],
  (physical, cockpit) => (cockpit ? [...physical, cockpit] : physical),
);
```

The cockpit doesn't live in `tabs.byId`. It's a synthetic tab appended by `selectVisibleTabs` when conditions are met. `session-ended` just clears the session status — the selector derives absence. Bugs #1 and #5 become structurally impossible.

### A14 — Harness updates per-session data; user updates UI state. The two layers never cross. (T057)

Native Pi RPC and file-watcher events write **only** to per-session/domain slices (`harnessSlice.sessionStatuses`, `harnessSlice.sessionActivity`, `sessionsSlice.cockpit*`, `sessionsSlice.taskPath`, workspace/tabs/git slices). They never dispatch into UI-state actions (`tabActivated`, `liveSessionChanged`, `taskOpened`, `selectionCleared`, `cockpitShown`, `cockpitHidden`).

The user controls cockpit visibility (`uiPrefsSlice.cockpitVisible`), active tab (`tabsSlice.activeTabId`), live session (`harnessSlice.liveCockpitSessionId`), and sidebar selection (`selectionSlice.*`) — through direct UI gestures. Native events write data in the background regardless of visibility; when the user opens the cockpit, selectors derive current state from `sessions.byId[liveSid]`.

#### A14.1 — Slice-field-must-have-reader subrule

Every slice field added or kept must have at least **one selector or component reader**. Orphaned fields that are set by reducers but never read are deleted before the task closes. This prevents orphan drift (lesson from T053 V3 `workspaceError`/`sidebarHidden` and T056 `cockpitContentReady`).

#### A14.2 — Event contract: what external events may and may not do

Four rules define the boundary between external events (Pi RPC, file watcher, native git) and UI state. This is a consolidated restatement of A13 + A14 — it's the quick reference to check before adding a new event handler or listener.

1. **External events may write domain/session facts only.** They may dispatch per-session data writes (`harnessSlice.sessionStatuses`, `sessionsSlice.*`, `workspaceSlice.*`, `tabsSlice.*` for content, `gitSlice.*`). They must never dispatch UI intent actions.
2. **External events must not dispatch UI intent actions.** Forbidden in any listener or harness thunk: `tabActivated`, `tabClosed`, `liveSessionChanged`, `taskOpened`, `selectionCleared`, `cockpitShown`, `cockpitHidden`.
3. **Derived UI changes must happen through selectors.** If the UI should change in response to new domain data (e.g. "show the live cockpit when a task is active"), derive it in a selector — don't imperatively dispatch a UI action from the event handler.
4. **User gestures are the only source of UI intent actions.** Only direct user interaction (clicking a tab, toggling the cockpit button, selecting a sidebar item) dispatches the six forbidden actions above. This keeps the UI predictable: what the user didn't click doesn't change.

Violating this contract is the most common path to Redux event-clusterfuck. Adding a `dispatch(tabActivated(...))` inside a harness thunk or listener creates a mystery cascade — the component sees a tab change it didn't request and reacts, which fires more effects, which dispatches more actions. The contract prevents this class of bug entirely.

#### A14 worked example: cockpit visibility (before → after T057)

**Before T057** — external agent events mutated UI state at multiple sites:

- Pre-route: `dispatch(tabActivated(LIVE_COCKPIT_TAB_ID))` when agent started
- Post-`task-activated`: `dispatch(tabActivated(LIVE_COCKPIT_TAB_ID))` to show cockpit
- Post-`task-activated`: `dispatch(liveSessionChanged(eventSessionId))` cross-session jump
- Post-`task-activated`: `dispatch(taskOpened(...))` sidebar follows harness

Forgetting any of these caused visibility gaps (T056 smoke bugs #1-#7). The harness was orchestrating UI state.

**After T057** — one boolean, no harness mutation:

```ts
// uiPrefsSlice — fully user-driven, persisted
cockpitVisible: boolean; // default: false — Kanban is the landing surface; cockpit opens by explicit user action
userCockpitShown(); // user clicked cockpit button
userCockpitHidden(); // user clicked cockpit close

// tabsSelectors — visibility derived from user flag
const COCKPIT_MARKER_TAB: LiveCockpitTab = { id: "task-cockpit:live" /* no content fields */ };
export const selectLiveCockpitTab = createSelector([selectCockpitVisible], (visible) =>
  visible ? COCKPIT_MARKER_TAB : null,
);

// cockpitSelectors — content derived from sessionsSlice
// (no tab-object field reads; no harness-can-mutate-this path)
```

Pi RPC/file-watcher event handlers dispatch zero UI-state actions. They write per-session data into `sessionsSlice`; selectors derive cockpit content from `sessions.byId[liveSid]`. The user opens/closes via `cockpitVisible`. Two layers, never crossing.

### A15 — Controlled-view pattern: view libraries are driven one-way from Redux (T080)

View libraries that maintain internal state (react-arborist, Monaco Editor) are **controlled views**: Redux is the single source of truth for domain state; the view library is a projection of that state.

**The pattern:**

1. Redux owns the relevant state (e.g. `workspace.expandedPaths`, `tabs.content`).
2. A single `useEffect` does **diff-based one-way sync** from Redux → view library:
   - Compute diff between previous and current Redux state (via `useRef`).
   - Call view-library imperative methods (`open`/`close`, `setValue`/`getValue`) to reconcile.
3. **View-library callbacks (`onToggle`, `onChange`, etc.) are firewalled from Redux.** They are not provided, or are provided as no-ops. No Redux dispatch ever runs inside a view-library callback.
4. User gestures dispatch directly to Redux from component event handlers (`onClick`, `onKeyDown`):
   - User clicks a directory → `onClick` → `dispatch(syncDirectoryOpenState({path, isOpen: !node.isOpen}))` → Redux → useEffect → `treeRef.open/close`.
   - This is a **two-gate architecture**: the user gate (event handler → Redux) and the sync gate (useEffect → view library). Programmatic operations (reveal, file creation) use only the sync gate.

**Why:** Without A15, programmatic state changes and user gestures share the same callback channel (e.g. react-arborist's `onToggle`), making it impossible to distinguish them. A `useEffect` that calls `treeRef.open()` fires `onToggle`, which dispatches to Redux, which updates Redux state, which triggers the useEffect again — a self-fighting loop. This is the exact class of bug fixed in T080 (folder collapse after reveal required 2 clicks).

**Enforcement:**

- **Architectural boundary:** `treeRef` is internal to `ProjectTreePanel`. It is never passed to thunks or any code outside the component chain (App → Sidebar → ProjectTreePanel). Thunks update Redux; the useEffect syncs to the tree. This makes it structurally impossible for thunks to call `treeRef.open()`, `treeRef.select()`, or `treeRef.close()` — the A15 pattern is enforced by design, not by convention.
- **Redux for selection:** `workspace.projectSelectedPath` replaces imperative `treeRef.select()` calls. Reveal and file-creation thunks dispatch `projectSelectedPathSet(path)`; the useEffect syncs it to the tree.
- ESLint: `no-user-action-in-effect` forbids `dispatch(userXxx(...))` inside `useEffect` callbacks — covers the most common violation pattern.
- Convention: view-library callback props (`onToggle`, `onChange`, `onScroll`) on controlled components are either omitted or are no-ops (`() => {}`). They never contain dispatch calls.

**Implications for existing code:**

- `src/components/ProjectTreePanel.tsx` — the `<Tree onToggle={...}>` was removed (T080); the tree is now fully controlled via the diff-based useEffect.
- `src/store/thunks/fileEntryThunks.ts` — removed imperative `treeRef.current?.open()` calls; `expandedPathsSet` in Redux is sufficient.
- `src/store/thunks/workspaceThunks.ts` `revealFileInProjectBrowser` — removed imperative `treeRef.current?.open()` calls.
- The `useEffect` in `ProjectTreePanel` now computes a diff (`prevExpandedRef`) and calls `open()`/`close()` only for changed paths.

### Surviving extraReducers (post-T056 inventory)

| Slice            | Listens to              | Verdict                                                                                                                                                                                                                                                   |
| ---------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `harnessSlice`   | `sessions/sessionEnded` | **Keep.** Intra-slice cleanup: when sessionsSlice deletes a session, harnessSlice drops its status+activity entries.                                                                                                                                      |
| `selectionSlice` | `workspace/loaded`      | **Deleted (T056).** Was dead code (empty body, comment-only). Selection validity is now derived by `selectSelectedEpicId`/`selectSelectedTaskPath` validating against `workspace.summary`.                                                                |
| `uiPrefsSlice`   | `selection/taskOpened`  | **Keep with UX rationale.** Auto-switch sidebar to "tasks" when a task is opened is a UX feature, not an invariant. The user can manually switch back without deselecting, so the user's intent belongs in stored state. Intra-slice reaction is correct. |

---

## Slice Boundaries

Current Redux store slices. One file per slice, single-responsibility.

| Slice            | Owns                                                                                                                                                                                                                                                                           | Replaces / reason                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `harnessSlice`   | `sessionStatuses`, `sessionActivity`, `liveCockpitSessionId`, `piRpcSessionIds`, `piRpcSessionIdByCockpitId`, `piRpcSessionLabelByCockpitId`, `piRpcSessionContextByCockpitId`                                                                                                  | Pi RPC cockpit/session activity state + explicit Kanban task context + `harness/activity.ts` |
| `sessionsSlice`  | per-cockpit-session `{taskPath, cockpitDiffSelection, cockpitFollowLatest, reviewComments, overallByTurn, cockpitChecklist*, cockpitTrace*, cockpitPlan*}`                                                                                                                       | `useCockpitSessionState`, `useReviewComments`, legacy session task-path maps       |
| `selectionSlice` | `epicId`, `taskPath`, `browsedPath`                                                                                                                                                                                                                                            | `useSelectionState`                                                                |
| `tabsSlice`      | `openTabs`, `activeTabId`, per-tab/per-path `markdownMode`                                                                                                                                                                                                                     | `useTabs` (state portion)                                                          |
| `gitSlice`       | `allReposGitStatus`, `selectedDiffPath`, `diffOriginalContent`, `diffModifiedContent`, `pendingGitSyncPaths`, `isGitSyncRunning`, loading/notice state                                                                                                                         | `useGitDiff` (state portion) + native git sync gating                              |
| `workspaceSlice` | `workspace`, `directoryEntries`, `expandedPaths`, `loadingDirectories`, `projectSelectedPath`                                                                                                                                                                                   | `useWorkspaceTree` (state portion), controlled project tree selection              |
| `uiPrefsSlice`   | `sidebarView`, `sidebarWidth`, `piPanelHeight`, `hideDone`, `isCockpitRailExpanded`, `activeCockpitRailPanel`, `sidebarHidden`, `cockpitRailWidth`, `cockpitVisible`, `recentsPickerVisible`, `aiMessagesPickerVisible`, `aiMessagesPickerIncludeThinking`, `notifications`, `workspaceError` | `useUiPreferences`, App.tsx local `useState` cells                                 |
| `recentsSlice`   | bounded recent file entries and ordering                                                                                                                                                                                                                                      | cross-surface recent file picker data                                              |
| `modalSlice`     | create/delete file-entry modal requests                                                                                                                                                                                                                                       | create/delete modal state formerly local to sidebar                                |
| `piRpcSlice`     | Pi RPC session connection/running status, activity log, active questions, error state                                                                                                                                                                                          | Pi Harness panel runtime state                                                     |
| `diffRecordsSlice` | full edit/diff records keyed by id plus `bySessionId`/`byPath` indexes; session-scoped records are cleared on Pi cockpit session close/disconnect                                                                                                                           | shared full before/after payload store for cockpit/Pi activity without duplication |

---

## State boundary (A11)

### Redux — persists via localStorage and/or cross-component readers

| Value                                       | Slice       | Persisted       | Why Redux                                                                                                                                            |
| ------------------------------------------- | ----------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidebarView`                               | `uiPrefs`   | ❌              | Cross-component (Sidebar + revealFileInProjectBrowser). Defaults to "tasks" on restart.                                                              |
| `sidebarWidth`                              | `uiPrefs`   | ✅ localStorage | Persisted, cross-component (App + usePanelResize)                                                                                                    |
| `piPanelHeight`                             | `uiPrefs`   | ✅ localStorage | Persisted, cross-component (App + usePanelResize)                                                                                                    |
| `hideDone`                                  | `uiPrefs`   | ✅ localStorage | Persisted, cross-component (Sidebar + App grouping)                                                                                                  |
| `sidebarHidden`                             | `uiPrefs`   | ✅ localStorage | Persisted across reload, cross-component (App layout + resizer)                                                                                      |
| `cockpitRailWidth`                          | `uiPrefs`   | ✅ localStorage | Persisted, cross-component (cockpit Review tab side panel)                                                                                            |
| `cockpitVisible`                            | `uiPrefs`   | ❌              | T057/T119/T171 — user-driven cockpit visibility. Defaults false because Kanban is the app landing surface; harness/file-watcher/Pi events never touch it. Cross-component (App + EditorArea + selectors). Not persisted across restarts. |
| `recentsPickerVisible`                      | `uiPrefs`   | ❌              | User-driven Cmd+E modal visibility, read by recents picker selectors/components.                                                                      |
| `aiMessagesPickerVisible`                   | `uiPrefs`   | ❌              | User-driven Cmd+Shift+E assistant/thinking message picker visibility, read by picker selectors/components.                                            |
| `aiMessagesPickerIncludeThinking`           | `uiPrefs`   | ❌              | User-driven Cmd+Shift+E repeat toggle while the AI picker is open; defaults assistant-only on each open.                                              |
| `notifications`                             | `uiPrefs`   | ❌              | Persistent GUI notifications for native git sync and similar operator-visible failures.                                                               |
| `workspaceError`                            | `uiPrefs`   | ❌              | Cross-component error banner + dispatch sites (thunks, hooks)                                                                                        |
| `isCockpitRailExpanded`                     | `uiPrefs`   | ❌              | Cross-component (cockpit Review tab side panel)                                                                                                      |
| `activeCockpitRailPanel`                    | `uiPrefs`   | ❌              | Cross-component active cockpit tab (`general`/`checklist`/`trace`/`plan`/`diff`/`review`)                                                            |
| `sessionStatuses`                           | `harness`   | ❌              | Cross-component (Pi session panel + live cockpit status)                                                                                             |
| `sessionActivity`                           | `harness`   | ❌              | Async lifecycle (Pi RPC events), cross-component (editingNowPath, turns)                                                                             |
| `liveCockpitSessionId`                      | `harness`   | ❌              | Numeric Pi RPC cockpit session ID for live-follow gating                                                                                             |
| `piRpcSessionIds`                           | `harness`   | ❌              | Registered numeric Pi RPC cockpit session IDs for `.lock` activation gating                                                                          |
| `piRpcSessionIdByCockpitId`                 | `harness`   | ❌              | Maps numeric cockpit session ID → Pi RPC UUID for review feedback submission                                                                         |
| `piRpcSessionLabelByCockpitId`              | `harness`   | ❌              | Explicit tab labels for externally registered Pi RPC sessions, especially Kanban-started sessions.                                                    |
| `piRpcSessionContextByCockpitId`            | `harness`   | ❌              | Explicit Kanban session context (`runId`, epic/task id, slug, and task path) keyed by cockpit session; cockpit task selectors prefer it over heuristic remembered task paths. |
| `selectedEpicId`                            | `selection` | ❌              | Cross-component (Sidebar + App grouping + workspace refresh)                                                                                         |
| `selectedTaskPath`                          | `selection` | ❌              | Cross-component (Sidebar + EditorArea + cockpit)                                                                                                     |
| `browsedTaskPath`                           | `selection` | ❌              | Cross-component (Sidebar highlight + workspace refresh)                                                                                              |
| `openTabs`                                  | `tabs`      | ❌              | Cross-component (App + EditorArea + harness listener file refresh)                                                                                   |
| `activeTabId`                               | `tabs`      | ❌              | Cross-component (App + EditorArea)                                                                                                                   |
| `allReposGitStatus`                         | `git`       | ❌              | Async lifecycle (multi-repo diff scan), cross-component (Sidebar diff + per-repo commit refresh)                                                     |
| `pendingGitSyncPaths`                       | `git`       | ❌              | File-watcher-observed paths that can trigger native Pi lifecycle git sync when eligible                                                              |
| `isGitSyncRunning` / `lastGitSyncAttemptAt` | `git`       | ❌              | Native git sync in-flight/retry state for watcher-gated Pi lifecycle flushes                                                                         |
| `selectedDiffPath`                          | `git`       | ❌              | Cross-component (Sidebar diff + EditorArea diff viewer)                                                                                              |
| `diffOriginalContent`                       | `git`       | ❌              | Async lifecycle (git diff load)                                                                                                                      |
| `diffModifiedContent`                       | `git`       | ❌              | Async lifecycle (git diff load)                                                                                                                      |
| `workspace`                                 | `workspace` | ❌              | Cross-component (entire app — Sidebar, EditorArea, cockpit, harness)                                                                                 |
| `directoryEntries`                          | `workspace` | ❌              | Cross-component (project tree + file ops)                                                                                                            |
| `expandedPaths`                             | `workspace` | ❌              | Cross-component (project tree + reveal operations)                                                                                                   |
| `projectSelectedPath`                       | `workspace` | ❌              | Controlled-view selection for project tree reveal/file creation flows.                                                                                |
| `per-session taskPath`                      | `sessions`  | ❌              | Async lifecycle (file-watcher task activation), cross-component (Pi panel + cockpit)                                                                 |
| `per-session diffSelection`                 | `sessions`  | ❌              | Cross-component (cockpit diff + EditorArea)                                                                                                          |
| `per-session reviewComments`                | `sessions`  | ❌              | Async lifecycle (operator review), cross-component (cockpit + EditorArea)                                                                            |
| `per-session overallByTurn`                 | `sessions`  | ❌              | Async lifecycle (operator review), cross-component (cockpit)                                                                                         |
| `per-session cockpit checklist/trace/plan content` | `sessions` | ❌        | Async lifecycle (task activation/artifact refresh), cross-component (cockpit checklist, trace, and plan tabs)                                          |
| `recents entries`                           | `recents`   | ❌              | Cross-component recently opened files list and picker ranking.                                                                                       |
| `createEntryRequest` / `deleteEntryRequest` | `modal`     | ❌              | Sidebar starts create/delete flows; modal components render/clear the request; thunks consume it.                                                    |
| `piRpc.sessions[*].status/activityLog/activeQuestion/error` | `piRpc` | ❌ | Pi Harness panel runtime state; selectors/components render status, activity, active questions, and diff payloads.                                    |
| `diffRecords.byId/order/bySessionId/byPath` | `diffRecords` | ❌            | Full before/after edit records shared by cockpit and Pi activity; session-scoped cleanup runs on Pi close/disconnect.                                |

### Local-state — deliberately not in Redux (single-component, no persistence)

| Value                                                      | Hook / Component                    | Why local                                                                     |
| ---------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| `isWhatsLeftExpanded`                                      | `App.tsx` `useState`                | Single-component toggle                                                       |
| `fileSearchQuery`, `fileSearchResults`, `isSearchingFiles` | `useFileSearch` `useState`          | Debounced view-only, no cross-component readers                               |
| `isFileSearchVisible`                                      | `useFileSearch` `useState`          | View-only search panel toggle                                                 |
| `expandedRepoRoots`                                        | `Sidebar.tsx` `useState`            | Diff-view-only collapse/expand presentation state; no cross-component readers |
| `dictationState`                                           | `useDictation` `useState`           | Speech-recognition state machine, fire-and-forget, no consumers               |
| `editWindow` state (selectedEditIdx, windowStart)          | `useEditWindow` `useState`          | Modal lifecycle for a single edit dialog                                      |
| `commitAndPush` notice/in-flight                           | `useCommitAndPushAction` `useState` | Single button's notice + busy state                                           |
| `panelResize` drag state                                   | `usePanelResize` `useState`         | Drag-in-progress, not persistent state                                        |
| `resolveGitHubUrl` result                                  | `useResolveGitHubUrl` `useState`    | Derived async; no state to share                                              |
| `monacoEditorsRef`, `monacoViewStatesRef`                  | `EditorArea` `useRef`               | Imperative editor handles                                                     |
| Editor tab `content` per-keystroke                         | `EditorArea` `useState`             | Local-first, debounced to `tabs/contentSaved` thunk                           |

**Out of slice (stays in `useState`/refs):**

- Pi Harness local UI state (typed prompt input, model/settings/session-tree picker visibility, compaction spinner, focus counter) — local to one surface.
- Imperative handles: `monacoEditorsRef`, `monacoViewStatesRef`, `markdownPreviewRef`, `activeTabIdRef`, `projectTreeRef`, `workspaceLayoutRef`, `fileSearchInputRef`
- `useDictation` state machine — self-contained, no consumers
- `useFileSearch` query/results — debounced view-only
- `useCommitAndPushAction` notice/in-flight — view-only
- `usePanelResize` — drag-in-progress only
- `isWhatsLeftExpanded` — local to one component
- Editor `tab.content` per-keystroke — see §Editor content rule

_(`workspaceError` was migrated to `uiPrefsSlice` during T053 V3 — see Redux table above.)_

---

## Action Naming

`<slice>/<eventVerbed>` — past tense for things that happened, imperative when the action is a command not yet committed.

Examples:

```
selection/taskOpened      selection/epicSelected
git/statusLoaded          git/statusLoadFailed
tabs/closed               tabs/activated
sessions/ended            sessions/diffSelected
harness/agentBusy          harness/agentIdle
workspace/directoryLoaded  uiPrefs/sidebarViewChanged
```

---

## Cross-Slice Events

Some actions concern multiple slices. Use `extraReducers` + `createAction` for actions that don't naturally belong to one slice:

- `sessions/ended` — `sessionsSlice` reducer + `harnessSlice` extraReducer
- `selection/taskOpened` — `selectionSlice` reducer + `uiPrefsSlice` extraReducer (sets `sidebarView = "tasks"`)
- (T056) `workspace/loaded` extraReducer in `selectionSlice` deleted — dead code. Selection validity is derived by validating selectors.

---

## Editor Content Rule (per-keystroke local-first)

- Each editor component holds **local** `useState` for in-progress content.
- On debounced autosave (350ms), dispatch `tabs/contentSaved({tabId, content})`.
- `isDirty` computed locally: `local !== savedContent`. Never stored in Redux.
- Open-from-disk / refresh dispatches `tabs/contentLoaded({tabId, content})`.

---

## Selectors

- One file per slice: `src/store/selectors/<slice>Selectors.ts`.
- Trivial selectors are inline arrow functions.
- Derived selectors use `createSelector` from `@reduxjs/toolkit`.
- **View-model selectors** format: `selectCommitButton(state) → {disabled, label, busy}`.
- All `disabled={…}` predicates become named selectors; components render the result verbatim.

---

## Side Effects

### Performance and event-backpressure rules

- **16ms UI-frame rule:** reducers, selectors, and synchronous frontend event handlers must not do work expected to exceed one frame. If a Redux action repeatedly appears as `perf/reduxSlowAction`, split/coalesce the event or move work out of the reducer/render path.
- **50ms backend-command rule:** Tauri commands expected to exceed ~50ms, spawn subprocesses, traverse directories recursively, parse large files, or do network work must be `async` commands and run blocking work via `tauri::async_runtime::spawn_blocking`.
- **Backend-event rule:** work triggered by backend events (`file-changed`, `directory-changed`, `git-metadata-changed`, `pi-rpc:*`) must have explicit backpressure: coalesce, debounce, throttle, latest-only cancellation, or a bounded queue.
- **Watcher-heavy-work rule:** file watcher routes must never dispatch unbounded expensive thunks directly. Every expensive watcher route needs a named throttle/debounce policy and tests.
- **Manual user actions are allowed to be immediate, not blocking.** They may bypass watcher throttles, but long-running work still belongs in backend jobs and should show UI loading state.
- Current event/performance audit: [event-performance-audit.md](event-performance-audit.md).

- Tauri `invoke` calls go inside thunks (`createAsyncThunk`).
- Tauri event subscriptions live in dedicated listener/hook modules:
  - `fileWatcherListener.ts` — subscribes to `file-changed` and `directory-changed`, dispatches per-route thunks via `computeFileWatchRoutes` and Pi RPC `.lock` task activation.
  - `usePiRpcEvents.ts` — subscribes to typed `pi-rpc:*` events for the active Pi panel session and writes Pi panel/cockpit facts.
    The file-watcher listener starts from `App.tsx` useEffect at app boot. These modules are not RTK listener middleware; they are plain async wrappers around `listen<T>(...)` and return unlisten functions.
- No redux-saga. Not justified by the complexity here.

---

## localStorage Persistence

Persistable uiPrefs (`sidebarWidth`, `piPanelHeight`, `hideDone`, `sidebarHidden`, `cockpitRailWidth`) are written to `localStorage` inline inside their reducer bodies in `uiPrefsSlice.ts`. The writes use a `persistPref(key, value)` helper defined at the top of the slice file. Initial state reads via `loadPref<T>(key, fallback)` at the top of the slice.

T172 removed the GUI-owned auto-commit preference. Native Pi lifecycle git sync now stages only harness/control operational paths; broader worktree/source auto-commit remains outside RepoHub GUI and may be handled by external hooks/config where configured. Production builds enable native Pi lifecycle git sync by default. Dev builds disable it by default; set `VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1` at dev launch only when intentionally testing that native sync path.

Inline `localStorage.setItem` in a reducer is a Redux purity nit, but localStorage is synchronous and deterministic; reducers stay observably pure for state transitions. The pattern is intentional — no custom persistence middleware is needed.

---

## Testing Strategy

- **Reducer tests:** pure `(state, action) => newState`. One test file per slice. No React.
- **Selector tests:** `selector(state) → expected`. One test file per selector module.
- **Thunk tests:** mock Tauri `invoke`, dispatch thunk, assert action sequence.
- **Component tests:** updated to wrap in `<Provider store={mockStore}>`.
- **Integration:** existing `App.test.tsx` smoke test stays with a real store.
- **Live visual smoke:** use the local HTTP bridge and targeted screenshot scripts documented in [dev-bridge.md](dev-bridge.md) when a test must drive local React state/Tauri runtime that Redux-only tests cannot reach. Production exposes a capture-only endpoint by default for app-owned screenshots; full production UI-driving bridge runs are explicit opt-in with `REPOHUB_SMOKE_BRIDGE=1`.

---

## Action Log (DEV MODE ONLY)

The action log is a **debug aid, never a runtime requirement**. It is enabled only in dev builds.

**Two-layer gating:**

1. **Frontend gate:** `actionLogMiddleware` registered only when `import.meta.env.DEV === true`.
2. **Backend gate:** Tauri command `append_state_log_line` gated on `cfg!(debug_assertions)`.

**Override knobs** (for rare manual flip, not advertised in main docs):

```js
localStorage.setItem("repohub-gui.state-log", "force-on"); // enable in release
localStorage.setItem("repohub-gui.state-log", "force-off"); // disable in dev
```

**Schema (when enabled):**

```jsonc
{
  "ts": "2026-05-09T18:30:00.123Z",
  "appSessionId": "uuid-stable-per-app-launch",
  "type": "git/statusLoaded",
  "payload": { "fileCount": 8, "branch": "main" },
  "digest": {
    "git.selectedDiffPath": "src/App.tsx",
    "git.fileCount": 8,
  },
  "duration_ms_since_prev": 142,
}
```

- **File path:** `<workspace_root>/.repohub-gui-state-log/<YYYY-MM-DD>.jsonl`
- **Rotation:** when current file exceeds 10 MB, rename to `<date>.<N>.jsonl`
- **Streaming coalescing:** high-frequency pi RPC stream actions (`piRpc/toolCallUpdate`, `piRpc/textReceived`, `piRpc/thinkingReceived`) are window-coalesced before writing JSONL. The log keeps one summary entry per short burst instead of one line per token/chunk.
- **Primary use:** developer/agent debugging of runtime behaviour, event ordering, and noisy/offender action types.
- **Tail active log:** `tail .repohub-gui-state-log/$(date +%F).jsonl` or `scripts/repohub-state-tail.sh [N]`

**Perf trace overlay (manual RCA):**

For release/dev freezes, enable the low-volume perf overlay separately from full action logging:

```js
localStorage.setItem("repohub-gui.perf-trace", "on");
// optional: full Redux action chain in release
localStorage.setItem("repohub-gui.state-log", "force-on");
```

This writes `perf/*` JSONL lines into the same `.repohub-gui-state-log` directory, including file-watcher events/routes, scheduled watcher dispatches, git status/diff/sync durations, Redux reducer actions over 16ms, and main-thread stalls over 80ms. Summarize latest chains with:

```bash
node scripts/perf-trace-graph.mjs .
```

**Quick offender scan (top action types by bytes in newest log):**

```bash
python3 - <<'PY'
import collections, json, pathlib
files = sorted(pathlib.Path('.repohub-gui-state-log').glob('*.jsonl'), key=lambda p: p.stat().st_mtime)
if not files:
    raise SystemExit('No state log files found')
path = files[-1]
counts = collections.Counter()
bytes_by_type = collections.Counter()
for line in path.open():
    obj = json.loads(line)
    t = obj.get('type', '?')
    counts[t] += 1
    bytes_by_type[t] += len(line)
print(path)
for t, n in bytes_by_type.most_common(12):
    print(f"{t}\tlines={counts[t]}\tbytes={n}")
PY
```

---

## File Watcher (T055)

The file watcher replaces the 3-second polling interval with event-driven filesystem change
detection. A Rust-side watcher (`notify` + `notify-debouncer-mini`) monitors the workspace
root recursively and emits Tauri events on actual filesystem changes; the frontend listener
routes each event to existing thunks. No polling. No new Redux actions or reducers.

### Rust-side watcher (`src-tauri/src/file_watcher.rs`)

- **Crate:** `notify-debouncer-mini` (100ms per-path debounce window).
- **Startup:** backend-only, once at app init in `lib.rs::setup()`. No runtime workspace switch.
- **Events:** `file-changed { path, kind }`, `directory-changed { path, kind }`, and `git-metadata-changed { path, kind }`.
- **Symlinks:** followed (the `notify` default).
- **Tear-down:** drop of managed state on app close stops the watcher thread.

### Ignore-pattern list

Hardcoded path-component matching (no regex). No events emitted for paths under these
directories or matching these file names:

```
.git/  node_modules/  dist/  coverage/  .repohub-gui-state-log/  target/
__pycache__/  .pytest_cache/  .idea/  .vscode/  .DS_Store  .next/  build/
```

`.git/` has a narrow exception for metadata that changes git status/diff without touching working-tree files. The watcher emits `git-metadata-changed` for `.git/index`, `.git/HEAD`, `.git/packed-refs`, `.git/refs/**`, `.git/logs/HEAD`, and worktree metadata under `.git/worktrees/<name>/HEAD`, `.git/worktrees/<name>/index`, and `.git/worktrees/<name>/logs/HEAD` in the workspace root repo and nested `repos/*` repos. Noisy internals such as `.git/objects/**`, hooks, config, and worktree `gitdir` files remain ignored.

### Frontend listener (`src/store/fileWatcherListener.ts`)

Single Tauri event subscription with promise-serialised StrictMode safety and a
plan-and-dispatch pattern. 50ms per-dispatch-target coalesce collapses
burst writes (e.g. `git checkout` of 50 files) into one trailing-edge dispatch per thunk.

**Routing table (event → thunk):**

| Event + match                                                      | Dispatch                                                                         |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| non-noisy `file-changed` under workspace root but outside `repos/` | `gitSyncPathMarked()` (debounced/coalesced pending native sync path)             |
| `git-metadata-changed` for allowed `.git` metadata                 | 1000ms-debounced `loadAllGitStatus({ background: true })` + selected diff reload |
| `file-changed` on a tab's underlying path                          | `refreshOpenCleanTabsFromDisk()`                                                 |
| `file-changed` on `epics/**/checklist.md`, `plan.md`, `trace.md`   | `refreshWorkspaceSummary()`                                                      |
| `file-changed` on any path in workspace while Diff is open         | `loadAllGitStatus()`                                                             |
| `file-changed` on an open git-diff tab path                        | `loadDiff({ path, openTabs })`                                                   |
| `directory-changed` inside `expandedPaths`                         | `ensureDirectoryLoaded({ path, forceRefresh: true, silent: true })`              |
| `directory-changed` on workspace-root child                        | `refreshWorkspaceSummary()`                                                      |

### A14 conformance

The file-watcher listener follows A14 identically to the harness listener: dispatches only
per-domain data writes (workspace, tabs, git). Pending native sync tracking is a git-domain fact:
file changes mark `git.pendingGitSyncPaths`, while Pi lifecycle events call a git thunk that flushes
only eligible pending paths. UI-state actions (`userTabActivated`, `userTabClosed`,
`userLiveSessionChanged`, `userTaskOpened`, `userSelectionCleared`, `userCockpitShown`, `userCockpitHidden`)
are forbidden. Failures from file-watcher-triggered IO may surface via the
`workspaceErrorSet` carve-out (audit Finding 1), and native git sync failures surface as persistent
notifications.

### Action log impact

The `actionLog.ts` EXCLUDED_PATTERNS was trimmed to `["harness/refreshTouchedFiles"]`.
Formerly-excluded poll-driven actions (`workspace/refreshProjectTree`,
`tabs/refreshOpenCleanTabsFromDisk`, `workspace/ensureDirectoryLoaded`) are now rare and
meaningful — dispatched only on actual filesystem changes.

---

## Per-Slice logDigest Interface

Each slice optionally exports:

```ts
export const logDigest = (state: SliceState): Record<string, unknown> => ({
  /* ... */
});
```

Per-slice `serializePayload` for actions with bulky payloads:

```ts
// Example: tabs/contentSaved strips content, only logs {tabId, sizeBytes}
```

---

## Concrete Example: Adding a feature to an existing slice

1. Add a new reducer to the slice file.
2. Add the corresponding selector (trivial or `createSelector`).
3. If it needs IO, add/create a thunk.
4. If it crosses slices, use `extraReducers`.
5. Update component to use `useAppSelector` + `useAppDispatch`.
6. Write tests: reducer transitions, selector output, thunk action sequence.

---

## T065 — Cockpit auto-select policy as derivation (selector + hook pattern)

`TaskCockpitPane` held a 38-line `useEffect` with three `useRef`s implementing a **policy**: "when live-diff is on, select the newest file; when newest changes, follow it; when neither, leave selection alone." This policy is pure state derivation, not component concern.

**Pattern:** extract policy to a memoized selector + a thin custom hook that watches it and dispatches when desired ≠ current:

```ts
// store/selectors/cockpitSelectors.ts
export const selectDesiredCockpitDiff = createSelector(
  [selectVisibleTurnsForLiveSession, selectCockpitDiffSelection],
  (turns, currentSelection) => {
    /* pure derivation */
  },
);

// hooks/useCockpitAutoSelect.ts
export function useCockpitAutoSelect(liveCockpitSessionId: number | null) {
  const dispatch = useAppDispatch();
  const desired = useAppSelector(selectDesiredCockpitDiff);
  const current = useAppSelector(selectCockpitDiffSelection);
  useEffect(() => {
    if (liveCockpitSessionId === null) return;
    if (sameSelection(desired, current)) return;
    dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection: desired }));
  }, [desired, current, liveCockpitSessionId, dispatch]);
}
```

- Zero refs, zero local state.
- The selector is pure → testable with fixture data.
- The hook dispatches one action (`cockpitDiffSelected`) when derived state differs from actual state.
- Aligns with A13: derivation lives in the selector, not at N dispatch sites.

### Review-panel auto-open (Path B: thunk)

The review-panel auto-open ("open panel when first comment is added") was similarly a `useRef`-mediated `useEffect`. It was replaced with a thunk (`store/thunks/reviewThunks.ts → addReviewComment`) that dispatches `reviewCommentAdded` + `cockpitRailPanelSet("review")` + `cockpitRailExpandedSet(true)` as a single logical user event. Zero refs, zero effects, one dispatch call site.
