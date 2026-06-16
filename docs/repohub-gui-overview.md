# RepoHub GUI — Overview for New Agents

This document gives a new coding agent enough orientation to work on the RepoHub GUI without rereading the full epic history. It covers what the app is, where the code lives, how the main surfaces work, and how the CLI harness connects to the GUI at runtime.

It intentionally omits implementation details that change task-to-task (parser internals, exact styling, git status edge cases). Check `checklist.md` / `trace.md` for current task context and the task history in `INDEX.md` for decisions that shaped the current design.

---

## What the app is

RepoHub GUI is a macOS desktop application built with Tauri 2. It gives the operator a single window for:

- browsing and editing workspace files (markdown, code)
- viewing task artifacts (checklist, plan, trace) for the active task
- running Pi RPC harness sessions in GUI tabs
- watching git diffs for changed files
- following live Pi RPC activity in real-time (live cockpit)

The operator's workflow is: open the app, select a task in the sidebar, run pi in the Pi Harness panel, and watch the live cockpit update as the agent progresses.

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

**Frontend:** React 19 + TypeScript + Vite. Monaco editor, react-arborist, react-markdown.
**Backend:** Rust via Tauri 2 (Pi RPC subprocess integration, filesystem watcher, native git operations).
**Tests:** `npm test` (Vitest).

### Directory structure

```
src/
├── App.tsx, App.css       ← app shell + global styles (~610 lines)
├── main.tsx               ← ReactDOM entry, providers
├── types.ts, utils.ts     ← shared types, pure utilities
├── sharedComponents.tsx   ← shared leaf UI (badges, empty states, etc.)
├── surfaces/              ← one surface component per file
│   ├── Sidebar.tsx        ← left panel surface
│   ├── EditorArea.tsx     ← center panel surface
│   ├── PiSessionPanel.tsx  ← Pi RPC session panel surface
│   └── TaskCockpitPane.tsx← cockpit surface (composes sub-panes)
├── components/            ← sub-components scoped to specific surfaces
│   ├── CockpitDiffPane.tsx, CockpitTurnTimeline.tsx, DiffFileListItem.tsx,
│   ├── EpicTaskGroup.tsx, MarkdownPreviewPane.tsx, ProjectTreePanel.tsx,
│   ├── StructuredChecklistPane.tsx, StructuredTracePane.tsx,
│   └── TaskBucket.tsx, TaskContextMenu.tsx
├── lib/                   ← pure non-React logic modules
│   ├── cockpit.ts, dictation.ts, editor.ts, format.ts,
│   ├── pi.ts
├── harness/               ← cockpit/session activity tracking (pure logic, no UI)
├── parsers/               ← markdown parsing, path helpers, status extraction (pure functions)
├── hooks/                 ← custom React hooks (one lifecycle per file, no cross-cutting)
├── services/              ← typed Tauri invoke() wrappers (no React state)
└── __tests__/             ← Vitest suite, mirrors src/ structure

src-tauri/src/
├── lib.rs, main.rs        ← bootstrap + thin Tauri command delegation (~290 lines)
├── workspace_ops.rs       ← workspace CRUD
├── git_ops.rs             ← git status/diff
├── session_id_ops.rs      ← numeric cockpit session ID allocation
├── pi_rpc_ops.rs          ← Pi RPC subprocess/event integration
├── single_instance.rs     ← app single-instance guard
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
| `harness/`    | Pure cockpit/session activity logic. No UI, no side effects.                                                    |
| `parsers/`    | Pure parsing functions. No React, no Tauri transport.                                                           |
| `services/`   | Typed `invoke()` wrappers only. No React state, no orchestration.                                               |

**Rust:**

| Category             | Rule                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `lib.rs`             | Bootstrap, plugin wiring, thin command delegation. No domain implementations.                             |
| `*_ops.rs`           | One domain per file (workspace, git, Pi RPC, dictation, etc.). No cross-domain imports between ops files. |
| `single_instance.rs` | Single-instance lock only.                                                                                |
| `task_metadata.rs`   | Task metadata parsing helpers only.                                                                       |

### Practical guardrails

- New sub-components go in `components/`; new pure logic goes in `lib/` or a domain folder (`harness/`, `parsers/`).
- If a surface component starts owning a second unrelated lifecycle, split it into a focused hook/component pair.
- If a hook grows domain logic that isn't React state, move it to `harness/` or `parsers/`.
- If `lib.rs` starts re-accumulating domain logic, move it to the appropriate `*_ops.rs`.
- New `invoke()` calls go through `services/`, never raw in components.
- New pure logic ships with a Vitest test in `__tests__/`.

**When to update this section:** only when a new _category_ of code appears (a new directory with its own ownership boundary) or a boundary rule changes. Adding a new hook, component, or parser file of an existing type does not require a doc update.

### Validation guardrails — source of truth

**Single source of truth:** `.github/workflows/ci.yaml` defines the required CI guardrails for changes touching RepoHub GUI source, scripts, docs, or workflow config. Before claiming "guardrails passed" or pushing a change intended to satisfy CI, check that workflow first and mirror the relevant jobs locally where practical.

Current CI guardrails are:

| CI job | Command(s) |
| ------ | ---------- |
| Lint / Format / TS Build | `npm run format && npm run lint && npm run build` |
| Frontend Tests / Coverage | `npm run test:coverage` |
| Dead Code Check | `npx knip --production` |
| Rust Clippy / Build | `python3 scripts/check-rust-backend-guardrails.py && cd src-tauri && cargo clippy --all-targets -- -D warnings -W unreachable_pub -D clippy::dbg_macro -D clippy::todo -D clippy::unimplemented -D clippy::await_holding_lock -D clippy::await_holding_refcell_ref && RUSTFLAGS="-D warnings -W unreachable-pub" cargo build` |
| Rust Coverage | `cargo llvm-cov --manifest-path src-tauri/Cargo.toml --json --summary-only --output-path rust-coverage-summary.json` |
| Rust Dependencies | `cargo +nightly udeps --manifest-path src-tauri/Cargo.toml --all-targets` |

Create task-scoped source worktrees from the harness root with the canonical absolute-path helper, then prepare the created worktree:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
cd "$KM_REPO_TASKS_ROOT"
repos/repohub-gui/scripts/task_worktree.sh --task T228-repohub-gui-worktree-pr-helpers
cd repos/_worktrees/repohub-gui/e0007-t228-repohub-gui-worktree-pr-helpers
scripts/prepare_worktree.sh
```

