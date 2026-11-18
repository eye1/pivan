# Workspace browsing and watcher ownership

T0997 groups Workspace/Sources browsing, file-entry operations, task selection and
controlled trees in `src/features/workspace/`. Existing Redux slice names, action
payloads and state owners are unchanged. No new persistence, recursive source
watching, native cancellation or backend admission is introduced.

## Built-in asset browsing (T1708)

Files uses one row: Workspace, Sources, Built-ins. Home/End and wrapping arrows
select/focus all three panes. Built-ins lazily lists the running build's finite
compiled corpus through `services/builtInAssets.ts`; Skills preserves directory/helper
hierarchy and Prompts lists template filenames. Disclosure buttons support native
Enter/Space activation, Tab navigation and accessible expanded/control relationships; explicit leaf activation alone opens an immutable editor document.
Loading/error/retry and true-empty states are distinct. There is no filesystem
scan, source acquisition, provider session, watcher or mutation menu. Tree disclosure
and catalog state are local to this single panel; existing tab intent remains uiPrefs.

## Public contracts and composition

- `features/workspace/index.ts` is the public refresh/list/reveal/hydration command
  API for editor, Cockpit, Git and app callers. Refresh publishes facts; reveal and
  hydration retain their existing explicit user/startup intent. Internal thunks do
  not become a second workflow framework.
- `revealDirectoryInFileBrowser` is the explicit task-resource directory command:
  it freshly validates catalog membership, worktree branch association and shallow
  directory reads before revealing Sources or Workspace. Failed, aborted, stale
  workspace or superseded browsing intent never publishes navigation. Existing
  file-reveal consumers keep their semantics. Files → Workspace shows direct files
  and folders; Sources shows direct repository groups with nested checkouts. Neither
  pane has a redundant root row or whole-tree collapse control. Nested expansion
  remains Redux-owned; a successful reveal revision reconciles tree scroll and
  dismisses file search without opening documents or retargeting sessions.
- `domain/fileWatcherRoutes.ts` computes routes from a narrow structural snapshot:
  tab kind/path, workspace root/listings/expansions and Git-surface visibility. It
  imports no root DTO, Redux, clock or transport. `domain/sourceCapabilities.ts`
  owns catalog path matching and visible expansion policy; native admission remains
  authoritative, including rejected foreign paths, symlinks and checkout deletion.
- `application/watcherQueue.ts` owns keyed quiet-window/bounded coalescing through
  a supplied clock and diagnostic observer. Defaults remain 50 ms/250 ms;
  unbounded quiet-window entries retain `maxWaitMs: null`. Disposing cancels queued
  frontend work, not an operation already started by a callback.
- `services/fileWatcher.ts` owns typed native subscriptions and their unsubscription
  only. `app/events/fileWatcher.ts` composes route policy, queue, recently-saved
  suppression, Git/Cockpit/CI operations and diagnostics. It retains fact-only lint
  enforcement and has no navigation authority. Each start is serialized and owns
  its disposer: an old disposer cannot unsubscribe its replacement. Partially
  registered transport subscriptions are released if registration fails.
  Transient native scope derives from existing Git consumers, open Workspace
  scratch files and visibly expanded physical scratch directories (T1694); Sources never supplies interest. Serialized control lifetime
  rejects obsolete requests/cleanup, and macOS explicit vnode registration excludes
  generated/source descendants before delivery. Native typed partial admission
  excludes supported bounded alias previews from watch planning without an error;
  rejected candidates and genuine current observation failures become bounded
  workspace notifications. An unchanged failed desired scope stays remembered
  across unrelated updates and dismissal; changed scope/lifecycle can retry.
  Request tokens reject obsolete same-root failures as well as stale owners. See the [event/control contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).
- `app/hooks/useTaskRetention.ts` retains selected-workspace lifetime and exact
  native `runId` start/stop matching. It is not a frontend scheduler or Kanban
  authority. Workspace auto-refresh and search remain feature-local React adapters.
- Shared epic colour allocation now lives in `shared/epicColours.ts`, preventing
  a workspace/Kanban public dependency cycle. `services/workspace.ts` and
  `services/sourceBrowser.ts` remain typed platform IO; `store/recentlySaved.ts`
  is editor-owned suppression shared with app event composition.

