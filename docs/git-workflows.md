# Git workflows (T0999 / T1264)

<a id="frontend-git-workflows-t0999"></a>

Git status, diff, synchronization policy and presentation live in `src/features/git/`.
Native commands remain in `services/git.ts` (platform). T1030 adds local automatic
sync preferences and native root/revision admission; Git algorithms, path eligibility,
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
  remains the real pure failure decision owner, now private to Git workflows.
- `nativeSync.ts`: build/environment adapter, deliberately not an inward policy file.
- `shared/git.ts` owns shared wire/diagnostic/view types; `types/gitPreview.ts` is a
  shared preview contract. Root `types.ts` retains its used wire-type exports.

The checked ownership inventory lists all public modules and exact remaining edges.
Git uses Workspace and Editor public APIs. Other feature dependencies are acyclic.
Workspace's URL-resolution hook moved with its sole feature consumer; typed native
Git transport did not move. `app/commands/fileEntryThunks.ts` owns the existing
cross-feature create/delete sequencing (Workspace IO, Editor tabs, Git selection),
preventing a Git/Workspace cycle. Its two modal imports remain exact app-composition
edges assigned to T1003, not hidden cross-feature exemptions.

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
advancing Workspace context. Details alone requests no automatic Git metadata interest;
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
rechecking captured generation/preference after each Git mutex acquisition. Off or
root replacement invalidates pending work and stale publication, not admitted cleanup.
Explicit cleanup/turn-done transport attempts contribute shared native running/recent
facts; UI commands in `state/explicitCleanup.ts` have no new cooldown.

`state/backgroundProjection.ts` subscribes before reading the native snapshot,
rejects stale root/revision/generation/sequence, and recovers facts on remount without
mutating Git. Native retained outcomes preserve warning precedence, failure thresholds,
network visibility, and quiet skipped results; explicit Pi path clearing is unchanged.
Optional read-only `lockObservation` facts (T1407) flow through those same lifetimes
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

## Cockpit branch and local comparisons (T1633)

Cockpit Git shows **Uncommitted** then **Committed** simultaneously inside each
repository, independent of the Sidebar's path-only HEAD/disk preview. Complete inventory (including clean roots) matches
recorded repository and exact case-sensitive feature branch; duplicate roots or
contradictory targets are not chosen arbitrarily. Same-repository allocations with
different feature branches are separate roots with their own base; a missing one is
reported as an incomplete allocation (T1793). Each group counts
unique paths within its repository (not scope rows); Uncommitted offers HEAD → index,
index → disk and untracked content separately.
Unsaved editor buffers are not disk observations. Reveal keeps existing read-only
Files navigation; inspection does not open an editor diff tab or acquire mutation authority.

Activating a primary Git filename control focuses that row without scrolling,
including nested-text clicks in macOS WebKit (T1782). Background refresh and separate
row actions do not acquire primary-row focus. With a Git file row focused,
unmodified ↑/↓ moves through the rendered rows in display
order (expanded roots, Uncommitted then Committed, up to the current Show more limit),
selecting by scope-specific comparison identity through the same `select` path as a
click. Collapsed roots and unrendered rows are not traversed.

`useTaskComparisons` in the Git inventory hook owns acquisition lifetime. The selected
Cockpit task keeps one bounded metadata context active even while Git is closed, so its
tab retains its leaf icon and Git caption. Its badge shows the available positive sum
of unique paths in both category headings across associated roots, including retained
observations. Incomplete totals carry a compact `+`; detailed freshness, uncertainty
and errors remain in the Git pane. A retained number is not guaranteed current, and
`+` is not an exact total or estimate. Unknown/unavailable observations without a
number and observed complete zero remain badge-free. Only a visible Git panel with a selected
comparison requests file content. Opening or returning to Git still revalidates the
comparison target. Other tasks' detached contexts remain quiet.
`gitSlice` owns transient review contexts, semantic root/path/rename/scope selection,
request/revision identities and accepted facts. Selection scope routes content and
reconciliation; there is no exclusive display mode. T1646 retains the current
Git panel across same-task tab switches. T1657 additionally retains four recent
reviews across actual surface remount/task A-B-A, without retaining heavy panels.
Opening promotes recency; eviction permits a cold reopening. Exact workspace root/
generation, task and sorted checkout/base/feature association identify a review;
root ordering is neutral, association replacement for that task and workspace reset
invalidate incompatible facts/selection/viewport. Detached records acquire no IO or
live metadata interest. Detach/reopen retires request IDs and selection revisions,
so old metadata/content cannot publish into a new incarnation of the same review.
Return revalidates while retaining accepted visible content with its own provenance.
The context owns collapse/pagination and detached scroll snapshots; live DOM owns
list and viewer vertical/horizontal scroll. A component-local imperative fallback
remembers the last measurable viewport, including visible zeros, because hidden
WebKit elements report zero offsets. Scroll events update only that fallback;
layout detach transfers current measurable offsets or the fallback to the existing
review. Semantic selection changes invalidate its viewer offsets, not list position.
Populated measurable visible layout restores once, without scroll-to-Redux callbacks
or delayed jumps.
Selected reads remain serial; ABA scope/selection changes cannot publish old content.
Pending metadata/content reads preserve the successful same-comparison viewer;
partial-root failures preserve only that root's last-known observation. Content
acquisition failure retains accepted bytes with their own observation provenance,
not the newer metadata's revision label. Unsupported/binary notices remain actual
service results. Authoritative disappearance is distinct from acquisition failure.
Reselecting the same logical comparison is a no-op; Refresh Git retries explicitly.

