# RepoHub — Agent Codebase Guide

Use this guide after the compact [`repohub-gui-overview.md`](repohub-gui-overview.md) when a task needs codebase orientation, ownership boundaries, app-surface structure, or runtime architecture context.

## System requirements

### End user production build

The production `.app` bundle is self-contained. The user's system only needs:

| Requirement                                               | Why                                                   |
| --------------------------------------------------------- | ----------------------------------------------------- |
| `pi` CLI in PATH or under `~/.nvm/versions/node/*/bin/pi` | Pi Harness panel starts `pi --mode rpc` subprocesses. |
| `git` in PATH                                             | Git diff panel, commit-and-push, branch detection.    |
| macOS                                                     | Primary supported platform.                           |

### Development

Additional tools are required to build from source:

| Requirement   | Why                                                             |
| ------------- | --------------------------------------------------------------- |
| Node.js + npm | Vite dev server, TypeScript compilation, frontend dependencies. |
| Rust + Cargo  | Tauri backend compilation.                                      |

## Codebase map

**Frontend:** React 19 + TypeScript + Vite with Monaco editor, react-arborist, and react-markdown.
**Backend:** Rust via Tauri 2 for Pi RPC subprocess integration, file watching, filesystem work, and native git operations.
**Tests:** Vitest for frontend/unit coverage; Rust tests/clippy/build via Cargo.

```text
src/
├── App.tsx, App.css       ← app shell + global styles
├── main.tsx               ← ReactDOM entry and providers
├── types.ts, utils.ts     ← shared types and pure utilities
├── vite-env.d.ts          ← Vite ambient types
├── sharedComponents.tsx   ← shared leaf UI
├── assets/, styles/       ← static assets and shared CSS modules
├── surfaces/              ← one surface component per file
│   ├── Sidebar.tsx
│   ├── EditorArea.tsx
│   ├── PiSessionPanel.tsx      ← Pi session shell/provider + Sidebar list/Cockpit dock
│   └── TaskCockpitPane.tsx
├── components/            ← sub-components scoped to specific surfaces
├── lib/                   ← pure non-React logic modules
├── harness/               ← cockpit/session activity logic; pure, no UI side effects
├── parsers/               ← markdown parsing, path helpers, status extraction
├── hooks/                 ← custom React hooks, one lifecycle per file
├── services/              ← typed Tauri invoke() wrappers
├── store/                 ← Redux Toolkit slices, selectors, listeners, thunks
├── types/                 ← domain-specific TypeScript type modules
└── __tests__/             ← Vitest suite, mirrors src/ structure

src-tauri/src/
├── lib.rs, main.rs        ← bootstrap + thin Tauri command delegation
├── *_ops.rs               ← Rust command domains: workspace, git, Pi RPC,
│                             session IDs, CI monitor, memory, prerequisites,
│                             screenshot capture, and related task operations
├── dev_bridge.rs          ← development bridge command server for smoke/assertions
├── dictation.rs           ← dictation support helpers
├── exec_env.rs            ← subprocess environment/path resolution helpers
├── file_watcher.rs        ← filesystem watcher integration
├── state_log.rs           ← append-only state/change logging helpers
├── single_instance.rs     ← app single-instance guard
└── task_metadata.rs       ← task metadata parsing
```

## Ownership rules

### Frontend

| Category      | Rule                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| `App.tsx`     | Shell composition and cross-surface wiring only. No domain state, transport logic, or lifecycle ownership.      |
| `surfaces/`   | One surface per file. Compose sub-components from `components/`; do not absorb their internals.                 |
| `components/` | Surface-scoped sub-components. Single responsibility; do not own unrelated lifecycle.                           |
| `lib/`        | Pure non-React logic. No `import React`, no JSX.                                                                |
| `hooks/`      | One React lifecycle per file. Never own UI rendering or Tauri transport.                                        |
| `harness/`    | Pure cockpit/session activity logic. No UI, no side effects.                                                    |
| `parsers/`    | Pure parsing functions. No React or Tauri transport.                                                            |
| `services/`   | Typed `invoke()` wrappers only. No React state or orchestration.                                                |
| `store/`      | Redux Toolkit state, selectors, listener middleware, and thunks. Keep UI intent and runtime facts separated.    |
| `styles/`     | Shared styling assets only; do not hide component ownership or lifecycle behavior in CSS changes.               |
| `types/`      | Domain-specific TypeScript types. Keep broad app-level shared types in `types.ts` unless a domain split exists. |

