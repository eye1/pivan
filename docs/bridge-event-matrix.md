# Bridge Event Matrix — Canonical Schema

**Purpose:** Single source of truth for every event name, who emits it, what payload fields matter, and how the frontend routes/reacts to it. Updated 2026-05-07 as part of T045 Phase 1.

---

## Event catalog

| #   | Event name             | pi emits?                                                | Claude emits?                                          | In `HarnessEventType`? | Route             | Effect                                             |
| --- | ---------------------- | -------------------------------------------------------- | ------------------------------------------------------ | ---------------------- | ----------------- | -------------------------------------------------- |
| 1   | `agent-busy`           | ✅ `agent_start`                                         | ✅ `UserPromptSubmit`                                  | ✅                     | Pre-route         | Session status → busy, starts new turn             |
| 2   | `agent-idle`           | ✅ `agent_end`                                           | ✅ `Stop` hook                                         | ✅                     | Pre-route         | Session status → idle, closes current turn         |
| 3   | `agent-retrying`       | ❌ (removed)                                             | ❌                                                     | ❌                     | —                 | **Removed — no value per operator**                |
| 4   | `agent-awaiting-input` | ❌                                                       | ✅ `Notification` hook                                 | ✅                     | Pre-route         | Session status → awaiting-input                    |
| 5   | `task-activated`       | ✅ `.lock` file write                                    | ✅ `.lock` file write                                  | ✅                     | `live-task-event` | Opens/retargets cockpit, promotes session to live  |
| 6   | `checkpoint-created`   | ❌ removed — file watcher refreshes artifacts            | ❌ removed — file watcher refreshes artifacts          | ✅ legacy accepted     | `skip`            | Deprecated/no normal emitter                       |
| 7   | `session-updated`      | ❌ removed — file watcher refreshes artifacts            | ❌ removed — file watcher refreshes artifacts          | ✅ legacy accepted     | `skip`            | Deprecated/no normal emitter                       |
| 8   | `files-updated`        | ❌ removed — file watcher refreshes artifacts            | ❌ removed — file watcher refreshes artifacts          | ✅ legacy accepted     | `skip`            | Deprecated/no normal emitter                       |
| 9   | `file-editing`         | ❌ bridge removed; RPC uses native `pi-rpc:file-editing` | ✅ `PreToolUse` hook                                   | ✅                     | `file-editing`    | Sets `editingNowPath` in session activity          |
| 10  | `file-edited`          | ❌ bridge removed; RPC uses native `pi-rpc:file-edited`  | ✅ non-artifact tool use + diffPayload (via temp file) | ✅                     | `file-edited`     | Records edits in turn files with before/after diff |
| 11  | `session-ended`        | ✅ `session_shutdown`                                    | ✅ `SessionEnd` hook                                   | ✅                     | `session-ended`   | Clears session status/activity, forgets task       |

**Total distinct event names:** 10 (1 removed: `agent-retrying`)
**In `HarnessEventType` union:** 10
**Never emitted:** `phase-updated` (planned, no bridge emits it yet)

---

## Bridge capability comparison

| Capability                        | pi bridge                                    | Claude bridge                                                                |
| --------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------- |
| Turn lifecycle (busy → idle)      | ✅ Full                                      | ✅ Full (prompt → stop)                                                      |
| Lock detection → `task-activated` | ✅ `.lock` write in `tool_call`              | ✅ `.lock` write in `PreToolUse` + `PostToolUse`                             |
| Artifact event classification     | ❌ Removed; file watcher refreshes artifacts | ❌ Removed; file watcher refreshes artifacts                                 |
| Session-ended signal              | ✅ `session_shutdown`                        | ✅ `SessionEnd` hook                                                         |
| `file-editing` (pre-write signal) | ❌ bridge removed; native in Pi RPC          | ✅ `PreToolUse` hook                                                         |
| Diff payload on `file-edited`     | ❌ bridge removed; native in Pi RPC          | ✅ Before-content saved in PreToolUse, included in PostToolUse via temp file |
| Retry detection                   | ❌ Removed                                   | ❌                                                                           |

---

## Payload shape

All events share the `HarnessGuiEvent` envelope:

```typescript
{
  version: 1,
  eventType: string,           // ← canonical names above
  taskPath: string | null,
  filePaths: string[],
  primaryPath: string | null,
  note: string | null,
  harnessSessionId: string | null,
  harnessSessionLabel: string | null,
  guiTerminalSessionId?: string | null,
  diffPayload?: {
    before: string,
    after: string,
    source?: "harness-bridge" | "pi-rpc",
    toolCallId?: string,
    toolName?: string,
    hunks?: Array<{
      path: string,
      beforeStartLine: number | null,
      beforeEndLine: number | null,
      afterStartLine: number | null,
      afterEndLine: number | null,
      oldText: string,
      newText: string,
      matchStatus?: string,
    }>,
  },  // ← optional hunk metadata is currently Pi-RPC-native
}
```

### Per-event payload conventions