Relevant inventory changes, accepted origin-bound Pi edit facts and exact watcher
metadata hints invalidate comparisons; unchanged/unrelated inventory, task summaries,
window focus and other checkouts' metadata do not. Observations expose `metadataPaths`
for the checkout's own index/HEAD/log and shared feature/target refs/packed-refs;
these routing strings confer no watch/read/write authority. Canonical file hints
match comparison roots, so same-path byte changes remain relevant even when status
is unchanged. Duplicate captured edit identities do not reacquire comparisons.
Hints retain affected roots and, for source writes, paths in the existing transient
Git context. Metadata scans only those roots and merges their observations/errors,
leaving other roots unchanged. A selected local comparison rereads for its path/rename
endpoint, whole-root metadata/inventory freshness, changed status or HEAD/branch;
unchanged status alone never proves unchanged disk bytes. Committed content can retain
its accepted provenance when root/branch/HEAD and target repository/ref/commit/merge-base
remain pinned; unrelated root/path hints do not reacquire it. Opening, necessary return
and explicit Refresh Git still revalidate all roots and selected content, including retry.
A 50ms quiet window, with at most 250ms pre-read postponement, coalesces bursts;
invalidation during IO retains one newest follow-up and selected content settles
before that follow-up. Initial acquisition, actual inactive-return and explicit
Refresh Git may query the target; ordinary edit/metadata hints reuse provider facts
for the same head. No polling or retry timer is installed. Manual Details keeps its
independent lifetime; arbitrary external unstaged source edits still need manual
refresh when no admitted edit fact exists.

Additive `observe_git_comparison` and `read_git_comparison_file` commands use fresh
native admission and managed argument-array Git/gh reads on blocking jobs. GitHub
commit-associated open-PR facts bind the origin repository and exact published
feature branch/head, including fork-to-upstream PR targets. Only a complete
matching-head lookup with no matching open PR permits the labeled no-PR recorded-base
fallback. A successful complete provider envelope with an explicitly absent published
ref instead admits **Recorded base · unpublished branch**: a local comparison, never
provider-confirmed no-PR or remote currency. Missing repository/fields, partial errors,
head mismatch, incomplete pagination and malformed facts remain unavailable. An unambiguous
matching configured remote-tracking ref supplies target and merge-base commits;
local branches/upstream/main are never substituted and Refresh never fetches.
Cached provider facts are visibly last-known/unconfirmed. Provider/ref/detached/
merge-base failures leave Uncommitted usable. Remote currency/fetch time and merge
conflicts remain Unknown, independent of comparison success.

Initial unknown/loading and unavailable observations never assert zero/group-empty
results. A valid **Committed (0)** heading is sufficient; local rows remain visible
without a mode switch or duplicate empty-state action. Refresh uses an accessible
icon button and a reserved 14px activity slot beside Changes. Routine metadata/content
activity changes only that slot's busy state, not a status row or live announcement;
reduced-motion users get a static glyph. Consequential errors, initial unknown,
incomplete/last-known facts and accepted-content provenance remain independent of
activity. Removal of the decorative read-only chip grants no write authority. Per-root failures retain last-known counts
and content honestly; branch failure leaves local inspection usable. Error detail is
available through disclosure rather than repeating raw provider output in the list.