### Rust

| Category             | Rule                                                                 |
| -------------------- | -------------------------------------------------------------------- |
| `lib.rs`             | Bootstrap, plugin wiring, and thin command delegation only.          |
| `*_ops.rs`           | One domain per file; avoid cross-domain imports between ops modules. |
| `single_instance.rs` | Single-instance lock only.                                           |
| `task_metadata.rs`   | Task metadata parsing helpers only.                                  |

### Practical guardrails

- New sub-components go in `components/`.
- New pure logic goes in `lib/`, `harness/`, or `parsers/`.
- If a surface starts owning a second unrelated lifecycle, split a focused hook/component pair.
- If a hook grows domain logic that is not React state, move that logic to `harness/` or `parsers/`.
- New `invoke()` calls go through `services/`; do not call raw invoke from components.
- New pure logic should usually have a Vitest test in `src/__tests__/`.
- Update this guide only when a new category of code appears or a boundary rule changes.

## Workspace model

`scan_current_workspace` reads the harness workspace and returns a `WorkspaceSummary`:

- **Epics** — each `epics/E**/` becomes an `EpicSummary`.
- **Tasks** — each `T**/` inside an epic becomes a `TaskSummary` with status/progress parsed from the latest checklist.
- **Repos** — each child under `repos/` becomes a `RepoSummary`.

The GUI re-scans the workspace at startup, on window focus, and from file-watcher events. The Rust file watcher is the canonical refresh source for task artifacts, clean open tabs, project tree changes, git status refreshes, selected `.git` metadata changes, and pending native git sync path tracking.

Checklist parsing reads status from the first `**Status:** ...` or `## Status: ...` line and progress from the first number in `**Progress:** ...`.

## UI layout and surfaces

```text
┌──────────────┬────────────────────────────────────────┐
│   Sidebar    │         Editor / Cockpit / Kanban       │
│ tasks/files/ │   Cockpit Session tab hosts Pi Harness  │
│ diff/pi tabs │                                        │
└──────────────┴────────────────────────────────────────┘
```

The Sidebar width is user-resizable and persisted as a UI preference. Pi session navigation lives in the Sidebar Pi Sessions tab; the full Pi Harness UI is docked in the Cockpit Session tab.

### Sidebar views

| View        | Purpose                                                        |
| ----------- | -------------------------------------------------------------- |
| Tasks       | Epic/task tree with status badges; opens task artifacts.       |
| Files       | Project tree with expand/collapse and fuzzy search.            |
| Diff        | Changed-file list and read-only git diffs.                     |
| Pi Sessions | Active Pi RPC session list with select, rename, close controls. |

### Editor tab variants

`OpenTab` is a discriminated union in `types.ts`. Rendering must branch on `kind`, not string matching on `id`.

| `kind`          | Behavior                                               |
| --------------- | ------------------------------------------------------ |
| `project-file`  | Editable file with debounced autosave.                 |
| `task-artifact` | Read-only markdown opened from task sidebar.           |
| `live-cockpit`  | Singleton read-only cockpit tab (`task-cockpit:live`). |
| `git-diff`      | Read-only git diff against `HEAD`.                     |
| `agent-diff`    | Per-file agent edit diff from cockpit activity.        |

### Diff rendering limits

RepoHub uses static React diff tables instead of Monaco diff editors for read-only git/agent diffs. Large payloads should fail closed to metadata, not build huge render trees.

