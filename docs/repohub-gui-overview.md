# RepoHub GUI — Overview for New Agents

This document gives a new coding agent enough orientation to work on the RepoHub GUI without rereading the full epic history. It covers what the app is, where the code lives, how the main surfaces work, and how the CLI harness connects to the GUI at runtime.

It intentionally omits implementation details that change task-to-task (parser internals, exact styling, git status edge cases). Check `checklist.md` / `trace.md` for current task context and the task history in `INDEX.md` for decisions that shaped the current design.

---

## What the app is

RepoHub GUI is a macOS desktop application built with Tauri 2. It gives the operator a single window for:

- browsing and editing workspace files (markdown, code)
- viewing task artifacts (checklist, plan, trace) for the active task
- running embedded terminal sessions (PTY-backed, multiple tabs)
- watching git diffs for changed files
- following live CLI harness events in real-time (live cockpit)

The operator's workflow is: open the app, select a task in the sidebar, run Claude Code (or pi) in an embedded terminal, and watch the live cockpit update as the agent progresses.

## System requirements

### End user (production build)

The production `.app` bundle is self-contained. The user's system only needs:

| Requirement                                                        | Why                                                  |
| ------------------------------------------------------------------ | ---------------------------------------------------- |
| **pi CLI** (`pi` in PATH or under `~/.nvm/versions/node/*/bin/pi`) | Pi Harness panel spawns `pi --mode rpc` subprocesses |
| **git** (`git` in PATH)                                            | Git diff panel, commit-and-push, branch detection    |
| **macOS**                                                          | Primary target platform                              |

### Development

Additional tooling required to build from source:

| Requirement                           | Why                                                            |
| ------------------------------------- | -------------------------------------------------------------- |
| **Node.js + npm** (via nvm or system) | Vite dev server, TypeScript compilation, frontend dependencies |
| **Rust + Cargo** (stable)             | Tauri backend compilation                                      |

---

## Codebase map

**Frontend:** React 19 + TypeScript + Vite. Monaco editor, xterm.js, react-arborist, react-markdown.
**Backend:** Rust via Tauri 2 (`portable_pty` for terminals, `tiny_http` for the harness bridge).
**Tests:** `cd repohub-gui && npm test` (Vitest).

### Directory structure

```
repohub-gui/src/
├── App.tsx, App.css       ← app shell + global styles (~610 lines)
├── main.tsx               ← ReactDOM entry, providers
├── types.ts, utils.ts     ← shared types, pure utilities
├── sharedComponents.tsx   ← shared leaf UI (badges, empty states, etc.)
├── surfaces/              ← one surface component per file
│   ├── Sidebar.tsx        ← left panel surface
│   ├── EditorArea.tsx     ← center panel surface
│   ├── TerminalPanel.tsx  ← bottom panel surface
│   └── TaskCockpitPane.tsx← cockpit surface (composes sub-panes)
├── components/            ← sub-components scoped to specific surfaces
│   ├── CockpitDiffPane.tsx, CockpitTurnTimeline.tsx, DiffFileListItem.tsx,
│   ├── EpicTaskGroup.tsx, MarkdownPreviewPane.tsx, ProjectTreePanel.tsx,
│   ├── ReviewPanel.tsx, StructuredChecklistPane.tsx, StructuredTracePane.tsx,
│   └── TaskBucket.tsx, TaskContextMenu.tsx
├── lib/                   ← pure non-React logic modules
│   ├── cockpit.ts, dictation.ts, editor.ts, format.ts,
│   ├── pi.ts, review.ts
├── harness/               ← event types, reaction planner, activity tracking (pure logic, no UI)
├── parsers/               ← markdown parsing, path helpers, status extraction (pure functions)
├── hooks/                 ← custom React hooks (one lifecycle per file, no cross-cutting)
├── services/              ← typed Tauri invoke() wrappers (no React state)
└── __tests__/             ← Vitest suite, mirrors src/ structure

repohub-gui/src-tauri/src/
├── lib.rs, main.rs        ← bootstrap + thin Tauri command delegation (~290 lines)
├── workspace_ops.rs       ← workspace CRUD
├── git_ops.rs             ← git status/diff
├── terminal_ops.rs        ← PTY session lifecycle
├── harness_bridge.rs      ← HTTP bridge server
└── task_metadata.rs       ← task metadata parsing
```