The checked inventory lists only public leaves with real external consumers.
Workspace slices/selectors are public where app reducer composition needs them;
file-entry and Sources thunks remain private. Legacy root DTO/store hooks,
preferences, editor/Git commands, platform services and shared presentation helpers
remain **exact** inventory edges, not blanket feature exclusions. T0998 owns editor
capabilities, T0999 Git, T1000 onboarding, T1001 monitoring, T1002 preferences and
T1003 final app/platform/shared wiring. The `parsers/index.ts` compatibility barrel
still serves unmigrated callers; workspace internals import their model or exact
parser leaf directly, not that barrel. No old moved source module remains.

## Workspace listing freshness (T1694)

Files → Workspace has an accessible **Refresh Workspace files** action beside Search.
It rereads the root (which has no expandable row) and visible expanded directories,
without scanning summaries, clearing Search/selection, opening tabs or changing
sessions. The transient `filesRefreshing` fact owns batch busy state; concurrent
manual batches are suppressed, and read errors remain visible through the existing
Workspace error owner. The controlled tree preserves equal-listing identity and
surviving expansions; removed subtrees lose stale cached children.

Expanding physical `tmp` directories rereads cached contents. Only while the
Workspace pane is visible, `visibleDirectories.ts` derives sorted shallow interests
from the existing expansion/visibility state, excluding remembered descendants of
collapsed ancestors. Native registration is serialized; a post-registration read
closes the initial expansion/read gap. Collapse/hide/root replacement/stop retire
browsing interests independently of exact open-file and Git consumers.

Each store/root generation shares one in-flight directory read and one dirty
follow-up, not overlapping reads per event. The existing 50/250 ms keyed queue bounds
scheduling; native IO completion is not a latency guarantee. Root-generation,
visibility and observation-lifetime checks reject stale publication. Vanished paths
refresh their surviving parent; native removal/replacement facts invalidate stale
children. Explicit Refresh and scratch freshness use fresh parent-first physical
admission, refusing aliases without reading targets. Legacy explicit preview remains
separate; no adversarial atomic filesystem-race guarantee is implied.

The native plan adds only exact directory/lexical ancestor inodes, never enumerated
children. Scratch-only topology hints do not rescan recursive Workspace/Git roots or
wake summary/Git/harness work. Directory entry freshness is not descendant content
coverage; source aliases and external Sources remain unwatched. Typed interests and
partial refusal outcomes are documented in the [event contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).

Regression evidence: `workspaceFreshness.test.ts`, `workspaceRefreshControl.test.tsx`,
`fileWatcherScope.test.ts` and native shallow plan/admission/topology fixtures cover
bursts, slow reads/final follow-up, stale lifetimes, manual busy/error handling,
no-follow refusal and independent owners. Actual macOS smoke separately proves vnode
behavior and inspected changed/adjacent rendering; mocks are not OS-event evidence.

## Files storage estimates (T1512)

One shared footer sits outside both Files panes, below their independently scrolling
content. Tree virtualization uses the actual available height, including short
windows; the compact footer can itself scroll when space is exceptionally small.
Tab/search/selection gestures retain their existing owners and do not request scans.

`storage_usage.rs` owns one selected-workspace native worker, independent of pane
visibility, heartbeat logging, validation and retention. It observes initially,
then 300 monotonic seconds after completion, without overlapping replacement scans
or catch-up queues. Closing/switching invalidates the generation and cancellation
checkpoints stop subsequent traversal. `get_storage_usage` copies memory only.
`useStorageUsage` reads that snapshot at the app lifetime (five seconds after each
completed read), rejects disposed/foreign/older-generation IO, and writes only
`workspace.storageUsage`. This is the single frontend fact projection, not another
scan scheduler or navigation owner. Versioned root facts use native lifecycle-aware
monotonic deadlines; legacy facts retain the ten-minute staleness rule.
Transport failure retains prior facts
with explicit stale treatment. Each row now separates value observation time and
quality from its latest actual attempt and bounded reasons. Skipped rows remain
unknown (Not measured), not zero; a successfully measured empty/missing optional
root is `0 B`. A completed best-effort refresh replaces the reading, including
when allocation decreases. An incomplete refresh retains an earlier complete reading
with its original observation time; otherwise it publishes the newest available
partial interval sample, not the maximum of samples. Missing/unsafe new values can
retain an earlier reading, never manufacture a fresh zero. Partial values are not
lower bounds on current allocation. Retained or
overdue row values are explicitly stale even if another root is recent.