`task_worktree.sh` creates/verifies `repos/_worktrees/repohub-gui/<branch>` from `origin/main`, refuses unsafe primary-checkout state, and prints branch/base/worktree facts to record in task state. `prepare_worktree.sh` then verifies Node/npm, installs the current worktree's npm dependencies only when `node_modules` or required local binaries are missing/stale, checks Rust tooling, and prints the standard isolated dev-smoke command sequence. Use `scripts/prepare_worktree.sh --check` for a non-mutating preflight.

When completed worktrees leave ignored cache debris behind, run `repos/repohub-gui/scripts/task_worktree.sh --list-leftovers` from the harness root to inspect stale direct children, then `--delete-leftovers` only when the printed candidates are safe to remove. Cleanup preserves registered `git worktree list` entries and any child containing `.git`; it deletes only no-`.git`, non-registered direct children under `repos/_worktrees/repohub-gui/`.

For PRs, use `scripts/task_pr.sh` from the task worktree after committing reviewed source deliverables. It avoids the unsupported `gh pr create --json` flow by creating first, then querying metadata with `gh pr view --json`.

Local helpers are **not** the source of truth:

- `scripts/prepare_worktree.sh` prepares the local worktree so validation can run; it does not replace CI guardrails.
- `test-all.sh` is a convenience smoke/check script and may not match GitHub Actions exactly.
- `package.json` scripts define reusable commands, but the workflow decides which commands are required for CI.
- If this documentation and `.github/workflows/ci.yaml` disagree, follow the workflow and update this section in the same change.

### Vitest commands

RepoHub GUI uses Vitest 4.x via npm scripts:

| Use case | Canonical command |
| --- | --- |
| Full frontend suite | `npm test` |
| Focused test files | `npm test -- src/__tests__/file.test.ts src/__tests__/other.test.tsx` |
| Direct focused run | `npx vitest run src/__tests__/file.test.ts` |
| Coverage | `npm run test:coverage` |
| Watch mode | `npx vitest` |
| Serial-ish debugging | `npx vitest run <files> --no-file-parallelism --maxWorkers=1` |

Do not use Jest-only flags such as `--runInBand`, `--watchAll`, `--detectOpenHandles`, `--forceExit`, or `--testPathPattern`. For Vitest concurrency control, use supported Vitest options such as `--no-file-parallelism`, `--maxWorkers`, and `--maxConcurrency`; for normal focused validation, path filters are enough.