### Ownership rules (apply to every file in the category)

**Frontend:**

| Category      | Rule                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| `App.tsx`     | Shell composition + cross-surface wiring only. No domain state, no transport logic, no lifecycle ownership.     |
| `surfaces/`   | One surface per file. Compose sub-components from `components/`; don't own their internals.                     |
| `components/` | Sub-components scoped to specific surfaces. Single responsibility. Don't absorb lifecycle from parent surfaces. |
| `lib/`        | Pure non-React logic. **No `import React`, no JSX.** Enforced by grep at task close.                            |
| `hooks/`      | One React lifecycle per file. Never own UI rendering or Tauri transport.                                        |
| `harness/`    | Pure event logic: types, classification, reaction planning, activity tracking. No UI, no side effects.          |
| `parsers/`    | Pure parsing functions. No React, no Tauri transport.                                                           |
| `services/`   | Typed `invoke()` wrappers only. No React state, no orchestration.                                               |

**Rust:**

| Category            | Rule                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `lib.rs`            | Bootstrap, plugin wiring, thin command delegation. No domain implementations.              |
| `*_ops.rs`          | One domain per file (workspace, git, terminal). No cross-domain imports between ops files. |
| `harness_bridge.rs` | Bridge HTTP server only. No PTY lifecycle, no workspace CRUD.                              |
| `task_metadata.rs`  | Task metadata parsing helpers only.                                                        |

### Practical guardrails

- New sub-components go in `components/`; new pure logic goes in `lib/` or a domain folder (`harness/`, `parsers/`).
- If a surface component starts owning a second unrelated lifecycle, split it (e.g., xterm layout left `TerminalPanel.tsx` → `hooks/useXtermTerminal.ts`).
- If a hook grows domain logic that isn't React state, move it to `harness/` or `parsers/`.
- If `lib.rs` starts re-accumulating domain logic, move it to the appropriate `*_ops.rs`.
- New `invoke()` calls go through `services/`, never raw in components.
- New pure logic ships with a Vitest test in `__tests__/`.

**When to update this section:** only when a new _category_ of code appears (a new directory with its own ownership boundary) or a boundary rule changes. Adding a new hook, component, or parser file of an existing type does not require a doc update.

### Running the app

**These commands are the canonical source of truth — also replicated in [`epics/E0007-repohub-gui/epic.md`](../../epics/E0007-repohub-gui/epic.md).** `cargo` must be in PATH (it is not on the default shell PATH when agents run commands).

```bash
# Start (detached — survives the CLI call)
cd repohub-gui && nohup npx tauri dev > /tmp/tauri-dev.log 2>&1 &
```

```bash
# Kill + restart
pkill -f "tauri dev" 2>/dev/null; sleep 1
cd repohub-gui && nohup npx tauri dev > /tmp/tauri-dev.log 2>&1 &
```

```bash
# Kill only
pkill -f "tauri dev" 2>/dev/null
```

```bash
# Check if running
ps aux | grep "tauri dev" | grep -v grep
```

**Why `nohup ... &`:** The agent's bash tool kills child processes when the call ends. Without `nohup` + `&`, the app window opens but closes the moment the agent finishes. This is the single most common agent mistake — use `nohup` every time.

**Do NOT launch the binary directly** (`src-tauri/target/debug/repohub-gui`) — the Vite dev server won't be running and the webview will be blank. Always use `npx tauri dev`.

**Check log:**

```bash
grep -E "Running target|error\[" /tmp/tauri-dev.log | tail -5
```

**Hot reload:** Vite hot-reloads frontend changes instantly. Rust/backend changes trigger a cargo rebuild (~10–30s).

The Rust backend resolves the workspace root from `cwd` at startup by walking up the directory tree looking for a directory that has `epics/`, `CLAUDE.md`, and `README.md`. No config file needed; the workspace root is the km-repo-tasks directory.

---

## Workspace model

