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
runs before network classification, preserving exact threshold/copy/one-time notices;
network detection stays in the outer monitoring adapter. No frontend retry loop or destructive native cancellation is introduced.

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
The separate stale-dev-process frontend owner consumes native eligible-minute
`refreshOpportunity` facts, plus its existing independent startup trigger. Its 10min
cooldown, opt-out, resource admission and notifications are unchanged; Git neither
runs deletion nor creates process-cleanup permission.

Diff reads remain a state adapter using native typed reads with the existing
same-path request-ID/selection checks. Simple commit commands remain direct typed
service calls followed by current status/diff refresh, not wrapper-only use cases.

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
