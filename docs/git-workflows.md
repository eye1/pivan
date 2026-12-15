<a id="git-workflows-t0999--t1264"></a>

# Git workflows

<a id="frontend-git-workflows-t0999"></a>

Git status, diff, synchronization policy and presentation live in `src/features/git/`.
Native commands remain in `services/git.ts` (platform). Automatic sync uses local preferences and fresh native root/revision admission;
Git algorithms, path eligibility,
inspection and explicit manual commands remain unchanged. See the [automatic sync
contract](integration-event-sources.md#native-git-sync).

## Public routes and single owners

- `commands.ts`: status/diff reads, pending-path flush, harness cleanup and explicit
  commit commands. Session events, watcher composition, Sidebar and Cockpit use this
  API; native effects are never implied by a projection.
- `state/gitSlice.ts` and `state/gitSelectors.ts`: the existing `git` reducer and
  render-ready facts; action names, loading/selection rules and request IDs remain.
- `hooks/useGitAutoLoad.ts`, `useDiffPathSync.ts`, `useTaskGitInventory.ts`: existing
  React lifetimes. `ui/DiffRepoGroup.tsx` and `GitImagePreview.tsx` are public surfaces.
  `ui/GitDiffViewer.tsx` owns editor diff presentation from explicit Git values,
  without a Redux or shell dependency; see [editor composition](frontend-app-composition.md#editor-composition-responsibilities-t1018).
  Image refresh identity, binary fallback, selected-file dialog, commit gates and
  local notice state are unchanged.
- `domain/gitInventory.ts`, `gitSync.ts`, `taskGitState.ts`: pure inventory,
  workspace-path classification and task projections. `nativeGitSyncFailurePolicy.ts`
  is the pure failure decision owner, private to Git workflows.
- `nativeSync.ts`: build/environment adapter, deliberately not an inward policy file.
- `shared/git.ts` owns shared wire/diagnostic/view types; `types/gitPreview.ts` is a
  shared preview contract. Root `types.ts` retains its used wire-type exports.

The checked ownership inventory lists all public modules and exact remaining edges.
Git uses Workspace and Editor public APIs. Other feature dependencies are acyclic.
Workspace's URL-resolution hook moved with its sole feature consumer; typed native
Git transport did not move. `app/commands/fileEntryThunks.ts` owns the existing
cross-feature create/delete sequencing (Workspace IO, Editor tabs, Git selection),
preventing a Git/Workspace cycle. Its two modal imports remain exact app-composition
edges assigned to named app/platform/shared owners, not hidden cross-feature exemptions.

## Runtime contracts

Kanban and Cockpit Details keep a bounded Redux observation per mounted task/workspace
context, separate from live inventory. Opening loads once; only **Refresh Git context**
accepts another observation. Focus, elapsed time, watcher events, PR/CI/base bookkeeping
and independent scans do not refresh it. Pending refresh retains prior facts; failure
retains explicitly last-known/unconfirmed facts without clean/current styling. Task,
workspace-generation, close/reopen and request identities reject late completions.
Repository association changes invalidate confidence without automatically reading.
No persistent cache or native wire change is involved. Details reads have their own
completion rather than treating the live runtime's immediate coalesced return as data.
They warm live facts only if that inventory has not changed during the read.
Resources consumes live inventory and its own explicit refresh, never implicitly
advancing Workspace and branch context. Details alone requests no automatic Git metadata interest;
Sidebar Diff and open git-diff tabs retain their existing live routes. Native automatic
workspace sync remains independent.

`application/statusRuntime.ts` accepts native inventory reads, clock/timer/trace
capabilities and narrow generation/fact publication callbacks. It accepts no Redux
store, React state or service import. Production creates one app-session instance:

- Watcher throttling remains 10 seconds from scan start. A manual request cancels
  a queued throttled scan. Repeated throttled requests share the original deadline.
- One admitted scan runs at a time. Concurrent requests return immediately and mark
  one rerun; requests during a rerun can ask for another pass, as before. This is
  coalescing, not a new hard retry cap or cancellation promise.
- The initial explicit scan sets the spinner; background/rerun publication does not
  change user selection. Workspace generation rejects stale success/failure and
  successful stale completion requests a current-generation pass.
- Runtime scan state intentionally survives watcher teardown, matching the original
  module lifetime. This refactor adds no teardown cancellation of admitted native IO.

`application/syncRuntime.ts` retains explicit Pi/UI command orchestration and its
independent transient failure histories. Native `git_background.rs` owns automatic
cleanup/pull work and retains bounded failure classification/count for reconnect.
Redux projects native facts and owns pending paths and diagnostic presentation;
native root/revision/resource checks, not Redux, authorize Git effects.
Build and selected-workspace preference gates precede initial-reset/in-flight/eligible-path gates.
Cleanup remains cleanup → pull → success facts → Workspace refresh → status, with
captured-admission rechecks between awaits; disabled/stale/skipped work publishes no
success or recovery facts. Workspace generation rejects old completion facts;
Workspace refresh rejection is tolerated. Turn-done flush clears only captured
eligible paths. Failure retains paths and always refreshes status. Transient policy
retains exact threshold/copy/one-time notices. All fallback errors, including DNS,
timeout and SSH transport failures, retain original source/message/operation
references in Git diagnostics; no global network state or recovery sync is written.
Admission reload/Off is not success and does not clear diagnostics. Older Pi requests
and sync successes cannot erase newer Git failures. No frontend retry loop or destructive native cancellation is introduced.

Native `src-tauri/src/git_background.rs` owns one selected-workspace worker with
one bounded pending reason, monotonic deadlines, 1s startup, a 5min watcher cooldown
from dispatch, and 1min refresh/recent-attempt skips. Periodic work bypasses the
watcher cooldown without resetting it. Watcher callbacks only enqueue hints before
independent WebView emission; no frontend automatic Git timer or fallback remains.
`git_ops::sync_workspace_background` performs cleanup then separately admitted pull,
rechecking captured generation/preference after each Git owner acquisition. Off or
root replacement invalidates pending work and stale publication, not admitted cleanup.
Explicit cleanup/turn-done transport attempts contribute shared native running/recent
facts; UI commands in `state/explicitCleanup.ts` have no new cooldown.

`state/backgroundProjection.ts` subscribes before reading the native snapshot,
rejects stale root/revision/generation/sequence, and recovers facts on remount without
mutating Git. Native retained outcomes preserve warning precedence, failure thresholds,
network visibility, and quiet skipped results; explicit Pi path clearing is unchanged.
Optional read-only `lockObservation` facts flow through those same lifetimes
and status completion, including Off. Native pre-IO sequence reservation and frontend
root/revision/generation/sequence admission reject stale observations. Redux retains
historical errors and operation-ID references; selectors reconcile only matching
checkout/index observations newer than the diagnostic. Fresh absence changes obsolete
contention to history, never sync success or pending-path clearing; independent ahead
or newer unrelated failure remains visible. Candidate process activity is not a
verified holder. [Native coverage and bounds](pivan-harness-cli.md#native-coverage-and-current-index-lock-observations-t1407)
explains unavailable passive holder inspection, alias/index limitations and canonical lookup.
The separate [explicit CLI recovery](pivan-harness-cli.md#explicit-index-lock-inspection-and-recovery-t1706)
requires fresh exact-target confirmation and current macOS evidence; native background
sync and observation never call it. Read-only native working diffs disable
`diff.autoRefreshIndex` per command because optional locks alone do not suppress
that Git refresh path. Intentional writers retain ordinary required locks.
The separate stale-dev-process frontend owner consumes native eligible-minute
`refreshOpportunity` facts, plus its existing independent startup trigger. Its 10min
cooldown, opt-out, resource admission and notifications are unchanged; Git neither
runs deletion nor creates process-cleanup permission.

Diff file-row context menus opt into **Open in Pivan** only for non-deleted paths
recognized by the existing image/text predicates. Sidebar composes the public project
file opener; document admission, log routing and tab reuse remain editor-owned.
Files/search/Sources menus do not opt in, and primary Diff clicks still open diffs.

Diff reads remain a state adapter using native typed reads with the existing
same-path request-ID/selection checks. Simple commit commands remain direct typed
service calls followed by current status/diff refresh, not wrapper-only use cases.

<a id="overlapping-production-instances-t1441"></a>

<a id="cockpit-branch-and-local-comparisons-t1633"></a>

## Cockpit branch and local comparisons

**What it shows.** Cockpit Git shows **Uncommitted** then **Committed** inside each repository, independent of the Sidebar's path-only HEAD/disk preview. The inventory (clean roots included) matches the recorded repository and exact case-sensitive feature branch; duplicate roots or contradictory targets are never chosen arbitrarily. Same-repository allocations with different feature branches are separate roots, each with its own base; a missing one shows as an incomplete allocation. Counts are unique paths per repository. Changed-file lists in Cockpit (Uncommitted and Committed) and the Sidebar's Changed and New files sections sort A–Z by displayed filename, ignoring case with natural numbers; the folder breaks ties, and rows for one path stay together in staged, unstaged, untracked order. Uncommitted is one list across those scopes, with each row's status label kept. Uncommitted offers HEAD → index, index → disk and untracked content separately; unsaved editor buffers are not disk observations. Reveal uses read-only Files navigation and grants no edit or mutation authority.

**Initial file.** A review with no selection adopts the first displayed row as soon as the Git panel is visible and a row is available: expanded roots in display order, Uncommitted before Committed, within the current Show more limit. Local rows can default before provider results arrive; once a row is selected, later results never change it. The default goes through the same selection path as a click, so it reads only that row and never Reveals. Any existing selection wins, including one that is collapsed out of view or temporarily unavailable; a hidden panel selects and reads nothing; an empty, errored or fully collapsed list keeps the "Pick a changed file" prompt.

**Keyboard.** Opening Git focuses its selected rendered filename without scrolling, including on return to a retained review. If the row is not ready, focus waits only for that opening and is cancelled when the operator interacts elsewhere or leaves the panel; a missing or collapsed selection is not replaced. Activating a filename also focuses that row without scrolling; background refresh never takes focus. With a row focused, ↑/↓ moves through rendered rows in display order (expanded roots, Uncommitted then Committed, up to the current Show more limit) using the same selection path as a click.

**Eligibility.** Cockpit Git exists only for an assigned task whose Kanban metadata records at least one repository with a nonblank `featureBranch`. Recorded presence is the whole rule: base-only or PR-only metadata, task status, session kind, global dirty state and root-matching success never decide it, and it does not mean a checkout or comparison is ready. Without one there is no Git tab, a saved Git selection resolves to Session (the stored selection is not rewritten) and no comparison or selected-file read is activated. Once a branch is recorded, loading, unavailable and error states show through the Git tab as usual.

**Badge.** The selected Cockpit task keeps one bounded metadata context active even with Git closed, so its tab keeps the Git icon and caption. The badge shows the positive sum of unique paths across associated roots, with a compact `+` when incomplete (not an exact total or estimate). Unknown and observed-zero states show no badge. Only a visible Git panel with a selected comparison reads file content; other tasks' detached contexts stay quiet.

**State and lifetime.** `useTaskComparisons` owns context lifetime, visibility and the selected-content gate. The Git-state scheduler in `state/comparisonAcquisition.ts` schedules metadata acquisition per context with `GitClock`; `gitSlice` owns transient review contexts, semantic root/path/rename/scope selection, request/revision identities and accepted facts. The current panel survives same-task tab switches, and the four most recent reviews survive remount and task A-B-A without keeping heavy panels; eviction means a cold reopen. A review is identified by workspace root/generation, task and sorted checkout/base/feature association; replacing the association or resetting the workspace invalidates it. Detach retires request IDs, so old metadata/content can never publish into a reopened review. Returning revalidates while keeping accepted content with its own provenance. List and viewer scroll positions are restored once from the last measurable viewport (hidden WebKit elements report zero), without scroll-to-Redux callbacks.

**Freshness.** Selected reads are serial; stale A-B-A results never publish. Pending reads keep the previous viewer; a failed root keeps only its last-known observation; failed content keeps accepted bytes with their own provenance; authoritative disappearance is distinct from acquisition failure. Comparisons are invalidated by relevant inventory changes, accepted Pi edit facts and exact watcher metadata hints (`metadataPaths` are routing strings, not permissions), never by focus, unrelated inventory or other checkouts. Hints rescan only affected roots; a selected comparison rereads on path, metadata, status or HEAD/branch change, and unchanged status never proves unchanged bytes. Bursts coalesce in a 50 ms quiet window (at most 250 ms delay) with one follow-up during IO. Opening, return and explicit Refresh Git revalidate everything and may query the provider; ordinary hints reuse provider facts for the same head. There is no polling. Arbitrary external unstaged edits without an admitted edit fact need a manual refresh.

**Branch target.** `observe_git_comparison` and `read_git_comparison_file` use fresh native admission and argument-array Git/gh reads. GitHub open-PR facts must bind the origin repository and the exact published feature branch/head (fork-to-upstream included). Only a complete matching-head lookup with no open PR allows the labeled recorded-base fallback; an explicitly absent published ref gives **Recorded base · unpublished branch** (a local comparison, never confirmed no-PR). Missing fields, partial errors, head mismatch or incomplete pagination stay unavailable. Recorded fallback accepts a bare branch such as `main` or `release/2026`, or a configured remote-qualified branch such as `origin/main` or `origin/release/2026`. A qualifier binds that exact remote to the intended repository; if bare and qualified interpretations conflict, resolution refuses rather than guessing. Open-PR base names are always bare, including slash-bearing names, and the provider's target repository remains authoritative. The target and merge-base come from an unambiguous configured remote-tracking ref; local branches, upstream or main are never substituted, and Refresh never fetches. Cached provider facts are labeled last-known/unconfirmed. Provider failures leave Uncommitted usable; remote currency and merge conflicts stay Unknown.

**Local and branch acquisition** run as two independent bounded serial chains (`local` / `branch` parts; omitted means full). Local results settle without waiting for the provider; pending branch facts say Checking, never zero, and branch completion cannot obsolete an admitted local read.

**Presentation.** Each root group shows its exact-root inventory repository name above the observed branch (or Detached HEAD); missing identity is labeled Unknown repository. Groups and actions remain root-specific even when repository names match. A complete, valid empty category is omitted entirely, including its heading and details; repository identity remains visible. Unknown, loading, unavailable, last-known and incomplete states are not treated as proven empty and retain their consequential status. Refresh is an accessible icon button with a reserved 14 px activity slot (static glyph under reduced motion); routine activity changes only that slot. Errors are shown via disclosure, not raw provider output in the list. Supported raster changes (PNG, JPEG, GIF, WebP and BMP) show one fitted image from the comparison's new side: disk for unstaged/untracked, index for staged and feature HEAD for committed. Deleted images show the old side, labeled HEAD, index or merge-base as appropriate. This is not a before/after or pixel diff. Invalid, oversized, missing or non-regular image sources show a specific preview message; other binaries show “Binary file — no preview” rather than a failed text diff. Sidebar behavior is unchanged.

**Limits and caches.** 500 entries per repository (incomplete counts labeled), 100 rows initially with Show more, 16 task repositories, 512 KiB per text content side, image validation/read bounds as in [read-only Git inspection](backend-architecture.md#read-only-git-inspection), 15 s per subprocess. Image blob sizes are checked before bounded accumulation, working reads do not follow leaf symlinks, and image bytes bypass the native committed-text cache. The renderer's existing serialized-content byte budget includes image data; previews are transient, never persisted. Renderer and native caches (committed text, provider metadata, Redux content LRU, `shared/rendering/diffRowCache` for `ReadOnlyDiffViewer` rows) are bounded, reuse only exactly pinned results and never replace fresh validation, retain DOM or confer read permission; their sizes live in code. The opt-in `readOnlyDiffRows` timing point reports only scalar counters.

**Code.** Parsing and provider binding: application `git_comparison`; DTOs: domain; native effects: `git_ops/comparison.rs`.

<a id="production-singleton-admission-t1471"></a>

## Production singleton admission

Ordinary production startup admits one Pivan per machine user before starting the
runtime or workspace effects. A second executable launch refuses without stopping,
restarting, draining or migrating the existing app or its Pi sessions. Dock activation
may simply focus the existing app; it is not evidence of a new process. Development
builds remain isolated and do not acquire production admission. Diagnostic bridge
flags do not bypass admission.

`single_instance.rs` holds a kernel process-lifetime `fcntl` lock in the private
per-UID `/private/tmp/pivan-production-<uid>/instance-v1.lock` namespace on macOS,
independent of HOME, workspace, app version and bundle path. No-follow/private owner,
regular single-link inode and path identity checks fail safe. Existing bytes are
never truncated or removed; PID/file existence/timeouts cannot confer ownership.
Exit, crash or exec releases the kernel lock. Only a kernel-identified actual parent
permits a finite five-second restart wait; unrelated live owners refuse immediately.
Workspace reset/restart directly spawns the same Tauri-resolved binary with captured
arguments and inherited environment, null stdio and a fresh process group, then
exits normally. It does not use LaunchServices, which loses that parent/environment
binding. A failed spawn is reported, not a successful restart.
Unsafe storage requires inspection, not automatic stale-file deletion.

Overlap-only workspace-effect transactions, inherited descriptors, command supervisors
and cross-instance Git/backup/process/retention cadence have been retired. Existing
native Git background scheduling, [managed Git mutation locking](#managed-git-mutation-locking),
optional-index-write suppression, immutable manual commit reporting, real Git index
locks, task-content snapshots/index interval, producer/primary sync locks,
Start/session/task/resource ownership and retention maintenance fences remain independent. Backup/process cleanup retain
their existing per-app opt-ins, single-flight and cooldown owners. Legacy deferred
results remain non-success observations, not proof of a transfer/sweep/recovery.

**Mixed-version limit:** an already-running legacy overlap-enabled app does not honor
the restored guard. New code cannot retroactively exclude it or its effects. Avoid
simultaneous conflicting operations until a separately authorized compatible upgrade;
source delivery neither kills/adopts old apps nor deletes their coordination files.
[Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.
Arbitrary external Git/tools are outside app admission and retain their own safety.

## Managed Git mutation locking

Managed Git mutations, task writers, [creator coordination](#creator-coordination), [worker and startup coordination](#worker-and-startup-coordination) and [maintenance and shared stores](#maintenance-and-shared-store-coordination) share an on-disk locking contract.
`src-tauri/src/writer_lock.rs` supplies native admission and scoped flocks to
`git_ops/mutation_lock.rs` and automatic continuation. The helper adapter is
`tools/pivan-harness/runtime/agent/git_mutation_lock.py`. Only these adapters
acquire the managed flocks or create a Pivan-taken `index.lock`. Git's internal
locks stay Git's. See [Locking boundary check](#locking-boundary-check) for CI
and exception review.

| Order | Resource                                      | Scope and owner                                                                                                                               |
| ----- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Native Git owner (`GIT_SYNC_LOCK`)            | App-wide in-process mutex, native only. Serializes native sync, manual commits, Remote CI repair creation and pending-publication submission. |
| 2     | Git mutation (`pivan-creation-mutation.lock`) | Exclusive kernel `flock` on that file in the Git common directory; shared by native and helper processes.                                     |
| 3     | Kanban                                        | Exclusive directory flock on `scratch.noindex/<E-id>/<T-id>`; same-thread helper re-entry retains the original guard.                         |
| 4     | Task folder                                   | Exclusive directory flock shared by lifecycle, bookkeeping, canonical checklist and scratch writers, including cleanup.                       |
| 5     | Checklist file                                | `checklist check` also locks the pinned file for standalone paths and exclusion with older helpers that only lock the inode.                  |
| 6     | Pivan-taken `<index>.lock`                    | Exclusive create of Git's own index lock for helper intervals that write the index directly (finalize, workspace publish).                    |

Acquire in this order and release in reverse. Workspace resource admission is a
separate nonblocking fence and may be taken on either side of the flock. A caller
that hands Git mutation to a child helper holds only the native owner across that
call, never the flock: native Remote CI repair creation and pending-publication
submission rely on this, and holding both would deadlock against the child.

- **Task writers:** operator and agent commands poll for up to five seconds;
  native, scheduler and background work refuses immediately, as does any task
  writer under the Git-mutation flock. Nested acquisitions share a deadline.
  The caller selects the policy, not the environment. Directories must be
  canonical, opened with `O_DIRECTORY | O_NOFOLLOW` and still match the held
  device and inode after waiting. File snapshots and pre-write checks still apply.
- **Git waits:** native interactive work
  waits 3 seconds and background work refuses; helpers wait 10 seconds for
  creation and publication and refuse for workspace publish, worktree removal and
  index-lock recovery. The index lock never waits.
- **Busy:** `Admission::Busy` / `WriterBusy` distinguish contention from errors.
  Task refusals identify the resource and wait policy, and tell the caller that
  the refused write made no change and what to do next. This never undoes earlier
  effects. Git keeps its own diagnostics (`GitMutationBusy` in helpers).
- **Git identity:** after acquisition the lock must be a regular, single-link file
  owned by the effective user, not group- or other-writable, with the held inode
  still at the named path; the workspace and common directory must keep their
  identities. A replaced, symlinked, hard-linked or foreign-owned lock refuses
  and is never repaired. Callers repeat their own root, preference and generation
  checks after waiting.
- **Lifetime:** scoped guards. The kernel releases the flock on exit or crash, so
  recovery never unlinks it. The index lock is removed only while its inode is
  still the one created, inside the existing helper index interval record.
- **Compatibility:** the lock file name, location, mode and flock semantics are
  shared with installed older apps and helpers, so mixed versions still exclude
  each other.

Reopen and base sync release their read-only preflight guards before acquiring
the write locks in order. Reopen compares snapshots again; base sync rechecks
the task, selection and ownership before fetching. Finalization drops its commit locks
before provider work or child enrollment. It rechecks task identity, checklist,
owner and board controls at subsequent boundaries, including before summaries
and lock removal. A refusal after persistence leaves a [partial close](pivan-harness-cli.md#attributed-task-completion), not a new acceptance.

The native owner stays because it is app-wide rather than per repository and
because the flock cannot cover its child-helper spans. Per-origin
`publication.lock` was retired: every holder already ran inside the Git-mutation
flock, which orders publication across all origins.

## Creator coordination

Use the [shared adapters](#managed-git-mutation-locking) for these separate
lifetimes. Each file must be regular, single-linked and opened without following
symlinks in a canonical directory. Check the directory and named file against
their device and inode before and after admission, including on contention.
Only a blocked nonblocking shared probe on that verified file indicates an
exclusive holder. Success means no exclusive holder; neither result grants
permission. Errors and replacement are not contention. Never unlink to recover.

- **Origin:** native takes `owner.lock` immediately or refuses. Keep it through
  the channel lifetime, including retained-origin Resume; inactive cleanup also
  needs exclusive ownership. A fresh creator can separately take a create-new
  `creator-name-capability.json` lease. Release it on invalidation or close;
  never renew it on Resume. Helper probes for history and naming do not take
  over these leases. The optional `creator-name-writer.lock` never waits.
- **Reservation:** under Git mutation, take the existing per-epic ID lock in
  `scratch.noindex/task-id-reservation-locks` without waiting. Standalone
  reservation uses the shared five-second command deadline. Hold through
  allocation, any attempt binding and directory creation, then release before
  committing or pushing. Refusal reserves no ID; earlier Git sync can stand.
- **Notification:** after verified publication, take the origin's `sequence.lock`
  for commit deduplication, capacity, counter and receipt replacement only.
  This is the one short writer allowed to wait under Git mutation, up to the
  shared five-second budget: a brief older writer could otherwise cost an
  already-pushed ticket its only notification. It never acquires Git or spans
  network work. A failure is a warning, not a failed publication. Inspect the
  original session and ticket; reconcile a retained request, never create again.
- **Handoff:** separately take `ready-producer.lock` per origin, immediately on
  idle or within the command deadline for early handoff. Keep the duplicate
  check, local progress sync, target and chain recheck and exclusive request
  together to avoid duplicate sync or stale requests. The admission budget
  does not replace the sync timeout. Release before observing the outcome.
  Another producer may still succeed; inspect the session and Kanban rather
  than inferring Start or retrying an unknown effect.

## Worker and startup coordination

Three different facts are easy to confuse; keep them apart in code and copy:

- **Assignment** is the task folder's `.lock` (`pivan-harness lock`): who took
  the task and when. It is not a lease and never proves a worker is running.
  The board shows it as **Assigned to** and refuses a fresh Start while it exists.
- **Startup claim** is `.pivan/kanban-start-claims/<epic>--<task>`, created
  exclusively and released only with its matching token. It is a persistent
  duplicate-effect guard, not a lock: it never expires, is never cleared by age
  and survives crashes. An existing claim means startup is reserved or its outcome
  is unknown. Any other create error means no Start was attempted; a claim the
  same call created but could not record is removed only while its identity still
  matches, before any spawn. Inspect the recorded session and use Resume.
- **Live worker** is the inherited exclusive lease, described next.

Leases taken by the [shared adapters](#managed-git-mutation-locking) for these:

- **Worker identity:** `pi-worker-ownership/<digest>` for the RPC id, canonical
  transcript path and inode, and task, each taken immediately or refused as a
  live or not-yet-reaped worker. A failed multi-key attempt keeps earlier keys
  and adds none. The file must still be the named regular file after locking.
- **Inherited leases** (`InheritedLease`) are passed to the Pi child and its
  task-start helpers. They never unlock explicitly: closing the parent's handle
  leaves the child's open file description holding the lock, so exclusion and
  cleanup protection end only when the last holder exits.
- **Task-start channels:** each `session-*` directory has a `.owner.lock` lease;
  renewed channels hard-link the same lease. The store's `.retention.lock` is
  tried once for an opportunistic sweep (busy skips cleanup); creating a channel
  then waits up to the shared five-second budget and otherwise refuses before
  any effect. A channel is removed only while its lease is exclusively held.
- **Model client:** `models-client.lock` is taken without waiting; busy reports
  discovery already in progress.
- **Successor ledger:** `.pivan/task-successors/owner.lock`, identity-checked after
  admission. Background `pending` and `claim` refuse immediately (reconciliation
  skips and retries on its next pass; `claim` returns `busy`). Operator revoke and
  chain approval, and provisioning, wait up to five seconds and refuse with no
  change. Settlement, completion, `verify`, `begin`, `finish` and `launch` keep
  waiting: refusing them would strand a claimed continuation, drop a
  cancellation or lose a completion. Holders bound their own work (readiness
  verification has its own timeout) and never hold the ledger over provider work.
  Revocation and launch commitment stay serialized; a launch committed first
  still runs, a revocation committed first prevents the spawn.

Order: worker identity, then the channel store, then the ledger, then any
startup claim. No resource here is held across a Git-mutation acquisition.

## Maintenance and shared-store coordination

Workspace maintenance, storage changes and shared stores take their flocks through
the same adapters: native `writer_lock::exclusive`/`shared`, helper
`git_mutation_lock.hold` for an already verified descriptor and `exclusive_lease`
for a no-follow regular lock file. These never join the task-writer nested deadline,
so an outer maintenance hold cannot turn an inner command writer into an immediate
refusal. Each owner keeps its own busy outcome and safe next step; contention is
not an I/O error, and a missing, replaced or unsafe input is neither.

- **Workspace admission:** a shared, nonblocking flock on the workspace directory
  inode (`task_resource_fence`). Readers and writers coexist; exclusive cleanup and
  inherited checks refuse while any admission is held. Busy says maintenance is
  reclaiming resources; retry later. Maintenance single-flight is a separate
  exclusive flock on `scratch.noindex/.pivan-maintenance`, taken under admission.
- **Storage changes:** pin and share each ancestor, then exclusively lock the
  measured root or container, all immediately. Keep the same-owner writable,
  same-device and identity checks, advance the stamp by at least 1 ns and `fsync`,
  and hold through the effect. Scanner samples take short shared holds; contention
  is `filesystem-changed`, a lock error `io-error`. A refused change has no stamp
  and no deletion. The derived scan cache writer refuses immediately as
  `cache-writer-busy`.
- **Worktree removal:** the admission, the coordination files in the Git common
  directory (`pivan-primary-sync.lock`, `pivan-task-id-migration.lock`,
  `pivan-release-packaging.lock`, then Git mutation), maintenance, the exclusive
  admin admission and the measured worktree root, acquired in that order and
  released in reverse. Every one refuses immediately; cancellation is checked
  before the effect. Primary sync after a merge holds the same sync file and
  rechecks its identity after locking.
- **Remote CI and branch health:** per-task `remote-ci-operation.lock` and
  `remote-ci-control.lock` are independent verified leases that refuse with
  `RemoteCiBusy` (`outcome: busy`). The branch-health store directory and its
  `observe.lock` refuse immediately with `StoreBusy`; observation stays
  single-flight and publication keeps its snapshot generation check and atomic
  replace. A busy store changes nothing.
- **App stores:** session grouping refuses immediately. The bundled skill cache
  waits up to the shared five-second budget because session preparation is an
  operator-visible command.

Exceptions, each with its owner's tests:

- **Local CI history** appends wait up to five seconds instead of refusing at once:
  a refusal drops that record, and holders only append one line. After the budget
  it refuses with no partial record and arms no recovery; history failures never
  change the monitor result. The in-process mutex still serializes same-app
  appends with pruning.
- **`managed_tools.py`** keeps its own immediate flocks (selection cache, operation
  store with a 100 ms store budget, per-operation leases). The prerequisite
  installer ships that file alone, so it cannot import the runtime adapters.
- **Persistent claims, not locks:** startup claims, the Pivan-taken index lock,
  creator name capability and exclusive-create temporary or receipt files. They
  survive crashes by design and are removed only by identity.
- **Different coordination:** the production singleton's `fcntl` record lock, Git
  and Cargo internal locks, in-memory mutexes, Pi's `settings.json.lock` directory
  and build/test-only checkout leases.

## Locking boundary check

Use the shared Rust or Python [adapter](#managed-git-mutation-locking) with a
finite deadline or immediate refusal. The existing [Rust backend and harness
layer checks](development-testing.md#validation) independently check production
source for direct file locks and recognizable unbounded waits. The unsafe
invariant list and a harness module's layer declaration do not grant permission
to acquire a file lock.

The [exception inventory](../scripts/locking-contract-exceptions.json) is shared
by both checks. Each row matches one call, by exact source path, named scope,
call syntax, primitive, wait policy and a fingerprint of that scope's syntax
(ignoring formatting). A second call or a changed operation does not inherit
permission. Removing an acquisition removes its row in the same PR. When code
changes a recorded scope, review whether the exception still applies before
updating the fingerprint; never replenish rows to clear an unexplained failure.

New or widened exceptions require explicit review of the resource, why the
shared bounded path is insufficient, the wait behavior, lifetime and ordering,
and the named regression test. Make the exception visible in the PR and show
what the test protects. The checker verifies that the test declaration resolves;
it cannot grant approval or prove the test is adequate. The syntax scanners and
[fixtures](../scripts/tests/) expose the exact call and scope fingerprint used in
matching.

- **Rust:** recognized `libc` flock and record-lock commands, common `use`
  aliases and simple flag bindings; standard `File` lock calls with an explicit
  type or recognizable local construction, and qualified `fs2::FileExt` calls.
  The check also detects the settlement-only wait at its caller, open `loop` /
  `while true` around recognizable acquisition, and the shared native poll's
  own deadline. Interrupted-only syscall retries do not count as contention waits.
- **Python:** `fcntl.flock`, `lockf` and recognizable `fcntl` record-lock
  commands, including common imports and simple bindings. It recognizes
  unconditional `while` retries around direct or shared acquisitions and direct
  monotonic deadline exits. Exclusive creation is only flagged in narrow
  literal `.lock` retry shapes that handle already-existing paths, not as a
  general prohibition on durable claims or atomic temp files.
- **Limits:** no execution of inspected source. Test-only sources, literals,
  comments, build tooling, mutexes and unrelated descriptor flags are outside
  the check. It does not resolve arbitrary computed commands, re-exports,
  dynamically selected callees, receiver types, macro expansions or custom
  retry logic. Review those paths and retain behavioral tests; static checks
  do not prove deadlines, ownership, deadlock freedom or crash safety.

## Explicit maintenance versus automatic sync

For managed-workspace maintenance eligibility and consent, use [task's explicit
maintenance policy](../src-tauri/harness-skills/.agents/skills/task/task-execution.md#explicit-workspace-maintenance).
The [`workspace-publish` contract](pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740)
owns exact-file publication, admission, remote confirmation and original-commit
observation/resume. Automatic/native GUI semantics and automatic sync Off stay
unchanged; this is a separate explicit operation.

This command does **not** drain existing local-ahead retained-content history. That
history still uses the separately authorized reconciliation recipe below. Retired
task-content and ignored local-only artifacts are not revived or reclassified.

## Retained-content publication and primary reconciliation

This is legacy-history recovery, not a prospective attachment workflow. `task-content`
commit production and the content cleanliness close gate are retired;
new task inputs/attachments/outputs, including small text, use primary-workspace
[artifacts](workspace-artifacts.md) without Git effects. Do not create a new local
content commit as a prerequisite for this recipe. Existing local-ahead content
commits remain outside native operational auto-rebase/push; another task's cleanup
can expose that blocker without causing it. Notifications identify actual history;
the cleanup trigger is secondary context. No notification authorizes publication.
Local commit, publication, merge and primary alignment remain separate facts.

Use the existing task feature-worktree/PR workflow, not a second publisher. This
recipe applies when **every unpublished ancestor** being introduced is explicitly
reviewed retained content. Interleaved unrelated/authored commits, ambiguous merges,
missing history, or unclear ownership require operator reconciliation first; never
hide them by reviewing only the final tree diff. Operational-only ancestry follows
its existing narrower allowlist, not a commit subject or arbitrary path prefix.

1. In the exact selected primary on `main`, inspect HEAD/index/worktree, active
   operations and real Git locks. Leave unrelated staged/unstaged/untracked task
   state untouched. Let a lock's owning writer finish; never delete its lock.
   Fetch is a separately authorized network effect, not part of local retention:

   ```bash
   git -C "$WORKSPACE" status --short --branch
   git -C "$WORKSPACE" fetch origin main
   git -C "$WORKSPACE" rev-list --left-right --count origin/main...HEAD
   git -C "$WORKSPACE" log --format='%H %s' origin/main..HEAD
   git -C "$WORKSPACE" log --format='%H %P' origin/main..HEAD
   git -C "$WORKSPACE" log --stat origin/main..HEAD
   ```

   Review exact commits and paths, including deleted files and all parent edges.
   Pin the reviewed original tip as `RETAINED_SHA`. A missing tracking ref is unknown,
   not synced. Zero/zero means aligned; behind-only can use ordinary safe fast-forward.
   Ahead or diverged means inspect history; it does not mean safe to push. Check
   `git merge-base --is-ancestor "$RETAINED_SHA" origin/main` to distinguish an
   already-published original from a content-equivalent squash/rebase. Inspect
   uncertain previous pushes/PRs before invoking anything again.

2. Create/reuse the owning task's workspace-source feature worktree from current
   `origin/main` (primary stays on `main`; `TASK` is that task's absolute folder):

   ```bash
   pivan-harness task-source-setup "$TASK" --repo pivan-workspace --repo-path "$WORKSPACE" --branch retained-content-review
   # Set FEATURE to the exact worktree printed by task-source-setup; do not guess it.
   git -C "$FEATURE" merge --no-ff "$RETAINED_SHA" -m "Review retained content ancestry"
   git -C "$FEATURE" log --format='%H %P %s' origin/main..HEAD
   git -C "$FEATURE" diff --stat origin/main...HEAD
   git -C "$FEATURE" diff origin/main...HEAD
   ```

   The merge preserves the original reviewed content commits even if remote main
   advanced. Do not cherry-pick/squash and assume the original primary can then
   fast-forward. Stop on conflicts, unsafe worktree state, changed reviewed inputs,
   mixed ancestry or any helper/protection/human gate. Do not use reset, stash,
   force push, hook suppression or an eligibility change as recovery.

3. Validate the exact feature branch and use the ordinary feature push/task PR
   helpers and required backlink/evidence. No direct deliverable push to `main`.
   Where repository policy permits, an ordinary checked **merge-commit PR merge**
   preserves the original content ancestry. Request `--merge`, not `--squash` or
   `--rebase`; this is not permission to change merge policy, bypass checks or
   delegate unattended merging. If policy prohibits ancestry preservation, stop
   for explicit supported operator reconciliation; publication may still be useful
   but primary alignment remains unfinished. Report local commit, feature push,
   PR/merge and reconciliation independently, especially after partial effects.

4. After a confirmed merge, fetch current main, verify the pinned original is an
   ancestor, then attempt only an ordinary preserving fast-forward:

   ```bash
   git -C "$WORKSPACE" fetch origin main
   git -C "$WORKSPACE" merge-base --is-ancestor "$RETAINED_SHA" origin/main
   git -C "$WORKSPACE" merge --ff-only origin/main
   git -C "$WORKSPACE" status --short --branch
   git -C "$WORKSPACE" rev-list --left-right --count origin/main...HEAD
   ```

   Run the fast-forward only if the ancestor check succeeded. Nonoverlapping dirty
   task state/index entries survive ordinary Git fast-forward. Overlap, further
   local commits, squash-only publication or an uncertain merge can still prevent
   alignment: retain all bytes/identities and stop for operator reconciliation,
   never reset/stash/rewrite to manufacture success. A merged PR plus refused local
   alignment is partial success, not a failed or rolled-back remote merge.

This workflow is covered by disposable bare-origin fixtures (including remote
advancement, live index-lock refusal, unrelated staging, races and retained partial
publication). These are integrity tests, not live protected-branch bypass tests.
Apply [installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest)
to retention/sync/task-creation helpers.
