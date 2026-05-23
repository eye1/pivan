# Bridge / Pi RPC Event Matrix — Canonical Schema

**Purpose:** Single source of truth for RepoHub GUI agent-event integration after T111 v2 removed embedded-terminal HTTP bridge support.

---

## Supported integration model

RepoHub GUI no longer accepts local HTTP harness events from embedded terminals, Pi CLI/non-RPC sessions, workspace scripts, or Claude Code. Embedded terminal GUI/backend support has been removed entirely.

Supported GUI data sources are now:

| Source | Transport | Purpose |
|---|---|---|
| Pi RPC subprocess | Tauri `pi-rpc:*` events from `src-tauri/src/pi_rpc_ops.rs` | Structured Pi panel activity, cockpit turn boundaries, edit/write cockpit diffs, native git lifecycle sync triggers |
| Native git operations | Tauri commands from `src-tauri/src/git_ops.rs` | Pull on Pi connect, commit/push on Pi turn completion/error/disconnect, persistent error notifications |
| File watcher | Tauri `file-changed` / `directory-changed` events | Open-tab refresh, workspace/task summary refresh, task artifact refresh, `.lock` task activation for live Pi RPC cockpit sessions |
| User gestures | Redux actions from GUI surfaces | Active/live session selection, cockpit visibility, tabs, review comments |

Unsupported/removed transports:

- `.repohub-gui-bridge.json` / `.repohub-gui-bridge-dev.json` discovery files.
- `.claude/bin/rh-gui-emit`.
- `POST /api/harness/event` / `harness-activity` Tauri events.
- `RH_GUI_TERMINAL_SESSION_ID` env threading.
- `.pi/extensions/repohub-gui-bridge.ts` GUI event emission.

---

## Removed HTTP event names

These event names are no longer supported by any GUI runtime path:

| Removed HTTP event | Final disposition |
|---|---|
| `agent-busy` | Replaced for cockpit by Pi RPC-native turn start (`prompt` send / first RPC activity). |
| `agent-idle` | Replaced for cockpit by `pi-rpc:done`, idle, and disconnect handling. |
| `task-activated` | Replaced by `.lock` file-watcher activation scoped to the live registered Pi RPC cockpit session. |
| `session-ended` | Replaced by Pi RPC close/disconnect cleanup. Plain terminal close is terminal-only. |
| `auto-commit-error` | Replaced by native Pi RPC git sync failure notifications (`notificationPush`), not by an HTTP event. |
| `file-editing` / `file-edited` | Already replaced by native `pi-rpc:file-editing` / `pi-rpc:file-edited`. |
| `checkpoint-created`, `session-updated`, `files-updated`, `phase-updated`, `agent-awaiting-input`, `agent-retrying` | Retired stale bridge events. |

---

## Pi RPC cockpit events

Native Pi RPC mode emits GUI-internal Tauri events directly from `repohub-gui/src-tauri/src/pi_rpc_ops.rs`:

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

Task activation is no longer emitted by scripts or terminals. The supported path is file-watcher based:

```
.lock file changes
  → file-watcher listener sees file-changed
  → derive epics/<epic>/<task> from the .lock path
  → only continue if liveTerminalSessionId is a registered Pi RPC cockpit session
  → refresh workspace summary
  → sessionsSlice.taskRemembered(sessionId, taskPath)
  → harnessSlice.taskActivated(sessionId)
  → load cockpit checklist/trace content
```

This preserves Pi RPC cockpit task activation without any embedded terminal GUI/backend path.

---

## File watcher artifact refresh

Task artifact writes do not need bridge events. The Rust file watcher emits `file-changed` / `directory-changed`, and the frontend file-watcher listener refreshes:

- clean open tabs whose backing files changed;
- workspace/task summary when task artifacts change;
- loaded live cockpit checklist/trace content when the touched path matches the active cockpit task;
- git status/diff views when relevant files change.

---

## Test coverage

| Layer | Test file | Coverage |
|---|---|---|
| Pi RPC frontend event handling | `src/__tests__/usePiRpcEvents.test.tsx` | Pi panel event routing plus native cockpit turn start/idle/cleanup. |
| Cockpit task activation/file refresh | `src/__tests__/harnessThunks.test.ts` | Pi RPC-only `.lock` activation and file-watcher cockpit refresh. |
| Frontend session activity | `src/__tests__/sessionActivity.test.ts` | Turn/edit activity reducer model. |
| Rust Pi RPC bridge | `src-tauri/src/pi_rpc_ops.rs` tests | RPC event mapping, edit/write diff capture, command translation. |
| Rust single-instance lock | `src-tauri/src/single_instance.rs` tests | App single-instance guard formerly colocated with the HTTP bridge. |
