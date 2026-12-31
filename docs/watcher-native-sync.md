# File Watcher and Native Git Sync Events

**Purpose:** contracts for watcher-driven refresh, the Sources browser's lack of subscriptions and native Git sync. Start with [Unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths) in the event entry guide. Pi RPC events are in [Pi RPC events](integration-event-sources.md#pi-rpc-cockpit-events); receipts and handoff in [Guided publication events](guided-publication-events.md). Watcher-driven `.lock` task assignment is in the [assignment matrix](guided-publication-events.md#task-assignment-and-activation).

## File watcher artifact and git metadata refresh

[Workspace browsing](workspace-browsing.md) owns the pure route snapshot and keyed
queue. `services/fileWatcher.ts` supplies typed native subscriptions;
`app/events/fileWatcher.ts` composes cross-feature refreshes. Disposal cancels that
instance's queued callbacks, not a replacement listener or already-started native work.

**Artifact refresh.** Task artifact writes need no agent events. The Rust watcher emits `file-changed` / `directory-changed`; the frontend listener coalesces them (keyed, bounded, so sustained events cannot starve selected-workspace work) and refreshes:

- clean open tabs whose files changed (dirty editor buffers are never touched);
- workspace/task summary after coalescing affected paths; task artifacts re-read only their task, and folder changes update affected topology;
- loaded [Cockpit artifacts](cockpit-projections.md#artifact-reads-and-activation) for every path-matched registered session and the live-session fallback, with a 250 ms settling reread and load tokens rejecting stale completions; Review and Brief still refresh on an editor save echo, without rereading the editor tab;
- Git status/diff views when relevant files change.

`epic.md` refreshes epic status; the task ID association file and repository
topology refresh their own root facts. Generated `INDEX.md` and `README.md` and
the successor ledger are not summary inputs. An ambiguous route uses a full
refresh. [Task metadata and scanning](backend-architecture.md#task-metadata-and-workspace-scanning)
owns cache and explicit refresh semantics.

Content writes to existing files do not reload Files listings; create/delete/unknown paths refresh the affected expanded directory. `artifacts/` has no backup subscription.

**Scope and interests.** [File watcher scope and interests](#file-watcher-scope-and-interests) owns what is registered and which surfaces create watcher interest.

**Git surfaces.** Live Diff source freshness is mount/focus/manual-refresh driven, not continuous source observation. Details keeps its last observation until explicit Refresh Git context or a new opening. Metadata/topology changes refresh all live Git surfaces and the selected diff through bounded queues. Partial registration is not success: a failed observation retires resources and emits `file-watcher-failed` (`path` = workspace root, `kind` = diagnostic), shown as an error for the current workspace only. Diagnostics report counts, never file contents.

On macOS, access-time-only `NOTE_ATTRIB` hints are suppressed for admitted regular files and Git metadata, so reading comparison bytes cannot trigger a refresh loop; real writes, replacement, deletion, permission changes and unknown observations still count.

These `.git` paths emit `git-metadata-changed`: `.git/index`, `.git/HEAD`, `.git/packed-refs`, `.git/refs/**`, `.git/logs/HEAD`, and `.git/worktrees/<name>/{HEAD,index,logs/HEAD}`. The frontend debounces them for 1000 ms, then refreshes multi-repo Git status and the selected diff. Other `.git` internals (objects, hooks, config, worktree `gitdir`) and source-file churn are ignored.

## File watcher scope and interests

**What is watched.** On macOS the watcher uses explicit kqueue vnode registrations (no FSEvents ancestor stream): admitted Workspace files/directories, directory-only catalog topology and live-consumer Git metadata. It never recursively subscribes scratch/generated trees, source checkouts or Git objects; directory interest sees entry changes, not descendant content. A task folder whose `checklist.md` status is Done or Cancelled registers only the folder, `checklist.md`, `kanban.json` and `.lock`; a `checklist.md` event re-plans that folder, so closing or reopening a task retires or restores its other files. Atomic replacements, new and removed files in a closed folder still arrive through the folder vnode. An in-place edit to another closed-task file without live interest may stay stale until the hourly safety sweep; read-your-writes paths are independent of watcher latency. An unwatched rewrite that preserves both file size and nanosecond mtime can evade that sweep. Discovery never follows scratch aliases, and Git pointer resolution is limited to configured roots. Non-macOS uses notify with the same explicit plan. Each admitted file/directory costs one descriptor: before registering, macOS budgets the plan plus headroom and may raise Pivan's own soft descriptor limit within its hard limit (handling Finder's inherited 256); impossible capacity fails explicitly rather than observing partially.

**Interest.** `startFileWatcherScope` derives transient interest from the Diff sidebar, open git-diff tabs and active Cockpit Git comparison contexts. The selected task's badge keeps its bounded comparison metadata active even with Git closed; Details, Sources and task cleanup add no ongoing Git interest. `liveWorkspaceFiles` carries open Workspace scratch tabs, open task-folder tabs, the Kanban Details target's trace and review, and loaded Cockpit artifacts so they stay individually watched. It also covers readable friction files on tasks closed within 72 hours and on any closed task with unprocessed friction, so in-place edits update the Kanban count without watching every closed-task file. The typed `set_file_watcher_interests` command takes `{ workspaceRoot, interests: { gitLive, liveWorkspaceFiles, shallowWorkspaceDirectories? } }` (directories default empty; a stopped/different workspace refuses) and replies `{ previewOnlyFiles, rejectedWorkspaceFiles, rejectedWorkspaceDirectories }` naming omitted candidates. Live files must be `scratch.noindex/`, direct task-folder files or an epic-root `decisions.md`; paths are checked parent-first; existing regular external alias targets become preview-only without registration; broken/escaping aliases are rejected; genuine observer failures reject the command. The frontend reports rejected candidates once per unchanged scope, serializes requests and rejects obsolete ones. Interest changes reconcile descriptor deltas only. Switching or clearing the workspace retires the old owner first; re-selecting the same workspace recovers a stopped observer.

**Shallow `scratch.noindex` directories.** Only visibly expanded selected-workspace `scratch.noindex` directories in Files → Workspace get shallow interest: exact admitted directory inodes, no content enumeration, no recursive coverage, aliases/foreign paths refused. Events trigger a fresh, coalesced visible-directory read (one active read plus a dirty follow-up), never summary, Git status or harness checks. See [listing freshness](workspace-browsing.md#workspace-listing-freshness).

## On-demand Sources browser

The [Sources browser](sources-browser.md) adds no subscriptions or event routes. Its catalog and shallow directories refresh only from browsing, explicit refresh and successful child mutations. Source tabs reread only on explicit open/revisit/refresh, preserving dirty buffers; ordinary watcher/Pi/global tab refresh does not read source tabs. Source operations never enqueue workspace native sync paths.

## Native git sync

[Frontend Git workflows](git-workflows.md) expose the public refresh/sync commands
used by explicit UI and session event adapters. The Git-local Rust owner coordinates
automatic startup, periodic and watcher cleanup/pull. Sync policy, explicit requests
and fact-only frontend presentation retain their separate owners.

Git behavior needed by the GUI is native and watcher-gated:

- Pivan automatically syncs eligible operational changes in the selected workspace. There is no setting or migration; the old app-support preference has no effect and is left untouched.
- Dev builds still require `VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1`. Sync never selects a workspace, initializes Git, configures a remote or operates on an enclosing repository.
- Pi RPC connect calls `sync_workspace_on_pi_start` to fetch/pull-rebase when safe, but only when native Pi git sync is enabled for the build/launch.
- File-watcher `file-changed` events classify changed paths as harness/control eligible, full-workspace eligible, or ignored when native Pi git sync is enabled. All paths outside the selected workspace—including canonical source clones and app-owned task worktrees—plus the legacy contained `repos/` directory, build outputs, git internals, and other noisy/generated paths are excluded from workspace-level native sync.
- Pi RPC turn completion, error, or disconnect dispatches `flushPendingGitSync`; it calls `sync_workspace_on_pi_turn_done` only when native Pi git sync is enabled and file-watcher-observed pending paths are eligible for native harness/control sync.
- While the native app is running with a selected root, the Rust background owner gives the same safe harness/control cleanup then pull a minimum opportunity to run about once per minute, independently of React mounts, JavaScript timers and WebView subscriptions. A scheduled tick is skipped when native Pi git sync is disabled, no workspace root is loaded, a sync is already in flight, or any relevant native sync attempt (cleanup or Pi turn-done flush) already ran within the last ~60 seconds. The scheduled path reuses the existing native harness cleanup and never broadens the selected-workspace ownership boundary or reviewed-deliverable exclusions. Behind `origin/main` states fast-forward automatically when Git can preserve local dirty files, and a diverged `main` whose local commits hold only safe task state is [combined and pushed](backend-architecture.md#combining-after-a-refused-push) without a clean tree; generated-summary dirt in `README.md` / `epics/*/INDEX.md` can be regenerated after fast-forward. Pivan only warns when unsafe local commits, non-`main` state, untracked-overwrite risk, or true content conflicts require operator action.
- Feature briefs are eligible for watcher, lifecycle and scheduled sync when they match the [operational path policy](backend-architecture.md#git-sync-capability-contract). They are not generated summaries; a content conflict stops sync.
- Epic-root `epics/E…/notes.md` is authored operational state, eligible for the same watcher/lifecycle/scheduled sync as `epic.md`. Task-local, nested, source and external notes gain no eligibility. Notes content conflicts are never regenerated as generated summaries; normal authored-conflict safety stops apply.
- Native GUI git sync passes only pending harness/control paths. Deleted/missing paths remain valid pending paths so tracked removals can be staged.
- The explicit task-optional [`workspace-publish`](cli/managed-git.md#explicit-workspace-maintenance-publication) request may publish approved exact-path maintenance independently of automatic sync. Native sync quietly skips while the managed writer is still holding the shared lock after admission waits. Publication refuses unpublished ancestors and never enables or relies on automatic sync to finish publication. Existing GUI manual commit semantics are unchanged.
- This is **automatic workspace sync**, not globally disabled Git or broader source auto-commit. Status/diff inspection, explicit manual commit/push, source worktrees/PRs, agent-issued Git, CLI task publication and external hooks are unchanged. Missing-HEAD inspection errors remain real errors.

## Native git sync admission and diagnostics

These rules continue the [Native git sync](#native-git-sync) contract: selected-root admission, background facts, failure handling and diagnostics.

- The native owner gates startup, watcher, periodic, and explicit Pi work by the selected root, its generation and the dev environment. Replacing or clearing the selection invalidates queued work. Already admitted Git operations finish safely; cleanup rechecks admission before its separate pull. A native skipped outcome is quiet and is not successful synchronization. Git failures remain owner-specific; there is no separate network recovery timer or badge.
- `get_workspace_git_background` is a read-only snapshot; `workspace-git-background` events carry selected root, generation, ordered sequence, running/attempt facts and bounded latest outcome. Subscribe-before-read projection rejects stale facts and rehydrates on remount without mutation. The independent frontend stale-process owner consumes eligible native `refreshOpportunity` facts without gaining deletion permission.
- Successful sync clears flushed pending paths and refreshes git status. Failed sync keeps paths pending for retry and surfaces a persistent GUI notification (`notificationPush`). Skipped no-op syncs are quiet.
- Unsafe local-ahead refusal follows the [per-commit path policy](backend-architecture.md#git-sync-capability-contract). If a Pi turn-done flush sees unsafe local-ahead history, it refreshes `origin/main` once before warning: an explicit push to the validated URL can have reached the remote without updating the tracking ref. The flush proceeds only if the refresh confirms no local commits remain ahead; failed refreshes and stranded or unrelated local commits still warn. Diagnostic-only history adds bounded escaped actual commit SHA/title/path context and canonical-path-derived task owners (or explicit unknown/non-task ownership). Explicit and retained-background cleanup display the native cause first; the unrelated watcher/cleanup trigger is secondary, never inferred ownership. Retry thresholds and pending error facts remain intact; network fallback errors keep their original messages in owner-specific Git diagnostics. Existing local-ahead content history requires the [reviewed feature-worktree/PR and primary reconciliation recipe](git-workflows.md#retained-content-publication-and-primary-reconciliation), not automatic operational publication. Retained task attachments (small text included) use ignored primary-workspace artifacts without Git effects. There is no automatic migration.

For bridge-driven smoke of these routes, use the [dev bridge runbook](dev-bridge.md); production builds accept no UI-driving commands.
