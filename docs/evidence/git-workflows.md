# Evidence — Git workflows (T0999 / T1264)

← [Git workflows (T0999 / T1264)](../git-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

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

To change the transient-failure threshold/copy, start at the private pure policy and
the `syncRuntime.ts` capability contract; direct tests use explicit native results/facts
and clock. State/monitoring adapters matter only when the outward diagnostic shape
changes; connected outcome tests prove wiring. Scheduling has a separate direct clock seam.

Remaining T1003 edges enumerate RootState/hooks, monitoring/preference facts, formatting,
performance instrumentation, parser facade and platform/native/process adapters.
They are not inward dependencies and do not excuse new private feature imports.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/git-workflows.md — Git workflows (T0999 / T1264) (baseline L5)

``````````text
Git status, diff, synchronization policy and presentation live in `src/features/git/`.
Native commands remain in `services/git.ts` (platform). T1030 adds local automatic
sync preferences and native root/revision admission; Git algorithms, path eligibility,
inspection and explicit manual commands remain unchanged. See the [automatic sync
contract](integration-event-sources.md#native-git-sync).
``````````

### 2. docs/git-workflows.md — Public routes and single owners (baseline L13)

``````````text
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
``````````

### 3. docs/git-workflows.md — Public routes and single owners (baseline L31)

``````````text
The checked ownership inventory lists all public modules and exact remaining edges.
Git uses Workspace and Editor public APIs. Other feature dependencies are acyclic.
Workspace's URL-resolution hook moved with its sole feature consumer; typed native
Git transport did not move. `app/commands/fileEntryThunks.ts` owns the existing
cross-feature create/delete sequencing (Workspace IO, Editor tabs, Git selection),
preventing a Git/Workspace cycle. Its two modal imports remain exact app-composition
edges assigned to T1003, not hidden cross-feature exemptions.
``````````

### 4. docs/git-workflows.md — Runtime contracts (baseline L99)

``````````text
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
``````````

### 5. docs/git-workflows.md — Cockpit branch and local comparisons (T1633) (baseline L135)

``````````text
**What it shows.** Cockpit Git shows **Uncommitted** then **Committed** inside each repository, independent of the Sidebar's path-only HEAD/disk preview. The inventory (clean roots included) matches the recorded repository and exact case-sensitive feature branch; duplicate roots or contradictory targets are never chosen arbitrarily. Same-repository allocations with different feature branches are separate roots, each with its own base; a missing one shows as an incomplete allocation (T1793). Counts are unique paths per repository. Uncommitted offers HEAD → index, index → disk and untracked content separately; unsaved editor buffers are not disk observations. Reveal uses read-only Files navigation and grants no edit or mutation authority.
``````````

### 6. docs/git-workflows.md — Cockpit branch and local comparisons (T1633) (baseline L145)

``````````text
**State and lifetime.** `useTaskComparisons` owns acquisition lifetime; `gitSlice` owns transient review contexts, semantic root/path/rename/scope selection, request/revision identities and accepted facts. The current panel survives same-task tab switches (T1646), and the four most recent reviews survive remount and task A-B-A (T1657) without keeping heavy panels; eviction means a cold reopen. A review is identified by workspace root/generation, task and sorted checkout/base/feature association; replacing the association or resetting the workspace invalidates it. Detach retires request IDs, so old metadata/content can never publish into a reopened review. Returning revalidates while keeping accepted content with its own provenance. List and viewer scroll positions are restored once from the last measurable viewport (hidden WebKit elements report zero), without scroll-to-Redux callbacks.
``````````

### 7. docs/git-workflows.md — Production singleton admission (T1471) (baseline L181)

``````````text
T1441-only workspace-effect transactions, inherited descriptors, command supervisors
and cross-instance Git/backup/process/retention cadence have been retired. Existing
native Git mutex/background scheduling, optional-index-write suppression, immutable
manual commit reporting, real Git index locks, task-content snapshots/index interval,
origin publication/producer/primary sync locks, Start/session/task/resource ownership
and retention maintenance fences remain independent. Backup/process cleanup retain
their existing per-app opt-ins, single-flight and cooldown owners. Legacy deferred
results remain non-success observations, not proof of a transfer/sweep/recovery.
``````````

### 8. docs/git-workflows.md — Production singleton admission (T1471) (baseline L190)

``````````text
**Mixed-version limit:** an already-running T1441 overlap-enabled app does not honor
the restored guard. New code cannot retroactively exclude it or its effects. Avoid
simultaneous conflicting operations until a separately authorized compatible upgrade;
this task neither kills/adopts old apps nor deletes their coordination files.
Source merge/build is not installation, rollout or operator-app restart proof.
Arbitrary external Git/tools are outside app admission and retain their own safety.
``````````

### 9. docs/git-workflows.md — Explicit maintenance versus automatic sync (baseline L199)

``````````text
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
``````````

### 10. docs/git-workflows.md — Retained-content publication and primary reconciliation (baseline L217)

``````````text
This is legacy-history recovery, not a prospective attachment workflow. T1717
retired `task-content` commit production and the content cleanliness close gate;
new task inputs/attachments/outputs, including small text, use primary-workspace
[artifacts](workspace-artifacts.md) without Git effects. Do not create a new local
content commit as a prerequisite for this recipe. Existing local-ahead content
commits remain outside native operational auto-rebase/push; another task's cleanup
can expose that blocker without causing it. Notifications identify actual history;
the cleanup trigger is secondary context. No notification authorizes publication.
Local commit, publication, merge and primary alignment remain separate facts.
``````````
