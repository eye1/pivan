# Pivan Event Performance Audit

**Date:** 2026-06-01  
**Task:** E0007 T126 — GUI freeze RCA and git status backend job

## Current event-chain status

The suspected freeze chain has been instrumented and partially mitigated:

```text
external Pi CLI / workspace write / git metadata
  → Rust file watcher
  → frontend fileWatcherListener
  → route planning
  → optional git/workspace/tab/cockpit refresh thunks
  → Tauri command / Redux update / render
```

New permanent-but-opt-in diagnostics write `perf/*` lines to `.pivan-state-log`:

```js
localStorage.setItem("pivan.perf-trace", "on");
localStorage.setItem("pivan.state-log", "force-on"); // optional full Redux chain in release
```

Summarize latest chains:

```bash
node scripts/perf-trace-graph.mjs .
```

The perf trace is **not temporary**. It is intentionally kept behind flags. With the flag off, trace calls are no-ops and the main-thread stall monitor is not started.

For production stutter investigations that need ranked event/action evidence without browser devtools, use the bounded UI-blocking profiler through the local bridge:

```bash
node scripts/ui-blocking-profiler.mjs enable
# exercise multiple Pi sessions and representative typing
node scripts/ui-blocking-profiler.mjs summary --limit=15
node scripts/ui-blocking-profiler.mjs disable --limit=15
```

The profiler is off by default, stores only in-memory aggregate buckets, and reports top sources by total blocking time and by frequency. It covers DOM input-event context, Redux action reducer timing, Pi RPC event handlers, file-watcher handling/coalesced dispatches, existing perf-trace durations, and main-thread stalls. Stall attribution uses the most recent safe event/action context when it is fresh; otherwise summaries keep an explicit `unattributed` bucket rather than overclaiming causality.

## Event source matrix

| Source                    | Frontend entry                             | Potential heavy work                                                                                                                                              | Current backpressure                                                                                                                                                                                                                                 | Residual risk                                                                | Decision                                                                           |
| ------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `file-changed`            | `fileWatcherListener.handleEvent`          | selected-workspace tab refresh, workspace summary, cockpit content refresh, native git-sync pending marker; selected-workspace git/diff refresh when Diff is live | keyed coalescing with a 250 ms bounded wait for interactive/artifact routes; final quiet-window artifact/tab reread; git status gated/throttled; `.pi/`, legacy `<workspace>/repos/**`, and canonical repository/worktree source-file churn rejected | workspace summary refresh can still be frequent during epics artifact bursts | Keep trace; consider async/throttle workspace summary if perf trace implicates it  |
| `directory-changed`       | `fileWatcherListener.handleEvent`          | selected-workspace structural directory reload, workspace summary refresh under `epics/`, canonical repository-list summary refresh                               | reload keyed by directory; existing-file content writes skip listing reads; canonical repo/worktree roots are non-recursive listing watches                                                                                                          | large selected-workspace directory reads could stall if expanded dir is huge | Medium follow-up: move workspace FS commands to backend jobs if trace shows stalls |
| `git-metadata-changed`    | `handleGitMetadataEvent`                   | multi-repo git status + selected diff reload                                                                                                                      | emitted only for a narrow `.git` metadata subset; ignored unless git surface live; 1000ms debounce; 10s git status throttle                                                                                                                          | selected diff reload can still read file + HEAD when diff open               | Accept; trace will show `perf/gitDiffEnd` if problematic                           |
| Pi RPC streaming          | `usePiRpcEvents`                           | Redux text/thinking/tool updates and activity feed rendering                                                                                                      | backend emits the first tool-argument preview, then updates at bounded accumulated-byte intervals with an authoritative final flush; frontend frame-coalesces text/thinking/tool updates                                                             | high-frequency text/thinking render churn remains possible                   | Watch with `perf/reduxSlowAction`/stall logs                                       |
| Pi RPC file edited        | `processPiRpcFileEdited`                   | diff record creation, open tab refresh, cockpit render                                                                                                            | GUI session gating, dedup/path normalization from prior tasks                                                                                                                                                                                        | large diff payload/render cost                                               | Watch; no new action unless trace implicates                                       |
| Window focus              | `useWorkspaceAutoRefresh`                  | workspace summary scan                                                                                                                                            | 1500ms throttle; async backend job; latest frontend generation wins                                                                                                                                                                                  | large scans still consume background IO                                      | Watch profiler and consider stronger refresh coalescing only if needed             |
| File search               | `useFileSearch` → `search_workspace_files` | recursive workspace traversal                                                                                                                                     | frontend debounce and result limit                                                                                                                                                                                                                   | command is sync; large workspace can still cost                              | Medium follow-up: backend job + cancellation/latest-only                           |
| Manual Diff refresh       | Sidebar button                             | multi-repo git status                                                                                                                                             | explicit user action; no throttle; backend blocking job                                                                                                                                                                                              | acceptable                                                                   | Keep immediate                                                                     |
| Native git sync lifecycle | Pi status/done/error                       | commit/push/pull git subprocesses                                                                                                                                 | backend blocking job; git sync lock; pending-path gating                                                                                                                                                                                             | network operations can be long but off blocking command path                 | Accept                                                                             |

