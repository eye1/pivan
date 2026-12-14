# Workspace browsing and watcher ownership

The workspace feature groups Workspace/Sources browsing, file-entry operations, task selection and
controlled trees in `src/features/workspace/`. Workspace listings are shallow;
Sources browsing does not drive recursive watchers.

<a id="built-in-asset-browsing-t1708"></a>

## Built-in asset browsing

Files uses one row: Workspace, Sources, Built-ins. Home/End and wrapping arrows
select/focus all three panes. Built-ins lazily lists the running build's finite
compiled corpus through `services/builtInAssets.ts`; Skills preserves directory/helper
hierarchy and Prompts lists template filenames. Disclosure buttons support native
Enter/Space activation, Tab navigation and accessible expanded/control relationships; explicit leaf activation alone opens an immutable editor document.
Loading/error/retry and true-empty states are distinct. There is no filesystem
scan, source acquisition, provider session, watcher or mutation menu. Tree disclosure
and catalog state are local to this single panel; existing tab intent remains uiPrefs.

## Epic notes

New epics include an empty shared `notes.md` beside `epic.md` and `INDEX.md`. The expanded epic's **notes.md** action uses the normal Markdown editor/save/reopen/external-refresh lifecycle; no schema or headings are required. Missing legacy notes produce a normal file error, never automatic creation or migration. Backfill must be explicitly scoped and missing-only; opening or upgrading the app does not do it.