| Surface              | Limit                                                               | Behavior                                 |
| -------------------- | ------------------------------------------------------------------- | ---------------------------------------- |
| `ReadOnlyDiffViewer` | 20,000 combined original+modified lines or 1,500,000 combined chars | Shows a large-diff note.                 |
| `PiStaticDiffViewer` | 160 preview rows and 24,000 chars per side                          | Shows a truncated preview note.          |
| Agent edit tabs      | 5 visible edit chips per window                                     | Older/newer controls page through edits. |

## Live cockpit model

The cockpit is a singleton tab with a first **Session** tab for the live Pi Harness plus read-only task/activity tabs:

- **Session** — full live/selected Pi Harness UI: activity feed, prompt/input, questions, model/settings/session-tree controls, slash commands, autocomplete, and focus handling.
- **General** — latest assistant markdown, failed tool calls, docs read, collapsed non-file tool-call entries.
- **Checklist** — parsed active checklist.
- **Trace** — parsed trace checkpoints.
- **Plan** — task plan markdown.
- **Diff** — cockpit turn timeline and selected edit diff.

Cockpit visibility is user-driven (`uiPrefsSlice.cockpitVisible`). Harness events do not open, hide, or retarget the UI. When visible, cockpit content is derived from the live Pi RPC session's data via selectors. See A14 in [`state-architecture.md`](state-architecture.md#a14--harness-updates-per-session-data-user-updates-ui-state-the-two-layers-never-cross-t057).

## Pi RPC sessions and live-follow

Each Pi tab starts `pi --mode rpc` through the Rust `pi_rpc_start_session` path. The backend assigns a numeric cockpit session ID for GUI state while the Pi RPC UUID remains the stdin/RPC routing key.

There is no embedded terminal support: no PTY commands, no xterm surface, no terminal-output events, and no shell tab list.

Kanban-started Pi RPC sessions store explicit task context in `harnessSlice.piRpcSessionContextByCockpitId[sid]`; cockpit selectors prefer that context so heuristic activity cannot retarget the session. Manual Pi sessions use fallback `sessionsSlice.byId[sid].taskPath`. File-watcher `.lock` events can activate a task only for the live registered Pi RPC cockpit session and only when they do not conflict with explicit Kanban context.

Clicking an individual Pi session row in the Sidebar Pi Sessions tab is an explicit user navigation intent: it selects that live session, shows the Cockpit Session rail, activates the singleton Cockpit tab, and clears any Kanban overlay so the clicked session is visible. The top-level Sidebar Pi Sessions tab/icon remains view-only; it changes only the sidebar view and does not open or retarget Cockpit.

## Event-source summary

The complete contract is in [`integration-event-sources.md`](integration-event-sources.md). The supported runtime sources are:

| Source                        | Effect                                                              |
| ----------------------------- | ------------------------------------------------------------------- |
| Pi prompt/RPC activity        | Starts Pi session running state and cockpit turn facts.             |
| `pi-rpc:done` / idle          | Closes the current cockpit turn.                                    |
| `pi-rpc:file-editing`         | Sets `editingNowPath` for cockpit activity.                         |
| `pi-rpc:file-edited`          | Records edit/write diff facts and refreshes touched open tabs.      |
| `.lock` watcher event         | Activates task only for the live registered Pi RPC cockpit session. |
| Task artifact watcher event   | Refreshes loaded cockpit checklist/trace/plan.                      |
| Non-noisy file watcher event  | Marks pending native git sync paths.                                |
| `.git` metadata watcher event | Debounces git status and diff refresh.                              |

No external event type may open, hide, retarget, or activate a UI surface.

## Pi session shell and Harness key files

| File                              | Purpose                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `src-tauri/src/pi_rpc_ops.rs`     | RPC subprocess manager, event parsing, command translation, edit-location capture. |
| `src/surfaces/PiSessionPanel.tsx` | Pi session shell/provider, Sidebar session list, Cockpit harness dock, dev-bridge open/send routing. |
| `src/surfaces/PiHarnessPanel.tsx` | Activity feed, prompt, model/settings/session tree controls.                                      |
| `src/store/slices/piRpcSlice.ts`  | Multi-session Pi runtime state.                                                                    |
| `src/services/piRpc.ts`           | Typed Tauri invoke wrappers.                                                       |
| `src/hooks/usePiRpcEvents.ts`     | Tauri event subscriptions and routing.                                             |
| `src/lib/pi.ts`                   | Pure panel/RPC helper functions.                                                   |

