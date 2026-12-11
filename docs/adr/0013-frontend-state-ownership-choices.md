# 0013. Frontend state stays in its single owner

Related guide: [state architecture](../state-architecture.md).

## Context

Frontend facts get duplicated into component state, Redux and module caches, and then disagree.

## Decision

- **Selectors validate selection.** Selection validity is derived: selectors return null when the stored ID or path is absent from `workspace.summary`. Cleanup dispatches at many call sites (`epicToggled`, `taskBrowsed(null)`, `selectionCleared`) were replaced by this.
- **Model catalog.** `modelChoices` is one imperative resource home for non-persisted catalog facts and native IO interests. React reads it directly and never mirrors it into component or Redux state. One context lives for the frontend app session, with no expiry, persistence, timers, polling or startup discovery. Rows never certify current access. Reopen retries only incomplete or failed sources, Refresh keeps compatible rows, auth invalidation discards all, and integration changes keep only same-workspace general results. External CLI changes with no event need Refresh.
- **Git status runtime.** Thunk calls share one scan and independent failure episodes for the whole app session; Redux stays the only owner of visible facts and admission state.
- **Kanban cards and briefs.** The board's cards come from one module-level selector over `workspace.summary`, so a hidden and reopened board recomputes nothing for the same summary. Cockpit derives only its linked task's card. Each task's selected brief is cached outside Redux under its absolute task path and reused only while the slug and every brief candidate string are identical, because a full refresh replaces every task object with equal values; another workspace root never matches. Each new summary drops entries for paths it no longer contains, so the cache holds at most one entry per live task. Candidates are cleaned in order and cleaning stops at the first useful one, which cannot change the selection. There is no time-based expiry.
- **Static diff.** The activity history and streaming preview use a lightweight static diff that renders only changed hunks, to avoid mounting Monaco for every entry.
- **Checklist parsing** uses exact section matching, because the harness guarantees the checklist format, instead of fuzzy heuristics.

## Consequences

- New state needs one owner. Do not add a second copy of a fact for convenience.

## Code location

- `src/features/workspace/state/selectionSelectors.ts` — `selectSelectedEpicId`
- `src/features/session-interaction/adapters/modelChoices.ts`
- `src/features/git/state/gitThunks.ts` — `statusRuntime`
- `src/features/kanban/model/kanbanBoard.ts` — `deriveKanbanCard`, `retainTaskBriefs`
- `src/features/kanban/state/kanbanCardSelectors.ts` — `selectKanbanCards`
- `src/features/cockpit/state/cockpitSelectors.ts` — `selectCockpitKanbanCard`
- `src/features/session-interaction/ui/PiStaticDiffViewer.tsx`
- `src/shared/documents/checklist-parser.ts`
