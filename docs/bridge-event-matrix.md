# Bridge Event Matrix — Canonical Schema

**Purpose:** Single source of truth for every event name, who emits it, what payload fields matter, and how the frontend routes/reacts to it. Updated 2026-05-07 as part of T045 Phase 1.

---

## Event catalog

| # | Event name | pi emits? | Claude emits? | In `HarnessEventType`? | Route | Effect |
|---|---|---|---|---|---|---|
| 1 | `agent-busy` | ✅ `agent_start` | ✅ `UserPromptSubmit` | ✅ | Pre-route | Session status → busy, starts new turn |
| 2 | `agent-idle` | ✅ `agent_end` | ✅ `Stop` hook | ✅ | Pre-route | Session status → idle, closes current turn |
| 3 | `agent-retrying` | ❌ (removed) | ❌ | ❌ | — | **Removed — no value per operator** |
| 4 | `agent-awaiting-input` | ❌ | ✅ `Notification` hook | ✅ | Pre-route | Session status → awaiting-input |
| 5 | `task-activated` | ✅ `.lock` file write | ✅ `.lock` file write | ✅ | `live-task-event` | Opens/retargets cockpit, promotes session to live |
| 6 | `checkpoint-created` | ✅ `/rh-checkpoint` + artifact | ✅ `/rh-checkpoint` prompt + artifact | ✅ | `live-task-event` | Refresh files + workspace |
| 7 | `session-updated` | ✅ `/rh-session` + artifact | ✅ `/rh-session` prompt + artifact | ✅ | `live-task-event` | Refresh files + workspace |
| 8 | `files-updated` | ✅ default artifact event | ✅ all artifact touches | ✅ | `live-task-event` | Refresh files + workspace |
| 9 | `file-editing` | ✅ `tool_call` (write/edit) | ✅ `PreToolUse` hook | ✅ | `file-editing` | Sets `editingNowPath` in session activity |
| 10 | `file-edited` | ✅ `tool_result` non-artifact + diffPayload | ✅ non-artifact tool use + diffPayload (via temp file) | ✅ | `file-edited` | Records edits in turn files with before/after diff |
| 11 | `session-ended` | ✅ `session_shutdown` | ✅ `SessionEnd` hook | ✅ | `session-ended` | Clears session status/activity, forgets task |

**Total distinct event names:** 10 (1 removed: `agent-retrying`)
**In `HarnessEventType` union:** 10
**Never emitted:** `phase-updated` (planned, no bridge emits it yet)

---

## Bridge capability comparison

| Capability | pi bridge | Claude bridge |
|---|---|---|
| Turn lifecycle (busy → idle) | ✅ Full | ✅ Full (prompt → stop) |
| Lock detection → `task-activated` | ✅ `.lock` write in `tool_call` | ✅ `.lock` write in `PreToolUse` + `PostToolUse` |
| Artifact event classification | ✅ Checks `/rh-checkpoint`, `/rh-session`, fallback `files-updated` | ✅ Reads saved prompt, same classification |
| Session-ended signal | ✅ `session_shutdown` | ✅ `SessionEnd` hook |
| `file-editing` (pre-write signal) | ✅ `tool_call` | ✅ `PreToolUse` hook |
| Diff payload on `file-edited` | ✅ Before/after capture | ✅ Before-content saved in PreToolUse, included in PostToolUse via temp file |
| Retry detection | ❌ Removed | ❌ |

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
  diffPayload?: { before: string, after: string },  // ← pi-only on file-edited
}
```

### Per-event payload conventions

| Event | `taskPath` | `filePaths` | `note` | `diffPayload` |
|---|---|---|---|---|
| `agent-busy` | null | [] | prompt preview (≤200 chars) | — |
| `agent-idle` | null | [] | "agent finished" | — |
| `agent-awaiting-input` | null | [] | "awaiting operator input" | — |
| `task-activated` | task dir path | [`.lock` path] | "task locked" | — |
| `checkpoint-created` | task dir path | artifact paths | "checkpoint updated" | — |
| `session-updated` | task dir path | artifact paths | "session saved"/"session resumed"/"session updated" | — |
| `files-updated` | task dir path | artifact paths | "checklist updated" / "trace updated" / "plan updated" / "task artifacts updated" | — |
| `file-editing` | null | [file path] | "agent editing file" | — |
| `file-edited` | null | [file path] | "file edited" | ✅ pi only |
| `session-ended` | null | [] | "session ended" | — |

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
- `live-task-event` (includes task-activated, files-updated, checkpoint-created, session-updated): gated on `guiTerminalSessionId === liveTerminalSessionId`

**Rust-side additional gate:** `is_allowed_harness_event()` in `terminal_ops.rs` — drops events where `guiTerminalSessionId` doesn't match any currently-open terminal session. This prevents stale events from dead sessions reaching the frontend at all.

---

## Workspace-root detection — drift

| Layer | Checks | Code location |
|---|---|---|
| pi TypeScript | `CLAUDE.md` + `epics/` (README.md removed — aligned with Python) | `repohub-gui-bridge.ts:isWorkspaceRoot()` |
| Python hooks | `CLAUDE.md` + `epics/` (no README.md) | `_rh_common.py:find_workspace_root()` |
| rh-gui-emit | Script location (`__file__` parents[2]) or `WORKSPACE_ROOT` env | `rh-gui-emit:resolve_workspace_root()` |
| Rust (GUI) | `epics/` + `CLAUDE.md` + `README.md` (walk up from cwd) | `lib.rs` |

**README.md requirement:** pi and Python hooks both check `CLAUDE.md` + `epics/` only (README.md was removed in T045 Phase 4). The Rust GUI backend still requires `README.md` in addition to `epics/` and `CLAUDE.md`. This is a minor divergence but harmless in practice (all three files are always present).

---

## Test coverage

| Layer | Test file | Tests |
|---|---|---|
| pi pure functions | `.pi/extensions/__tests__/repohub-gui-bridge.test.ts` | extractTouchedPaths, isTaskArtifactPath, deriveTaskPath, choosePrimaryPath, isLockPath, resolveEventType, resolveNote, applyEditInputToContent, revertEditInputFromContent |
| Python hooks | `.claude/hooks/tests/` | `_rh_common`, `rh-gui-bridge-prompt`, `rh-gui-bridge-tool` pytest tests |
| Frontend types | `src/__tests__/` | No type-only tests; `HarnessEventType` union is compile-time only |
| Frontend router | `src/__tests__/harnessEvents.test.ts` | `resolveHarnessEventRoute` tests |
| Frontend session activity | `src/__tests__/sessionActivity.test.ts` | `reduceSessionActivity`, `applySessionActivityEvent` tests |
| Shell emitter | None | — |
| Rust bridge | None | Acceptance via integration (smoke test) |

**Gap:** no cross-bridge integration/fixture tests that verify an event emitted by pi or Claude is correctly parsed, routed, and reacted to by the frontend. Tests exist in silos.

---

## See also

- [`.pi/docs/bridge-events.md`](../../.pi/docs/bridge-events.md) — integration architecture: agent-to-bridge event flow for pi and Claude Code, non-blocking approach, common bridge (`rh-gui-emit`) usage, and per-event walkthrough for both agents.

