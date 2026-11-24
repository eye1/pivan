# Evidence — Preferences and diagnostics (T1002, T1285)

← [Preferences and diagnostics (T1002, T1285)](../preferences-diagnostics.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence

- `AboutDialog.test.tsx` connects Settings toggle/remount/reset cancellation to
  ordinary diagnostic copy and dismissal, preserving exact storage keys, unrelated
  preferences and Redux state. Removal regressions cover absent actions/statuses,
  dismissal/reopen, no memory collection, and copy/load failures. Same-store remount
  is not process-restart proof.
- `useDevBridgeMemoryExport.test.tsx` exercises the real bridge hook, store and v2
  sampler with About closed. It samples current review roots after native collection,
  excludes raw text and preserves state; native sampling failures stay explicit.
- Shared memory export/ownership and Inspector suites protect schema/privacy bounds
  and native opt-in truth. Settings, preference/storage, action-log and profiler tests
  retain namespace, permissive defaults and disabled instrumentation coverage.
- `preferencesWorkflows`, `serviceInvokeWrappers` and `aboutService` protect retained
  clipboard, codec and typed native payload/error contracts.
- `frontendFeatureBoundaries` enforces inward capability direction, private workflows
  and UI transport guards. Native memory/singleton/bridge tests retain sampling,
  process-lifetime admission safety and capture-only diagnostics. Production singleton
  admission is independent of the diagnostic bridge opt-in. Ordinary Pi session
  shutdown remains independently owned; memory sampling grants no termination authority.

## Change-impact probe

To add a diagnostic export field, start at
`shared/diagnostics/memoryDiagnosticExport.ts` for schema/redaction/bounds, then the
explicit bridge input and relevant outer sampler. Direct projection tests need
fixture values; the connected bridge test covers sampling order and current store
reads without an About modal. About's ordinary diagnostic summary and Inspector
control remain separate owners, not alternate memory-export paths.