Assistants read notes only when relevant or requested and tolerate missing or empty files. Requested note edits are ordinary workspace administration; ideas do not authorize task creation or execution. Historical personal `ideas/` is unchanged. [Native sync](integration-event-sources.md#native-git-sync) treats epic-root notes as authored operational state.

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
  scratch files, open task-folder tabs and loaded Cockpit artifacts, and visibly
  expanded physical scratch directories; Sources never supplies interest. Serialized control lifetime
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
remain **exact** inventory edges, not blanket feature exclusions. Editor, Git,
Onboarding, Monitoring and Preferences own their named feature APIs; app owns
cross-feature wiring, platform owns typed transport and shared owns reused leaves.
The mixed `parsers/index.ts` barrel is removed. Consumers import the public Workspace
model or exact shared parser leaf directly; no moved-source forwarding module remains.

## Drop in files and folders

On macOS, drag an item from Finder or another app onto a folder in **Files → Workspace**.
Only `scratch.noindex`, `artifacts`, and folders inside them accept drops. A file
row targets its parent folder. The outline shows the candidate; Pivan checks the
actual folder before transferring and refuses paths that resolve outside those roots.

Items on the same volume move; items from a different volume copy and leave the
originals in place. A folder brings its contents, and symbolic links stay links.
Pivan refuses a same-volume move out of other folders in the selected workspace.
Apps that offer an attachment but no local file path cannot drop it here.

For each name conflict, **Replace** sends the existing item to the Trash, **Keep both**
picks the next free numbered name, and **Skip** (including Escape) leaves both items
alone. Successful transfers remain in place if another item fails. The tree refreshes
and selects the last item placed without opening it.

<a id="workspace-listing-freshness-t1694"></a>

## Workspace listing freshness

Files → Workspace has an accessible **Refresh Workspace files** action beside Search.
It rereads the root (which has no expandable row) and visible expanded directories,
without scanning summaries, clearing Search/selection, opening tabs or changing
sessions. The transient `filesRefreshing` fact owns batch busy state; concurrent
manual batches are suppressed, and read errors remain visible through the existing
Workspace error owner. The controlled tree preserves equal-listing identity and
surviving expansions; removed subtrees lose stale cached children.

Expanding physical `scratch.noindex` directories rereads cached contents. Only while the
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
`fileWatcherScope.flow.test.ts` and native shallow plan/admission/topology fixtures cover
bursts, slow reads/final follow-up, stale lifetimes, manual busy/error handling,
no-follow refusal and independent owners. Actual macOS smoke separately proves vnode
behavior and inspected changed/adjacent rendering; mocks are not OS-event evidence.

<a id="files-storage-estimates-t1512"></a>

## Files storage estimates

**Presentation.** One shared footer sits below both Files panes and can scroll itself on very small windows; tree virtualization uses the real available height. Rows are, in canonical order, **Main repos**, **Worktrees**, **Task files** (`epics/`), **Artifacts** (`artifacts/`), **Disposable scratches**, **Other scratches** and **System temp (Pivan)**. Main repos, Worktrees and System temp (Pivan) are app-wide; the other four rows cover the selected workspace. Rows sort by observed bytes descending (including partial, retained and stale readings); unknown readings follow measured zero, and ties keep canonical order. Seven decorative bars share a linear scale based on the largest reading, not disk capacity; unknown tracks are dashed, distinct from measured zero. No Stale/Retained/Partial captions, age hints or timestamp history are shown; accessible row diagnostics keep quality and reasons. Pane interaction never requests scans.

The **Find storage to clean up** wrench opens a model/thinking confirmation, then a workspace-level **Clean up storage** session. The session reports the largest candidates per category with `pivan-harness storage-report` and waits. Only a later message naming exact paths can authorize removal, which the session performs with `pivan-harness storage-remove` on exactly those paths; the command checks each path again. Worktrees qualify only after their owning task has been closed longer than the configured cleanup window. Artifacts are report-only in the session; task files and system temp are excluded. The [command contract](pivan-harness-cli.md#storage-cleanup-report-and-removal) owns the eligibility rules. You can start the session even when the displayed estimates are incomplete or missing.

**Ownership.** The workspace UI owns the confirmation and launches an ordinary session with no task context. The bundled cleanup prompt owns the report and removal instructions; the footer estimates are hints, not permission or a new deletion API. `storage_usage.rs` owns one selected-workspace native worker, independent of pane visibility: it observes at start, then 300 monotonic seconds after each completion, without overlap or catch-up. Switching/closing invalidates the generation and cancels traversal. `get_storage_usage` only copies memory. `useStorageUsage` reads the snapshot at app lifetime (five seconds after each completed read), rejects disposed/foreign/older IO and writes only `workspace.storageUsage`: the single frontend fact, not another scheduler.

**Reading semantics.** Values are best-effort interval estimates using allocated blocks (`st_blocks * 512`), not exact sizes, atomic snapshots, lower bounds or reclaimable space. A skipped row is unknown (Not measured), not zero; a measured empty or missing optional root is `0 B`; unsafe, unreadable or overflowed roots are never zero. A completed refresh replaces the reading even when it decreases; an incomplete refresh keeps an earlier complete reading (with its original time) or publishes the newest partial sample. Retained or overdue values are explicitly stale, and mixed-age readings are never summed into one fresh total. Transport failure keeps prior facts as stale.

**Scratch rows.** Disposable is every safe physical directory at exact `scratch.noindex/E[0-9]{4}/T[0-9]{4}/disposable` and its descendants, regardless of registration, markers, closure, age or recovery hold; Other scratches is the rest of `scratch.noindex/`. Membership is decided only after opening through the pinned no-follow scratch traversal, never via aliases. It establishes no deletion eligibility: cleanup safeguards are unchanged (see [task scratch](task-scratch.md#automatic-terminal-task-retention)). Snapshots without `scratchDefinition: physical-v1` show unknown scratch rows.

**System temp (Pivan).** This is the allocated usage of Pivan items and the Node compile cache covered by [scheduled system temp cleanup](task-scratch.md#system-temp-folder), including items not old enough to remove. It is not a total for the system temp folder. The worker takes a separate, bounded read-only sample on each cycle, with no persisted cache or cleanup action. An unset, unsafe or missing temp folder shows Not measured; an empty scope in an admitted folder shows `0 B`. Older snapshots without this row show Not measured.

**Traversal safety.** The workspace and source scanner pins physical roots and descends descriptor-relatively with no-follow and device checks; checkouts need a physical `.git` entry. Symlinks contribute their own blocks, never target data. Hard-linked files are counted once, in the earliest canonical category, using a bounded ledger (best effort under concurrent change). Identity, placement and parent links are revalidated between yields; unsafe or replaced units are rejected without discarding unrelated progress, and overlapping roots are unavailable. Work is cooperative and bounded (cold scope larger than maintenance; per-root cursors resume across opportunities), and resource pressure produces explicit incomplete/unknown facts, never complete totals or unbounded queues. Traversal never writes measured content.

**Freshness.** Completed roots are reused without traversal; one serialized owner advances root cursors fairly. Roots go dirty when their saved mutable stamp or immediate-entry fingerprint changes, so removing a disposable child or changing Main repos/Worktrees/Task files/Artifacts top-level entries is noticed without waiting for the lifecycle refresh; deeper edits wait for periodic refresh. Bounded hints from task metadata and worktree receipts age active roots after 15 minutes, unknown owners after 6 hours and closed roots after 24 hours (closure gets one 30-minute final refresh). Hints never change membership, permissions or retention.

**Deletion coordination.** Native Sources/Workspace deletion, worktree removal, scratch cleanup and `storage-remove` notify the affected measured root before effects: they take a nonblocking exclusive directory-inode lease (ancestors shared, outer to inner), advance its stamp and hold the lease through the effect. Sampling takes only short shared observations at start/commit, never across a walk. Contention or identity failure refuses before deletion; original filesystem errors stay failed regardless of measurement. These hints grant no cleanup authority.

**Cache.** A bounded derived `storage-usage-cache` under native app support stores measurements (not history) in two SHA-256-protected atomic slots, keyed by schema, accounting policy, scratch definition, workspace and roots. Incompatible or corrupt data is ignored and rebuilt cold without migration; a failed write keeps the prior slot. Cache failure is separate from scan failure and retries with backoff.

Exact limits, codec layout and fixture measurements live in `storage_usage.rs` and its tests.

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

Queued refresh/check work never runs after watcher stop, and a stale disposer never
unsubscribes replacement listeners (operator-approved disposal corrections). Route
decisions, debounce limits, startup cleanup, error visibility and already-admitted
native operations are otherwise unchanged.