### Release-note guidance

Before closing a repo-changing task, check the repo-local release-note workflow: [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) is the operator-facing published artifact, [`../release-notes/unreleased/`](../release-notes/unreleased/) stores per-task fragments for parallel feature work, and [`release-notes.md`](release-notes.md) contains the agent close-time checklist and examples. Add a task-prefixed fragment when the change affects operators, users, repo operation, install/build behavior, workflow behavior, or public docs; otherwise record why no release note is needed in the task checklist or trace.

### Running the app

These commands run from the RepoHub GUI source repo root. `cargo` must be in PATH (it is not on the default shell PATH when agents run commands). Set `KM_REPO_TASKS_ROOT` to the canonical harness/control workspace path for portable setup.

```bash
# Start an isolated dev instance (detached — survives the CLI call)
# Native Pi/harness git sync is disabled by default in dev builds.
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

`launch-dev.sh` keeps the primary checkout on the familiar Vite/bridge ports (`1420` / `17654`) and assigns deterministic per-worktree ports plus a unique app identifier, window state, localStorage origin, bridge port, and per-instance state-log directory. Override explicitly when needed:

```bash
REPOHUB_DEV_INSTANCE_ID=t173 REPOHUB_DEV_PORT=15173 REPOHUB_DEV_BRIDGE_PORT=18173 ./launch-dev.sh

# Opt in only when testing the native Pi lifecycle git sync path in dev:
VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1 KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

```bash
# Kill one isolated dev instance using the config path printed by launch-dev.sh
pkill -f "/tmp/repohub-gui-tauri-dev-<instance>.json" 2>/dev/null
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

The Rust backend resolves the harness workspace root from `KM_REPO_TASKS_ROOT` first, then by walking up from `cwd`/the executable looking for a directory that has `epics/`, `CLAUDE.md`, and `README.md`, then by trying a built-in local development fallback. Set `KM_REPO_TASKS_ROOT` explicitly for portable setup. The workspace root is the `km-repo-tasks` harness/control directory, not the GUI source repo.

---

## Workspace model

`scan_current_workspace` (a Tauri command in `lib.rs`) reads the workspace at startup and returns a `WorkspaceSummary`:

- **Epics** — every `epics/E**/` folder becomes an `EpicSummary` (id, slug, path, status from `epic.md`, list of tasks)
- **Tasks** — every `T**/` inside each epic becomes a `TaskSummary` (id, slug, path, status/progress parsed from `checklist.md`, latest version folder name)
- **Repos** — every subfolder of `repos/` becomes a `RepoSummary`

The GUI re-scans the workspace on startup, window focus, and file-watcher events. The Rust file watcher is the canonical refresh source for task artifacts, open clean tabs, project tree changes, git status refreshes, selected `.git` metadata changes, and pending native git sync path tracking.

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
│              Pi RPC session panel (multiple tabs)      │
└───────────────────────────────────────────────────────┘
```

The sidebar and bottom Pi panel heights are user-resizable and persisted to `localStorage`.

### Sidebar views

| View      | Purpose                                                                          |
| --------- | -------------------------------------------------------------------------------- |
| `tasks`   | Epic/task tree with status badges. Tasks can be clicked to open their artifacts. |
| `project` | File browser with expand/collapse and fuzzy file search.                         |
| `diff`    | Git diff panel — changed file list + static read-only diff against HEAD.         |

### Editor tabs

Tabs use a discriminated union (`OpenTab` in `types.ts`) with a `kind` discriminant that drives all render branches in `EditorArea.tsx`:

| kind            | Behavior                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `project-file`  | Normal editable file. Autosaves to disk after a short debounce. Can be dirtied.                        |
| `task-artifact` | Opened from the task sidebar. Read-only markdown.                                                      |
| `live-cockpit`  | The live cockpit. Singleton (`id = "task-cockpit:live"`). Read-only structured surface.                |
| `git-diff`      | Git working-tree diff against HEAD for a specific file.                                                |
| `agent-diff`    | Per-file agent edit diff opened from the cockpit turn timeline. Carries edit records and window state. |

### Static diff rendering limits

RepoHub uses static React diff tables, not Monaco diff editors, for read-only git and agent diffs. The safety policy is:

| Surface | Limit | Behavior |
| --- | --- | --- |
| `ReadOnlyDiffViewer` | 20,000 combined original+modified lines or 1,500,000 combined characters | Shows a "Diff too large for inline preview" note instead of building row/word diff data. |
| `PiStaticDiffViewer` | 160 preview rows and 24,000 chars per side | Shows a truncated preview note for large Pi tool diffs. |
| Agent edit tabs | 5 visible edit chips per window | Older/newer controls page through edit records instead of rendering all selectors at once. |

Keep new diff surfaces explicit about their limits before they call `buildDiffRows()` or word-level inline diffing; large payloads should fail closed to metadata, not allocate a huge render tree.

**Invariant:** all `OpenTab` rendering and branching must use `kind` for type narrowing, never string matching on `id`. Adding a new tab variant means adding a new member to the union + a new render branch — not a new string constant.

### Live cockpit (`task-cockpit:live`)

The cockpit is the primary monitoring surface. It is a singleton tab — only one exists at a time regardless of how many tasks or sessions are active. It re-targets to a different task rather than opening additional tabs.

It renders selected-task cockpit tabs:

- **General** — high-signal AI/session context sourced from the live Pi session activity log: latest assistant markdown preview, failed tool calls, skill/command docs read, and collapsed non-file Pi RPC tool-call entries. File activity tools (`read`/`edit`/`write`) are kept out of General; touched-file and diff placeholders live in the Diff tab. Tool-call bodies are lazy-mounted on expansion so the cockpit shares the same bounded activity dataset as the CLI without eagerly adding hidden DOM for noisy calls.
- **Checklist** — parses `checklist.md` using `parseChecklistDocument()` and displays a collapsible "What's left" section plus a phase-by-phase progress breakdown.
- **Trace** — parses `trace.md` using `parseTraceDocument()` and shows recent checkpoint history.
- **Plan** — shows the task `plan.md` markdown in the cockpit.
- **Diff** — shows the live cockpit turn timeline and selected edit diff as read-only inspection, preserving Pi tool-result hunk line numbers when available.

The cockpit is read-only. Opening `checklist.md`, `trace.md`, or `plan.md` directly from the file browser opens normal markdown editor tabs, not the cockpit.

**T057 — visibility model:** Cockpit visibility is a purely user-driven boolean (`uiPrefsSlice.cockpitVisible`). Harness events never auto-show or auto-hide the cockpit. When visible, content is derived from the live Pi RPC cockpit session's per-session data (`sessions.byId[liveSid]`) via selectors. When the user clicks the cockpit button, `toggleCockpit` thunk dispatches `userCockpitShown` + `userTabActivated(LIVE_COCKPIT_TAB_ID)` (open + focus = single user gesture).

---

## Pi RPC sessions and live-follow model

This is the most important concept to understand before touching harness or session code.

### Pi RPC sessions

Each Pi tab starts a `pi --mode rpc` subprocess via `pi_rpc_start_session` (Rust). The backend assigns a numeric cockpit session ID using `session_id_ops.rs`; the Pi RPC UUID remains the stdin/RPC routing key, while the numeric ID keys cockpit session activity and per-session task data.

There is no embedded-terminal GUI/backend support: no PTY commands, no xterm surface, no terminal-output events, and no shell tab list.

### Session → task mapping

The cockpit is keyed by `harness.liveCockpitSessionId` (a numeric Pi RPC cockpit session ID). `PiSessionPanel` is Pi-only and marks a Pi tab as the live session when selected.

For Kanban-started Pi RPC sessions, the GUI stores explicit task context in `harnessSlice.piRpcSessionContextByCockpitId[sid]` at session registration time; cockpit task selectors prefer that context so later heuristic activity cannot retarget the session to another task. Manual/non-Kanban Pi sessions keep the fallback `sessionsSlice.byId[sid].taskPath` mapping. Task activation is file-watcher driven for fallback paths: a changed `epics/<epic>/<task>/.lock` path is converted to a task path, then applied only if the current live session is a registered Pi RPC cockpit session and does not conflict with explicit Kanban context.

Clicking a Pi tab dispatches `userLiveSessionChanged(sid)` — a single fact — and that's it. The cockpit body re-derives via selectors keyed on `liveCockpitSessionId`, so it shows the new session's per-session content automatically. The sidebar selection and active tab do **not** follow the Pi tab click (post-T057 strict separation — see A14 in `state-architecture.md`).

