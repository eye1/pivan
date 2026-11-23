# Evidence — Workspace browsing and watcher ownership

← [Workspace browsing and watcher ownership](../workspace-browsing.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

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

To add a refresh-route condition, start at the narrow pure route input/result; direct
route tests need only those literals. Timing changes belong to the clock-injected queue
and its direct tests; new outbound effects belong to the app composition, not domain or
transport. Refresh consumers use the public command API. Sources path matching has one
policy used by UI, thunks and reducer pruning. There is one transport seam and one
timing seam, not a general bus/DI layer.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/workspace-browsing.md — Workspace browsing and watcher ownership (baseline L3)

``````````text
T0997 groups Workspace/Sources browsing, file-entry operations, task selection and
controlled trees in `src/features/workspace/`. Existing Redux slice names, action
payloads and state owners are unchanged. No new persistence, recursive source
watching, native cancellation or backend admission is introduced.
``````````

### 2. docs/workspace-browsing.md — Public contracts and composition (baseline L27)

``````````text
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
``````````

### 3. docs/workspace-browsing.md — Public contracts and composition (baseline L72)

``````````text
The checked inventory lists only public leaves with real external consumers.
Workspace slices/selectors are public where app reducer composition needs them;
file-entry and Sources thunks remain private. Legacy root DTO/store hooks,
preferences, editor/Git commands, platform services and shared presentation helpers
remain **exact** inventory edges, not blanket feature exclusions. T0998 owns editor
capabilities, T0999 Git, T1000 onboarding, T1001 monitoring, T1002 preferences and
T1003 final app/platform/shared wiring. The `parsers/index.ts` compatibility barrel
still serves unmigrated callers; workspace internals import their model or exact
parser leaf directly, not that barrel. No old moved source module remains.
``````````

### 4. docs/workspace-browsing.md — Files storage estimates (T1512) (baseline L132)

``````````text
**Freshness.** Completed roots are reused without traversal; one serialized owner advances root cursors fairly. Roots go dirty when their saved mutable stamp or immediate-entry fingerprint changes (T1645, T1650), so removing a disposable child or changing Main repos/Worktrees/Task files/Artifacts top-level entries is noticed without waiting for the lifecycle refresh; deeper edits wait for periodic refresh. Bounded hints from task metadata and worktree receipts age active roots after 15 minutes, unknown owners after 6 hours and closed roots after 24 hours (closure gets one 30-minute final refresh). Hints never change membership, permissions or retention.
``````````