Local and branch acquisition run as two bounded serial root chains. Native
`observe_git_comparison` accepts additive `local` / `branch` parts (omitted is the
compatible full observation). Local entries and selected disk/index reads can settle
without awaiting the provider; branch completion has its own request identity and
merges only matching HEAD/branch facts. Initial pending branch facts say Checking,
never zero. Retained target facts stay unconfirmed until actual branch validation;
provider errors and explicit retry remain independent of usable local content.
Branch completion cannot obsolete an independently admitted local read. Detach
retires both request identities; bursts retain one newest follow-up with selected-read fairness.

Selected A–B–A can immediately reuse last-accepted bytes with their original
observation, never marking them current. The Redux data-only LRU holds at most
8 entries / 2 MiB estimated globally, bypassing entries above 1 MiB. Accounting
includes complete serialized observation/entry metadata, keys, UTF-16 content and
conservative active/retained overlap (four bytes per serialized character plus
1024 bytes per entry). Association replacement, review eviction and workspace reset
remove incompatible results. The mounted consumer's memoized selector projects retained display data; it does
not copy it into the current selection's accepted native facts or override an
authoritative disappearance. Every selection still performs fresh native validation;
local status, a hint or a timestamp is not byte proof. No DOM/viewer is retained by
this LRU and a miss follows ordinary acquisition.

NUL-delimited paths retain rename endpoints. Limits are
500 entries per repository (incomplete counts labeled), 100 initially rendered
paths with Show more, 16 task repositories, 512 KiB per process/content side and
15 seconds per subprocess with kill/wait. The native bounded provider/committed
metadata caches retain at most 16 identities; the committed text cache retains at
most 8 pairs / 2 MiB conservatively estimated, with a 1 MiB entry bypass
(including key/content and transient overlap). Canonical root/branch/target
repository/ref and all pinned commits key committed reuse, independently of provider
confirmation labels. Only a previously native-validated pinned result reuses immutable
merge-base proof; every hit still performs fresh root/path, HEAD/branch and before/after
target-ref checks. Native batches related HEAD/branch/index/metadata-directory identities
within an operation and remote URL observations (honoring Git insteadOf expansion),
not permissions across operations. Selected local validation checks only the literal
path and rename endpoint in its relevant scope, then rereads bytes with before/after
index/feature identity checks. Same-status/same-length writes are not cached away. Binary/images, symlinks and oversized comparison
content get an honest notice, not a mislabeled HEAD/disk image fallback. Existing
Sidebar/editor/image APIs remain unchanged.

Full-text `ReadOnlyDiffViewer` retains calculated context rows across remounts in
one renderer-process-local `shared/rendering/diffRowCache` instance. Exact original
and modified strings plus the context-line option identify pure results, not file
or observation currency. Split/unified layout, syntax, callbacks and provenance
render independently; safety limits are checked before lookup. Hunk and empty-side
paths remain independent. Frozen rows cannot be mutated by a later consumer.
The LRU holds at most 8 entries / 8 MiB estimated, bypasses entries over 4 MiB
without evicting useful small results, and safely recalculates on misses/eviction.
The conservative estimate includes full UTF-16 inputs, retained row text (counting
duplicates), 160 bytes per row and 512 bytes per entry; it is not measured heap
usage. Reload discards the cache. No DOM, native content, provider facts or read
permission is retained by it: initial/return/manual native revalidation and accepted
content provenance stay unchanged. The existing opt-in `readOnlyDiffRows` timing
point reports only bounded scalar hit/miss/bypass, entries, estimated bytes,
evictions and duration, never text, paths or tokens.

Pure parsing/provider binding lives in
application `git_comparison`; DTOs in domain; native process/filesystem effects in
`git_ops/comparison.rs`. Native topology/staging/nonmutation and frontend context/
lazy-read/limits tests complement the disposable app recipe.

## Production singleton admission (T1471)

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

T1441-only workspace-effect transactions, inherited descriptors, command supervisors
and cross-instance Git/backup/process/retention cadence have been retired. Existing
native Git mutex/background scheduling, optional-index-write suppression, immutable
manual commit reporting, real Git index locks, task-content snapshots/index interval,
origin publication/producer/primary sync locks, Start/session/task/resource ownership
and retention maintenance fences remain independent. Backup/process cleanup retain
their existing per-app opt-ins, single-flight and cooldown owners. Legacy deferred
results remain non-success observations, not proof of a transfer/sweep/recovery.