The cockpit itself is a singleton tab whose visibility is controlled by `uiPrefsSlice.cockpitVisible` (user-driven only). When visible, its content is a pure projection of `(liveCockpitSessionId, sessions.byId)`.

### Event reaction summary

The full canonical event catalog lives at [`integration-event-sources.md`](integration-event-sources.md). The supported flow is Pi RPC + file watcher only:

| Source                              | Effect                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Pi prompt send / first RPC activity | Starts Pi panel running state and starts a cockpit turn with prompt preview when available                    |
| `pi-rpc:done` / idle                | Closes the current cockpit turn                                                                               |
| `pi-rpc:file-editing`               | Sets cockpit `editingNowPath`                                                                                 |
| `pi-rpc:file-edited`                | Records before/after edit facts and hunk metadata; refreshes touched open tabs                                |
| `.lock` file watcher event          | Activates task for the live registered Pi RPC cockpit session and loads checklist/trace/plan                  |
| task artifact file watcher event    | Refreshes loaded cockpit checklist/trace/plan content                                                         |
| non-noisy file watcher event        | Marks a pending native git sync path; Pi lifecycle flushes commit/push only when eligible pending paths exist |
| `.git` metadata watcher event       | Debounced git status and selected-diff refresh after commits, checkouts, rebases, resets, and branch changes  |

No external event type opens, hides, retargets, or activates any UI surface. The user opens the cockpit when they want to look at it; the cockpit then renders whatever the live session's per-session state currently holds.

Dirty (unsaved) editor tabs are never overwritten by a refresh. Only clean tabs reload from disk.

### Cockpit event architecture

There is no HTTP harness planner/executor path. Cockpit facts are written by two native flows:

1. **Pi RPC listener** (`hooks/usePiRpcEvents.ts`) — subscribes to typed `pi-rpc:*` Tauri events and writes Pi panel state plus cockpit turn/file activity for the numeric Pi RPC cockpit session.
2. **File watcher listener** (`store/fileWatcherListener.ts`) — refreshes open files/workspace summaries, tracks pending native git sync paths, and activates tasks from `.lock` changes only for live registered Pi RPC cockpit sessions.

`store/thunks/harnessThunks.ts` now contains shared cockpit IO thunks: Pi RPC file-edited refresh, Pi RPC `.lock` task activation, and live cockpit checklist/trace/plan refresh. UI state changes come exclusively from user gestures; the event flows write domain facts only.

---

## Pi Harness Panel

### Architecture

The Pi panel is the only in-GUI agent session surface. The Rust backend spawns `pi --mode rpc` as a subprocess, communicating over JSONL stdin/stdout. Events and responses are parsed by `map_raw_event()` and forwarded to the frontend via Tauri events. This replaces the former Node.js sidecar (206 MB SDK node_modules) and the former embedded CLI terminal surface with pi's native RPC protocol.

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

Pi RPC `edit` / `write` tool calls are also a cockpit data source. For successful `edit`, Rust uses Pi's own `tool_execution_end.result.details.diff` as the canonical race-free diff source, converts the line-numbered hunk/context diff into before/after models, and feeds those to the cockpit diff viewer. These hunk-sourced edit records use `source: "pi-rpc-tool-result-diff"`; cockpit hides `∑ total` for them because they are not full-file models, and the diff viewer renders their stored hunk line numbers instead of re-numbering snippets from line 1. `write` still uses the RPC file-edit finalizer path. The frontend records these facts into the existing cockpit session activity model without opening/focusing UI. Task activation is handled by `.lock` file-watcher events scoped to the live registered Pi RPC cockpit session.

### PiHarnessPanel (`src/surfaces/PiHarnessPanel.tsx`)

- Appears as a `[🤖]` tab in the Pi session panel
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

## Bridge and screenshot smoke tests

RepoHub GUI has a local HTTP bridge for CLI-driven smoke tests, production-memory checks, and visual review setup. Dev builds enable the full bridge by default. Production builds expose a narrow capture-only endpoint by default for app-owned screenshots; full production UI-driving commands require explicit opt-in (`REPOHUB_SMOKE_BRIDGE=1`). See [dev-bridge.md](dev-bridge.md) for commands and scripts.

Quick path for driving a dev/task window and capturing visual evidence:

```bash
# From the RepoHub GUI repo root
# Drive the target app through its bridge (set REPOHUB_DEV_BRIDGE_PORT when using launch-dev.sh).
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'

# Capture through the stable production app, not terminal-owned screencapture.
# Current production builds expose a capture-only endpoint by default.
SCREENSHOT="tmp/screenshots/T123-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "$SCREENSHOT" \
  "RepoHub GUI Dev t123"
```