## Kanban UI surface

The Kanban board is the app landing surface on fresh launch/restart. `EditorArea.tsx` anchors a singleton board tab (`__kanban-empty-anchor__`) and renders `KanbanBoardPane` when no other tab is active. The surface is composed of a board pane plus focused sub-components, with all scheduling/transition/autonomy logic in `lib/` and the orchestration in thunks. The `kanban.md` parser is Rust-side so parsed metadata is already present on `TaskSummary.kanban` before any UI renders.

| Layer                                 | File                                              | Purpose                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Board pane (surface)                  | `src/components/KanbanBoardPane.tsx`              | Lane/column board, filter toolbar; mounts the card view, detail rail, start dialog, and transition modal. Rendered by `EditorArea.tsx` as the landing surface.                                                                                                                                                           |
| Card view                             | `src/components/kanban/KanbanCardView.tsx`        | Card rendering and signal badges (live-cockpit traceability, CI).                                                                                                                                                                                                                                                        |
| Card detail rail                      | `src/components/kanban/KanbanDetailRail.tsx`      | Card detail: parsed `kanban.md` metadata, autonomy-policy display, dispatcher start/resume controls, branch/PR snapshot, transition entry point.                                                                                                                                                                         |
| Filters                               | `src/components/kanban/KanbanFilters.tsx`         | Reusable filter toggle used by the board toolbar.                                                                                                                                                                                                                                                                        |
| Start dialog (HITL gates + overrides) | `src/components/kanban/KanbanStartTaskDialog.tsx` | Start-task confirmation; selects HITL gates (QA manual smoke, Review/PR approval) and optional Pi session overrides (model, thinking level).                                                                                                                                                                             |
| Transition dialog                     | `src/components/kanban/KanbanTransitionModal.tsx` | Lane transition / pushback form.                                                                                                                                                                                                                                                                                         |
| Board UI helpers                      | `src/components/kanban/kanbanBoardUi.ts`          | Status options, lane labels, transition-draft helpers, metadata text. Pure UI helpers.                                                                                                                                                                                                                                   |
| Board logic                           | `src/lib/kanbanBoard.ts`                          | Lanes, card derivation, guardrail status. Pure lib.                                                                                                                                                                                                                                                                      |
| Autonomy policy                       | `src/lib/kanbanAutonomy.ts`                       | Builds the autonomy policy (allowed/forbidden actions, stop conditions, compact safety gates) from `KanbanMetadata`. Pure lib.                                                                                                                                                                                           |
| Transition logic                      | `src/lib/kanbanTransition.ts`                     | Transition lanes, validation, transition-file builder. Pure lib.                                                                                                                                                                                                                                                         |
| Branch/PR snapshot                    | `src/lib/kanbanBranchPr.ts`                       | Branch/PR label snapshot shown in card detail. Pure lib.                                                                                                                                                                                                                                                                 |
| Workflow eligibility                  | `src/lib/kanbanWorkflow.ts`                       | Start-workflow eligibility (finalization/terminal-status guards). Pure lib.                                                                                                                                                                                                                                              |
| Scheduler                             | `src/lib/kanbanScheduler.ts`                      | Dispatcher eligibility, session traceability, run-state formatting, run-id; re-exports policy/metadata-writer/prompt-template entry points. Pure lib.                                                                                                                                                                    |
| Scheduler policy                      | `src/lib/kanbanSchedulerPolicy.ts`                | HITL-gate normalization, effective scheduler request. Pure lib.                                                                                                                                                                                                                                                          |
| Scheduler types                       | `src/lib/kanbanSchedulerTypes.ts`                 | Run states, HITL-gate / session-override types. Pure lib.                                                                                                                                                                                                                                                                |
| Metadata writer                       | `src/lib/kanbanMetadataWriter.ts`                 | Builds `kanban.md`/`trace.md` content for scheduler state writes and finalization assertions. Pure lib.                                                                                                                                                                                                                  |
| Prompt template                       | `src/lib/kanbanPromptTemplate.ts`                 | Dispatcher prompt and PR-body backlink builder. Pure lib.                                                                                                                                                                                                                                                                |
| Thunks                                | `src/store/thunks/kanbanThunks.ts`                | `applyKanbanTransition`, `startKanbanSchedulerDispatcher`, `resumeKanbanSchedulerDispatcher`; orchestrate kanban/trace file writes, Pi RPC session start, and Kanban context registration.                                                                                                                               |
| Dispatcher session context            | `src/store/slices/harnessSlice.ts`                | `piRpcSessionContextByCockpitId` — explicit Kanban task context keyed by numeric cockpit session ID, registered by the start thunk via `piRpcSessionRegistered`; cockpit selectors prefer it over heuristic activity. See [`state-architecture.md`](state-architecture.md) for the slice rule; do not duplicate it here. |
| `kanban.md` parser                    | `src-tauri/src/task_metadata.rs`                  | `read_task_kanban_metadata` / `parse_kanban_metadata` parse `vN/kanban.md` (scheduler, HITL gates, guardrails, transitions, pushback) into `KanbanMetadata`, surfaced on `TaskSummary.kanban`. Rust domain file.                                                                                                         |
| Workspace helper                      | `scripts/kanban_session_transition.py`            | Phase/lane transition helper for `kanban.md` updates invoked by task runs.                                                                                                                                                                                                                                               |