| Event                  | `taskPath`    | `filePaths`    | `note`                      | `diffPayload`                                            |
| ---------------------- | ------------- | -------------- | --------------------------- | -------------------------------------------------------- |
| `agent-busy`           | null          | []             | prompt preview (≤200 chars) | —                                                        |
| `agent-idle`           | null          | []             | "agent finished"            | —                                                        |
| `agent-awaiting-input` | null          | []             | "awaiting operator input"   | —                                                        |
| `task-activated`       | task dir path | [`.lock` path] | "task locked"               | —                                                        |
| `checkpoint-created`   | legacy only   | legacy only    | legacy only                 | —                                                        |
| `session-updated`      | legacy only   | legacy only    | legacy only                 | —                                                        |
| `files-updated`        | legacy only   | legacy only    | legacy only                 | —                                                        |
| `file-editing`         | null          | [file path]    | "agent editing file"        | —                                                        |
| `file-edited`          | null          | [file path]    | "file edited"               | ✅ before/after; optional hunks via Pi RPC native events |
| `session-ended`        | null          | []             | "session ended"             | —                                                        |

---

## Frontend routing (from `harnessEvents.ts`)

```
┌─────────────────────────────────────────────────────┐
│ handleHarnessEvent(event)                            │
│                                                      │
│  1. Pre-route: agent-busy/idle/retry/awaiting-input  │
│     → mutate session status + activity, return early  │
│                                                      │
│  2. resolveHarnessEventRoute(event, sid, liveSid)    │
│     ├─ "session-ended"  → forget session             │
│     ├─ "file-editing"   → update editingNowPath       │
│     ├─ "file-edited"    → record edits in turn        │
│     ├─ "skip"           → drop (wrong session)        │
│     └─ "live-task-event"→ refresh files, find task,   │
│                            retarget cockpit, promote  │
│                            session if task-activated  │
└─────────────────────────────────────────────────────┘
```

**Session gating:**

- Pre-route events (agent status): always accepted if `guiTerminalSessionId` parses to a valid int
- `session-ended`, `file-editing`, `file-edited`: accepted for any valid session
- `live-task-event`: only `task-activated` is routed here now; artifact refresh events are file-watcher driven and skipped if received from legacy emitters

**Rust-side additional gate:** `is_allowed_harness_event()` in `terminal_ops.rs` — drops events where `guiTerminalSessionId` doesn't match any currently-open terminal session. This prevents stale events from dead sessions reaching the frontend at all.

---

## Workspace-root detection — drift

| Layer         | Checks                                                           | Code location                             |
| ------------- | ---------------------------------------------------------------- | ----------------------------------------- |
| pi TypeScript | `CLAUDE.md` + `epics/` (README.md removed — aligned with Python) | `repohub-gui-bridge.ts:isWorkspaceRoot()` |
| Python hooks  | `CLAUDE.md` + `epics/` (no README.md)                            | `_rh_common.py:find_workspace_root()`     |
| rh-gui-emit   | Script location (`__file__` parents[2]) or `WORKSPACE_ROOT` env  | `rh-gui-emit:resolve_workspace_root()`    |
| Rust (GUI)    | `epics/` + `CLAUDE.md` + `README.md` (walk up from cwd)          | `lib.rs`                                  |

**README.md requirement:** pi and Python hooks both check `CLAUDE.md` + `epics/` only (README.md was removed in T045 Phase 4). The Rust GUI backend still requires `README.md` in addition to `epics/` and `CLAUDE.md`. This is a minor divergence but harmless in practice (all three files are always present).

---

## Test coverage

| Layer                     | Test file                                             | Tests                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pi pure functions         | `.pi/extensions/__tests__/repohub-gui-bridge.test.ts` | extractTouchedPaths, isTaskArtifactPath, deriveTaskPath, choosePrimaryPath, isLockPath, resolveEventType, resolveNote, applyEditInputToContent, revertEditInputFromContent |
| Python hooks              | `.claude/hooks/tests/`                                | `_rh_common`, `rh-gui-bridge-prompt`, `rh-gui-bridge-tool` pytest tests                                                                                                    |
| Frontend types            | `src/__tests__/`                                      | No type-only tests; `HarnessEventType` union is compile-time only                                                                                                          |
| Frontend router           | `src/__tests__/harnessEvents.test.ts`                 | `resolveHarnessEventRoute` tests                                                                                                                                           |
| Frontend session activity | `src/__tests__/sessionActivity.test.ts`               | `reduceSessionActivity`, `applySessionActivityEvent` tests                                                                                                                 |
| Shell emitter             | None                                                  | —                                                                                                                                                                          |
| Rust bridge               | None                                                  | Acceptance via integration (smoke test)                                                                                                                                    |

**Gap:** no cross-bridge integration/fixture tests that verify an event emitted by pi or Claude is correctly parsed, routed, and reacted to by the frontend. Tests exist in silos.

**Pi RPC cockpit enrichment:** native RPC mode emits internal Tauri events (`pi-rpc:file-editing`, `pi-rpc:file-edited`) from `pi_rpc_ops.rs`. These are not HTTP harness bridge events, but they write the same cockpit/session activity facts. `pi-rpc:file-edited` carries `diffPayload.source = "pi-rpc"`, `toolCallId`, `toolName`, and optional `hunks[]` with exact original-file line ranges. `.pi/extensions/repohub-gui-bridge.ts` no longer emits artifact refresh events or non-artifact edit/diff bridge events; it keeps explicit task/session lifecycle events and local side effects. Explicit workspace scripts may still call `rh-gui-emit`; `scripts/rh-lock.py` uses this path for the special `task-activated` lifecycle event. Session activity still de-duplicates matching before/after edit records as a compatibility guard for older/stale hybrid sessions.

---

## See also

- [`.pi/docs/bridge-events.md`](../../.pi/docs/bridge-events.md) — integration architecture: agent-to-bridge event flow for pi and Claude Code, non-blocking approach, common bridge (`rh-gui-emit`) usage, and per-event walkthrough for both agents.
