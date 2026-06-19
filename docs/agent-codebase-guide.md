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
│   ├── PiSessionPanel.tsx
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
│   Sidebar    │         Editor / Cockpit tabs           │
│  tasks/files │                                         │
│    / diff    │                                         │
├──────────────┴────────────────────────────────────────┤
│              Pi RPC session panel (tabs)               │
└────────────────────────────────────────────────────────┘
```

Sidebar and Pi panel dimensions are user-resizable and persisted as UI preferences.

### Sidebar views

| View  | Purpose                                                  |
| ----- | -------------------------------------------------------- |
| Tasks | Epic/task tree with status badges; opens task artifacts. |
| Files | Project tree with expand/collapse and fuzzy search.      |
| Diff  | Changed-file list and read-only git diffs.               |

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

The cockpit is a read-only singleton tab. It can show these task tabs:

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

Clicking a Pi tab dispatches one user fact (`userLiveSessionChanged(sid)`). It does not change sidebar selection or active editor tabs. The cockpit re-derives content from the new live session if the user has opened it.

## Event-source summary

The complete contract is in [`integration-event-sources.md`](integration-event-sources.md). The supported runtime sources are:

| Source                        | Effect                                                              |
| ----------------------------- | ------------------------------------------------------------------- |
| Pi prompt/RPC activity        | Starts Pi panel running state and cockpit turn facts.               |
| `pi-rpc:done` / idle          | Closes the current cockpit turn.                                    |
| `pi-rpc:file-editing`         | Sets `editingNowPath` for cockpit activity.                         |
| `pi-rpc:file-edited`          | Records edit/write diff facts and refreshes touched open tabs.      |
| `.lock` watcher event         | Activates task only for the live registered Pi RPC cockpit session. |
| Task artifact watcher event   | Refreshes loaded cockpit checklist/trace/plan.                      |
| Non-noisy file watcher event  | Marks pending native git sync paths.                                |
| `.git` metadata watcher event | Debounces git status and diff refresh.                              |

No external event type may open, hide, retarget, or activate a UI surface.

## Pi Harness panel key files

| File                              | Purpose                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `src-tauri/src/pi_rpc_ops.rs`     | RPC subprocess manager, event parsing, command translation, edit-location capture. |
| `src/surfaces/PiSessionPanel.tsx` | Pi tab/session panel shell.                                                        |
| `src/surfaces/PiHarnessPanel.tsx` | Activity feed, prompt, model/settings/session tree controls.                       |
| `src/store/slices/piRpcSlice.ts`  | Multi-session Pi panel state.                                                      |
| `src/services/piRpc.ts`           | Typed Tauri invoke wrappers.                                                       |
| `src/hooks/usePiRpcEvents.ts`     | Tauri event subscriptions and routing.                                             |
| `src/lib/pi.ts`                   | Pure panel/RPC helper functions.                                                   |

## State ownership and restart philosophy

Pi RPC and file-watcher facts own live cockpit data. The GUI intentionally does not persist an active task across restarts. On startup, task selection is blank and the editor lands on the Kanban board projection until user or live-session activity says otherwise.

Persisted UI preferences are deliberately limited to preference-like values such as hidden done tasks, sidebar visibility/width, and Pi panel height. Do not add localStorage keys for active task/epic/session selection; that would recreate stale phantom state after restart.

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