T1566 partitions shallow discovery containers/remainders and independently admitted
checkout, task, artifact and scratch roots. Containers own their own blocks/loose
entries; delegated samples own descendants. Main/worktree admission is unchanged:
non-checkout leftovers are not newly included. One serialized owner advances at
most eight root cursors in fair 1,024-step slices, with resumable catalog and large
directory frontiers. Completed roots are reused without traversal or timestamp
renewal; no pane gesture, passive getter or UI timer schedules work.

Scratch task samples also compare their saved root mutable stamp at each bounded
catalog readmission (T1645). Removing an immediate disposable child dirties its
surviving task root rather than reusing the old recursive allocation until the
lifecycle TTL. Cleanup advances that pinned root's mtime before effects under the
existing exclusive task-inode transaction, including deep partial failures and
lost replies; it does not subtract bytes or turn failed cleanup into success.
Native sampling takes short nonblocking shared observations of that transaction
at start/commit, never across traversal. A busy transaction retains old facts;
a changed-stamp interval can finish but stays dirty until replacement. The saved
sample stamp, not an overwritten catalog descriptor, is compared after cache
reload/previous-slot recovery. Mutable stamps remain hints, not containment identity.
No new cache schema, journal, watcher, UI refresh request or cleanup authority is
introduced. Unaffected stable roots retain reuse. On a warmed healthy small fixture
without backlog, correction fits within two normal completion-delayed opportunities
and the five-second passive projection (11 minutes); cold/restart, contention,
unsafe/unreadable coverage and backlog retain bounded continuation, not that deadline.
Arbitrary deep external edits retain the existing periodic best-effort policy.

Surviving-parent invalidation also covers (T1650) Main repos, Worktrees, Task files
and Artifacts at their existing recursive sample boundaries. Artifacts normally
has one recursive sample per epic directory, not per task. Root stamps and an
order-independent SHA-256 fingerprint of immediate no-follow entry metadata are
bound to the committed sample. The recursive walk collects the fingerprint at
its root level; maintenance compares it using one resumable shallow stream with
fixed-size state, at most 4,096 steps and one quarter of remaining cycle work.
Wide passes continue fairly without treating a truncated pass as unchanged.
Stable peers keep recursive samples and original observation times. No file-name
inventory, recursive watcher or passive-read scan request is added.

Existing admitted native Sources/Workspace deletion owners notify their affected
measured root before effects, including deeper partial failures and lost replies.
The owner pins a writable same-owner root without following aliases, takes a
nonblocking exclusive directory-inode lease, advances/fsyncs its mutable stamp,
and holds the lease through its original effect/result. Native sampling takes
only short nonblocking shared observations at start/commit, never across a walk.
Contention, identity or protection failures refuse before deletion; permissions
and flags are never relaxed. Original filesystem errors/partial effects remain
failed independently of subsequent measurement convergence. Physical worktree
removal uses the same metadata protocol inside its existing proof boundary;
registration-only and origin-ref operations do not. Storage traversal itself
never writes measured contents. These hints grant no cleanup authority.

Workspace sampling and descendant deletion also briefly acquire shared ancestors
(`epics`/epic or `artifacts`) outer-to-inner. Deleting an ancestor container takes
exclusive access to that container and marks only at-risk descendant recursive
roots before effects. Fixed-depth no-follow discovery stops after at most two
edges, 4,096 entry/EOF observations, 2 MiB cumulative root paths, 4,096-byte paths
or 10 cooperative seconds. Discovery/refusal does not fall through to deletion;
earlier metadata hints can survive without any content effect. At most three
lock descriptors are retained, not one per task. The container lease spans the
original effect, excluding compatible sample start/commit and descendant owner
admission. These new pre-effect notification refusals are intentional; original
filesystem outcomes remain unchanged after notification admission. Compatible
app/helper adoption is required, not mixed-version coordination.

An old finite interval may complete during churn but stays dirty after a known
in-flight change; a root refresh runs at most once per opportunity. Sample-bound
fingerprints/root stamps survive restart and previous-slot recovery. A previously
sampled checkout that survives without an admissible physical `.git` retains
historical unsafe coverage, not a fresh zero or broadened residual admission.
Whole-root disappearance still removes its sample at completed catalog coverage.
A missing task-metadata owner during cached scratch admission retains coverage;
it is not proof that the surviving physical scratch root disappeared.
The same warmed-fixture two-opportunity target applies; backlog/pressure/unsafe
coverage have bounded continuation, not a deadline. Arbitrary deeper external
edits that change neither root nor immediate-child metadata retain periodic
lifecycle refresh. None of these signals is an atomic subtree equality proof.