`scan_current_workspace` (a Tauri command in `lib.rs`) reads the workspace at startup and returns a `WorkspaceSummary`:

- **Epics** — every `epics/E**/` folder becomes an `EpicSummary` (id, slug, path, status from `epic.md`, list of tasks)
- **Tasks** — every `T**/` inside each epic becomes a `TaskSummary` (id, slug, path, status/progress parsed from `checklist.md`, latest version folder name)
- **Repos** — every subfolder of `repos/` becomes a `RepoSummary`

The GUI re-scans the workspace on window focus and when harness events arrive. It does not watch the filesystem directly; re-scans are triggered by explicit events.

**Parsing rule:** `checklist.md` status is read from the first line matching `**Status:** ...` or `## Status: ...`. Progress percent is parsed from the first number in the `**Progress:** ...` line.

---

## UI layout and surfaces

The window is a three-region layout:

```
┌──────────────┬────────────────────────────────────────┐
│   Sidebar    │         Editor / Cockpit tabs           │
│  (tasks /    │                                         │
│   project /  │                                         │
│   diff)      │                                         │
├──────────────┴────────────────────────────────────────┤
│              Terminal panel (multiple tabs)            │
└───────────────────────────────────────────────────────┘
```

The sidebar and terminal heights are user-resizable and persisted to `localStorage`.

### Sidebar views

| View      | Purpose                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `tasks`   | Epic/task tree with status badges. Tasks can be clicked to open their artifacts. |
| `project` | File browser with expand/collapse and fuzzy file search.                         |
| `diff`    | Git diff panel — changed file list + Monaco diff editor against HEAD.            |

### Editor tabs

Tabs use a discriminated union (`OpenTab` in `types.ts`) with a `kind` discriminant that drives all render branches in `EditorArea.tsx`:

| kind            | Behavior                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `project-file`  | Normal editable file. Autosaves to disk after a short debounce. Can be dirtied.                        |
| `task-artifact` | Opened from the task sidebar. Read-only markdown.                                                      |
| `live-cockpit`  | The live cockpit. Singleton (`id = "task-cockpit:live"`). Read-only structured surface.                |
| `git-diff`      | Git working-tree diff against HEAD for a specific file.                                                |
| `agent-diff`    | Per-file agent edit diff opened from the cockpit turn timeline. Carries edit records and window state. |

**Invariant:** all `OpenTab` rendering and branching must use `kind` for type narrowing, never string matching on `id`. Adding a new tab variant means adding a new member to the union + a new render branch — not a new string constant.

### Live cockpit (`task-cockpit:live`)

The cockpit is the primary monitoring surface. It is a singleton tab — only one exists at a time regardless of how many tasks or sessions are active. It re-targets to a different task rather than opening additional tabs.

It renders two panels side by side:

- **Left — structured checklist**: parses `checklist.md` using `parseChecklistDocument()` and displays a collapsible "What's left" section plus a phase-by-phase progress breakdown.
- **Right — structured trace timeline**: parses `trace.md` using `parseTraceDocument()` and shows the most recent checkpoint entry at the top.

The cockpit is read-only. Opening `checklist.md` or `trace.md` directly from the file browser opens normal markdown editor tabs, not the cockpit.

**T057 — visibility model:** Cockpit visibility is a purely user-driven boolean (`uiPrefsSlice.cockpitVisible`). Harness events never auto-show or auto-hide the cockpit. When visible, content is derived from the live terminal session's per-session data (`sessions.byId[liveSid]`) via selectors. When the user clicks the cockpit button, `toggleCockpit` thunk dispatches `userCockpitShown` + `userTabActivated(LIVE_COCKPIT_TAB_ID)` (open + focus = single user gesture).

---

## Terminal sessions and live-follow model

This is the most important concept to understand before touching harness or session code.

### Terminal sessions

Each terminal tab spawns a PTY shell via `create_terminal_session` (Rust). The session gets a sequential numeric ID (1, 2, 3…). Crucially, the Rust backend injects `RH_GUI_TERMINAL_SESSION_ID=<id>` into the shell environment. This env var is inherited by any process started from that shell, including the Claude Code harness.

