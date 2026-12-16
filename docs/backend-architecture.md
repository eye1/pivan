# Rust backend boundaries and capability ownership

## Dependency direction

The Cargo workspace is rooted at `src-tauri/Cargo.toml`. The existing `pivan`
package, `Pivan` binary, Tauri build script and native platform integration remain
outer infrastructure/transport/composition. Capability modules live inside:

- `crates/pivan-domain`: framework-independent values and lexical policy.
- `crates/pivan-application`: staged use-case decisions; depends only on domain.
- `src/`: native adapters, explicit `transport.rs` command/wire mappings and
  `lib.rs` composition. No remaining legacy production policy bucket.

Dependencies point inward. Put new decision logic in `pivan-domain` when it
interprets Pivan values or formats, and in `pivan-application` when it decides a
use case from observed facts. Native adapters may sequence effects and map external
wire or protocol formats; they do not interpret Pivan task-file literals.

The core uses reviewed pure serde/JSON and chrono parsing dependencies; core
chrono disables default/clock features.
Do not move TypeScript, Python/Bash harness or Pi-owned policy here to fill layers.
Not every operation needs every layer, a trait or duplicate wire models.

<a id="git-sync-capability-contract-t0975"></a>

## Git-sync capability contract

Wiring is static: `src/lib.rs` registers the existing sync commands and delegates
through `run_git_job` to `src/git_ops.rs`. Native `sync_workspace_on_pi_start`
takes [managed Git mutation locking](git-workflows.md#managed-git-mutation-locking),
resolves the selected workspace and acquires retention admission before `sync_pull_rebase` performs any Git observation or mutation.
The turn-done and harness-cleanup entrypoints retain the same lifetime boundary.

After fetching `origin/main`, the adapter observes `RepositoryFacts` (optional
branch, ahead, behind). Application `git_sync::evaluate_pull` returns:

| Outcome             | Meaning / next observation                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `UpToDate`          | Behind is zero, **before** branch/ahead checks; no status or local-ahead query.                    |
| `StopNonMain`       | Behind on a non-main/detached checkout; adapter reads status and formats the unchanged warning.    |
| `InspectLocalAhead` | Diverged main; adapter reads status and classifies current Git diffs.                              |
| `FastForward`       | Behind main without local-ahead commits; adapter attempts the existing fast-forward/recovery path. |

Application `evaluate_divergence` permits the existing operational rebase path
only when observed unsafe paths are empty. An observation error propagates
before evaluation. Unsafe refusal additionally reads up to six actual local-ahead
commit identities/subjects and NUL-delimited touched paths through the native
adapter, solely for bounded escaped diagnostics. Canonical path identity supplies
owners; unknown/non-task or omitted owners remain explicit. A metadata read error
retains the refusal and reports unavailable details, never permits publication. The current classifier uses the **two-tip**
`git diff origin/main..HEAD`, not a local-commit-only diff: remote-only authored
changes can therefore also trigger its conservative refusal. Preserve this.

Domain `git_sync::paths` owns lexical eligibility. Pending operational state
includes README, epic INDEX/epic/repos/notes, root task state and locks. Local-ahead
eligibility is narrower: epic notes/repos are unsafe and epic.md requires observed
status-only diff evidence. No path name alone proves that authored content is
safe. Legacy prefix grammar remains unchanged, not a new ID/path validator.

Domain `git_sync` decides whether observed epic diff or conflict text changes only
status lines or blank lines. Selected-root authorization, source/worktree exclusion,
missing-path handling, rename parsing, orphan-lock filesystem checks and obtaining
Git diff or conflict-file text remain outer responsibilities. New decisions are not serialized or durable
mutation permits. There is no cached authorization, shortened lease, moved
subprocess mutation, new recovery attempt or protocol. History reads and
cause-first error copy are diagnostic-only, not eligibility or retry authority.
Retry/recovery sequencing lives in [Git synchronization execution](#git-synchronization-execution);
concrete Git operations and summary-helper execution remain native.

<a id="task-metadata-and-workspace-scanning-t0978"></a>

## Task metadata and workspace scanning

`transport::scan_current_workspace` and `refresh_workspace_summary_paths` run on
the blocking pool. `workspace_ops` resolves the selected root, and the native
`workspace_scan` adapter serializes observations against the application
`workspace::SummaryCache`. Selection, scaffold and clone use the same scanner.
Full scans keep the existing summary shape; targeted scans return scoped facts or
request a full retry when the path cannot be routed safely.

The application accepts explicit workspace/repository paths and `WorkspaceCatalog`
(including `TaskRead`). Directory enumeration, native filename sorting before
lossy display conversion, path facts, Git user lookup and canonical association
checks are outer effects. Only direct epic/task/repository children are scanned;
legacy workspace-contained repositories remain excluded. The use case assembles
the existing shared serde summary values, not a second transport model.

Domain `task::identity` interprets strict four-digit selectors and historical
association content. Ordered lexical association outcomes let the adapter check
each canonical directory before consuming the next outcome: an earlier missing
target still wins over a later malformed mapping. Aliases remain evidence, not
selectors. Association size/symlink/file checks stay native.

Domain `task::metadata` owns tolerant text and Kanban interpretation. Schema-v1
known fields remain typed/validated; flattened opaque extension maps retain
unknown root/nested JSON through transport serialization without assigning
meaning or authority. Required nullable keys remain required, distinct from
optional omitted fields. See [v1 compatibility](kanban-workflows.md#schema-v1-additive-compatibility-t1281)
for lossless writer, legacy deadline and matching-participant/rollback constraints.
Application `workspace::metadata` owns reads and their lazy precedence:

- First status line wins. Task progress is a read-only projection of status plus eligible Phases checkbox leaves in domain `task::progress`; legacy Progress metadata is ignored. Done/Cancelled percentages override without changing raw counts. Item-only `[-]` cancellation, nesting, fenced examples and integer rounding share fixtures with TypeScript/Python. Readable empty files derive 0%; missing/unreadable files retain absent summary values.
- Explicit creation markers precede (and avoid reading) plan stub evidence;
  absent/unreadable markerless files remain finalized.
- Missing/unreadable Kanban is absent; malformed/schema-invalid readable Kanban
  yields empty metadata and a diagnostic on the task summary. Checklist PR
  fallback reads only when no repository already has a PR. The summary carries
  read diagnostics separately from the persisted `warnings` array. Legacy deadline
  is inert/omitted.
- Completion requires successful Done status; latest valid Done transition wins
  by RFC3339 instant without reading trace. Otherwise only affirmative dated
  finalizer-result evidence is accepted, never arbitrary activity headings. See
  [bounded historical compatibility](execution-time-evidence.md#completion-evidence-t1449).
- Read-only `terminalAt` age evidence applies only to lifecycle Done/Cancelled:
  latest valid Done/Cancelled transition by instant wins, otherwise latest canonical
  trace heading (also for metadata-free tasks). It never uses creation/start dates,
  worker state or mtimes and never changes successful-only `completedAt` metrics.
  Completion and generic board-age fallback are derived independently from one
  shared optional trace read. Tightening completion evidence does not tighten age.
  Nonterminal tasks bypass
  Kanban age filtering; undated terminal tasks remain available through Show all.
- `frictionEntryCount` counts the same headings as Cockpit, ignoring fenced examples. The native catalog reads only physical regular UTF-8 files within the Cockpit preview size limit. An unavailable file yields null; a readable file without entries yields zero.
- Missing epic/repository directories are empty; catalog/enumeration and invalid
  task/association errors propagate, not partial success. Git user failure stays
  a summary value. Optional file failures retain their original defaults.

The selected root owns an in-memory cache of parsed task summaries. Each rebuild
uses the same task assembly as an uncached scan and shares repeated text reads
within that task. Full refreshes list the current epic/task directories but do not
read or stat clean cached tasks. Startup, workspace selection and the hourly
safety sweep compare presence, size and nanosecond mtime of the seven summary
files; only changed, dirty or uncached tasks are rebuilt. A failed file read keeps
its normal fallback value for that response, without caching the failure.

Native watcher notices and successful task-file mutations dirty the affected task
before a later scan can reuse it. Callers acting on a task after a CLI or native
operation can supply its exact path via `freshTaskPaths`; no watcher round trip is
required. Targeted requests read one task, one epic's own metadata, changed
folder topology, or the affected root data. Neither summaries nor file signatures
are atomic snapshots or authorization evidence. Scanning does not publish task
state, change selection or authorize actions.

Task summaries also carry additive read-only `briefSources`: complete
cleaned checklist Goal/Notes and plan Goal/Approach text. Existing excerpt fields
retain their 220-character/first-paragraph semantics. The frontend selects from
those unchanged excerpts once, using the matching full candidate only in Details;
older summaries without full candidates fall back to their existing text. There
is no persisted cache or new task field.

<a id="workspace-lifecycle-and-bounded-files-t0979"></a>

## Workspace lifecycle and bounded files

Static wiring remains `lib.rs` → `workspace_ops` / `prompt_template_ops` →
application `workspace::{lifecycle, files}` → `workspace_ops/adapters.rs` /
the compiled prompt inventory. Domain owns shared wire values and lexical rules; there are
no duplicate DTOs. The scan capability above is reused by lifecycle selection.

- `Selection` exposes runtime, persisted and optional environment roots plus
  validation, persistence, scanning and publication. Runtime wins, then validated
  persisted selection (hydrated into runtime), then debug/test-only environment.
  Production never discovers an implicit workspace. Select validates, persists,
  scans, then publishes runtime; scan failure leaves the new durable selection
  but does not publish runtime. Clear deletes durable state before clearing runtime.
- `Setup` and `SetupFacts` expose fresh plans, clone execution, scaffold resources
  and local Git initialization. Confirmation precedes any work; plans are re-read
  on execution. Clone incompatibility is a successful unselected result, not an
  execution error. All earlier partial artifacts survive later failures; no new
  cleanup or transactionality is implied. The generated manifest, exact bytes,
  exclusive creation and Git command arguments remain native. No scaffold content
  or build-manifest wiring changed.
- `FileRead` / `FileMutation` are bounded editor capabilities, not a universal
  filesystem repository. Each call gets the currently selected root. The native
  adapter canonicalizes existing or allow-missing paths, including existing
  ancestors; preview may use app worktrees and the configured canonical
  repositories root (including `PIVAN_REPOSITORIES_ROOT` overrides). Default-open
  may also use canonical repositories, while writes and directory browsing remain
  workspace-only. Preview roots and targets are resolved afresh; component containment
  rejects sibling-prefix, traversal and symlink escapes. Regular-file/text/asset
  limits remain unchanged. The native admission lease
  spans each mutation; invalidation precedes stale-content comparison immediately
  before write. Explicit outside-preview handoff is a separate native capability: it
  checks selected workspace, route-specific roots and an existing regular target before
  passing a single path argument to the OS default opener. It grants no file read or
  mutation authority; uncertain classification does not launch. Limits, root-delete refusal, exclusive creation and errors retain
  their existing order. Canonical paths are observations, not reusable permits.
- `transport/workspace_entries.rs` delegates entry creation, deletion and drag-in
  imports to `workspace_ops/entries.rs`. The drop application separately admits
  canonical scratch/artifacts targets; it is not an extension of editor write
  admission. Native publication never overwrites an entry by rename, and the
  Replace path uses the macOS Trash without a deletion fallback. See [the drop
  workflow](workspace-browsing.md#drop-in-files-and-folders).
- `SearchCatalog` retains native entry ordering, lazy metadata and PathBuf values
  until display. Application owns depth-first traversal, exclusions, trimmed query,
  1–500 result cap and final sorting. Root read errors fail; child errors log and
  retain partial results. The synchronous backend never had cancellation tokens:
  `useFileSearch` generations continue to reject stale/cancelled results unchanged.
- Fixed GUI prompt resolution uses the pure domain ID/asset policy with compiled text from
  `src-tauri/harness-prompts/` through the native asset adapter. `include_str!` and const assertions reject missing,
  non-UTF-8, empty or oversized (256 KiB) assets at build time. Application validates
  allowlisted IDs before its compiled-content-only port. The native
  `read_bundled_prompt_template` command returns the `harness-prompts/` asset identity
  and a `pivan-bundled://` logical URI. No selected-root lookup, filesystem fallback,
  workspace override or legacy-file mutation occurs in either dev or packaged apps.

`workspace_selection_diagnostics.rs` remains outer-only: actual filesystem read
outcomes, OS errors, bounded process-local snapshots and legacy restoration are
storage-adapter evidence. Reads/rejected operations preserve unknown workspace.json
fields; successful selection replaces that file with workspaceRoot rather than
merging unknown fields. There is no migration or backfill. Watcher
replacement and maintenance cancellation stay in Tauri composition with unchanged
ordering; [Source browsing and watch routing](#source-browsing-and-watch-routing) owns its lifecycle.

<a id="epic-local-guidance-discovery-t1008"></a>

## Epic-local guidance discovery

`epic_task_template_ops.rs` owns bounded native enumeration, current selected-root
comparison, canonical containment, non-symlink file checks and capped UTF-8 reads.
`../crates/pivan-domain/src/workspace/task_templates.rs` owns literal metadata
parsing, limits and the serialized catalog values. The async Tauri command is
thin; it delegates blocking discovery without changing workspace or task state.
No application-layer port is needed for this read-only adapter plus pure parser.
Epic-local guidance remains distinct from app-owned compiled fixed GUI prompts. Native temporary
filesystem tests and pure parser tests supplement frontend snapshot/race tests;
see [authoring and diagnostics](epic-task-templates.md) for the supported format.

<a id="source-browsing-and-watch-routing-t0980"></a>

## Source browsing and watch routing

Static wiring: `lib.rs::source_browser` retains off-thread execution and delegates
through `source_browser_ops::NativeSource` to application `source_browser::execute`.
Shared request/checkout serde values and lexical containment rules live in domain.
Configured repository/worktree roots are supplied by native composition, never by
a request. `SourceAccess` provides fresh canonical paths, kind/size observations,
shallow native-sorted directories, file content/mutations and default-app launch.

Application admission checks ordinary absolute paths, canonical configured roots,
one primary or two worktree path levels, non-aliased Git checkout identity, then
target containment/root/alias rules before effects. A previous catalog entry is
not permission: every operation revalidates. Root canonicalization failures are
skipped during admission, but catalog root errors propagate; target errors keep
their existing prefix. Reads keep the 2 MiB limit and writes their existing limit;
creates remain exclusive. Sorting, JSON results, error precedence, and partial
filesystem failures are unchanged. There is no new atomicity or symlink-race claim.
Source operations have no watcher, selected-workspace mutation, or native-sync port.

`file_watcher.rs` owns configured topology/gitdir resolution, typed transient
interest admission, replacement and Tauri delivery. `file_watcher/scoped.rs` owns
explicit path planning, a bounded 100 ms native window, topology reconciliation
and batched native registration (macOS vnode/kqueue; portable notify otherwise). Domain `watching::WatchScope`
owns lexical acceptance (selected workspace, shallow external catalog listings,
narrow Git metadata, no legacy repos or noisy paths). Application `watching::route`
rejects before invoking the stat closure and maps observed file/directory/missing/
unavailable state into the unchanged event name/kind; unavailable means no event.
The native delivery closure emits the existing `{path, kind}` payload and logs
failures. Scope classification cannot register watchers or write files.

Explicit shallow physical `scratch.noindex` directory interests default to empty
on the existing typed control boundary. Parent-first admission refuses aliases,
non-directories and foreign/traversal paths; missing targets contribute only surviving
lexical ancestor inodes for recreation. `collect_plan` shares exact directory/ancestor
descriptors with open files without traversing directory contents. Scratch-only
topology reconciliation never invokes recursive Workspace/Git discovery. Typed
partial directory refusals remain distinct from an observer failure. Directory
removal/replacement emits facts from old/current inode plans, not a stat through an
alias; normal recursive exclusions, descriptor budgeting and batch receipts remain.
Portable child-path topology hints normalize to already planned shallow parent
inodes; raw unadmitted scratch children are not statted or delivered. Portable
classification uses the admitted directory set rather than following a raw hint.
`read_workspace_directory` has an additive optional `physicalOnly` mode for fresh
listing admission; old explicit preview behavior stays separate. Neither check is
claimed atomic against adversarial concurrent filesystem replacement.

Retained `artifacts/` descendants are excluded from the native watch plan. There
is no backup-only interest, hint, worker or preference IO; ordinary Workspace/Git
subscriptions retain their existing admission and lifetime.

Subscription discovery stays outer, separate from delivered-event admission.
Domain also supplies pure positive Workspace/Git-container plan admission; native
materializes only symlink-free explicit paths. Logical recursive discovery is not
a native recursive subscription. macOS directory interest is inode-only, excluding
scratch, generated/source descendants and Git objects rather than discarding them
after FSEvents delivery. External Git metadata discovery is live-consumer-driven;
shallow catalog inode interest remains independent of manual Sources.
`FileWatcherState` retains its mutex, same-root active reuse, drop-before-start root
replacement and empty state after replacement setup failure. Interest updates
reconcile deltas on the same owner, preserving Workspace descriptors. Dynamic
failure retires observation and reports a workspace-bound diagnostic; re-selection
recovers the last requested scope. Stop invalidates publication before joining the
owner. A directory/file disappearing during dynamic registration is reconciled
through retained parent interest; unexpected/partial failures are not silent
success. All batch receipts are checked. Scalar lifetime diagnostics expose the
vnode descriptor/resource tradeoff without claiming a fseventsd incident cause.
Before initial registration and dynamic growth, macOS admits a descriptor budget
for the full plan plus reserved headroom. Finder commonly inherits a soft limit of
256; Pivan raises only its own insufficient soft `RLIMIT_NOFILE` within unchanged
hard and read-only kernel ceilings. Adequate soft limits are never lowered, and no
system-wide limits are changed. Where those ceilings permit it, close-on-exec vnode
descriptors stay above Darwin's `OPEN_MAX` spawn-file-action boundary so ordinary
child stdio retains low descriptor numbers. Smaller ceilings retain low-range
allocation only when the full budget fits; impossible capacity fails explicitly
before partial registration. There is no broad-observer fallback. See the [event/control contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).

<a id="read-only-storage-observation-t1512"></a>

## Read-only storage observation

`storage_usage.rs` owns selected-workspace serial scheduling, cancellation,
monotonic cooldown, generation rejection and bounded in-memory snapshots. Read-only
means **read-only toward measured content**: the observer may write its owned derived
cache, not mutate measured roots.
`storage_usage/scan.rs` owns metadata-only allocated-block traversal, no-follow
physical containment, mount rejection, disjoint category attribution and physical
hard-link deduplication. Its `scan/incremental.rs` helper retains bounded fair DFS
streams and shared/directory identities on the worker. Cohesive `incremental/roots`
helpers own shallow catalog/remainder discovery, transactional shared accounting,
canonical lifecycle hints and bounded two-slot persistence. Physical bindings,
checksum/generation and schema/semantics isolate cache scopes; historical hydration
must be re-admitted, and write/lease failure preserves valid memory/older disk data.
Optional bounded `cacheError` stage/cause codes distinguish binding, lease contention,
serialization/payload/allocation, eviction and filesystem stages without raw paths or OS logs.
Root diagnostics may include process-local failure stage/resource limit; historical hydrated
errors retain their cause but may lack those details. The disk boundary is
count-derived binary; old namespaces cold-rebuild, while failed replacement preserves
old bytes. One payload at a time,
cumulative preallocation bounds and cancellable scalar/vector work avoid compression
expansion and two-slot buffer amplification. Accounting/admission caps, diagnostics,
retry scheduling and safe previous-slot recovery remain unchanged.
One finite per-root walk publishes
best-effort interval samples despite ordinary descendant churn, without equal-sweep
gating; root/parent-child physical identity, no-follow and device guards still reject
unsafe coverage. Known shared identities use their first allocation sample and
canonical attribution; link transitions before an identity enters the bounded ledger
remain explicit mixed-time uncertainty, not exact atomic accounting. Generation changes,
clear and shutdown discard live frontiers even while the owner is waiting. Completed
root samples survive only through the compatible bounded derived cache. Monotonic
root/catalog/retry deadlines are process-local; persisted wall intervals/closure
episodes rebase conservatively, with clock uncertainty exposed. Passive
snapshots never contain the frontier or ledger. It consumes source-browser domain checkout-depth policy,
not browser mutation/watch ports. Configured roots come from native composition;
no frontend path or refresh request is accepted. `transport::get_storage_usage`
only copies facts. Native start/clear/exit compose its lifetime independently of
existing jobs. Its cross-capability pairs and tests are enrolled in the backend
inventory; there is no new domain/application layer solely for effectful traversal.

Each scratch sample's persisted root mutable stamp is also compared with fresh
catalog admission. Cleanup advances the canonical scratch root stamp
before recursive effects under the existing task-inode exclusive transaction;
short nonblocking shared observations at native sample start/commit exclude that
transaction without holding a lease across a walk or delaying ordinary cleanup
for a scan. Partial/lost effects remain independently failed/unknown. A completed
pre-change interval stays dirty; old-slot recovery must compare the sample stamp,
not just physical containment identity or the latest descriptor. This adds no
journal, cache/wire format, cross-owner event bus or frontend refresh authority.

A sample-bound fixed-size immediate-entry fingerprint covers the four
non-scratch recursive categories and one bounded resumable worker-local shallow
observer. The v3 derived namespace persists it; incompatible v1/v2 data cold-rebuilds
without live migration. Failed replacement preserves the newest present prior-format
namespace within the unchanged slot cap; older superseded derived scopes remain
subject to normal bounded eviction. Shared/directory accounting
still replaces transactionally. A known invalidation during a finite walk remains
dirty after commit, and each root refreshes at most once per opportunity.
Source residuals sampled before that change without physical `.git` retain historical
unsafe coverage until physical disappearance or fresh admission, never fresh zero.

`workspace_ops/storage_change.rs` owns the native pre-effect metadata notification,
not the read-only scanner. Application deletion ports pass their already-admitted
checkout/workspace root; native Sources/Workspace pin the affected measured root,
require a writable same-owner inode, take nonblocking EX, advance/fsync its stamp,
and hold it through the unchanged filesystem effect/error. Identity/protection or
lease refusal occurs before effects, without permission relaxation. Scan start/commit
briefly take SH, never across traversal. Physical worktree removal implements the
same bounded primitive after its existing proof checks; registration-only and origin
operations are unchanged. This is no mutation bus, report consumer, new frontend
refresh API or deletion authority. Original partial/lost outcomes stay independent.
Workspace container deletes additionally use fixed-depth descriptor-relative
`storage_change/inventory.rs` notification beneath EX on the target container;
compatible samples and descendant owners acquire outer-to-inner SH ancestors.
Discovery charges at most 4,096 entries/EOF, 2 MiB root paths, 4,096-byte paths
and 10 cooperative seconds, with at most three retained lock descriptors. A bound,
unsafe/replaced/device/protection or busy notification refuses before content
effects; already-written metadata hints are not deletion success. No list of all
names or recursive content scan is retained. Original post-admission filesystem
errors stay unchanged; new notification refusals are intentional behavior.
Root/immediate-child external changes converge through normal opportunities;
arbitrary deeper external changes retain lifecycle refresh. See the exact
[cost and boundary contract](workspace-browsing.md#files-storage-estimates-t1512).

Scratch display recognizes only opened physical `scratch.noindex/Edddd/Tdddd/disposable`
directories within the admitted scratch traversal, independently of registrations,
recovery holds or deletion eligibility. Other scratches is the complement;
shared blocks prefer Disposable over Other after earlier non-scratch categories.
The worker does not call Python's category proof. The legacy read-only
[proof operation](app-operations.md#storage-proof-observation-t1512) retains its
unchanged deletion-proof meaning for compatibility, not display membership.
[Scope, limits and UI ownership](workspace-browsing.md#files-storage-estimates-t1512)
own accounting and transient sample compatibility. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery);
no cleanup, category adoption or operator-app control is authorized.

<a id="read-only-git-inspection-t0981"></a>

## Read-only Git inspection

Static wiring remains `lib.rs` → `git_ops` / `git_image` → application
`git_inspection`. Domain owns the existing serde result values (same camelCase,
null fields and image tagged union), porcelain parsing, labels, URL normalization
and binary text rejection. There is no duplicate transport DTO or shell-runner
port in the core.

- `GitCatalog` supplies canonical candidate identities and the bounded native
  scan. `NativeCatalog` takes explicit configured repository/worktree roots.
  Discovery reads `.git` entries without running Git: the workspace's nearest
  ancestor with a valid entry, and a `.git` entry directly in each clone or
  worktree folder. A valid entry is a `.git` directory, or a `gitdir:` file whose
  target exists, with a well-formed `HEAD`, `objects/` and `refs/` (through
  `commondir` for linked worktrees), owned by the current user. Stale or malformed
  entries are skipped; nothing is cached. Canonical deduplication, legacy worktree
  discovery and exclusion of legacy clones are unchanged. The eight-thread Rayon
  pool calls `inspect_candidate` for each root, and its queries run the selected
  Git directly and unrecorded ([native coverage](pivan-harness-cli.md#native-coverage-and-current-index-lock-observations-t1407)).
  Application reads branch, upstream and divergence from one
  `status --porcelain=v1 --branch --untracked-files=all` header (domain
  `parse_branch_header`); an unborn or unparseable header falls back to the
  separate branch, upstream and `rev-list` queries. It also owns result assembly,
  changed-only filtering and final case-insensitive basename sorting. Changed-only
  inventories suppress unreadable roots; complete inventories fail with the
  existing root-specific error. Clean divergence is retained only for control roots.
- `GitPaths` admits each request before root/content reads. `GitDiffRead` exposes
  HEAD bytes, current file observations and origin/branch, not arbitrary commands.
  Missing HEAD or unsuccessful `git show` is `None`; spawn failure is an error.
  Working reads require a repository and regular file, preserve the existing
  size check and reject NUL/non-UTF8 content. HEAD text remains historically
  unbounded; this structural change does not silently add a new limit.
- `GitImageRead` distinguishes missing working files from present unreadable
  files. Only missing files fall back to HEAD. Native raster decoding, MIME/base64,
  8 MiB bounded reads, 8192-side/16M-pixel/64 MiB decode bounds and immutable blob
  identity/child kill-and-wait stay in `git_image`. No arbitrary file URL escapes
  the adapter. Fallback messages/source tags and partial failure behavior remain.
- Canonical admission, existing-ancestor resolution and configured roots stay
  outer and are re-observed per request. No expanded root or cached permission,
  sync invocation, new lock, environment/command argument or mutation authority
  is introduced. Status may refresh incidental Git metadata, but refs, index
  entries and authored bytes must not change.

<a id="git-synchronization-execution-t0982"></a>

## Git synchronization execution

The outer Git-local `src/git_background.rs` is the selected-workspace owner:
one condition-variable worker, bounded hint/deadline state, and read-only
`get_workspace_git_background` / `workspace-git-background` snapshots. Native
workspace startup/selection/clear/reset and preference get/set reconcile the owner;
renderer subscription lifecycle never starts or stops Git. The development opt-in
matches Vite's explicit flag. Background cleanup and pull each retain the existing
Git mutex/resource lease and recheck generation/root/preference after waiting.
Already admitted cleanup may complete after Off; obsolete pull and publication are
denied. Explicit cleanup/turn-done requests retain shared native attempt/running
facts without gaining a cooldown. Scheduling stays outer; the inner application
Git algorithms, operational eligibility, retry/recovery and partial effects below
are unchanged. Native scheduler/lifecycle tests and connected local-bare-remote
fixtures in `git_ops.rs` prove this seam independently of frontend callbacks.

Static wiring: unchanged `lib.rs` commands → `git_ops` native admission →
application `git_sync::{execution, manual}` → `git_ops/sync.rs::NativeSync`.
Native sync holds the native Git owner and Git-mutation flock from
[managed Git mutation locking](git-workflows.md#managed-git-mutation-locking),
selected-root lookup and the resource lease around the **entire** synchronous use
case, with root/preference/generation revalidation after waiting. Manual commits
hold both through their mutation interval, releasing them before pinned response
reads. This is narrow managed mutation exclusion, not new permission, a general
queue or a change to whole-index sync policy; unmanaged Git still needs existing
interference guards. No Tauri, process, filesystem, runtime environment or lease
implementation leaks inward.

- `WorkspacePaths` resolves the Git root, maps pending paths and filters orphan
  task locks against actual root checklists. `GitMutation` provides fresh Git
  observations and fixed mutations, not arbitrary Git argv. `SummaryWorkspace`
  provides actual checklist discovery, status-only conflict evidence, marker
  validation and the versioned `summaries.regenerate` app operation. `SyncEffects`
  is only a static bound for these related roles, not a service locator or an
  authorization token. A root/fact returned earlier does not waive a later check.
- Application owns pull/no-op/refusal precedence, operational path selection,
  main alignment, three push attempts, best-effort fetch/abort, twenty rebase
  continuation iterations, generated-only classification, regeneration and
  stage ordering. It consumes the distinct pending/local-ahead policy described above.
  Native Git argument construction, two-tip diff and conflict-file reads, and
  process/error conversion remain in the adapter.
- Mixed authored/generated conflicts refuse **before** checkout, regeneration
  or staging. Generated recovery still restores upstream inputs before resolving
  checklist targets; a missing checklist can therefore leave that partial
  restore. After regeneration, only existing generated targets pass the marker
  guard before staging. Unsafe/failing rebase repair aborts best-effort; failure
  to abort does not replace the original error. No new rollback is implied.
- Main operational alignment re-reads requested status after fetch/alignment.
  Manual selected commits use path-limited commit argv and preserve unrelated
  staged entries. Native operational commits retain their historical whole-index
  commit behavior after staging eligible paths; this refactor does not promise
  selected-only commit semantics for that path. Dirty authored files are not
  newly staged. Manual all commits intentionally stage all admitted repo changes.
- Existing String results, warnings, no-ops and failure formatting stay exact.
  A successful warning/refusal is still not a successful mutation. Partial
  fetch/index/restore/commit effects remain observable if a later step fails.
  No retry count, scheduler, permission, cleanup, timeout or wire shape changes.

<a id="consumer-bounds-without-new-ports-t1021"></a>

### Consumer bounds without new ports

Effect-taking functions in `application/git_sync/execution.rs` declare only the
`SyncEffects` roles they use: `GitMutation`, `SummaryWorkspace` and/or `WorkspacePaths`.
Their signatures are the exact per-function requirement; outer orchestration functions
take all roles. `NativeSync` implements every role. Summary-only test implementations
exercise classification, target building and regeneration without Git or path effects.

These bounds are **not read-only security capabilities**: `SummaryWorkspace` includes a
regeneration effect and `GitMutation` includes observations. A narrower bound implies no
new authorization or atomicity guarantee. Further segregation needs its own consumer
evidence.

For a target-discovery error, start at `build_generated_sync_targets`; native checklist
discovery needs connected fixtures. For unsafe-ahead refusal, read
`classify_local_ahead_commits`, domain path policy and native two-tip diff behavior.
Real-Git stories in `git_ops.rs` and core ordered-effect tests cover refusal, retry,
partial effects and leases.

<a id="runtime-readiness-and-operational-adapters-t0983"></a>

## Runtime readiness and operational adapters

Static wiring remains `lib.rs` → `prerequisite_ops::{NativePrerequisites,
NativePiReadiness}` → application `readiness` → focused native probes. Shared
report/diagnostic serde values and pure compatibility/report evaluation live in
domain `readiness`; there is no second transport DTO. Native `PiCommandSpec`
remains opaque to the use case; only source/path report identity enters policy.

- `PiReadinessProbes` supplies diagnostic observations, global selected-model
  settings, runtime resolution, version, catalog and non-refreshing auth checks.
  Application preserves the lazy order: diagnostics/settings, resolve, version,
  RPC, then auth only for an unambiguous selected model. Missing runtime, failed
  version and failed RPC return before later probes. Catalog entries never prove
  credentials; zero models, missing default and auth refusal retain their distinct
  reports. No provider refresh, credential read or installer capability is exposed.
- `PrerequisiteProbes` composes the existing bounded native checks in the same
  order (SSH/auth before Git), while report order remains Git/access/SSH/keychain/
  gh/runtime/system Pi/Python/Node/template/validation. Either SSH or gh auth
  can satisfy transport readiness. Probe-specific path/OS diagnostics and scaffold
  drift presentation stay outer; pure Git/SSH/keychain/Python/Node evaluation,
  final readiness and setup-log aggregation have one domain owner.
- `exec_env`, `managed_git_tools`, `managed_python`, `pi_runtime`,
  `runtime_cli_tools`, `harness_runtime` and `diagnostic_probe` remain concrete
  outer adapters. They own executable discovery, exact managed selection, process
  environments, package paths, filesystem identities/cache and authorized temporary
  wrapper materialization. Git/gh minimum/fallback policy remains embedded Python
  owned, not copied into Rust. An invalid explicit managed Python selection fails
  with repair guidance rather than silently using PATH Python; Git/gh still permit
  only the existing validated compatible fallback. No limits/minimums change.
- `app_operations::Operation` remains the typed, allowlisted native transport for
  v1 requests. JSON decoding/correlation, operation/effect validation, output bounds,
  deadlines, process groups and retention parent-stream ownership stay outer.
  Domain `readiness::validation::ValidationEvaluation` interprets only the observed
  exit code and diagnostic strings: completed transport with nonzero validation
  is failure, retaining the exact 4000-character error tail. Cancellation/timeout
  still report uncertain effects; callers must reconcile, not blindly retry.
  Other capability ports already consume this adapter (for example Git summary
  regeneration); no universal subprocess interface or legacy CLI fallback is added.

<a id="persisted-pi-history-settings-attachments-and-diffs-t0984"></a>

## Persisted Pi history, settings, attachments and diffs

Static wiring: `lib.rs` commands and file-only RPC interception delegate to `pi_history` / `pi_attachments`, then application `pi_history` storage capabilities. Live `pi_rpc_ops` reuses the same prompt-image reader and shared `pi_protocol` decoding. Shared serde values keep their fields, nulls and omissions. These capabilities have no event emitter, live state, process or sync authority.

- **`HistoryRead`** opens a read-only `HistoryCursor`. The application owns stop-message inclusion, tail bounding and hydration selection; the native cursor keeps physical line numbers and skips malformed/unsupported records. Tool hydration matches line number **or** message ID, then checks type, tool ID and block index (a stale line may win over a different ID: legacy behavior). Operator hydration requires every supplied line/message fact to agree. User entries carry a reference and SHA-256 of the displayed text after attachment-context redaction. Additive reply companions: `operatorEntries` (compact user references before the tail, which the frontend prepends) and `savedSettings` (provider-qualified model and thinking along the last-entry parent chain, captured before startup can append fallbacks; settings-only history counts as absent). None rewrites bytes, reads current files/Git as history, or is a second store.
- **`SessionCatalog`** keeps legacy list/name/history readers (at most 30 candidates before metadata reads) separate from the New AI Session picker. The picker uses durable records in `pi_history/catalog.rs`: schema v1 at `HOME/.pi/agent/pivan-session-catalog-v1/records/<sha256(exact UTF-8 absolute path)>.json` with `schemaVersion`, `path`, nullable `sessionId`, nullable authoritative `name` (null clears), bounded `fallback` and nullable `cwd`, never messages or authority. HOME matches native `pi_agent_dir`, independent of `PI_CODING_AGENT_DIR`. Discovery enumerates regular files under `HOME/.pi/agent/sessions` by mtime (exact-path tie order); complete records mean zero transcript reads for All/unscoped discovery, and only a missing record triggers full extraction plus create-only durable repair (a racing live replacement wins). Invalid existing records are errors, not repairs. Filtering by a specific epic joins optional grouping evidence in the existing grouping owner: one bounded sidecar inventory, then at most two 8192-byte current-header checks per relevant history, no message hydration. Missing/unusable association is unassociated with diagnostic fallback; catalog errors remain hard failures. 100-row continuations are bound to canonical workspace, typed epic scope, query, relevant association, membership and displayed facts, and changed views refuse with Retry. Matching is trimmed, case-insensitive and literal; Resume reads its explicit file and never resolves by name. Complete records are not freshness-checked on append, so a failed live rename can leave a stale name. `pi_history/picker.rs` keeps scoped native generation/gate admission; development builds log one non-secret read-accounting line per request.
- **`pi_session_grouping`** owns optional display-only epic/type sidecars under Pi's agent directory, validated by workspace/path/header/device/inode and current epic membership and written atomically under a directory-inode lock with monotonic generations. Live context and correlated saved-path observations record associations under the [display identity rules](session-launch-workflows.md#durable-session-display-identity). The history reply adds an optional `savedEpicGrouping`; failures stay diagnostic. The four-value display category comes from a separate optional startup input. V2 reads and upgrades v1 epic-only facts; strict old writers refuse v2 rather than erasing it. No task, launch role, prompt, credentials or consent is stored. See [launch placement](session-launch-workflows.md#public-contracts-and-single-owners).
- **`SettingsStore`** resolves one global settings path per operation. App Settings exposes six typed boolean controls; the domain maps canonical nested Pi keys, rejects malformed content and preserves unknown keys and model/thinking defaults. Native holds Pi's `settings.json.lock` for the whole read/modify/write (never stealing a busy lock) and replaces atomically, preserving permissions. Only a genuinely missing file starts empty. Thinking commands go to live RPC, never to the settings file.
- **`AttachmentStorage`** exposes opaque decoded images and sizes. The application checks supported MIME before decode, then empty/50 MiB bounds. The native app-owned temp child is pinned and verified; untrusted sources open no-follow; writes and session cleanup are descriptor-relative and exclusive, removing partial writes; deletion revalidates the root and never removes foreign files. See the [screenshot path contract](session-launch-workflows.md#screenshot-intake). Ordinary prompt batches reuse the guided image-copy primitive and keep UI history human-only without rewriting transcripts.
- **`pi_rpc_diff`** decodes raw Pi argument aliases and numbered diff lines; domain `pi_history::diff` projects replacements and hunks with Unicode byte caps and truthful provenance (tool-result context is never shown as a full file). `pi_protocol` owns shared decoding and diagnostic redaction, including resolving relative tool paths against the selected workspace. Command discovery is outer-only: shallow `.agents/commands/*.md`, first H1, native order, legacy `.claude` ignored.

<a id="live-pi-lifecycle-t0985"></a>

## Live Pi lifecycle

Static wiring: `lib.rs` retains the registered start/send/abort/close commands.
`pi_rpc_ops.rs` supplies native startup, process installation, command-channel and
live-stream adapters to application `pi_live::{start, install, send, run}`.
Domain `pi_live` owns normalized event values, command intent and the existing
256-byte tool-argument accumulation/final-argument precedence. No Tauri, process,
filesystem, thread or lock type enters the application contracts.

- **Startup:** the native entrypoint resolves the selected workspace and checks
  existing worker authority before admission. Application holds opaque admission
  through runtime/guard/channel/shell-context preparation, launch and installation;
  it then transfers the lease and channels into the registered session. Preparation
  and launch errors return unchanged and drop the lease. Native launch retains
  task-start/successor authority checks around the actual spawn, process-group
  recording, and kill/wait on failed ownership recording. No new retry or authority
  cache is introduced. Shell context keys and late source-context reload stay native.
  Each spawned GUI Pi process receives the compiled questionnaire clarification
  asset alongside the skill-context append, not as a user prompt or terminal policy.
- **Installation:** application captures native pipes, registers, then starts
  workers. Registration failure kills/waits only the newly owned child. The same
  stderr and stdout threads, 500 ms initial-prompt sender and session-map lock
  scopes remain. Lease/channel attachment still occurs after worker startup; this
  structural change does not claim to fix that existing race or change ordering.
- **Command acceptance:** native `pi_live/commands.rs` classifies wire intent and
  encodes the existing aliases. Application cancels successor evidence best-effort
  before abort/identity change; identity changes invalidate start then creation
  channels with unchanged error propagation before write. Writes return transport
  success, never run completion. Pi and the frontend retain active-prompt rejection
  and current-failure reconciliation. Dedicated answer/abort writers and close
  signalling remain native mechanisms with their distinct legacy error strings.
- **Stream:** native `pi_live/wire.rs` decodes LF/CRLF JSONL, blank/skipped records,
  diagnostics and correlation. Application receives events/skip/EOF/read errors,
  publishes facts in order and owns running/error/idle statuses. Only
  `AgentSettled` publishes done then idle and settles channels normally;
  `AgentEnd`, assistant failure, retry, compaction and command responses do not.
  Explicit transport errors publish error then error status and cancel channels.
  Failed start-channel settlement does not suppress successor settlement; each
  retains its original diagnostic. EOF observes registration/exit, publishes any
  unexpected-exit failure then disconnected, removes the handle and kills/waits.
  Read errors retain their distinct error/remove/stop sequence without inventing
  a disconnected event. Removed sessions suppress unexpected-EOF errors.
- **Projection:** native `pi_live/events.rs` owns Tauri names, payload omission,
  response mapping, sanitized diagnostics and real file preimage/diff effects.
  The stream adapter owns per-worker accumulators/pending edits; domain handles
  byte thresholds and authoritative final arguments. Event delivery remains
  best-effort; failed delivery cannot acquire task authority or change cleanup.
  The adapter has no navigation, launch or channel-settlement capability.
- **Optional subscription provider:** the native `claude_code_subscription`
  adapter owns only atomic app-wide enable storage and one startup passive CLI-presence
  observation with explicit unavailable-only Recheck. Future live processes append the
  exact pinned bundled extension only while enabled, preserving `--no-extensions`,
  the guard/catalog/skills and all task admission. A bounded native-only catalog helper
  uses Pi's exact loader/ModelRuntime and allows network refresh only for that provider,
  preserving unrelated offline metadata/auth and explicit PI_OFFLINE. Failed provider
  discovery retains unrelated choices with an honest diagnostic. Auth metadata uses
  the same resource without model-network refresh and exposes CLI-owned login/logout,
  never a new credential flow. [Integration](claude-code-subscription.md) owns behavior,
  privacy/billing limits and proof boundaries; no upstream transport fork or Pi upgrade.
- **Catalog producer:** the separately materialized `pivanSessionCatalog.ts` is
  explicitly loaded alongside the boundary runtime and skills while `--no-extensions`
  continues disabling user discovery. It observes Pi `session_start` and
  `session_info_changed`, reads current Pi identity/name facts and atomically replaces
  one complete per-path record using a unique same-directory temporary. Ephemeral
  sessions without a file publish nothing. A new unnamed session captures its first
  usable user fallback once from in-memory facts; later conversation appends do not
  rewrite names. Name clear cannot revive an old explicit name. Write failure is
  nonfatal and bounded stderr/UI diagnostics retain the last complete record; a later
  successful rename updates it. There are no timers, retry queue, on-resume comparison
  or freshness guarantees. This producer neither renames Pi nor restores task authority.
- **Connection recovery:** the domain owns classification and admission/backoff; the
  native registry owns the open-session [wake/path/host lookup effects](integration-event-sources.md#wake-and-connectivity-recovery).
  Correlated reads preserve frontend attachment priority; the existing same-session
  prompt boundary retains process/lease, history/model and fresh task authority checks.
- **Resources:** idle still retains admission. Explicit close removes the handle,
  invalidates channels/signals the child and removes numeric cockpit registration;
  Drop removes shell context, managed-Python shim and session-owned image copies.
  Ordinary prompt batches survive composer cleanup, later turns and uncertain writes;
  identity-change invalidation drops ordinary and guided sources before transport.
  Exact guided initial staged references reuse their existing manifest without another
  staging pass. No cleanup follows retained task destinations. Historical process-group
  receipts remain for retention safety. `session_id_ops.rs` stays outer-only:
  atomic allocation/map locking has no independent policy to extract.
  `tool_boundary_guard.rs` owns each live session’s independent atomic config file
  . Preparation initializes enabled before spawn; installation attaches its
  lifetime to the exact handle before worker startup/initial prompt. Targeted
  read/set commands resolve only that live string RPC ID; failed publication
  retains the confirmed value. Drop disposes only that session’s temporary directory.
  No app-global preference/hydration, persistence or restart authority remains.
  Optional baseline/shadow/strict mode publication uses that same exact native target. The startup writer publishes an exact-byte effect manifest;
  `tool_boundary_context.rs` owns its native mechanism. The combined materialized
  extension passes an explicit guard closure to the existing Bash delegate after
  spawn-hook effects and before local exec. [Guard contract](tool-boundary-guard.md)
  owns supported syntax, unresolved dynamic bindings, packaging and check/use limits;
  no executor replacement or OS confinement is implied.

Compatibility caveats are deliberately not fixes: missing pipe capture returns
before explicit kill/wait; failed startup does not roll back the numeric cockpit
registration; native projection does not deduplicate duplicate `agent_settled`
records (Pi/frontend own normal one-run reconciliation). Production requests all
three pipes. Tests distinguish these facts from registration-failure cleanup,
normal one-settlement streams and no leaked admission on failed preparation.
No new data schema, resource deletion, provider call or UI intent is authorized.

<a id="provider-authentication-t0986"></a>

## Provider authentication

Static wiring: the six unchanged registered `pi_auth_ops` commands call application
`pi_auth::{list, login, logout, start_login, respond_prompt, cancel}`. Domain owns
shared serde results and lexical requested-operation IDs. Native `NativeAuth`
implements batch transport and live launch; `PiAuthOperationRegistry` implements
the focused registry. `NativeAuthStream` feeds decoded records to application `run`;
`TauriAuthEvents` delivers the same transient `pi-auth-event` envelope.

- **Authority:** `Login` borrows provider/method/secret only through transport and
  deliberately has no Debug/Serialize. There is no credential repository, filesystem,
  environment, generic process or chat/task-authority capability in the core. Pi's
  adapter-owned `pi_auth_ops/helper.js` retains non-refreshing runtime construction,
  provider/method selection, prompt matching, 90-second timeout and credential writes.
  Logout removes Pi-owned saved credentials; refresh failure is tolerated. Ambient
  environment/models configuration and unrelated provider entries remain untouched.
- **Outcomes:** adapter decoding preserves malformed/unknown line skipping and the
  last batch result. List still reads providers irrespective of helper `ok`, failing
  on malformed providers. Login/logout return `ok=false` with retained events and
  empty provider fields on provider failure; successful malformed provider lists
  default empty. Transport errors remain errors, not successful authentication.
- **Correlation:** requested operation IDs retain ASCII filtering/80-character cap;
  only empty IDs consult the native clock/counter. Registry lookup/clone and removal
  retain existing lock scopes. Wrong/stale prompt IDs are transported unchanged and
  ignored by the helper, not validated against a new Rust prompt cache. Reusing an
  operation ID still replaces the registry entry; no new uniqueness rule is added.
- **Lifetime:** native launch captures pipes, writes initial input, registers and
  spawns stderr/stdout workers in the same order. Application streams events/results,
  then waits and removes the operation; no result emits the existing failure detail.
  EOF and read error retain the same cleanup. Cancellation removes before best-effort
  cancel write/kill and always emits cancelled, including absent IDs. The worker can
  subsequently emit a failure; this refactor adds no deduplication or terminal filter.
  Existing startup partial-failure cleanup and same-ID replacement races are not fixed.
- **Security/output:** actionable URLs remain raw for transient UI handoff; completion
  summaries contain neither URLs nor secrets. Helper sanitization and prompt kinds
  remain unchanged. Existing bounded live stderr/first-line batch stderr fallback is
  preserved, not newly claimed as universally secret-safe. No new diagnostic logging,
  event retention or credential persistence is introduced; provider policy remains Pi's.
  Event-delivery failure does not suppress cleanup.

<a id="task-publication-start-and-continuation-authority-t0987"></a>

## Task publication, start and continuation authority

Static wiring remains `lib.rs` / `task_start_ops.rs` → native channels and ledger
transactions → application `task_authority::{publication, ready, start, successor}`.
Domain `task_authority` owns the strict serde wire evidence values; native channels
own their private binding and outcome records.

- **Publication:** application validates schema, registered origin/workspace,
  sequence/time bounds, historical association, canonical path and Git publication
  in the original lazy order. `PublicationRead` exposes only observations. Native
  receipt reads, kernel origin ownership, retention, acknowledgment and projection
  cache stay native. Historical projection never rewrites the immutable receipt or
  its original Git object path. Two separate clock observations remain intentional.
- **Readiness:** only the live consent-gated creation channel calls `ready::verify`.
  It revalidates immutable publication, helper directory-binding digest and chain
  snapshot before approval. Readiness checks target/file safety, not packet quality
  or generated progress: optional plan/trace/spec/INDEX are not consumed or hashed. Safe
  checklist/optional supported Kanban, active creator/lifecycle/lock exclusions
  remain mechanical inputs; lint stays separately invoked. Native launch consumers
  share this verifier, not an editorial certificate.
  `PlannerEvidence` exposes that fixed sequence, not generic file writes. Native
  [launch consent](integration-event-sources.md#opt-in-verified-implementation-handoff)
  lives in an app-owned store outside the creator's channel. The channel mutex spans
  verification and outcome persistence. Existing finish semantics remain distinct
  from session-start confirmation; no stronger atomicity is claimed for planner v1.
- **Operator start:** native message registration, live-reference capacity,
  invalidation, request reads and duplicate-attempt ownership stay in `Channel`.
  Application validates native message membership and fresh directory identity,
  applies the explicit start/approve/revoke intent and sequences launch/finish.
  `StartAttempt` is neither Clone nor serializable. The channel mutex spans request
  revalidation, dispatcher identity, helper readiness, in-memory commitment, fsynced
  outcome and spawn. Persistence failure retains in-memory launching state; spawn
  failure retains uncertain memory and the already-written launching evidence,
  exactly as before. Only confirmed target session linkage can finish as started.
- **Successors:** read-only `ChainRead` traversal has no approval, claim or launch
  capability. Application owns pending/claim/verify/begin/finish and final launch
  transitions over borrowed ledger evidence. `SuccessorEvidence` is implemented
  inside the unchanged native flock transaction: declaration/revision, released
  predecessor, exact completion records, fresh target ownership/readiness and final
  dispatcher identity are rechecked before durable commitment and spawn. Its nested
  launch result intentionally permits the transaction to persist uncertain state
  after spawn failure. A failed precondition still aborts the transaction unchanged.
  Native chain approval/registration binds canonical directories and finalizer-tail
  records under the same ledger lock; editable declarations alone grant nothing.
  Legacy v1 edges retain their original declaration-independent checks, never consent
  backfill. Read-only chain discovery is distinct from pending reconciliation, which
  has always retained rejection/registration transitions in the outcome ledger.
- **Outer mechanisms:** `kanban_start.rs` owns exclusive create/fsync/token release;
  `task_resource_fence.rs` owns inode-bound descriptors, flock admission, generation
  and process-group receipts. Neither warrants a duplicate inner lease. Live-session
  access/Tauri dispatch remains outer; no navigation capability enters the core.
  `tool_boundary_guard.rs` remains the app-owned preference-file adapter described
  under [Live Pi lifecycle](#live-pi-lifecycle), not task-start permission policy.

<a id="ci-monitoring-local-history-and-retention-t0988"></a>

## CI monitoring, local history and retention

Static wiring remains the registered `lib.rs` commands → native `ci_monitor_ops`,
`remote_ci_ops`, `local_ci_history` and `task_retention_ops` adapters → separate
application capabilities → domain values/classification. Shared serde values are
moved, not copied; command names, field omission/nulls and JSONL schema-v1 stay exact.

- **Local Check:** `LocalCheck` supplies timestamp, directory observation and the
  explicitly mutating `CheckAndRepair` operation; `Monitor` adds PR reads. Queries
  retain PR-before-Check order and timestamp timing. Missing workspace is unavailable;
  failed helper validation is failed. No PR checks is unknown, never passed. Native
  GitHub executable selection/argv/error formatting and existing unbounded direct
  `gh` wait remain unchanged; this structural task does not invent a timeout.
- **Remote:** `RemoteEffects` exposes only `observe`; `observe_only` validates
  versioned protected-branch facts and has no executor port, so no snapshot can start
  workers, repairs or merges or change lifecycle. Deprecated task-count envelope slots
  stay zero. Python's branch-health store/provider/latest reducer owns monitoring
  behavior: see [monitoring ownership](monitoring-workflows.md). Checked merge,
  `task-ci-wait`, saved setup and explicit hosted coverage keep their own fresh proof gates.
- **Publication:** local `SnapshotDelivery` and remote `ObservationDelivery` each check
  cancellation once before emitting (history failures stay diagnostic-only; suppressed
  remote contention is logged). This is not an atomic publish/stop guarantee:
  cancellation after the check can still race delivery. Neither port can authorize a
  merge or start.
- **History:** application `record` holds the caller's native recovery lock across event
  creation and `HistoryAppend`. Sequence is consumed before append; failed storage
  neither arms nor clears the per-workspace, per-session latch; one successful recovery
  clears it and restart never infers recovery from disk. Identity, app session PID/time,
  locking, append/flush and 30-day pruning are native. Malformed records are classified,
  never rewritten or deleted.
- **Retention:** the `Maintenance` use case receives clock, cancellation, stop, wait and
  sweep collaborators: first sweep immediately at open/resume, then one hour after each
  completion, never accelerated by CI, lifecycle events, deadlines or failures. Clock
  rollback waits a full interval, missed opportunities never stack, waits are capped at
  60 seconds, and pure `SystemTime`/`Duration` values are allowed while clock reads stay
  forbidden in the core. `task_cleanup_preferences` owns validated atomic configuration
  get/save. `RetentionSweep` keeps parent-stream cancellation and the 1,800-second
  native deadline; the Python helper keeps all eligibility, deletion and origin-ref
  authority, and no deletion policy moves inward. The retention policy itself (periods,
  `Closed at` eligibility, safety checks, origin refs, budgets, journals, diagnostics) is
  owned by [task scratch retention](task-scratch.md#automatic-terminal-task-retention) and
  [scheduled compatibility](task-scratch.md#device-independent-scheduled-ownership-t1475).

<a id="native-diagnostics-and-platform-services-t0989"></a>

## Native diagnostics and platform services

Static wiring remains `lib.rs` → `transport::get_memory_snapshot` → `memory_ops`.
Domain `native_diagnostics` owns plain process/usage facts, Pi/defunct classification
and stable-cohort validation. No native handles, Tauri, clock reads, process/cache
state or FFI enters the core. About has no exclusive stale-child cleanup command,
application effect port/result or memory-reclaim restart adapter/handoff; there is
no alternate diagnostic cleanup/restart entrypoint. Ordinary Pi session shutdown
and workspace coordination remain independently owned. Production startup uses
[process-lifetime singleton admission](git-workflows.md#production-singleton-admission-t1471),
not the retired workspace-overlap coordination.

- **Sampling:** domain `stable_values` requires unchanged cohort/service and start
  identities, rejects failed/missing/duplicate measurements and retains the first
  values. Native `memory_footprint` owns launchctl wire decoding, bounded pipe drain,
  kill/wait, public macOS rusage ABI and unsupported-platform errors. `memory_ops`
  owns collection serialization, real clocks, 30/5-second cache TTLs and timestamped
  wire snapshot assembly. Primary versus optional helper failure remains unchanged.
  The independent Pi/tools observation uses domain `pi_tree` and `PiTreeComparison`
  for ancestry and identity checks. The native adapter owns table reads, rusage
  calls and wire assembly; the secondary result never enters primary caches/history
  or invalidates primary success.
  See [scope, budgets and UI semantics](preferences-diagnostics.md#separate-pitools-footprint-t1525).
- **Chart retention:** `memory_history.rs` is the bounded native-process-memory
  helper for existing completed verified primary samples and authoritative
  main-document reload facts. It retains numeric totals and same-sample Backend and
  Frontend components, times and safe identities, not process payloads. Component
  sums must match the safe total; there is no collector, disk IO or user-content ownership.
  Existing serialized snapshot responses carry a revision-bound chart cut; full
  native restart clears it. See [caps and projection rules](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347).
- **Platform availability:** independent thin macOS system-wake and NWPathMonitor
  callbacks forward only closed hints to the live Pi owner. Lifecycle journaling
  remains observation-only and neither gates nor executes continuation.
- **Authority limit:** sampling is read-only. Cached footprint and domain process
  facts grant no termination, restart or session-close authority. The separate
  [frontend recovery checkpoint owner](frontend-reset-recovery.md) preserves genuine
  document-loss recovery; it has no memory-threshold admission or attempt latch.

Explicit outer-only owners (not incomplete inner migrations):

| Module                       | Why it stays outer / lifetime and authority                                                                                                                                                                                                                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev_process_ops.rs`         | Environment/root/runtime admission and v1 cleanup transport/result presentation. Safe stale-group eligibility and execution belong to the external harness, not a duplicate Rust policy. Disabled/missing-root/runtime skips, partial errors and RSS report fields remain unchanged.                              |
| `screenshot_ops.rs`          | Development-only main-WebView snapshot and shared PNG signature check/atomic publication, with no independent business use case. For DOM data URLs, parent creation precedes validation and signature-only bytes remain accepted. Existing output is preserved on refusal; neither method changes path authority. |
| `state_log.rs`               | Diagnostic filesystem adapter: real date, environment routing, 10 MiB rotation, ten-file pruning, append/flush lock and release/force exposure. Rotation-before-write-lock ordering and partial failures remain unchanged; no new persistence abstraction.                                                        |
| `webview_origin.rs`          | Tauri asset resolver and HTTP/CSP/header encoding. Framework resolver owns asset path handling; fixed origin, missing 404 and invalid-header omission stay unchanged. No new filesystem asset reader or permission policy.                                                                                        |
| `dev_bridge.rs`              | Loopback HTTP, bounded request/result correlation, Tauri events and debug/full/capture-only exposure are transport mechanics. No additional command or production exposure.                                                                                                                                       |
| `dock_icon.m`, `../build.rs` | Objective-C/AppKit icon lifetime, native compilation and build resource wiring; no domain policy. `lib.rs` owns registration/composition.                                                                                                                                                                         |

`dev_bridge` is an outer transport capability called only by composition. The
production capture-only bridge delegates the two admitted commands (DOM capture
and read-only memory export) through the same bounded frontend request/result
correlation as in development. It does not expose generic native invocation.

<a id="final-composition-and-local-reasoning-t0990"></a>

## Final composition and local reasoning

`lib.rs` owns modules, managed-state registration, plugins, the invoke registry,
window/menu/dock setup and selected-workspace runtime wiring. `main.rs` calls
`run` only after production singleton admission (development omits that guard).
Process-lifetime admission is minimal; workspace-overlap-only coordination is retired.
Normal release and dev-isolation process smoke remain required. `transport.rs` owns the unchanged
Tauri command signatures, off-thread delegation, wire responses and static
cross-capability wiring. Its About payload is deliberately outer: it contains
build/environment/runtime diagnostics rather than an inner business model.
`test_support.rs` is reachable only through explicit `cfg(test)` registration;
no inner API exports process/environment fixtures.

Shared values import their actual domain owner directly, not native re-export
facades. No temporary production migration adapter remains. Native selected-root, canonical-path,
Git-diff, live-session/channel and scheduler adapters remain necessary effects.
Their capability-pair dependencies and justification are checked, not a universal
exception for `workspace_ops`. Native Pi/start-channel authority remains explicit:
spawn rechecks the live claim through the acyclic native seam described below,
not through command transport or a service locator.

Inputs/results/errors/effect ordering for each capability are documented above.
Tauri names, argument names and registration order are pinned against the merged
snapshot in `src-tauri/command-contract.json`. The snapshot command's optional picker argument preserves default behavior when omitted. Native connected
serialization/failure tests supplement this static registration regression.
Existing command/event bodies, resource/lock lifetimes and managed-state setup
are preserved; the original connected transport tests moved without changing
assertions. This is not a protocol version, UI-intent or persistence change.

The `remote_ci_repair_task` command takes optional `run_locator` and `epic_path`
arguments. Its strict registration/argument
snapshot is intentionally updated for that approved protected-run boundary;
old task-bound inputs refuse new effects. All other command entries and the
strict equality guard remain unchanged.

The final Git-sync investigation starts at `lib.rs` registration, then
`transport::sync_workspace_on_pi_start` → native `git_ops` admission → application
`git_sync::execution` and domain paths. Unsafe local-ahead refusal can be explained
and tested in the core; the two-tip observation, exact diagnostic and retained
partial effects still need the native adapter/real-Git story. Execution policy
and process mechanisms have separate owners; transport wiring is explicit rather
than hidden behind root/type re-export facades. The same reasoning applies to the other capability investigations
above: OS errors, transaction/lock ownership and external helper policy still
require adapter reading. No speed or stronger atomicity claim is made.

<a id="native-pitask-start-seam-t1020"></a>

## Native Pi/task-start seam

The native registry/start-authority graph is acyclic at the protected seam:

```text
transport::StartAuthority → task_start::StartClaim
transport → pi_rpc_ops::{PiRpcStartRequest, LaunchOriginInput, RpcGlobalState}
task_start_ops → RpcGlobalState::{start_channel, start_channels, creator_channel, creator_channels}
pi_rpc_ops → task_start::{StartClaim, Channel} → application::task_authority::start
pi_rpc_ops::delegation → task_start::Channel::{renew_delegation, link_successor}
```

Creator delegation renewal lives in `pi_live/delegation.rs`. Each handle
records the identity commands it has written. The stdout loop correlates Pi's
success response for the newest one. Renewal then provisions a delegation-only
channel outside the registry lock and installs it only while that generation and
that channel are still current. Revoked origins stay in the handle, bounded to 16,
for exact-request observation.

`StartAuthority` is the outer command envelope; `StartClaim` belongs to the
existing native authority owner. Native startup resolves `LaunchOriginInput` once
to `LaunchOrigin`, rejecting incompatible origins before acquiring ownership or
admitting the worker. Resolution selects a launch path, not permission. The single
native registry clones channel observations and releases its mutex before callers
acquire channel locks or perform blocking work. No new registry, forwarding module, trait
container or inner framework dependency is introduced.

The native launch still holds admission, revalidates the supplied claim inside the
channel mutex, persists commitment, and spawns within that same scope. Claim input
still takes precedence over successor input; failure never falls through to another
launch path. Process-group recording and owned-child kill/wait remain in the spawn
closure. A cloned channel is not cached consent: invalidation, immutable request,
fresh target identity, dispatcher identity and readiness checks remain authoritative.

To answer “which lock protects startup commitment?”, follow the registry method and
`Channel::launch`, without opening a Tauri command module. Pending enumeration uses
the same explicit observation boundary. This reduces unrelated owners in local
reasoning, not the actual authority checks or any preexisting lifecycle race.

`pi_live/start_tests.rs` characterizes real pending/claim commands, wire parity,
registry/channel lock scope, claim precedence, refusal with protected bytes, poisoned
locks, and owned-child cleanup after process-record failure. Existing raw-driver,
transport and successor stories remain. Exact ops edges plus focused negative
fixtures reject returning command-transport dependencies and a reverse dependency
from native task-start authority into the registry. [Capability reference enforcement](#capability-reference-enforcement)
resolves non-ops names and import/re-export routes as well.

<a id="capability-reference-enforcement-t1022"></a>

## Capability reference enforcement

Read this ownership/pair core for graph changes. Parser/resolution work also reads
[supported syntax and limits](#supported-source-syntax-and-deliberate-limits);
inventory/edge edits read [maintenance and regression evidence](#maintaining-edges-and-regression-evidence).
A new source construct needs both; a declared edge is not an exception to syntax,
purity, Cargo or the independent ops-token ratchet.

`CapabilityGraph` in `scripts/check-rust-backend-guardrails.py` starts at the native
library/binary and both core crate roots. Actual external/inline `mod` declarations,
including literal `#[path = "..."]`, determine module identity. The checked inventory
is the **single capability/layer authority**; filenames and `*_ops` suffixes do not
infer ownership. Ownership is declared per top-level module unit; nested files and
inline modules inherit their unit's owner. Test-like names never confer an
exemption; a production module in a `test`-layer unit is rejected.

Each resolved reference is attributed to a pair of owner ids (`layer:capability`):
the source file's owner and the target file's owner. A file's owner id uses its
crate's layer, so a capability's application and domain modules are distinct owners.
References between modules of the same owner are never recorded. For every other
pair the rule is:

- **Inward pairs need no entry:** any `outer` module referencing a `domain` or
  `application` module, and `application:X → domain:X` for the same capability
  name (compared exactly; `-` and `_` are not normalised). This is the dependency
  direction the architecture wants, and the core is independently proven
  effect-free by the purity and Cargo checks below.
- **Native support is an implicit leaf:** any `outer` capability may reference
  `outer:native-support` (`app_paths.rs`, `atomic_file.rs`, `writer_lock.rs`) without an entry.
  Native support may not reference another outer capability, even if declared.
- **Core → outer is always rejected:** a `domain` or `application` module
  referencing an `outer` module fails even if the pair is declared.
- **Every other pair needs a reviewed entry:** other `outer → outer` pairs and core
  references across capabilities are listed in `capabilityEdges[source][target]`
  with one nonblank reason for the whole pair. Composition imports, calls and
  registration arguments are ordinary pairs, not a blanket composition exception.

Once a pair is declared, further references between the two owners need no new
entry. A declared pair that no reference uses any more is stale and fails; so does
a declared pair that is implicit, core → outer or native-support → another outer
owner, one naming an unknown owner id, and a blank reason. Moving a unit to another capability therefore makes its old
pairs stale and its new pairs undeclared. Duplicate JSON keys also fail.

Native adapters consume application contracts/domain values, composition wires
named owners, and shared native effects keep their documented reasons.
Cross-capability core reuse is limited to the CI/history, source-browser/workspace,
task-authority/task and workspace/task pairs in the inventory. Existing outer cycles
are **not** globally banned or newly expanded.

Because a pair admits every module of the two capabilities, protected seams are
kept by structure: modules that must stay unreachable are their own capability.

- `task_start_ops` is `task-start-commands`. `pi_rpc_ops → task_start` (Pi
  startup into native start authority) is permitted, but `pi_rpc_ops → task_start_ops`
  is not, and native start authority (`task-authority`) never
  references `pi-live` or `task-start-commands`.
- `task_resource_fence` is `resource-admission`: `git`, `readiness` and
  `workspace` hold the admission fence (as does `pi-live`) without gaining access
  to task-start, task-created or successor modules, and the fence references no
  outer capability except the shared native-support leaf.
- `dev_bridge` is `dev-bridge`: only `composition` references it, and its only
  outward pair carries the two inspection status/revoke routes into `native-platform`
  (see [Native diagnostics](#native-diagnostics-and-platform-services-t0989)).

Only `composition` may reference `task-start-commands` or `dev-bridge`. A
facade re-export retains the ultimate target provenance, so it cannot hide a
reference to these modules. Real-inventory tests reject each of these seams.

## Supported source syntax and deliberate limits

- The tokenizer handles nested block/line comments, escaped and raw strings,
  character/byte literals, lifetimes and raw identifiers. Literal contents cannot
  fabricate references. Source fixtures are parsed, never executed.
- Imports support nested groups, `self`, `as`, module/crate aliases and explicit
  symbol re-exports. Qualified references support `crate::`, `self::`, repeated
  `super::`, canonical workspace crate names and imported aliases. Re-export chains
  retain intermediary and final owner edges; cycles fail with a diagnostic. Module
  identity, not symbol basename, disambiguates files. Diagnostics name the source
  file, reference, target file and both owner ids.
- All platform/feature production cfg branches are unioned. An item is excluded only
  when its cfg is provably false with `test=false`, treating other predicates as
  unknown; `all(test, unix)` is excluded but `any(test, unix)` is not. This covers
  inline/external test modules and test-only functions. Inventory and the independent
  core purity checks still cover test sources. Build glue remains inventoried and
  separately checked, outside the runtime reference graph. Unreachable files do not
  acquire production semantics merely by appearing in the inventory.
- Block-local imports are conservatively unioned in their enclosing module;
  conflicting alias meanings fail rather than attempting Rust lexical/type inference.
  Duplicate/conditional module identities, conditional path attributes, ambiguous or
  missing module files, unresolved local items, source escape/symlinks, macro
  definitions, `extern crate` aliases and renamed core Cargo dependencies fail.
- Local **module** globs are rejected. Resolved item/enum-variant imports and the
  existing `rayon::prelude::*` endpoint are supported; unknown external globs fail.
  Ordinary macro arguments and visible derive/attribute paths are scanned, but
  macro/procedural expansion is not analyzed. The exact existing scaffold-data
  `include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"))` in
  `workspace_ops.rs` is the sole reviewed generated-source exception. Other
  `include!` forms fail; `include_str!`/`include_bytes!` are opaque data, not Rust.
- This is a source-reference architecture ratchet, **not** a Rust compiler, call
  graph, security sandbox or transitive effect proof. Type inference, method dispatch,
  arbitrary function/type forwarding and external crate semantics are not modeled.
  New syntax outside this contract requires explicit coverage/review, not an
  automatic allowlist refresh. Cargo/compiler/core rules remain independent gates.

## Maintaining edges and regression evidence

Adding a file inside an existing unit, an inward reference, or another reference
between two owners whose pair is already declared needs no inventory edit. When
adding a top-level module, register its unit under a capability, layer and role.
When the checker reports an undeclared pair, inspect its diagnostic and the target
implementation, then add the pair with one reason that covers the dependency
between the two capabilities. Do not generate permissions simply to silence
failures. When a reference must not exist although its capabilities may otherwise
depend on each other, give the module its own capability rather than relying on
review. Ownership changes, unit moves and re-export changes require reviewing both
the source and resolved target.
The older `nativeOpsEdges` stays as an independent, stricter suffix-token ratchet
(including same-capability ops references); it is not a second ownership map.
It is not removed until separate replacement coverage justifies that migration.

The capability-reference graph covers non-ops authority/command modules that the
independent ops-token ratchet does not cover. Fixtures demonstrate rejection for direct,
grouped/renamed/qualified, nested and multi-hop re-export routes, while allowing
same-owner helpers, inward references, repeated references on a declared pair and
the native claim seam. They also protect cfg unions, comments/literals, basename
collisions, unknown owners, stale/unjustified/implicit pairs, declared core → outer
pairs, owner drift and unsupported constructs. Real-inventory tests exercise the
protected seams above. All preexisting Cargo/core/composition fixtures remain.
The unchanged local fast/final Rust and hosted Rust guardrail
entrypoints execute this suite; the exact script paths retain Rust classification.

## Enforcement and validation

`cargo test --manifest-path src-tauri/Cargo.toml -p pivan-domain -p pivan-application`
runs just the core. `cargo tree` for those packages contains application → domain
and the reviewed serialization/parsing closure, without Tauri/native effects.
Local/hosted fmt, [Clippy](rust-lint.md), build, test, udeps and nightly coverage
explicitly select all workspace members. Tauri packaging still builds the existing outer app.

`scripts/check-rust-backend-guardrails.py` recursively discovers Rust source and
retains production unsafe-pattern checks and enforces the single-location rule:
production outer Rust may contain `com.pivan.app` only in `src/app_paths.rs`;
explicit test modules remain exempt. Every name called inside a production `unsafe`
block must be listed for its file in [ADR 0005](adr/0005-unsafe-ffi-invariants.md),
which states the invariant, and stale entries fail. It also enforces the exact native ops edges
in `src-tauri/backend-ownership.json`, including grouped, aliased and qualified
references. There is no blanket `workspace_ops` exception. Explicit `cfg(test)`
module declarations, including top-level support, not filenames, provide test context.
The inventory rejects Rust files under no declared unit, units matching no file,
duplicate or non-top-level units, wrong crate layers and the capability pairs
described in [Capability reference enforcement](#capability-reference-enforcement-t1022);
composition rejects new root policy functions/value definitions and native domain
re-export facades. Cargo workspace members/defaults must match the three reviewed
packages, preventing uninspected extra members or silently omitted default tests.

Two production-source checks enforce decisions about native effects and provider secrets:

- [ADR 0002](adr/0002-executable-resolution-and-path.md): `Command::new` with a
  single string or raw string as the first argument must start with `/`. This
  includes qualified `Command` paths and `build.rs`. Resolve other programs
  before spawning; build-time Git uses the build host's `PATH`. This is a
  literal check, not variable tracing, argument analysis, or macro expansion.
- [ADR 0019](adr/0019-provider-secrets-are-borrowed.md): `Login` and `Request` in
  `pivan-application/src/pi_auth/mod.rs` must not directly derive `Debug` or
  `Serialize`; explicit impls of either trait for those names are checked across
  the application crate. The check matches spelled names (including qualified
  paths), not aliases, generated impls, or secret types in other crates.

The script also checks
resolved Cargo edges of all kinds/targets, so renaming an external dependency or
introducing it transitively does not hide it. The inner dependency
allowlist permits application → domain and the reviewed registry parsing closure;
local same-named packages cannot impersonate it. Per-core `cargo tree` selection
includes all target/dev/build edges without mistaking outer chrono clock-feature
unification for a core dependency. Core chrono declarations must disable default
and clock features. Future libraries require a reviewed allowlist extension.

The inner source ratchet rejects direct effects, effectful Path queries, FFI,
build scripts, source symlinks, standard-root aliases/group imports, external
source inclusion and unapproved macro expansion. Pure standard value modules
are allowed. This narrow lexical ratchet is not a general Rust parser or security
sandbox; Cargo dependency direction plus review remains necessary. Negative
fixtures exercise nested I/O, alias/FFI/macro/path bypasses, renamed/transitive and
target/dev/build dependencies, and nested production checks. They resolve local
dummy crates and never execute unsafe code. Run them with
`python3 -m unittest scripts.tests.test_rust_backend_guardrails`.

`--report` shows layer and test totals, with effect estimates. Like the
[harness gates](harness-architecture.md#enforcement), outer domain, use-case
and transport flags need [allowances](../src-tauri/rust-layers.json); stale
rows fail. The same manifest pins allowlisted files to exact bytes that must
agree with any `production-file-sizes.json` record.

### Test placement

Keep unit tests and movable test-only functions, types, impls, constants and
support in explicit owner-local test modules. Declare them with `#[cfg(test)]`
(or a cfg provably false when `test` is false) and use ordinary Rust resolution,
for example `mod tests;` in `owner.rs` and the body in `owner/tests.rs`. Keep the
module name when moving a test so Cargo discovery and filters stay stable. Use
literal `#[path]` only where existing module layout requires it.

See [Backend testing](backend-testing.md) for what each test level proves.

Production files may hold these external declarations, minimal cfg-gated imports
or re-exports, and hooks tied to production structure or execution: a gated
field, variant or match arm, or a gated statement or branch at an instrumentation
or substitution point. For example, single-instance tests observe the lock wait
at its actual decision point; test-only operation variants need matching arms;
the app-operation fixture lookup and managed-Git fallback select substitutes at
existing routing points. Git comparison and storage deletion retain only the
in-body invocation of test state implemented elsewhere. Do not widen production
visibility or put tests inside inline wrapper modules.

The placement check follows external modules and descendants from production and
test contexts. A route that can compile with `test=false` (including
`any(test, unix)`) cancels the exemption. Unclassified files are checked as
production even if named `*_tests.rs`. The check handles comments, literals,
multiple attributes, explicit `#[test]`, `#[tokio::test]`, `#[async_std::test]`
and `#[tauri::async_test]`; it does not infer tests from names, expand macros or
interpret arbitrary attribute aliases. Conditional cfg/path attributes affecting
placement are refused rather than guessed. The existing local and hosted backend
guardrail entrypoints report the path, line and extraction remedy.

## Capability ownership inventory

The inventory is [`src-tauri/backend-ownership.json`](../src-tauri/backend-ownership.json)
(schema version 2). Its `owners` list assigns each top-level module **unit** to one
capability, layer and role. A unit is a path relative to `src-tauri` without `.rs`
naming a direct child of `src/`, `crates/pivan-domain/src/` or
`crates/pivan-application/src/`; unit `X` owns `X.rs` and every `.rs` file under
`X/`, and `build` owns `build.rs`. Every Rust source, build and test file must
resolve to exactly one declared unit, and the backend guardrail
(`scripts/check-rust-backend-guardrails.py`) fails on drift. Add or remove units
there deliberately; files inside an existing unit need no entry.

Layer is `domain`, `application`, `outer` or `test`. Core units keep their crate
layer, including their tests. `test` is valid only for an outer unit whose files are
all test-only (for example `src/test_support`); `cfg(test)` modules inside a
production unit stay with that unit and are excluded from the production graph by
their cfg, not their label. `capabilityEdges` holds the declared capability pairs
and `nativeOpsEdges` the independent per-file ops ratchet described above.
Assignment is not permission to move native effects or external helper policy inward.

### Retained adapters and test bindings (not migration exceptions)

Native adapters that remain are necessary effects, not unfinished migration: root/path
admission, canonical target reads, the scan adapter's production/test repository-root
distinction, the outer-only Git user config reader, and command wrappers that resolve
selected roots and delegate to the core. Test-only bindings (Git sync, `task_metadata.rs`,
epic/lock, finalize-clone) exist only for connected native fixtures; there is no
production forwarding layer. Outer Rust source may not hold copies of workspace lexical
policy; the core allowlist admits pure Cell/RefCell values for deterministic in-memory
effect fixtures only. Core exports are limited to consumed capability functions/values.

Rollback reverts the latest structural PR, or reverse dependency order once later
slices depend on it. Never delete live workspace/session/ledger data as rollback.