**Mixed-version limit:** an already-running T1441 overlap-enabled app does not honor
the restored guard. New code cannot retroactively exclude it or its effects. Avoid
simultaneous conflicting operations until a separately authorized compatible upgrade;
this task neither kills/adopts old apps nor deletes their coordination files.
Source merge/build is not installation, rollout or operator-app restart proof.
Arbitrary external Git/tools are outside app admission and retain their own safety.

## Explicit maintenance versus automatic sync

Operator-approved exact-path workspace maintenance may use the named
[`workspace-publish` command](pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740)
without a new task/worktree/PR, including an epic reference edit, tracked `.gitkeep`
removal or an existing package installed as supplied (T1767). Approval must cover
publication, not just editing or installing. The agent judges intent;
the tool enforces literal selection, isolated whole-file commits, current target and
zero-unpublished-ancestor admission, native-shared writer exclusion and real remote
confirmation. Preserve local/pending/unknown outcomes and observe/resume only the
original marked commit, never blindly recommit. This is not manual `git push main`
or a protection bypass. Development and policy/safety decisions retain normal
task/PR gates; automatic/native GUI semantics and automatic sync Off stay unchanged.

This command does **not** drain existing local-ahead retained-content history. That
history still uses the separately authorized reconciliation recipe below. Retired
task-content and ignored local-only artifacts are not revived or reclassified.

## Retained-content publication and primary reconciliation

This is legacy-history recovery, not a prospective attachment workflow. T1717
retired `task-content` commit production and the content cleanliness close gate;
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
Source delivery does not update installed retention/sync/task-creation helpers;
a separately authorized compatible installation is required.

## Protected evidence and change-impact probe

Baseline `a5b2a739`: seven required suites, 141 tests, passed before extraction.
The added connected refresh → selected diff → burst → transient failure/recovery
story passed against the original implementation before movement.

| Boundary                                                 | Real collaborators                                                                                                       | Replaced boundary / evidence limit                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `gitThunks.test.ts`                                      | Redux reducers, status/sync runtime, real failure policy, selected diff, diagnostics, pending-path and UI-intent anchors | Native services and time; not actual repository mutation proof                                |
| `taskGitInventory.test.tsx`                              | Both Details surfaces, production hook/thunk/store/inventory, workspace generation                                       | Native inventory IO; preserves clean/dirty/unavailable, PR and selection outcomes             |
| `gitWorkflowRuntime.test.ts`                             | Runtime and pure policy, deterministic scheduling, failure histories and narrow facts                                    | Native IO and clock only; no Redux or component-tree setup                                    |
| `fileWatcherListener.test.ts`, `usePiRpcEvents.test.tsx` | Existing event route/lifecycle and scheduler integration                                                                 | Existing outbound thunk/service seams retained; not relabelled as full native integration     |
| `serviceInvokeWrappers.test.ts`                          | Actual typed native wrappers and serialized arguments/errors                                                             | Tauri invoke only; exact `includeClean`, image/text, sync path and native error compatibility |
| `frontendFeatureBoundaries.test.ts`                      | Real ESLint config, ownership, dependency graph and accepted/rejected fixtures                                           | Synthetic imports, including type/re-export bypasses, no weakened rule                        |

All prior behavioral expectations remain. Mock path changes track the same relocated
thunk implementation rather than mocking only its new re-export facade. Outbound
capability lookup stays deferred until invocation, preserving existing partial-double
compatibility. Direct tests supplement, not replace, connected stories. Native
read-only disposable smoke separately checks HEAD/index/files and visible projections;
fake sync/commit failures never prove native repository integrity.

Probe (not a shipped policy change): change transient-failure threshold/copy.
Before, maintainers needed the pure policy plus the mixed 461-line thunk, module
histories, network fallback and scheduler state to understand reset and retry effects;
workflow tests needed whole-store setup. After, start at the private pure policy and
`syncRuntime.ts` capability contract; direct tests use explicit native results/facts
and clock, with no unrelated UI/Redux edits. State/monitoring adapters need inspection
only for changed outward diagnostic shape. Existing connected outcome tests still
prove their wiring. Scheduling changes have a separate direct clock seam. This is
reduced setup/coupling, not a claim of faster native scans or fewer policy edits.

Old implementation paths are removed after production/test callers migrate. Remaining
T1003 edges enumerate RootState/hooks, monitoring/preference facts, formatting,
performance instrumentation, parser facade and platform/native/process adapters.
They are not inward dependencies and do not excuse new private feature imports.