### Session → task mapping

The GUI remembers which task belongs to which terminal session in `sessionsSlice.byId[sid].taskPath` (per-session state). The harness writes this via `taskRemembered` when a `task-activated` event arrives.

Clicking a terminal tab dispatches `userLiveSessionChanged(sid)` — a single fact — and that's it. The cockpit body re-derives via selectors keyed on `liveTerminalSessionId`, so it shows the new session's per-session content automatically. The sidebar selection and active tab do **not** follow the terminal click (post-T057 strict separation — see A14 in `state-architecture.md`).

The cockpit itself is a singleton tab whose visibility is controlled by `uiPrefsSlice.cockpitVisible` (user-driven only). When visible, its content is a pure projection of `(liveTerminalSessionId, sessions.byId)`.

### Harness event gating

The `followHarness` toggle controls whether the GUI reacts to incoming harness events. Even when enabled, an event is **only processed if its `guiTerminalSessionId` field matches the current `liveTerminalSessionId`**. This prevents background harness sessions from interfering with what the operator is actively watching.

The Rust bridge server enforces an additional gate: it only forwards an event to the frontend if the `guiTerminalSessionId` matches a currently-open GUI terminal session. Stale events (from a closed session or a non-GUI shell) are silently dropped with HTTP 202.

### Event reaction summary

The full canonical event catalog lives at [`content/bridge-event-matrix.md`](bridge-event-matrix.md). Here is the behavioural summary:

**Pre-route events** (session-level status, gated only on session existence):

| Event                  | Effect                                     |
| ---------------------- | ------------------------------------------ |
| `agent-busy`           | Session status → busy, starts new turn     |
| `agent-idle`           | Session status → idle, closes current turn |
| `agent-awaiting-input` | Session status → awaiting-input            |

**Live-session events:**

Per A14, most harness events never navigate UI — they only write per-session data. `task-activated` is the one semantic selection event; if the user preference is enabled it may auto-open the cockpit.

| Event                | Task memory                | Per-session content                                                                               | Side effects                                                                                                       |
| -------------------- | -------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `task-activated`     | `taskRemembered(taskPath)` | `loadCockpitContent` populates `cockpitChecklistContent` / `cockpitTraceContent` for that session | Refreshes touched files; refreshes workspace summary if needed; may auto-open cockpit if the preference is enabled |
| `checkpoint-created` | Deprecated/ignored         | File watcher refreshes cockpit checklist/trace if touched                                         | Deprecated/ignored                                                                                                 |
| `session-updated`    | Deprecated/ignored         | File watcher refreshes cockpit checklist/trace if touched                                         | Deprecated/ignored                                                                                                 |
| `files-updated`      | Deprecated/ignored         | File watcher refreshes cockpit checklist/trace if touched                                         | Deprecated/ignored                                                                                                 |
| `file-editing`       | None                       | None                                                                                              | Sets `editingNowPath` in per-session activity                                                                      |
| `file-edited`        | None                       | None                                                                                              | Records edit in turn files with before/after diff                                                                  |
| `session-ended`      | `taskRemembered(null)`     | Clears cockpit content fields for that session                                                    | Clears session status/activity (via cross-slice extraReducer)                                                      |

No event type opens, hides, retargets, or activates any UI surface. The user opens the cockpit when they want to look at it; the cockpit then renders whatever the live session's per-session state currently holds.

Dirty (unsaved) editor tabs are never overwritten by a refresh. Only clean tabs reload from disk.

### Harness event architecture: planner / executor split

Harness event handling is split into two layers to keep the reaction logic pure and testable:

1. **Planner** (`harness/planner.ts`) — a pure function `planHarnessEvent(event, liveSessionId)` that returns a `HarnessEventPlan`: which pre-route agent-status actions to apply, and which route to dispatch. No side effects, no React, fully covered by unit tests.
2. **Executor** (`store/thunks/harnessThunks.ts` → `processHarnessEvent`) — a Redux thunk that receives the plan and dispatches per-session data writes (`agentBusy`, `agentIdle`, `taskRemembered`, `taskActivated`, `cockpitContentLoaded`, `fileEditing`, `fileEdited`, `sessionEnded`) plus IO sub-thunks (`refreshWorkspaceSummary`, `refreshTouchedFiles`, `loadCockpitContent`). File-watcher events call `refreshLiveCockpitContentForTouchedFiles` to refresh loaded cockpit checklist/trace content when task artifacts change.