Canonical task metadata and physically bound existing worktree receipts provide
bounded hints only. Active roots age after 15min, unknown owners after 6h and closed
roots after 24h. Closure offers one persisted 30min final-refresh window; reopening
makes the root dirty. Missing/malformed hints are unknown, not evidence of a new
closure episode. Periodic traversal catches changes missed by hints/directory
mtime. Hints do not change membership, registration, permissions or retention.

An owned `storage-usage-cache` under native app support stores bounded derived
measurements, not a traversable history. Schema, accounting/admission policy,
physical scratch definition, selected workspace and configured physical roots bind
the namespace. Hydration is historical until current admission; incompatible or
corrupt data is ignored. SHA-256-protected generations alternate between two atomic
slots, retaining a valid prior slot on write/sync/rename failure. A nonblocking writer
lease prevents conforming writers from racing. T1595 introduced the local
fixed little-endian binary codec, not full-map JSON or compression. T1650's v3
namespace adds the fixed-size sample fingerprint within the existing payload cap;
v1/v2 data cold-rebuilds without migration. The newest present prior-format
namespace survives failed replacement; older superseded derived scopes retain
normal bounded eviction. It preserves
individual Node observations, directories, sample times/sequences and lifecycle facts;
keys are derived from exact descriptors. Incompatible namespaces cold-rebuild without migration
or false freshness; the same binding's old namespace survives failed replacement.
At most four reserved slot files, one bounded replacement and lock/header overhead
are retained. Each payload is bounded to 21,856,256 bytes: 96 KiB scope/framing,
2 MiB descriptor paths, 768 bytes per root, 94 per membership and 16 per directory,
using the unchanged admitted counts below. Cumulative decode counts are checked before
exact vector allocation; invalid tags, lengths, duplicates, scope, checksum and trailing
bytes reject. Only one slot payload is resident at a time, and encode/decode check
cancellation. Non-UTF8 record paths retain the explicit serialization refusal, never
lossy substitution. Old derived scopes may be evicted; unknown files/aliases are never adopted. Memory-only
cache failure is separate from scan failure and retries with 5min–1h backoff without
rescanning solely for persistence. No measured-content writes, database, retention
executor, new watch, manual refresh or catch-up queue is introduced.

Canonical transport category order: **Main repos**, **Worktrees**, **Task files**
(`epics/`), **Artifacts** (`artifacts/`), **Disposable scratches**, **Other scratches**.
The footer sorts complete normalized display rows by observed numeric bytes descending,
including partial, retained and stale readings; unknown/invalid/unobserved readings
follow measured zero. Equal sizes and unknowns retain canonical category order.
Each accepted snapshot reprojects the order without mutating the transport tuple,
requesting a scan or changing navigation. Labels, quality, accessible reasons and
common-scale bars stay attached to their category; formatted units are not sort keys.
Configured admitted source checkouts are app-wide; the other four rows cover only
the selected workspace. Disposable includes all safe physical directories at exact
`tmp/E[0-9]{4}/T[0-9]{4}/disposable` depth/case (ASCII digits) and their descendants,
regardless of registration, marker, task metadata, closure, age or recovery hold.
Other is the complement: root/container/default, evidence, legacy, orphan and
noncanonical lookalikes. Recognition happens only after opening the directory
through the existing pinned no-follow tmp traversal; aliases never grant membership.
This observation does not establish deletion eligibility: positive registration,
holds and six-hour/seven-day cleanup safeguards remain unchanged. No adoption/receipt
write, retention, backup, Git mutation, permission escalation or source watcher is involved.
The native snapshot marks scratch semantics `scratchDefinition: physical-v1`;
missing/unknown legacy definitions display unknown scratch rows until compatible
samples arrive, without relabeling old proof-based values. Retained means an older
measurement, not a recovery hold; mixed-age values are not summed into a fresh total.