Ownership notes for this surface:

- The board pane lives under `components/` (not `surfaces/`) because it is mounted inside the editor area as the landing tab rather than being a top-level shell surface like the Sidebar or Pi session shell.
- Kanban logic is pure and lives in `lib/kanban*.ts`; UI sub-components under `components/kanban/` consume it and never duplicate scheduling/transition rules.
- Autonomy/HITL-gate state is authored into `kanban.md`, parsed by the Rust parser, and read back through `TaskSummary.kanban`; the UI displays and transitions it but does not re-derive the canonical rules.
- Dispatcher session context follows the same harness-fact/user-fact boundary as the rest of the Pi RPC surface — see [`state-architecture.md`](state-architecture.md) rather than restating the rule here.

## State ownership and restart philosophy

Pi RPC and file-watcher facts own live cockpit data. The GUI intentionally does not persist an active task across restarts. On startup, task selection is blank and the editor lands on the Kanban board projection until user or live-session activity says otherwise.

Persisted UI preferences are deliberately limited to preference-like values such as hidden done tasks, sidebar visibility/width, and default Pi model/thinking preferences. Do not add localStorage keys for active task/epic/session selection; that would recreate stale phantom state after restart.

## Removed runtime paths

Do not reintroduce these removed integration paths:

- embedded PTY/xterm terminals;
- HTTP event ingestion from scripts, Claude Code, Pi CLI/non-RPC sessions, or shell processes;
- `.repohub-gui-bridge*.json` discovery files;
- `.claude/bin/rh-gui-emit`;
- `POST /api/harness/event` and `harness-activity` Tauri events;
- `RH_GUI_TERMINAL_SESSION_ID` threading;
- `.pi/extensions/repohub-gui-bridge.ts` GUI event emission;
- hook-spawned GUI git lifecycle notifications.

## What this guide intentionally routes elsewhere

- Redux/state rules and the full state-boundary table — [`state-architecture.md`](state-architecture.md).
- Pi RPC/file watcher/native git event catalog — [`integration-event-sources.md`](integration-event-sources.md).
- Dev bridge and screenshot smoke commands — [`dev-bridge.md`](dev-bridge.md).
- Release-note fragments and release-cut workflow — [`release-notes.md`](release-notes.md).
- Debugging blank windows/HMR/cursor jumps/stale process groups — [`gotchas.md`](gotchas.md).