Record the screenshot path in the task checklist/trace whenever the changed behavior has a visual surface. Normal task-smoke screenshots should go through `scripts/capture_app_window.sh` so the stable signed production app owns Screen Recording; dev builds are screenshot targets only. For visual tasks, repeated screenshot failure is not equivalent to visual evidence: record a valid PNG path or an explicit operator-accepted blocker/fallback with helper and identity diagnostics. See [dev-bridge.md](dev-bridge.md#smoke-evidence-contract).

The bridge is local-only (`127.0.0.1:${REPOHUB_DEV_BRIDGE_PORT:-17654}`). Dev builds expose the full UI-driving bridge by default. Production builds expose only the narrow capture endpoint by default; full UI-driving production bridge commands still require `REPOHUB_SMOKE_BRIDGE=1`. For parallel dev worktrees, use the bridge port printed by `launch-dev.sh` (or export `REPOHUB_DEV_BRIDGE_PORT` before running `scripts/dev_bridge.sh`) to avoid cross-talk. After `launch-dev.sh`, run `scripts/dev_bridge.sh wait-health [timeout-ms]` before the first bridge command so smoke scripts wait for the Rust bridge and frontend command handler instead of racing startup. It complements Redux tests because Pi tab state is partly local React state in `PiSessionPanel`.

---

## Removed embedded-terminal and legacy HTTP integration runtime

RepoHub GUI no longer starts a local HTTP event ingestor and no longer writes `.repohub-gui-bridge*.json` discovery files. `.claude/bin/rh-gui-emit`, `harness-activity`, `HarnessGuiEvent`, and `RH_GUI_TERMINAL_SESSION_ID` are removed from the supported runtime.

Embedded terminal GUI/backend support is also removed: there are no PTY Tauri commands, xterm dependencies, terminal tabs, or terminal output events. Use the Pi Harness Panel for GUI-integrated agent work.

`.pi/extensions/repohub-gui-bridge.ts` and workspace git hook registrations were removed. GUI-relevant git pull/commit/push/error behavior now runs natively from the Pi RPC event flow.

---

## State ownership and restart philosophy

**Pi RPC and file-watcher facts own live cockpit state. The GUI owns nothing about the active task across restarts.**

When the app starts, task selection is blank and the editor lands on the Kanban board projection. No task or epic is pre-selected. Cockpit access is explicit through the cockpit control or user-driven Kanban task open. A Pi RPC session can populate the cockpit when a `.lock` change is observed for the live registered Pi RPC cockpit session, but native events do not open it. There is no localStorage-backed restore of "what you were working on last time".

This is intentional: restoring stale task selection from a previous session creates phantom state — the GUI shows a task that no live Pi RPC session is actually running. Let live native events speak first.

**What does survive a restart** is pure UI preference — things that have no correct/incorrect value and don't interact with session logic:

| Key                               | What it stores                               |
| --------------------------------- | -------------------------------------------- |
| `repohub-gui.hide-done`           | Whether done tasks are hidden in the sidebar |
| `repohub-gui.sidebar-hidden`      | Whether the sidebar is collapsed             |
| `repohub-gui.sidebar-width`       | Sidebar panel width in pixels                |
| `repohub-gui.pi-panel-height`     | Pi session panel height in pixels            |

RepoHub GUI no longer has a GUI-native auto-commit preference; native Pi lifecycle git sync is limited to harness/control operational paths. Production builds keep this native sync enabled by default. Dev builds disable it by default so a dev app does not race the production app for the same harness/control sync path; launch dev with `VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1` only when intentionally testing native Pi git sync. External hook-based auto-commit mechanisms are outside GUI ownership and should not be changed by GUI settings work.

Nothing in this table is task-path or epic-selection data. If you find yourself adding a new key that stores "what task the user was on", that is a signal the feature should be driven by live Pi RPC/file-watcher facts instead.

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
6. Before close, check [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) and [`release-notes.md`](release-notes.md) for the release-note decision.
7. `src-tauri/src/lib.rs` — Rust backend commands and Tauri command setup
8. If the task touches Pi RPC events, file-watcher task activation, native git sync, or live-follow: [`integration-event-sources.md`](integration-event-sources.md) — canonical event-source catalog, payload shapes, and routing rules
