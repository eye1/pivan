# Preferences and diagnostics (T1002)

## Ownership and contracts

`features/preferences/ui/` owns Settings, About, memory and scaffold-divergence
presentation. `features/preferences/domain/` owns About text and feature-specific
sparkline/pressure projections. T1003 assigns the reused JSON codecs, memory
display/trend, action-log bounds and v2 export projection to `shared/diagnostics/`.
These modules have no browser, Redux, Tauri or clock dependencies.
`shared/diagnostics.ts` owns native wire DTOs; typed services remain compatible.

`application/memoryReclaim.ts` owns attempt generation, duplicate-confirm exclusion,
late-result suppression, cleanup/resnapshot and restart sequencing. Its capabilities
provide snapshots, current safety facts, cleanup, restart and published facts. It
never receives Redux or React setters. The hook owns visible state; the workflow
owns only in-flight lifetime, not a second preference/status store. Confirmation and
readiness are explicit inputs. Cancel/disposal invalidates frontend continuations,
not already-admitted native work. Dirty tabs, active/displayed sessions and remaining
children still block restart; native admission is unchanged.

`application/diagnosticExport.ts` loads native inputs, samples browser diagnostics,
then projects with an explicit timestamp. Clipboard availability, collection and
write failures produce the existing copied/failed result. About captures lifecycle
facts before its native await, as before. Dev bridge retains its existing parallel
About/memory load and its distinct DOM schema; both export paths use the same pure
projection. No new telemetry or generic diagnostic framework is introduced.

## Current selected-workspace template diagnostics (T1051)

`state/workspaceDriftSlice.ts` owns transient check facts; selectors project one
current root, state, freshness and bounded native details. The app mounts
`hooks/useWorkspaceDriftCheck.ts` independently of wizard/dialog visibility. Only
root hydration/change and explicit Recheck invoke the narrow read-only native
`check_workspace_template_drift` command. It takes the requested absolute root,
never implicitly retargets to another selected root, and reuses the established
missing/changed/extra classifier. No Pi/auth probes or workspace writes occur.

Busy Recheck requests coalesce. Root changes/disposal invalidate request identities;
wrong-root data is hidden synchronously by selectors. Recheck discards previous
results while checking; unchecked, pending and errors never mean clean. About alone
mounts `WorkspaceDriftDetails`; Settings has no template section or Recheck control.
The healthy About indicator is a compact heading, textual status and Recheck row,
including when workspace-only extras are present. Warning/failed results retain
mismatch details and guidance; invocation errors remain accessible alerts. The shell
mounts `WorkspaceDriftBanner` only for confirmed drift. Opening a dialog performs no
template check. About's historical startup diagnostics omit template findings in
favor of the shared current projection, preserving other startup warnings. Copy
diagnostics retains the full current root, completion time, state, error and details
independently of the compact presentation.

`workspaceDrift.test.tsx` covers hydration, races, duplicate commands, disposal,
StrictMode and failures. `AboutDialog.test.tsx` connects the real owner, Settings,
About and banner with native services replaced, proving Recheck/clear, remount and
copy behavior. Native transport regressions reuse real scaffold fixtures and prove
warning-only missing/changed classification, informational extras and no repair.

## Native Web Inspector opt-in

About's `WebInspectorControl` reads authoritative native inspectability and offers
explicit enable/disable for the current process. No Redux/localStorage preference
is added. Duplicate requests are excluded; unmount invalidates UI continuations,
not admitted native effects. Reopening queries native truth. Errors show unknown
state and offer a refresh instead of assuming rollback. Closing About preserves
an explicit opt-in; process exit resets it. Context menus and reclaim/export remain
unchanged. See the [verified native capture protocol and privacy limits](web-inspector-memory-capture.md).

## Retained outer owners (intentional, not pure by directory)

- `store/slices/uiPrefsSlice.ts` remains the sole shared-consumer Redux owner;
  selectors retain their existing API. Preference keys/defaults and the distinction
  between module-initialized and reducer-initialized values are unchanged. The
  shared codec preserves permissive JSON parsing rather than inventing validation.
  `lib/pivanStorage.ts` remains the browser namespace/migration/failure adapter.
