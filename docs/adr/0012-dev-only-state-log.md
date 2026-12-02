# 0012. The action log is a development tool

Related guide: [diagnostics](../dev-bridge/diagnostics.md).

## Context

A per-action JSONL log is valuable when debugging state, but it is noisy, grows without bound and records payloads.

## Decision

- The action log middleware is registered only when `import.meta.env.DEV` is true. In production builds it is not in the dispatch chain.
- Each entry holds `ts`, `appSessionId`, `type`, `payload`, `digest` and `duration_ms_since_prev` and is written to `<workspace>/.pivan-state-log/<date>.jsonl` through the `append_state_log_line` command.
- Release builds make that command a silent no-op unless the frontend passes `force: true` for explicit operator-enabled diagnostics. The file rotates above 10 MB, and writes are serialised through one lock so concurrent dispatches never interleave lines.
- High-frequency actions that add no debugging value are excluded: the file-watcher coalescer thunk (about 70% of entries in an active agent session, with its payload already visible in the preceding action) and internal Pi RPC cockpit thunk lifecycle actions.
- The middleware never breaks dispatch: a log failure is swallowed.

## Consequences

- A new high-volume internal action should be added to the exclusion list.

## Code location

- `src/store/middleware/actionLog.ts` — `EXCLUDED_PATTERNS`
- `src-tauri/src/state_log.rs` — `append_state_log_line`