The scanner pins physical roots/ancestors and descends descriptor-relatively with
no-follow/device checks. It reuses source-browser checkout-depth policy and requires
a physical directory/file `.git` entry through the pinned checkout descriptor;
unlike ordinary browsing admission it never tests alias-target existence. Symlink
entries may contribute their own blocks, never target data. It counts directories,
hidden/ignored/build/dependency data using `st_blocks * 512`, deduplicating device+
inode across the observation. Multi-link non-directory blocks use a bounded ledger
and the earliest canonical category (Disposable before Other within tmp), independent
of work priority or filesystem entry order on stable trees. The bounded ledger uses
the earliest surviving root sample sequence, independently of root key/work priority,
transferring that stored amount to the earliest canonical surviving category even
when later blocks/link counts differ. Committed and staged global recognition keeps
known shared identities deduplicated after link demotion to one. Replacing/removing
one root transactionally replaces only its memberships; opaque root totals are not
summed. Ambiguous birth/type identity is withheld with bounded participant co-refresh. Single-link occurrences
are not retained: promotion after an earlier single-link sample, unseen links and
inode reuse can over- or under-count a mutable interval. This uncertainty is accepted
best effort, not exact mutable-tree deduplication. Shared allocation is published only
after its row and relevant higher-priority coverage complete; an unrelated later
unit's budget exhaustion need not make an already-completed owner partial.
Unresolved shared blocks are omitted with an explicit reason; no extra paths are discovered.

Each transient epoch is one bounded descriptor-relative walk, with no equal-sweep
or quiet-interval publication gate. Ordinary additions/deletions and allocation,
stamp or link-count changes do not restart it. Proven descriptor-relative NotFound
on an enumerated descendant skips that entry while retaining the parent cursor.
A vanished live descendant closes only its frames; valid ancestors/siblings continue.
Unsafe replacement/device boundaries remain explicit, distinct from genuine I/O
failures; no invalid old descriptor grants a fresh admission. A finite walk can complete during activity; arbitrary
unbounded insertion has no termination guarantee. Physical directory identity/type,
root placement and retained parent-child links are revalidated between yields and
at stream completion/admission; no seek cookie alone establishes containment.
Unsafe/replaced units release their streams and reject their values without clearing
unrelated safe progress. Overlapping roots or a global resource bound still fail closed.
Samples may include removed entries or miss arrivals and can over- or under-estimate
current allocation. Completed coverage is a best-effort interval estimate, not verified
equality, an atomic snapshot, a lower bound or adversarial same-user filesystem proof. Retained mixed-age readings are not summed
or presented as one contemporaneous total. This is not exclusive APFS
clone/snapshot accounting or a reclaimable-space promise. Overlapping roots are
unavailable. Missing optional roots are empty; unsafe/unreadable/overflowed roots
are not zero. The first cold/rebuilt-scope opportunity allows 10M work steps/120s;
maintenance allows 500k/10s, including up to 4,096 shallow catalog steps. Steps count
entries/root/EOF/discovery/hint work, not every filesystem syscall. These are
cooperative limits: an in-progress filesystem call can finish before cancellation.
Root cursors continue across opportunities, with a 32M-step per-root ceiling.
Global caps are 4,096 root records/2MiB descriptor paths, 160 streams, depth128 and
4,096-byte paths; committed/staged directory pools each cap at 262,144. Committed
shared identities/memberships cap at 65,536/131,072, plus one 65,536-member staging
pool. RAII indexes release staging on every drop/error/cancel. Ordinary single-link
files retain no per-file state. Component refusal can precede the conservative
192MiB storage-owner allocation envelope; it is not whole-app RSS certification.
Cache decode/encode/counts are separately bounded. Deterministic wide-number/path
fixtures at 2,539 roots / 18,287 identities / 262,144 directories use about 9.25 MB
instead of 21.6 MB JSON; the full 4,096 / 65,536 / 131,072-membership / 262,144-directory
fixture uses 19.13 MB instead of 46.32 MB. An isolated macOS checkpoint/load process
peaked at 132,775,936 RSS bytes; this is scenario evidence, not certification of all
simultaneous staging cases or whole-app RSS. Pressure, numeric/depth/admission
errors and OS descriptor refusal retain explicit incomplete/unknown/error facts,
never complete totals or unlimited queues. Physical scratch recognition adds no
proof inventory, pre-scan or deletion authority.

Six decorative bars share a finite linear scale based on the largest displayed
reading, not disk capacity. Values are right-aligned outside every bar track;
unknown dashed tracks remain distinct from measured zero. Stale row/heading,
Retained row and Partial row/heading captions are omitted without replacement text.
Quality styling and accessible diagnostic facts remain unchanged. Storage values have no calculation-age hover hints or age-only accessible
descriptions, and there is no rendered timestamp history. Category labels are plain, without expandable help
or explanatory tooltips. Accessible row diagnostics retain quality and reasons without
restoring visible Stale/Retained/Partial captions. Healthy within-policy reuse is not called stale
merely because a sample is older. Short panes keep their independent scrolling and the
footer's bounded scroll area; interaction does not request scans or refreshes.
The scope, scale and accounting definitions above still apply.