- `lib/memoryDiagnosticExport.ts` retains DOM sampling and the clock-defaulted
  browser export API. Its lifecycle and export projections now delegate inward.
- `lib/uiResponsivenessProfiler.ts`, `lib/performanceTrace.ts` and the two store
  middleware modules remain shared instrumentation adapters. Their globals,
  storage/clock effects, disabled gates, bounds and coalescing are unchanged.
- `hooks/useDevBridge.ts`, capture helpers and typed About/dev-bridge/state-log
  services remain browser/native adapters; they are not domain policy. Production
  opt-in gates and commands are unchanged.
- Shared `ToolRouteIndicator` and the session-interaction tool-guard thunk retain
  their actual readers/ownership. A thin native guard thunk needs no wrapper workflow.

Public feature entrypoints and exact retained outer imports are enumerated in
`tooling/frontend-ownership.json`. [T1003 app composition](frontend-app-composition.md)
closes shared state/store/hooks, platform services, modal/tooltip leaves and root DTO
routing. Shared-consumer state/instrumentation does not live under feature barrels;
its shared projections now have direct contracts without reverse feature dependencies. Removed component/hook/lib paths have no
compatibility facades; all runtime, lazy and test imports were migrated.

## Behavioral evidence

Baseline: `ed77ceb53eaf4e16b10fa8aca9dc486c4bc0b60a`. Six packet seed suites passed
62 tests. The new pre-extraction connected anchor plus eight complementary suites
passed 148 tests before production changes.

- `AboutDialog.test.tsx` protects settings toggle → unmount/remount → memory export
  → reset/reclaim cancellation. Real modal wiring, Redux, storage codec and memory
  policy remain connected. Native methods and clipboard are replaced. Exact storage
  key/value, unrelated preference retention, unchanged Redux state and absence of
  cleanup/restart are protected. Same-store remount is not process-restart proof.
- Existing Settings/About/reclaim tests retain success, unavailable models/runtime,
  native rejection, late cancellation, dirty/session blockers and lazy disposal.
- `uiPrefsSlice`, `pivanStorage`, action-log/profiler tests protect unavailable storage,
  namespace migration, permissive malformed defaults, bounded payloads and disabled
  instrumentation. Test storage is simulated, never disk-integrity evidence.
- `preferencesWorkflows.test.ts` complements connected coverage with direct real
  policy/capability success, failure, cancellation and codec scenarios.
- `serviceInvokeWrappers` and `aboutService` run production native adapters with only
  low-level invoke/listen replaced. They pin payload/error contracts used by doubles;
  no live reset/reclaim or native atomicity claim is made.
- `frontendFeatureBoundaries` rejects outward/type/re-export/browser imports in both
  inward layers, private workflow imports and raw UI transport, with valid controls.
  Existing lexical rules, test discovery and complexity thresholds are retained.

No protected expectation was changed to match production. The new anchor's initial
button-label typo was corrected against the unchanged UI before extraction.

## Change-impact probe

Representative future change, not implemented: add one diagnostic export field.
Before, finding policy required reading About's UI formatting/export handler, mixed
DOM/clock/export lib, service DTOs, profiler and dev-bridge mechanics. After, start at
`shared/diagnostics/memoryDiagnosticExport.ts` for schema/redaction/bounds; if new external data
is needed, change the explicit export input and relevant outer sampler. Both About
and dev bridge reuse that projection without UI/native implementation reads. Direct
projection tests need fixture values only; original connected UI tests remain. The
application seam adds one module but makes sampling errors/effects explicit. Separate
About/dev-bridge sampling order and DOM shapes remain real compatibility concepts,
not falsely unified abstractions. No line-count or performance improvement is claimed.

Final isolated dev smoke separately verifies visible Settings/About/confirmation and
memory diagnostics without admitting reset/reclaim or starting provider sessions.
