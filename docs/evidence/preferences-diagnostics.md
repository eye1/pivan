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

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/preferences-diagnostics.md — Deliberate toolbar details (T1530) (baseline L70)

``````````text
Full widget-owned details open on 1000 ms hover or immediate keyboard
focus (T1552), without moving focus or adding info icons. Native titles are suppressed.
Memory is the deliberate modal exception (T1556): click/Enter/Space on its native
button opens centered **Memory details**, never hover or focus alone. It uses the
app backdrop, themed header/close and bounded scrolling, remaining open through
pointer departure and live data updates. Header close, Escape or backdrop click
dismiss it; Copy values stays inside. Focus enters the modal, Tab/Shift+Tab stay
inside, and dismissal restores the connected opener without reopening. Hiding the
indicator disposes the modal. No modal action adds a sample request or collector.
Harness divergence retains full help/error content and its exact Copy payload.
Count-only workspace Git divergence waits five continuous seconds before mounting,
so brief operational push/pull convergence stays quiet. The local admission lifetime
is keyed by workspace, checkout, branch and upstream; count/detail updates do not
restart it. Clear, identity change and unmount cancel it. Explicit Git diagnostics
bypass admission immediately, including historical lock diagnostics rendered with
count styling. Diagnostic recovery starts a fresh count-only grace period. This
presentation delay changes neither source facts nor the existing Local Check and
Remote CI visibility/timing policies.
Pointer/focus travel preserves access to Copy with a 1200 ms departure grace.
Close/Escape restore opener focus without reopening; outside pointer preserves
its target action. Repair and other primary actions keep their existing
confirmation and identity checks; merely reading or copying details initiates none.
``````````

### 2. docs/preferences-diagnostics.md — Memory indicator visibility and current-run history (T1347) (baseline L108)

``````````text
History is memory-only for the current app run: up to a rolling six hours, inclusive
at the cutoff, capped at 361 minute-cadence points. Slow collection, failures and
sleep can produce fewer points; no catch-up values are fabricated. Expiry continues
while hidden, failed or pending. Cache/collection-time provenance, birth-identity
reset, last-good values, stale graph suppression and recovery remain unchanged.
The numeric history now belongs to native process memory, not the React document:
main-document resets recover it through the existing serialized memory snapshot,
then ordinary polling continues. A full native restart starts empty. No samples or
markers are written to disk/localStorage; only visibility persists. An additive
bounded cut carries birth identity and revision, with malformed/foreign/older cuts
rejected. Each new point carries the measured Backend and Frontend components from
the same primary sample; a supplied pair must be safe nonnegative integers summing
to the total. Legacy points with neither component remain total-only. Retained points
seed only chart geometry, never last-good display or effect requests; there is no
second collector or hydration timer.
The chart is an ECharts SVG line (Memory details only; a pure model in
`domain/memorySparkline.ts`, option and lifecycle in `ui/`). It uses actual available
timestamps on a time-ago x axis (`6h ago … now` hourly for a full window, finer ticks
for short runs, never fewer than four labels), preserving short-run scales. The y axis
starts at zero with 3–5 round ticks and gridlines; labels keep the MB/GB conventions
(GB with at most two decimals, trailing zeros trimmed) at a fixed 11px. Backend is
the neutral lower area and Frontend the accent upper area; their absolute stack reaches
the total, with a single latest-total marker and no trend/severity colouring. Legacy
total-only points appear separately, with gaps rather than invented component values.
The tooltip names time, components and total, or notes when the breakdown is
unavailable; metric cards keep essential current numbers without hover. Dashed vertical **UI reload** lines mark
actual main-document starts after initial startup, on the same scale, with
`UI reload <n> — <time>` in the hover text and the chart's accessible name. Markers are
retained for the inclusive six-hour window, capped at the newest 2,048
reload sequences; overflow/expiry never reduces About's cumulative count. An event
can extend a short-run axis earlier but never fabricates measurements: empty or stale
sample geometry remains suppressed. Native read/write and frontend age ticks prune
both sets even when presentation is hidden or collection is failed/pending.
``````````

### 3. docs/preferences-diagnostics.md — Scheduler execution visibility (T1247) (baseline L177)

``````````text
**Rows**, in fixed order (activity never reorders or hides them): Workspace state validation → automatic workspace Git → Remote CI → task worktree/scratch cleanup → stale dev-process cleanup → storage estimates → native lifecycle heartbeat → memory sampling → **Task launch queue**. There is no Network recovery job (T1573). Grouping is presentation, not eligibility, cadence or priority. What each row means:
``````````
