# Memory investigation: start here

Practical findings from T1239, T1368 and the [T1426 follow-up through 2026-10-30](memory-investigation-t1426.md). **Several retention paths are fixed; the dominant production growth and overnight termination prevention remain unproven.** T1426 adds native layer/surface evidence, an unfinished upstream WebKit lead, already-delivered dependency fixes and profiling/research lessons—not a new proven repair. Merged code is not proof of the installed/running build. This guide grants no profiling, installation or process-control authority.

## Shortest useful investigation

1. **Identify the incident.** Read the [lifecycle journal](session-lifecycle-diagnostics.md#reading-an-unattended-incident): loaded build/SHA, native/WebContent PID and birth, document generation, OS/WebKit and time. A new document is not necessarily an app restart; display sleep is not system sleep. T1239 established `ExceededMemoryLimit` / `didExceedInactiveMemoryLimit`; a separate Inspector-induced `Crash` was not that incident.
2. **Research known bugs and actual versions before bespoke tooling.** Search primary Apple/WebKit/Tauri/Wry/Tao issues, fixes and release notes using the observed class/lifecycle. Compare running build, current main, frozen diagnostic source, lockfiles and OS/framework identity separately; inspect already-merged upgrades and ownership/API changes before recommending another bump. Upstream merge or version-suffix source is not loaded-binary proof. [T1426's research/version checklist](memory-investigation-t1426.md#start-with-research-and-current-version-checks) records the avoidable stale-version recommendation and the concrete WebKit missing-release lead.
3. **Match the workload.** Use an authorized [disposable app](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures), fixed catalog, normal allocator and production React; prefer release-artifact qualification. Measure baseline → completed-open → normally closed → stated idle intervals. Verify sessions/RPC/diffs/editor owners clear, with unchanged source/document/cohort. A real-workspace diagnostic does not make its catalog, focus or timing immutable.
4. **Classify before probing.** Separate backend/WebContent, physical/allocated/virtual bytes, and reachable objects/GC capacity. Catalog/focus/watcher refresh continues even with [manual diagnostic jobs disabled](dev-bridge.md#operator-driven-manual-diagnostic-instance); that switch is DEV-only.
5. **Prove ownership or an ownership imbalance, then release.** Trace a retaining path to source, or establish an exercised retain/release imbalance: an overwritten pointer can leave an unmatched retain without a discoverable surviving root. Require a controlled original-fail/repaired-pass regression and preserved active behavior. Allocation origin alone is not the retainer. Empty callback dependencies do not exclude shared lexical captures. Reuse [callback scope tests](../src/__tests__/callbackCapture.ts) sequentially.
6. **Demand a decisive next experiment.** Empty known owners plus high footprint calls for live-object/capacity accounting or coarse matched subsystem isolation—not endless small-callback hunting or reparsing absent fields. Failed focus/attachment/coverage qualification is not a negative memory result; stop the affected method rather than weakening its gates.

## Reusable offline toolkit

Use the [maintained analysis tools and synthetic examples](../tools/memory-analysis/README.md) for saved Inspector graphs/dominators, allocation-stack reports/comparisons, OS memory summaries and action-log counts. The same reference preserves [experimental methods](../tools/memory-analysis/README.md#experimental-methods-worth-reusing) and explains [which script families were promoted, reused or left archived](../tools/memory-analysis/README.md#curation-disposition). It does not grant live profiling authority or turn allocation origins into retaining owners.

## Tools that helped—and their limits

| Tool                                                               | Useful evidence                                                                                                                                                                                                             | Important limit                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Internal `get-memory`, `get-dom-stats`, `memory-diagnostic-export` | [Process identity/footprint and bounded owner counters](dev-bridge.md#production-memory-diagnostic-export); establish lifecycle checkpoints.                                                                                | Counts/UTF-16 slots are not bytes or a complete heap census. Zero known owners does not prove zero retained data.                                                                                                                                                                        |
| Passive session-shell tracker                                      | [Collection observations](dev-bridge.md#passive-session-shell-lifetime-observations-t1239) for catalogs and rename/open callbacks; active in production, at most 64 WeakRefs per role.                                      | Lightweight registration, no timer/forced GC/strong history; export samples counts. Noncollection is inconclusive and older observations are evicted.                                                                                                                                    |
| Internal lifecycle workload profiler                               | [`scripts/session_lifecycle_memory_profile.mjs`](../scripts/session_lifecycle_memory_profile.mjs), [usage](dev-bridge.md#session-lifecycle-memory-leak-profile), repeatable completion/close/idle observations.             | Requires separately authorized workload/process controls; fixture success is not representative production reproduction.                                                                                                                                                                 |
| Safari Web Inspector / Pivan CLI                                   | [Memory-only timelines](web-inspector-cli.md#memory-only-observation) classify categories; [inactive snapshot export](web-inspector-cli.md#single-inactive-snapshot-archive) supplied usable JS graphs and retaining paths. | Opt-in/identity/focus/resource gates apply. Memory categories include capacity, not just live objects. Snapshots can allocate heavily, perturb GC or crash an already-large renderer. Export success alone does not validate the graph.                                                  |
| macOS `vmmap` and `heap`                                           | Successfully separated VM regions and enumerated native allocation classes/size buckets.                                                                                                                                    | Bounded output and reader memory still matter. A 16 KiB bucket is not proof of GC ownership, occupancy or reclaimable memory; allocated/virtual/physical totals differ.                                                                                                                  |
| `malloc_history` with pre-enabled stack logging                    | Symbolized allocation origins worked in controlled runs; identified Fetch-JSON/JSC parsing and GC-backing allocation stacks.                                                                                                | Qualify logging propagation on a disposable target first. Logging can alter allocation behavior; lite-mode results are not normal-allocator parity. Reader/output budgets produced partial prefixes: missing stacks are unknown, not zero. Allocation origin is not the retaining owner. |
| Native `footprint`, `leaks` and Memory Graph                       | Graphics accounting, reported layer/surface populations and native incoming-reference trees, including `leaks -traceTree` on VM regions.                                                                                    | Scanner edges/cycles are not automatically strong ownership; wrapper bytes do not measure external pixels. See [T1426 tools and limitations](memory-investigation-t1426.md#what-helped-and-what-did-not).                                                                                |
| Xcode Instruments / `xctrace` Allocations                          | Native allocation and retain/release event history when actual target coverage qualifies.                                                                                                                                   | T1239 restricted-WebContent refusal and T1426 native attachment failure remain method-specific failures. Debugger authorization or recorder-start ACK does not prove Instruments attachment. Do not bypass protections or infer tool-market absence from local setup failure.            |

Use current runbooks/`--help`, not old task launch scripts. Requalify changed tool versions. Before offline paths/dominators, validate IDs, array-storage nodes and edge strength. Selected paths are not global ownership. Never add overlapping stacks/independent deltas or subtract JS estimates from footprint to invent native ownership.

## Confirmed findings, fixes and regression coverage

“Yes” means a targeted regression exists in source—not that production byte savings or overnight prevention were certified. PR links identify delivery; test links are the rerunnable evidence.

| Finding                                                                                                                      | Fix / disposition                                                                                                                                | Regression added?                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Failed RPC listener setup left abandoned session handlers registered.                                                        | [#488](https://github.com/codexa-bh/pivan/pull/488): release failed subscriptions; allow a fresh explicit subscription.                          | **Yes** — [piRpcEventsService.test.ts](../src/__tests__/piRpcEventsService.test.ts), repeated failed setup and stale delivery.                                 |
| Ordinary history incurred unnecessary questionnaire fence extraction/JSON decoding (allocation churn, not proven retention). | [#506](https://github.com/codexa-bh/pivan/pull/506): reject non-protocol text before decoding; preserve escaped/legacy protocol forms.           | **Yes** — [questionnaire.test.ts](../src/__tests__/questionnaire.test.ts), no extraction/parse on ordinary history.                                            |
| Reselect module-level `lastResult` retained closed-session bulk artifacts/diff hunks.                                        | [#555](https://github.com/codexa-bh/pivan/pull/555): refresh bulk results/transitive inputs after closure, including hidden/unmounted consumers. | **Yes** — [cockpitReadModelLifetime.test.ts](../src/__tests__/cockpitReadModelLifetime.test.ts), cache-clear negative control and active-session preservation. |
| Stable session rename/open callbacks shared catalog-bearing provider render scopes.                                          | [#566](https://github.com/codexa-bh/pivan/pull/566): separate callback-creation scopes while preserving render-captured launch inputs.           | **Yes** — [PiSessionCallbackCapture.test.tsx](../src/__tests__/PiSessionCallbackCapture.test.tsx).                                                             |
| Project-tree resize callback retained file-action/catalog props.                                                             | [#582](https://github.com/codexa-bh/pivan/pull/582): separate sizing-hook scope.                                                                 | **Yes** — [ProjectTreePanelDirect.test.tsx](../src/__tests__/ProjectTreePanelDirect.test.tsx), capture and sizing/action behavior.                             |
| Cockpit resize/repack callback retained selection/catalog props.                                                             | [#582](https://github.com/codexa-bh/pivan/pull/582): separate DOM-layout observer scope.                                                         | **Yes** — [TaskCockpitTabs.test.tsx](../src/__tests__/TaskCockpitTabs.test.tsx), capture, geometry and focus.                                                  |
| Stable Kanban filter toggle retained a workspace-bearing component scope.                                                    | [#582](https://github.com/codexa-bh/pivan/pull/582): setter-only callback-creation scope.                                                        | **Yes** — [KanbanBoardPane.test.tsx](../src/__tests__/KanbanBoardPane.test.tsx), refresh/unmount capture and toggle behavior.                                  |
| Editor dialog callbacks and mounted cleanup retained an obsolete catalog-bearing launch callback.                            | [#599](https://github.com/codexa-bh/pivan/pull/599): isolate six dialog actions and mounted-ref cleanup scopes.                                  | **Yes** — [EditorPiSessionLaunchLifetime.test.tsx](../src/__tests__/EditorPiSessionLaunchLifetime.test.tsx), actual mounted cleanup and repeated renders.      |
| DEV React User Timing retained render-detail/prop data.                                                                      | Demonstrated in a scratch control; production React lacked those records. No product repair shipped.                                             | **No committed regression** — scratch-only qualification; do not extrapolate to production.                                                                    |

**Related diagnostic defect, not a leak:** null/no-op refresh fulfillment was omitted from action logs after serializer failure. [#599](https://github.com/codexa-bh/pivan/pull/599) made it null-safe; **yes**, regressions in [actionLogPayload.test.ts](../src/__tests__/actionLogPayload.test.ts) and [actionLog.test.ts](../src/__tests__/actionLog.test.ts). Pending-minus-fulfilled counts were not leaked-request counts.

## Catalog-bearing presentation scopes (T1368)

A saved closed-state WebKit graph connected session select/close/readiness callbacks,
Sidebar file actions and the Editor's installed keyboard handler to catalog-bearing
lexical environments. Several catalogs had multiple incoming paths: removing one
witness alone would not establish release. Encoded dominance is not GC-strength or
physical-memory accounting.

The bounded repair isolates the provider's catalog-to-progress projection, context
value construction and bridge subscription, plus Sidebar grouping. Editor callbacks
use the needed direct launch/request ports instead of capturing the whole launch
object; requesting backup help still closes Settings. The existing render-sampled
launch workspace, memo dependencies, drafts, normal close and late native-listener
disposal remain unchanged. No new cache, persistence, forced GC or restart is added.

Seven original scope failures in [session callback tests](../src/__tests__/PiSessionCallbackCapture.test.tsx)
and [surface callback tests](../src/__tests__/CatalogCallbackCapture.test.tsx) pass after
isolation. These inspect real mounted callbacks in the Node test worker, not an
attached app. Connected launch-lifetime, provider, progress, Sidebar, Editor and
App-composition tests protect behavior. An owned current-source native fixture
also completed three intake/cancel/navigation cycles and exact-history Resume/close
without a model prompt, with matching activity presentation and cleared known owners.
Its single closed snapshot and cleanup passed; the complete saved graph validates.
Identical source-marker queries found all three roles in both graphs: 13 original
provider/Sidebar/Editor environments carried at least one unwanted binding; all 12
candidate environments lacked those bindings. Missing roles fail the query rather
than counting as removal. This qualifies the specific encoded capture paths, not
exclusive ownership or GC strength. The fixture was explicitly retired.

Capture-bracketing catalog inputs changed, and native age/geometry were not matched.
Graph totals and the two closed footprint readings cannot quantify causal savings;
matched live-versus-Resume and repeated-cycle acceptance remain unresolved.

The preceding same-history negative control found a roughly 23-MiB median gap
between two fresh Resume renderers without prior live work in either. Catalog churn,
age/presentation differences and footprint variation prevented a stationary noise
envelope. Neither that gap nor the scope repair proves live-versus-Resume memory
control or quantifies recoverable bytes. Private transcripts and heap exports are
not published with the source.

### Cockpit category gesture follow-up

The saved candidate graph also traced the stable AI category-toggle input callback
back through the browser hook to a catalog-bearing `TaskCockpitPane` environment.
The callback only needs Redux dispatch, but creating it in the Pane render shares
bindings with unrelated catalog/activity callbacks. It now has a local dispatch-only
hook scope; Redux category state, callback identity and user intent are unchanged.

[Cockpit callback tests](../src/__tests__/CockpitCallbackCapture.test.tsx) mount the
real Pane and browser hook, observe the actual category callback across four catalog
replacements, and inspect its lexical bindings after unmount. The scope assertion
failed before isolation; category behavior passed on both versions. Connected
Cockpit tests protect browsing, pinning, streaming, tool inspection and the kept-mounted
Session dock. This is a specific capture-path repair, not a physical-memory or
matched live-versus-Resume acceptance result. Other graph roots remain independent.

An owned production-React development fixture on `e64623d2` also matched the saved
history without a prompt, exercised all three category round-trips and
Previous/Next/Latest, returned to unchanged Session content, and normally closed
with known owners cleared. Initial smoke wrongly expected the last enabled
category to turn off; the existing reducer correctly refused. A separately recorded
continuation admitted the unchanged idle cohort, preserved the original budget,
and enabled a second category before testing the first. No product behavior was
changed to satisfy that expectation. Inspection stayed disabled and exact-owned
retirement was verified. This is native behavior evidence, not a repaired native
heap comparison or stationary footprint calibration.

## What remains open / avoid repeating

- One editor fixture showed about 27 MiB released: neither an upper bound on real impact nor an explanation of the remaining post-close footprint. Normal/lite allocator results differ. Dominant owners versus capacity remain unresolved: **no causal regression or prevention fix for that residual**.
- Saved `heap` and Inspector evidence came from different times; the graph lacks cell addresses/block occupancy. More parsing cannot recover that mapping. Shipping WebContent `logGC`/marked-byte telemetry remains **unqualified**.
- T1368 separately qualified [bounded inactive-snapshot completion](web-inspector-cli.md#single-inactive-snapshot-archive): a 60-second completion observation inside the existing overall budget, distinct completion/Export-readiness errors, and late-acknowledgment guard checks. Portable delayed-completion tests and development/release archive/cleanup passed; neither native case reproduced the earlier generic timeout. Save-panel cleanup reconciliation remains **unpublished/deferred**. Preserve `cleanup-incomplete`, ambiguous-control and budget refusals; no silent retries or memory-fix inference.
- Keep raw data private; predeclare target/source, memory/output/time/disk limits and app lifetime. No automatic operator-app shutdown, populated-run replay or permission/ownership/refusal bypass. GC, production restart and new live capture need separate authority.
