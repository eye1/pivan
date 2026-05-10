# RepoHub GUI — State Architecture (post-T053)

**Date:** 2026-05-09
**Task:** T053 — Redux State Architecture Migration

This document is the canonical reference for the Redux Toolkit state architecture established in T053. Future agents making state-touching changes should consult this before implementation.

---

## Slice Boundaries

Seven slices. One file per slice, single-responsibility.

| Slice | Owns | Replaces |
|---|---|---|
| `harnessSlice` | `sessionStatuses`, `sessionActivity` | `useTerminalHarness` (state portion) + `harness/activity.ts` |
| `sessionsSlice` | per-session `{taskPath, cockpitDiffSelection, liveDiffEnabled, reviewComments, overallByTurn}` | `useCockpitSessionState`, `useReviewComments`, `terminalSessionTaskPaths` |
| `selectionSlice` | `epicId`, `taskPath`, `browsedPath` | `useSelectionState` |
| `tabsSlice` | `openTabs`, `activeTabId`, per-tab `markdownMode` | `useTabs` (state portion) |
| `gitSlice` | `gitStatus`, `selectedDiffPath`, `diffOriginalContent`, `diffModifiedContent`, loading/notice state | `useGitDiff` (state portion) |
| `workspaceSlice` | `workspace`, `directoryEntries`, `expandedPaths`, `loadingDirectories` | `useWorkspaceTree` (state portion) |
| `uiPrefsSlice` | `sidebarView`, `sidebarWidth`, `terminalHeight`, `hideDone`, `isCockpitRailExpanded`, `activeCockpitRailPanel`, `sidebarHidden`, `autoCommitEnabled` | `useUiPreferences`, `useAutocommitMode` |

**Out of slice (stays in `useState`/refs):**
- Modal local state (`createEntryRequest`, `deleteEntryRequest`) — local to one component
- Imperative handles: `monacoEditorsRef`, `monacoViewStatesRef`, `markdownPreviewRef`, `activeTabIdRef`, `projectTreeRef`, `workspaceLayoutRef`, `fileSearchInputRef`
- `useDictation` state machine — self-contained, no consumers
- `useFileSearch` query/results — debounced view-only
- `useCommitAndPushAction` notice/in-flight — view-only
- `usePanelResize` — drag-in-progress only
- `workspaceError` banner — UI-only error display
- `isWhatsLeftExpanded` — local to one component
- Editor `tab.content` per-keystroke — see §Editor content rule

---

## Action Naming

`<slice>/<eventVerbed>` — past tense for things that happened, imperative when the action is a command not yet committed.

Examples:
```
selection/taskOpened      selection/epicToggled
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
- `workspace/loaded` — multiple slices reset their selection-derived state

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

- Tauri `invoke` calls go inside thunks (`createAsyncThunk`).
- Tauri event subscriptions go in **listener middleware** (`createListenerMiddleware`).
- No redux-saga. Not justified by the complexity here.

---

## localStorage Persistence

`uiPrefsSlice` writes to `localStorage` via custom middleware subscribing to `uiPrefs/*` actions. Keys match existing `*_STORAGE_KEY` constants for migration compatibility.

---

## Testing Strategy

- **Reducer tests:** pure `(state, action) => newState`. One test file per slice. No React.
- **Selector tests:** `selector(state) → expected`. One test file per selector module.
- **Thunk tests:** mock Tauri `invoke`, dispatch thunk, assert action sequence.
- **Component tests:** updated to wrap in `<Provider store={mockStore}>`.
- **Integration:** existing `App.test.tsx` smoke test stays with a real store.

---

## Action Log (DEV MODE ONLY)

The action log is a **debug aid, never a runtime requirement**. It is enabled only in dev builds.

**Two-layer gating:**

1. **Frontend gate:** `actionLogMiddleware` registered only when `import.meta.env.DEV === true`.
2. **Backend gate:** Tauri command `append_state_log_line` gated on `cfg!(debug_assertions)`.

**Override knobs** (for rare manual flip, not advertised in main docs):
```js
localStorage.setItem("repohub-gui.state-log", "force-on");   // enable in release
localStorage.setItem("repohub-gui.state-log", "force-off");  // disable in dev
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
    "git.fileCount": 8
  },
  "duration_ms_since_prev": 142
}
```

- **File path:** `<workspace_root>/.repohub-gui-state-log/<YYYY-MM-DD>.jsonl`
- **Rotation:** when current file exceeds 10 MB, rename to `<date>.<N>.jsonl`
- **Agent debugging recipe:** `tail .repohub-gui-state-log/$(date +%F).jsonl` or `scripts/repohub-state-tail.sh [N]`

---

## Per-Slice logDigest Interface

Each slice optionally exports:
```ts
export const logDigest = (state: SliceState): Record<string, unknown> => ({ /* ... */ });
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