## Tauri command audit

| Command                           | Trigger class                  | Blocking potential                                                            | Current status                                                      | Recommendation                                               |
| --------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| `list_all_git_changes`            | watcher/manual/git surface     | high: scans harness root + canonical repositories/worktrees, git subprocesses | async + `spawn_blocking`; frontend coalesced/throttled for watcher  | Done                                                         |
| `read_git_head_file`              | diff load                      | medium: git subprocess                                                        | async + `spawn_blocking`                                            | Done                                                         |
| `resolve_git_hub_url`             | UI hover/action                | medium: git subprocess                                                        | async + `spawn_blocking`                                            | Done                                                         |
| `commit_and_push_all`             | manual                         | high/network                                                                  | async + `spawn_blocking`                                            | Done                                                         |
| `sync_workspace_on_pi_start`      | Pi connect                     | high/network                                                                  | async + `spawn_blocking`                                            | Done                                                         |
| `sync_workspace_on_pi_turn_done`  | Pi turn done                   | high/network                                                                  | async + `spawn_blocking`                                            | Done                                                         |
| `sync_workspace_harness_changes`  | watcher cleanup                | high/network                                                                  | async + `spawn_blocking`                                            | Done                                                         |
| `scan_current_workspace`          | startup/focus/watcher artifact | medium-high: recursive task summary IO                                        | async + `spawn_blocking`; frontend publishes latest generation only | Done                                                         |
| `search_workspace_files`          | user typing                    | medium-high: recursive traversal                                              | sync command + frontend debounce                                    | Follow-up candidate: backend job + latest-only cancellation  |
| `read_workspace_directory`        | tree expand/watcher dir reload | low-medium                                                                    | sync command                                                        | Accept unless trace flags large directories                  |
| `read_workspace_file`             | open/refresh tab/diff          | low-medium bounded by `MAX_FILE_SIZE`                                         | sync command                                                        | Accept; consider backend job if large files appear in stalls |
| `read_workspace_asset_data_url`   | image open                     | medium: read+base64 bounded                                                   | sync command                                                        | Accept; not watcher-driven                                   |
| `write/create/delete_workspace_*` | user action                    | medium for recursive delete                                                   | sync command                                                        | Accept for user action; backend job if deletes large trees   |
| `pi_rpc_load_session_activity`    | session tree/fork/resume       | medium-high: parses session JSONL                                             | sync command                                                        | Follow-up candidate if session browsing stalls               |
| `pi_rpc_send_*` / `close`         | user/Pi control                | low: writes stdin/locks                                                       | sync command                                                        | Accept                                                       |
| `append_state_log_line`           | diagnostics                    | low-medium file append/flush                                                  | async command; no-op unless dev/forced                              | Accept                                                       |
| dictation commands                | user action                    | external speech manager                                                       | sync                                                                | Accept unless observed                                       |

## Coding guidance

1. **16ms UI-frame rule:** any reducer, selector, or synchronous frontend work expected to exceed one frame (~16ms) must be measured or moved out of render/event handling.
2. **50ms backend-command rule:** any Tauri command expected to exceed ~50ms, spawn subprocesses, perform recursive filesystem traversal, parse large files, or use network must be `async` and run blocking work via `tauri::async_runtime::spawn_blocking`.
3. **Backend-event rule:** any work triggered by backend events (`file-changed`, `directory-changed`, `git-metadata-changed`, `pi-rpc:*`) must have explicit backpressure: coalesce, debounce, throttle, latest-only, or queue with a concurrency limit.
4. **No watcher-to-heavy-work direct path:** file watcher routes must never dispatch an unbounded expensive thunk directly. Every expensive route needs a named throttle/debounce policy and tests.
5. **Manual is different:** explicit user actions may run immediately, but long work still belongs in backend jobs and should show loading state.
6. **Keep diagnostics gated:** perf logging and action logging are allowed in production only behind explicit localStorage flags; the UI-blocking profiler remains off by default and can be toggled through the narrow production-safe `ui-profiler-*` bridge commands.

## Recommended next audit follow-ups

If freezes persist after T126, inspect perf logs first. The next candidates to harden are:

1. `search_workspace_files` — move recursive traversal to backend blocking job and add latest-query cancellation if typing/search stalls appear.
2. `pi_rpc_load_session_activity` — move session JSONL parsing to backend blocking job if session tree/fork browsing stalls.
3. Pi text/thinking activity feed render churn — virtualize or further coalesce if remaining `piRpc/*` events correlate with slow Redux/render stalls.
