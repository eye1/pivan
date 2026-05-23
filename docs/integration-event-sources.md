# Pi RPC, File Watcher, and Native Git Event Sources

**Purpose:** canonical event-source reference for RepoHub GUI after T111 removed embedded terminals, HTTP event ingestion, hook-driven GUI lifecycle, and Pi CLI/non-RPC GUI support.

RepoHub GUI has three native, supported runtime data sources:

| Source | Transport | Purpose |
|---|---|---|
| Pi RPC subprocess | Tauri `pi-rpc:*` events from `src-tauri/src/pi_rpc_ops.rs` | Pi panel activity, cockpit turn boundaries, edit/write cockpit diffs, question UI, session status |
| File watcher | Tauri `file-changed` / `directory-changed` events from `src-tauri/src/file_watcher.rs` | Open-tab refresh, workspace/task summary refresh, task artifact refresh, `.lock` task activation for live Pi RPC cockpit sessions |
| Native git operations | Tauri commands from `src-tauri/src/git_ops.rs` | Pull on Pi connect, commit/push on Pi lifecycle flush, manual commit/push, persistent failure notifications |

User gestures remain the only source of UI intent actions such as active tab changes, cockpit visibility, sidebar selection, and live Pi session selection.

---

## Unsupported runtime paths

These paths are intentionally absent and must not be reintroduced:

- embedded PTY/xterm terminals;
- local HTTP event ingestion from scripts, Claude Code, Pi CLI/non-RPC sessions, or shell processes;
- `.repohub-gui-bridge.json` / `.repohub-gui-bridge-dev.json` discovery files;
- `.claude/bin/rh-gui-emit`;
- `POST /api/harness/event` / `harness-activity` Tauri events;
- `RH_GUI_TERMINAL_SESSION_ID` environment threading;
- `.pi/extensions/repohub-gui-bridge.ts` GUI event emission;
- hook-spawned GUI git lifecycle notifications.

---

## Pi RPC cockpit events

Native Pi RPC mode emits GUI-internal Tauri events directly from `repohub-gui/src-tauri/src/pi_rpc_ops.rs`.

| Tauri event | Source | Frontend handling |
|---|---|---|
| `pi-rpc:status` | RPC connection/status changes | Pi panel connection state; disconnected clears cockpit session facts for the numeric Pi RPC cockpit session. |
| `pi-rpc:text` / `pi-rpc:thinking` / `pi-rpc:tool-use` / `pi-rpc:toolcall-update` | First activity in a turn | Ensures Pi panel running state and starts a cockpit turn when no turn is active. |
| `pi-rpc:done` | Turn completion | Sets Pi panel idle and closes the cockpit turn. |
| `pi-rpc:file-editing` | `tool_execution_start` for `edit` / `write` | Sets cockpit `editingNowPath` for the numeric Pi RPC cockpit session. |
| `pi-rpc:file-edited` | `tool_execution_end` for successful `edit` / `write` | Records before/after content plus optional hunk metadata in cockpit session activity and refreshes touched open tabs. |

`pi-rpc:file-edited.diffPayload.hunks[]` stores exact 1-indexed original-file line ranges when `oldText` is uniquely matched. Missing or ambiguous matches keep the whole-file before/after diff and mark the hunk with `matchStatus` instead of inventing a line number.

---

## Task activation

Task activation is file-watcher based:

```text
.lock file changes
  → file-watcher listener sees file-changed
  → derive epics/<epic>/<task> from the .lock path
  → continue only if liveCockpitSessionId is a registered Pi RPC cockpit session
  → refresh workspace summary
  → sessionsSlice.taskRemembered(sessionId, taskPath)
  → harnessSlice.taskActivated(sessionId)
  → load cockpit checklist/trace content
```

A `.lock` write outside a live registered Pi RPC cockpit session does not activate cockpit state.

---

## File watcher artifact refresh

Task artifact writes do not need explicit agent events. The Rust file watcher emits `file-changed` / `directory-changed`, and the frontend file-watcher listener refreshes:

- clean open tabs whose backing files changed;
- workspace/task summary when task artifacts change;
- loaded live cockpit checklist/trace content when the touched path matches the active cockpit task;
- git status/diff views when relevant files change.

---

## Native git sync

Git behavior needed by the GUI is native:

- Pi RPC connect calls `sync_workspace_on_pi_start` to fetch/pull-rebase when safe.
- Pi RPC turn completion, error, or disconnect calls `sync_workspace_on_pi_turn_done` to commit eligible workspace changes and push unpushed commits.
- The GUI passes its persisted `uiPrefs.autoCommitEnabled` value into native sync; there is no workspace-level `.repohub-gui-settings.json` coordination file.
- Failures surface as persistent GUI notifications (`notificationPush`).

T114 will further gate this native sync by file-watcher-observed pending changes so lifecycle events flush only when relevant files changed.

---

## Removed HTTP event names

These legacy names are retained here only as migration references; no supported GUI runtime path emits or accepts them.

| Removed event | Final disposition |
|---|---|
| `agent-busy` | Replaced for cockpit by Pi RPC-native turn start (`prompt` send / first RPC activity). |
| `agent-idle` | Replaced for cockpit by `pi-rpc:done`, idle, and disconnect handling. |
| `task-activated` | Replaced by `.lock` file-watcher activation scoped to the live registered Pi RPC cockpit session. |
| `session-ended` | Replaced by Pi RPC close/disconnect cleanup. |
| `auto-commit-error` | Replaced by native Pi RPC git sync failure notifications (`notificationPush`). |
| `file-editing` / `file-edited` | Replaced by native `pi-rpc:file-editing` / `pi-rpc:file-edited`. |
| `checkpoint-created`, `session-updated`, `files-updated`, `phase-updated`, `agent-awaiting-input`, `agent-retrying` | Retired stale integration events. |

---

## Test coverage

| Layer | Test file | Coverage |
|---|---|---|
| Pi RPC frontend event handling | `src/__tests__/usePiRpcEvents.test.tsx` | Pi panel event routing plus native cockpit turn start/idle/cleanup. |
| Cockpit task activation/file refresh | `src/__tests__/harnessThunks.test.ts` | Pi RPC-only `.lock` activation and file-watcher cockpit refresh. |
| Frontend session activity | `src/__tests__/sessionActivity.test.ts` | Turn/edit activity reducer model. |
| Rust Pi RPC integration | `src-tauri/src/pi_rpc_ops.rs` tests | RPC event mapping, edit/write diff capture, command translation. |
| Rust single-instance lock | `src-tauri/src/single_instance.rs` tests | App single-instance guard. |