The planner never touches Redux or Tauri transport. The executor (post-T057) only writes per-session data — no `userTabActivated`, no `userLiveSessionChanged`, no `userTaskOpened`, no cockpit visibility actions. UI state changes come exclusively from user gestures. New event types require a change to the planner's `resolveHarnessEventRoute` + a new private route-handler thunk in `harnessThunks.ts` + tests; UI surfaces re-derive automatically from the per-session writes via selectors.

**Note:** `phase-updated` is in the event type union but no bridge currently emits it.

---

## Pi Harness Panel

### Architecture

The Pi panel replaces the raw pi CLI terminal with a structured activity feed. The Rust backend spawns `pi --mode rpc` as a subprocess, communicating over JSONL stdin/stdout. Events and responses are parsed by `map_raw_event()` and forwarded to the frontend via Tauri events. This replaces the former Node.js sidecar (206 MB SDK node_modules) with pi's native RPC protocol.

```
┌─ Frontend ──────────────┐  Tauri events   ┌─ Rust ───────────────┐  stdin/stdout JSONL  ┌─ pi process ──────┐
│ PiHarnessPanel.tsx      │ ◄────────────── │ pi_rpc_ops.rs        │ ◄─────────────────── │ pi --mode rpc      │
│  - Activity feed        │                 │  - spawn_rpc_session │                      │  - prompt/abort    │
│  - Model picker         │  invoke() ────► │  - send_raw()        │                      │  - get_state       │
│  - Settings modal       │                 │  - map_raw_event()   │                      │  - fork/compact    │
│  - Session tree         │                 │  - command translate │                      │  - set_model       │
│ piRpcSlice.ts           │                 │  - edit diff compute │                      │  - extensions      │
│ piRpc.ts (services)     │                 │  - gap closure       │                      │  - events stream   │
└─────────────────────────┘                 └──────────────────────┘                      └──────────────────┘
```

### Command translation

The Rust `send_raw()` layer translates legacy sidecar commands to pi RPC equivalents transparently:

- `resume_session` → `switch_session`, `session_branch` → `fork`, `session_info` → `get_session_stats`
- `get_session_tree` → `get_fork_messages` (flat list; tree reconstruction not needed)
- `thinkingLevel` setting → `set_thinking_level`, `compactionEnabled` → `set_auto_compaction`, `retryEnabled` → `set_auto_retry`

### File-based gap closure

Settings not available via RPC (`hideThinking`, `enableSkillCommands`, `autoResizeImages`, `blockImages`) and session listing are handled directly by the Rust backend reading/writing `~/.pi/agent/settings.json` and `~/.pi/agent/sessions/`.

### Edit locations

Pi RPC `edit` / `write` tool calls are also a cockpit data source. Rust captures before-content at `tool_execution_start`, then on `tool_execution_end` emits RPC-native `pi-rpc:file-editing` / `pi-rpc:file-edited` events with whole-file before/after content plus optional structured hunk metadata. The hunk metadata records exact 1-indexed original-file line ranges for uniquely matched `oldText` replacements and write/new-file ranges for `write` calls. The frontend records those facts into the existing cockpit session activity model without opening/focusing UI. `.pi/extensions/repohub-gui-bridge.ts` no longer emits artifact refresh events or non-artifact edit/diff bridge events; the terminal session id remains available for explicit workspace-script lifecycle events such as `scripts/rh-lock.py` emitting `task-activated`. Matching bridge `file-edited` records are still de-duplicated as a compatibility guard for older/stale hybrid sessions.

### PiHarnessPanel (`src/surfaces/PiHarnessPanel.tsx`)

