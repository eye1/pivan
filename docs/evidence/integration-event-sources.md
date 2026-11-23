# Evidence — Pi RPC, File Watcher, and Native Git Event Sources

← [Pi RPC, File Watcher, and Native Git Event Sources](../integration-event-sources.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Test coverage

| Layer                                | Test file                                                                    | Coverage                                                                                              |
| ------------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Pi RPC frontend event handling       | `src/__tests__/usePiRpcEvents.test.tsx`                                      | Pi session event routing plus native cockpit turn start/idle/cleanup.                                 |
| Cockpit task activation/file refresh | `src/__tests__/harnessThunks.test.ts`                                        | Pi RPC-only `.lock` activation and file-watcher cockpit refresh.                                      |
| Frontend session activity            | `src/__tests__/sessionActivity.test.ts`                                      | Turn/edit activity reducer model.                                                                     |
| Rust Pi RPC integration              | `src-tauri/src/pi_rpc_ops.rs` tests                                          | RPC event mapping, edit/write diff capture, command translation.                                      |
| Production admission                 | `src-tauri/src/single_instance.rs`, `src-tauri/src/single_instance/tests.rs` | One production runtime per user; process lifetime/restart/unsafe-inode and dev-isolation regressions. |

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/integration-event-sources.md — Pi RPC, File Watcher, and Native Git Event Sources (baseline L3)

``````````text
**Purpose:** canonical event-source reference for Pivan after T111 removed embedded terminals, HTTP event ingestion, hook-driven GUI lifecycle, and Pi CLI/non-RPC GUI support.
``````````

### 2. docs/integration-event-sources.md — Pi RPC, File Watcher, and Native Git Event Sources (baseline L7)

``````````text
The optional [Claude Code subscription integration](claude-code-subscription.md)
(T1716) runs as a pinned provider **inside Pi**, loaded only for enabled future
processes. The official CLI is model transport/auth, not a GUI event source or tool
executor. Its upstream loopback relay does not restore any unsupported path below.
Default Off, explicit resources, Pi-owned tools/settlement and no-background-generation
boundaries remain. Subscription access and current billing require real-service proof,
not catalog size or fixture success.
``````````

### 3. docs/integration-event-sources.md — Pi RPC cockpit events (baseline L71)

``````````text
Thinking changes are session facts (T1261). `thinking_level_changed` requests a
bounded originating-session state refresh without establishing a turn or navigation.
Successful set/cycle thinking and model commands reconcile effective state; wrapped
`cycle_model` data includes both model and clamped thinking. `get_state.thinkingLevel`
is authoritative; global `get_settings` and capability lists never publish it. The
legacy thinking setting alias preserves request IDs and uses the same live command,
not global storage. The dedicated picker uses the originating model's capabilities;
`/settings` is user-owned App Settings navigation, not an RPC event.
``````````

### 4. docs/integration-event-sources.md — Pi RPC conformance matrix (current bundle) (baseline L177)

``````````text
Pivan's default bundled Pi runtime is `@earendil-works/pi-coding-agent` 1.5.2 (T1776; the matrix below was established on 1.5.0 and re-verified offline on 1.5.2). GUI RPC sessions execute that bundle with an external Node.js runtime; Node `>=22.19.0` is enforced by readiness/runtime diagnostics before a bundled session starts.
``````````

### 5. docs/integration-event-sources.md — Pi 1.5.0 fact fidelity (T1440) (baseline L224)

``````````text
For deterministic app smoke, the disposable launcher accepts `--source-harness
--rpc-fixture pi-fidelity` only with `AGENTS.md` exactly `# Disposable Pi fidelity
smoke\n`. `/handled` emits no run; `stream` holds early arguments; `hold` holds
execution for Stop; other input completes a tool with explicitly synthetic 6000ms
timing. This source-only fixture replaces raw Pi JSONL, not frontend state or native
admission, and makes no provider calls. T1527 adds exact-folder/header-validated
`switch_session`/`resume_session` and original `get_entries` replies for normal Resume
and same-native recovery smoke; persisted entry timestamps reflect actual fixture time.
No timing totals are injected by the fixture. Inspect current captures and stop only the
owned supervisor. Fixture duration is not a live-provider measurement.
``````````

### 6. docs/integration-event-sources.md — Pi 1.5.2 upgrade dispositions (T1776) (baseline L237)

``````````text
The exact published 1.5.2 package, its 1.5.1/1.5.2 changelog and the offline
reproduction below are the target evidence. Entry, Node >=22.19.0 engine and the
external-Node RPC host model are unchanged. The nested lock moves the Pi package
family to 1.5.2 and replaces the Mermaid renderer dependency (`grok-mermaid` ->
`lovely-mermaid`, Apache-2.0); parser and Claude Code pins are unchanged.
``````````

### 7. docs/integration-event-sources.md — Pi 1.5.2 upgrade dispositions (T1776) (baseline L243)

``````````text
| Target change                                                           | Consumer / disposition                                                                                                                                                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cacheWarming` now defaults to `"idle"` (30-minute between-run warming) | The guard's `cache_warming_decision` veto is independent of the default: only an explicit saved `streaming`/`idle` choice permits warming. The exact-package regression covers both modes. No settings rewrite. |
| `GrepOperations.readFile` no longer used for context lines              | No Pivan consumer; the guard checks tool inputs, not grep operations.                                                                                                                                           |
| RPC idle `ctx.shutdown()`, shutdown cleanup and token-refresh fixes     | Additive robustness; Pivan's settlement/abort handling is unchanged and covered by the offline RPC probes. RPC `reload` remains rejected by Pivan before reaching Pi.                                           |
| Anthropic message threads, provider default models, OAuth version fix   | Provider-side behavior; saved provider/model preferences are not rewritten. Not proven by offline probes.                                                                                                       |
| Missing-cwd interactive `Continue`/`Fork`/`Cancel` choice (1.5.2)       | Interactive TUI only; GUI RPC sessions do not use that prompt.                                                                                                                                                  |
``````````

### 8. docs/integration-event-sources.md — Pi 1.5.2 upgrade dispositions (T1776) (baseline L251)

``````````text
Earlier upgrade dispositions (Pi 1.5.0, T1438; Pi 0.86–0.87, T1039) are historical
evidence in [Pi upgrade history](pi-upgrade-history.md).
``````````

### 9. docs/integration-event-sources.md — Background guided creator requests (baseline L297)

``````````text
[T1443 creator delegation](task-create-session.md) is a separate bounded request into
the normal guided launcher, not task publication or worker Start. Native live-channel
registration/invalidation owns caller/workspace provenance and durable at-most-once
attempts; frontend reconciliation writes background session facts and actionable
failure warnings, with no success readiness notification. No tab, live session or
cockpit selection changes until the user selects the creator in Sidebar AI Sessions.
Publication receipts below associate only the creator, never its caller.
After a Pi-confirmed identity change (T1763), native renews only a fresh
delegation-only creator capability, linked from the revoked origin. Pending
reconciliation reads every origin of a live session, isolated per origin; exact
requests settle and route in the origin that holds them, and nothing is copied or
replayed ([recovery](task-create-session.md#after-fork-new-clone-switch-or-resume-t1763)).
``````````

### 10. docs/integration-event-sources.md — Explicit guided task publication receipts (baseline L326)

``````````text
Planner provenance (T1509) is captured before the original helper publication attempt, not by this asynchronous receipt consumer. Native provisioning publishes a narrow exact-context `planner-history.json` observation marker while owning the origin lock; session identity invalidation removes it before transport changes. The helper reads that exact bounded session history/current branch and stores the actual provider/model in the original task Git object. Missing/invalid/old/inactive binding remains Unknown without preventing ordinary creation. Receipts, acknowledgments, assignment/cost/naming and pending/Start authority are unchanged; delayed delivery never samples a later current model. See the [schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance-t1509).
``````````

### 11. docs/integration-event-sources.md — Recoverable pending publication (baseline L346)

``````````text
Snapshots expose typed `pendingPublications` as diagnostic facts. Frontend
consumption may warn about pending/uncertain delivery, but never assigns a task,
records planning cost, renames a session, selects UI or starts implementation from
pending evidence. Genuine fresh publication still emits and follows the unchanged
same-origin receipt/acknowledgment and separately consent-gated Start path. T1533
also retains original precommit attempt provenance before directory exposure. The
creator's exact attempt reconciliation observes initial artifact/directory/Git proof,
then emits only the existing known-commit pending request or verified receipt. Native
readers never infer publication from attempt files, matching paths or generic sync
commits. Helper/native managed mutation shares a Git-local flock; disabled native
sync remains disabled and unmanaged interference still refuses safely. Creator
reconciliation after safe preparation can observe later ordinary sync publication;
no request is resubmitted or task ID reallocated to recover it. Source fixtures do
not establish historical root cause or installed adoption.
``````````

### 12. docs/integration-event-sources.md — Opt-in verified implementation handoff (baseline L367)

``````````text
Final summary sync [runs once without the retired overlap-only admission/retry layer](pivan-harness-cli.md#summary-synchronization-and-guided-handoff). T1471 removes T1470's obsolete Busy source, not its independent producer exclusion, pre-write target verification or target/chain comparison before immutable request publication. Real parsing/validation/write failures and uncertain partial sync are not retryable; failure retains the same publication without a request. Existing retained requests never sync again. No replacement lock or new transient class is introduced. Installed adoption requires matching app/runtime, separately from source delivery.
``````````

### 13. docs/integration-event-sources.md — File watcher artifact and git metadata refresh (baseline L494)

``````````text
**Interest.** `startFileWatcherScope` derives transient interest from the Diff sidebar, open git-diff tabs and active Cockpit Git comparison contexts (T1633). The selected task's badge keeps its bounded comparison metadata active even with Git closed; Details, Sources and task cleanup add no ongoing Git interest. The typed `set_file_watcher_interests` command takes `{ workspaceRoot, interests: { gitLive, liveWorkspaceFiles, shallowWorkspaceDirectories? } }` (directories default empty; a stopped/different workspace refuses) and replies `{ previewOnlyFiles, rejectedWorkspaceFiles, rejectedWorkspaceDirectories }` naming omitted candidates. Scratch paths are checked parent-first; existing regular external alias targets become preview-only without registration; broken/escaping aliases are rejected; genuine observer failures reject the command. The frontend reports rejected candidates once per unchanged scope, serializes requests and rejects obsolete ones. Interest changes reconcile descriptor deltas only. Switching or clearing the workspace retires the old owner first; re-selecting the same workspace recovers a stopped observer.
``````````

### 14. docs/integration-event-sources.md — File watcher artifact and git metadata refresh (baseline L496)

``````````text
**Shallow `tmp` directories (T1694).** Only visibly expanded selected-workspace `tmp` directories in Files → Workspace get shallow interest: exact admitted directory inodes, no content enumeration, no recursive coverage, aliases/foreign paths refused. Events trigger a fresh, coalesced visible-directory read (one active read plus a dirty follow-up), never summary, Git status or harness checks. See [listing freshness](workspace-browsing.md#workspace-listing-freshness-t1694).
``````````

### 15. docs/integration-event-sources.md — Native git sync (baseline L512)

``````````text
[Frontend Git workflows](git-workflows.md) now expose the public refresh/sync commands
used by explicit UI and session event adapters. T1264 moves automatic startup,
periodic and watcher cleanup/pull into the Git-local Rust owner while retaining
sync policy, explicit requests and fact-only frontend presentation.
``````````

### 16. docs/integration-event-sources.md — Native git sync (baseline L519)

``````````text
- **Settings → Workspace Git → Automatic workspace Git sync** controls Pivan-owned automatic commit/pull/push for the selected workspace. Fresh installations default Off; an upgrade preserves On for the valid previously selected workspace. Choices live locally in app-support `workspace-auto-sync.json`, never in tracked workspace files. Newly selected roots default Off; explicit saved choices win.
- Native initialization records migration before startup/onboarding can persist a selection (including supported RepoHub selection recovery). Malformed/unreadable preference storage denies automatic work and Settings shows an error rather than silently enabling. Repair local storage and use **Reload sync preference**; a save is acknowledged only after atomic native persistence.
- Dev builds additionally require `VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1`, so a dev app cannot consume production sync by default. This opt-in never overrides workspace Off; Settings displays the saved choice and explains the inactive dev gate.
- Pi RPC connect calls `sync_workspace_on_pi_start` to fetch/pull-rebase when safe, but only when native Pi git sync is enabled for the build/launch.
- File-watcher `file-changed` events classify changed paths as harness/control eligible, full-workspace eligible, or ignored when native Pi git sync is enabled. All paths outside the selected workspace—including canonical source clones and app-owned task worktrees—plus the legacy contained `repos/` directory, build outputs, git internals, and other noisy/generated paths are excluded from workspace-level native sync.
- Pi RPC turn completion, error, or disconnect dispatches `flushPendingGitSync`; it calls `sync_workspace_on_pi_turn_done` only when native Pi git sync is enabled and file-watcher-observed pending paths are eligible for native harness/control sync.
- While the native app is running with a selected root, the Rust background owner gives the same safe harness/control cleanup then pull a minimum opportunity to run about once per minute, independently of React mounts, JavaScript timers and WebView subscriptions. A scheduled tick is skipped when native Pi git sync is disabled, no workspace root is loaded, a sync is already in flight, or any relevant native sync attempt (cleanup or Pi turn-done flush) already ran within the last ~60 seconds. The scheduled path reuses the existing native harness cleanup and never broadens the selected-workspace ownership boundary or reviewed-deliverable exclusions. Behind `origin/main` states fast-forward automatically when Git can preserve local dirty files; generated-summary dirt in `README.md` / `epics/*/INDEX.md` can be regenerated after fast-forward. Pivan only warns when local commits, non-`main` state, untracked-overwrite risk, or true content conflicts require operator action.
- Epic-root `epics/E…/notes.md` is authored operational state, eligible for the same watcher/lifecycle/scheduled sync as `epic.md`. Task-local, nested, source and external notes gain no eligibility. Notes content conflicts are never regenerated as generated summaries; normal authored-conflict safety stops apply.
- Native GUI git sync passes only pending harness/control paths. Deleted/missing paths remain valid pending paths so tracked removals can be staged.
- The explicit task-optional [`workspace-publish`](pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740) request may publish approved exact-path maintenance even while automatic sync is Off. It shares managed writer exclusion, not watcher/background eligibility; it refuses unpublished ancestors and never enables or relies on automatic sync to finish publication. Existing GUI manual commit semantics are unchanged.
- This is **automatic workspace sync**, not globally disabled Git or broader source auto-commit. Status/diff inspection, explicit manual commit/push, source worktrees/PRs, agent-issued Git, CLI task publication and external hooks are unchanged. Missing-HEAD inspection errors remain real errors.
- Native selected-root/preference reconciliation gates automatic startup, watcher and periodic work; uiPrefs admission continues to gate explicit Pi requests. Off cancels queued cleanup/refresh; On resumes normal scheduling once. Captured root/revision and request identities reject stale workspace results and queued native requests after the Git lock. Already admitted Git operations finish safely; cleanup rechecks admission before its separate pull. A native skipped outcome is quiet and never treated as successful synchronization. Recorded Git failures remain owner-specific diagnostics while Off; no independent Network recovery timer or badge remains (T1573).
- `get_workspace_git_background` is a read-only snapshot; `workspace-git-background` events carry selected root, generation, preference revision, ordered sequence, running/attempt facts and bounded latest outcome. Subscribe-before-read projection rejects stale facts and rehydrates on remount without mutation. The independent frontend stale-process owner consumes eligible native `refreshOpportunity` facts without gaining deletion permission.
- Successful sync clears flushed pending paths and refreshes git status. Failed sync keeps paths pending for retry and surfaces a persistent GUI notification (`notificationPush`). Skipped no-op syncs are quiet.
- Unsafe local-ahead refusal retains the conservative two-tip path eligibility. Diagnostic-only history adds bounded escaped actual commit SHA/title/path context and canonical-path-derived task owners (or explicit unknown/non-task ownership). Explicit and retained-background cleanup display the native cause first; the unrelated watcher/cleanup trigger is secondary, never inferred ownership. Retry thresholds and pending error facts remain intact; network fallback errors retain their original messages in owner-specific Git diagnostics. Existing local-ahead legacy content history requires the [reviewed feature-worktree/PR and primary reconciliation recipe](git-workflows.md#retained-content-publication-and-primary-reconciliation), not automatic operational publication. New retained task attachments (small text included) use ignored primary-workspace artifacts without Git effects; task-content commit production and its close cleanliness prerequisite are retired. Root operational contracts retain their existing eligibility; no deliverable allowlist expansion or automatic migration occurs.
``````````