Direct fixtures cover allocation/sparse files/hard links/aliases, disjoint physical
partition, held/unregistered/stale proof independence and read-only bytes; injected clocks and blocked scans exercise the real
serial owner. Reducer/hook/footer and adjacent Files/Scheduler regressions protect
fact ownership and passive reads. Isolated macOS captures remain separate current
UI evidence; source delivery does not install the matching runtime.

## Behavior and approved correction

Sources retains independent catalog/request IDs and workspace generations. Duplicate
in-flight listing suppression, unchanged-listing identity, collapsed-ancestor
suspension, explicit refresh and stale-result rejection are unchanged. First visible
Sources visit discovers only the catalog, once per workspace; explicit refresh
recovers empty/error catalogs and refreshes visible expanded descendants without
requiring a synthetic root expansion. The catalog request/context identity is not
an expandable row. Sources is
never subscribed to background source-file churn and never enqueues workspace
native Git sync. Workspace search rejects stale UI publication, not native traversal.
Tree view reconciliation remains a controlled projection, not navigation intent.

Before extraction, unchanged source `1dd1e53` reproduced queued refresh/check work
running after watcher stop and a stale disposer unsubscribing replacement listeners.
The operator explicitly approved correcting those frontend disposal defects. Those
are the only behavior corrections; existing route decisions, debounce limits,
startup cleanup, error visibility and already-admitted native operations remain.

## Protected evidence

| Evidence                                | Real collaborators                                                                                                                                                          | Replaced boundary / limits                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `workspaceBrowserStory.test.ts`         | Production native wrappers, browsing/file-entry thunks, watcher composition/routes/queue, workspace/Sources/selection/editor reducers                                       | Only native invoke/listen and clock; file map is simulated, not disk proof                                                    |
| Story anchors                           | Expand/list → create → cancel delete, foreign checkout rejection, refresh without task/tab/session navigation, source churn isolation, stale listing after workspace switch | Pre-extraction anchors retained; post-disposal no-refresh assertion added only under explicit approval                        |
| Existing Sources/file-entry/thunk tests | Operations, state and error paths                                                                                                                                           | Service doubles; no native durable claim                                                                                      |
| Tree/search/retention regressions       | Controlled projection, stale search publication and workspace/runId lifetime                                                                                                | Existing view/environment/native doubles; not native input certification                                                      |
| `fileWatcherListener.test.ts`           | Real subscription adapter, queue, routing and app wiring                                                                                                                    | Outbound thunks/services and clock; protects backpressure and approved disposal/replacement/concurrent-start cases            |
| `workspaceWatcherContracts.test.ts`     | Direct queue/capability policies and production transport/listing adapters                                                                                                  | Clock/native transport only; exact event names, request payloads, rejection and partial registration cleanup                  |
| `frontendFeatureBoundaries.test.ts`     | Real ESLint config, resolved imports, ownership inventory and public graph                                                                                                  | Synthetic rejected/valid snippets; inward type/barrel checks, private imports, pure globals, relocated transport/event checks |

The pre-extraction specified baseline passed 94 tests/6 suites; the connected story
plus complementary tree/search/retention/file-entry/selection baseline passed 42/7.
Native smoke must separately compare disposable files before/after, prove unrelated
files intact and inspect both tree screenshots. Test doubles cannot substitute for
that evidence. Task state and the PR retain final commands, logs and actual outcomes.

## Change-impact probe

Probe: explain adding one refresh-route condition without implementing it.

Before: callers traversed `store/fileWatcherRoutes.ts` (root OpenTab DTO), the mixed
native subscription/scheduler/cross-feature listener, and thunk-mocked fixtures to
understand policy versus effects. Sources path matching was repeated in UI, thunks
and catalog reconciliation.

After: start at the narrow pure route input/result; direct route tests need only
those literals. Timing changes belong to the clock-injected queue and direct tests;
new outbound effects belong to the app composition, not domain or transport. Existing
refresh consumers use the public command API without knowing reducer/IO internals.
Sources path matching has one policy used by UI, thunks and reducer pruning. The
connected story remains real and unchanged in its original outcomes. There is one
necessary transport seam and one timing seam, not a general bus/DI layer.

Revert this source PR before a successor consumes the new APIs; afterward use a
compatible forward fix or coordinated reverse-order rollback. No data migration.