- Appears as a `[🤖]` tab alongside CLI terminal tabs in the terminal panel
- Activity feed: structured rendering of assistant text (markdown), thinking blocks (auto-collapse after 3), tool calls with diffs, user messages, questions
- Status bar (bottom): dot indicator, status text, current model badge, context usage bar, session cost
- Commands: `/model` opens filterable model picker, `/settings` opens toggle modal, `/fork` opens session entry browser
- `file://` URLs rendered as non-clickable safe links
- Keyboard: ESC aborts current turn (doesn't kill session), Arrow keys navigate pickers

### Key files

| File                              | Purpose                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src-tauri/src/pi_rpc_ops.rs`     | RPC subprocess manager — spawn, event parsing, command translation, edit-location capture, gap closure |
| `src/surfaces/PiHarnessPanel.tsx` | Full panel component — activity feed, modals, keyboard, scroll                                         |
| `src/store/slices/piRpcSlice.ts`  | Redux slice — multi-session state, activity log, per-session status                                    |
| `src/services/piRpc.ts`           | Typed Tauri invoke wrappers                                                                            |
| `src/hooks/usePiRpcEvents.ts`     | Event listener setup — routes responses to setters, built-in autocomplete                              |
| `src/lib/pi.ts`                   | Pure function — maps /slash commands to RPC actions, diff parser, panel utils                          |
| `src/App.css`                     | Styles — pi-panel, diff rendering, markdown theme, status bar, tree, autocomplete                      |

---

## CLI harness → GUI bridge

### How it works

At startup, the Rust backend starts an HTTP server on `127.0.0.1` (tries ports 47831–47835 in order) and writes discovery metadata to the workspace root:

```
.repohub-gui-bridge.json  →  { "port": 47831, "url": "http://127.0.0.1:47831", "version": 1 }
```

The harness side reads this file before each emission and no-ops if it is missing (GUI not running).

**Endpoints:**

- `GET /health` — returns the bridge status JSON
- `POST /api/harness/event` — accepts `HarnessGuiEvent` JSON

### Harness emission helpers

Located in the workspace (not inside `repohub-gui/`):

| Path                                    | Purpose                                                                                                                                                                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.claude/bin/rh-gui-emit`               | Core emitter. Reads `.repohub-gui-bridge.json`, POSTs the event. Called by both harness bridges.                                                                                                                             |
| `.claude/bin/rh-gui-emit-claude`        | Claude Code Bash-tool wrapper. Strips `RH_GUI_TERMINAL_SESSION_ID` when stdin is not a TTY (i.e. invoked as a subprocess tool, not interactively) to prevent Bash tool calls from impersonating a live GUI terminal session. |
| `.pi/extensions/repohub-gui-bridge.ts`  | pi harness bridge — see below.                                                                                                                                                                                               |
| `.claude/hooks/rh-gui-bridge-prompt.py` | Claude Code `UserPromptSubmit` hook — saves prompt text to temp file for PostToolUse correlation.                                                                                                                            |
| `.claude/hooks/rh-gui-bridge-tool.py`   | Claude Code `PostToolUse` hook — emits `.lock` task activation and non-artifact `file-edited` events via `rh-gui-emit`; task artifact refreshes are file-watcher driven.                                                     |

The canonical bridge event schema and event matrix are maintained at the epic level: [`content/bridge-event-matrix.md`](bridge-event-matrix.md).

The key env var threading: the shell session gets `RH_GUI_TERMINAL_SESSION_ID` from the Rust PTY setup. `rh-gui-emit` reads it from the environment and includes it as `guiTerminalSessionId` in the event payload. This is how the GUI knows which terminal session emitted the event.

### pi bridge (`.pi/extensions/repohub-gui-bridge.ts`)

Hooks into pi's extension API (`agent_start`, `agent_end`, `input`, `tool_call`, `session_shutdown`). Emits `task-activated` for `.lock` writes and session lifecycle signals. Task artifact refreshes are file-watcher driven. Non-artifact edit/diff cockpit events were removed from the pi extension bridge; Pi RPC emits those natively and Claude Code hooks keep their own bridge diff path.

### Claude Code bridge (`.claude/hooks/`)

Uses `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `Notification`, and `SessionEnd` hooks. Same two-step pattern: prompt captured in `UserPromptSubmit`, event resolved and emitted in `PostToolUse`. Pre-write signals and diff payloads handled via `PreToolUse` (saves before-content) + `PostToolUse` (emits with diff).

Both bridges call `rh-gui-emit` directly. The `rh-gui-emit-claude` wrapper is only for explicit Bash tool invocations inside a Claude Code session (where the subprocess must not inherit the GUI terminal session ID).

For the full hook-to-event mapping, see [`bridge-event-matrix.md`](bridge-event-matrix.md).

### Event payload shape

```json
{
  "version": 1,
  "eventType": "task-activated",
  "taskPath": "/abs/path/to/epics/E0007-repohub-gui/T016-...",
  "filePaths": ["/abs/path/to/checklist.md", "/abs/path/to/v1/trace.md"],
  "primaryPath": "/abs/path/to/v1/trace.md",
  "note": "checkpoint",
  "harnessSessionId": "/abs/path/to/session.jsonl",
  "harnessSessionLabel": "2026-04-30-task.jsonl",
  "guiTerminalSessionId": "3"
}
```

---

## State ownership and restart philosophy

**The CLI harness owns task and session state. The GUI owns nothing about the active task across restarts.**

When the app starts, task selection is blank. No task or epic is pre-selected. The harness drives selection the moment `/rh-task` runs in an embedded terminal — it fires a `task-activated` event and the GUI reacts. There is no localStorage-backed restore of "what you were working on last time".

This is intentional: restoring stale task selection from a previous session creates phantom state — the GUI shows a task that no terminal is actually running. The CLI is authoritative; let it speak first.

**What does survive a restart** is pure UI preference — things that have no correct/incorrect value and don't interact with session logic:

| Key                           | What it stores                                         |
| ----------------------------- | ------------------------------------------------------ |
| `repohub-gui.sidebar-view`    | Last active sidebar tab (`tasks` / `project` / `diff`) |
| `repohub-gui.follow-harness`  | Whether live-follow is enabled                         |
| `repohub-gui.hide-done`       | Whether done tasks are hidden in the sidebar           |
| `repohub-gui.window-bounds`   | Window position, size, maximize/fullscreen state       |
| `repohub-gui.sidebar-width`   | Sidebar panel width in pixels                          |
| `repohub-gui.terminal-height` | Terminal panel height in pixels                        |

Nothing in this table is task-path or epic-selection data. If you find yourself adding a new key that stores "what task the user was on", that is a signal the feature should be driven by a harness event instead.

---

## What this document intentionally omits

- State architecture (post-T053 migration to Redux Toolkit) — see [`state-architecture.md`](state-architecture.md) for slice boundaries, action naming, selectors, action log, and testing strategy.
- `parseChecklistDocument()` / `parseTraceDocument()` internals — these are in `parsers/checklist-parser.ts` and `parsers/trace-parser.ts`; read the source if you need to change parsing behavior.
- Git diff viewer internals (`list_all_git_changes`, `read_git_head_file`) — routine Rust + Monaco plumbing.
- Full markdown rendering pipeline — standard `react-markdown` + `remark-gfm`, no custom plugins.
- Rust helper functions (`scan_epics`, `collect_git_changes`, `ensure_workspace_path`, etc.) — self-contained, well-named, read them if you need to change behavior.
- Complete styling / theming system — lives in `App.css`; was refined in T009 using operator-provided reference images.

For decisions that shaped the current design, read the `plan.md` / `trace.md` of the relevant task (especially T002, T005, T008, T012–T015, T017).

---

## Recommended read order for a new agent

1. This document (you are here)
2. `epic.md` — scope, policies, test commands, future plans
3. `INDEX.md` — which tasks are done, in-progress, or proposed
4. Active task's `checklist.md` + `v1/plan.md` — what to do and how
5. Use the directory structure + ownership rules above to find the right file — `ls src/hooks/` or `ls src/parsers/` for specifics
6. `repohub-gui/src-tauri/src/lib.rs` — Rust backend commands and bridge server
7. If the task touches harness events, bridge code, or live-follow: [`bridge-event-matrix.md`](bridge-event-matrix.md) — canonical event catalog, payload shapes, routing rules
