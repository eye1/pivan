# CLI native Web Inspector capture

Use `python3 scripts/web_inspector_cli.py` from the source checkout. This is a
macOS-only, explicitly authorized capture of an **already-running** Pivan main
WebView. It never enables inspection, launches/restarts/reloads an app, runs a
workload, forces GC, executes JavaScript, changes permissions or kills a target.
The offline analyzer and portable contract tests also run on Linux.

For dependency/fix triage and production/development setup on a common real
workspace, start with [Memory investigation](memory-investigation.md). This page
is the specialist automation contract, not permission to bypass its supported
version pair after a Safari/macOS update.

## Prerequisites and authority

- Python 3.9+, existing Xcode command-line tools, and a running Safari with its
  Develop menu enabled. No dependency or tool installation is automatic.
- The proved adapter is English Safari **26.6.2**, WebKit **21624.5.1.11.3**, on
  macOS **26.6.2** (25G83). Other Safari/macOS versions fail closed; UI/schema
  changes require isolated revalidation, not a bypass flag.
- Manually grant Accessibility/event-posting access to the **responsible host**
  (for example Pivan when invoked inside Pivan, or Terminal when invoked there).
  Preflight checks effective access without prompting. An enabled Settings entry
  alone does not prove effective trust. Do not reset TCC or change entitlements.
  Apple-event Automation and screen-capture permission are not used.
- Explicitly authorize the particular PID/run. Open **About → Diagnostics →
  Web Inspector memory capture**, enable inspection, then **close About**. The
  CLI reads native inspection state directly; no modal or Pivan UI-tree scan is
  required. CLI authorization does not replace this opt-in. See [lifetime and risks](web-inspector-memory-capture.md#opt-in-and-lifetime).
- Close your own previous Inspector sessions first. The CLI refuses an existing
  Inspector, ambiguous app/WebView/local-Mac entries, changed process births or
  changed WebContent cohorts. Never close someone else's capture to proceed.
- Safari takes focus. **Do not interact with Safari or change focus during the
  run.** Save navigation requires guarded global HID keyboard events. Focus is
  checked repeatedly, but checking and posting an OS event are not atomic.

The existing loopback memory-diagnostic API must be enabled and reachable for the
admitted PID. The app must support `web-inspector-status` and the disable-only
`web-inspector-revoke` commands as well as the memory export. Both native commands
require the exact admitted process birth identity and execute without frontend/DOM
mediation. There is **no enable command**, generic native invocation or UI-driving
endpoint. Older apps fail with `native-inspection-api-unavailable`; updating only
the CLI is insufficient, and there is no button-scraping fallback. Permission to diagnose is not permission
to install, publish a release, reset a session or inspect unrelated browser tabs.

## Capture

Choose a new absolute, non-symlinked path in **non-synced local storage**. Its
parent must exist; do not create the run directory yourself. Existing runs are
never reused. Keep this example in task scratch when doing engineering smoke:

```bash
SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
PID=12345 # replace with the explicitly admitted running Pivan PID
PORT=17654 # replace with that app's bridge port
RUN="$SCRATCH/native-capture-$(date +%Y%m%d-%H%M%S)"
python3 scripts/web_inspector_cli.py capture \
  --pid "$PID" --bridge-port "$PORT" --output "$RUN" --authorize-capture
```

For an isolated development instance, additionally pass `--allow-development`.
Unbundled dev binaries have no native bundle/version metadata: admission instead
requires the expected debug executable/birth, development mode, matching
instance/bridge/Vite ports, origin, and the native `main` WebView. The
Safari app section can still be named `Pivan`; ambiguous instances are refused.
Use the [owned disposable launcher](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures),
not the installed app. Fixture Git/HOME/catalog/auto-sync isolation is still required.

The bridge's compile-time **loaded-process** app version and the helper's **on-disk**
bundle version are separate provenance. Installing a newer bundle while an older
app keeps running does not require restarting the target or fail version equality.
Admission cross-checks the bridge PID/start identity against fresh public native
rusage identity; every native UI request also retains BSD birth, bundle and executable
guards. Origin, native opt-in, supported Safari/macOS, WebContent cohort and all
resource/focus/ownership gates still apply.

The controller:

1. Records source/tool fingerprints, app/Safari versions and pre-attachment
   diagnostic/process identities. Compiles its small public-API native helper in
   a private cache; acquires a cooperative per-Safari lock.
2. Attaches once to the uniquely admitted target. Selects Memory and JavaScript
   Allocations, disables other instruments and auto-stop-on-load, and remembers
   the original configuration.
3. Starts and acknowledges **enabled, unique** recording controls, using the same
   exact Start/Stop labels from AXTitle or AXDescription for selection and readback.
   Conflicting labels or multiple enabled recording controls fail closed. At each
   A/B/C checkpoint, observes the configured interval, requests one snapshot,
   observes again, stops with acknowledgment and saves a fresh native timeline
   through the Save panel.
4. Resumes the **same** recording for B/C. Safari disables Export while recording,
   so these are explicit export pauses, **not continuous allocation history**.
   Native gaps must match the two planned resumes; prior graph hashes must survive.
5. Validates actual native graph schemas, references, IDs, timestamps and cohort
   continuity. Selects the newest completed graph in each stopped export, possibly
   an automatic stop snapshot. It does not pretend that camera request N means
   snapshot N, or claim an exact camera-to-ID mapping.
6. Writes comparisons, stops recording, restores instrument/auto-stop choices,
   disables inspection through the native revoke-only command and acknowledges detach.
   About may remain closed throughout. A missing/failed acknowledgment is retained
   as incomplete cleanup, not retried as an uncertain effect.
   `--leave-enabled` explicitly skips revocation, **not** stop/restore/detach.

There is no generic shell/JavaScript workload callback. These are observation-only
checkpoints; they do not reproduce a leak or reconstruct activity before attachment.

## Single inactive snapshot archive

`capture --mode snapshot` uses the same explicit PID, fresh output directory,
opt-in, cohort, permissions, exclusion, focus, resources and default cleanup. It
selects Memory and JavaScript Allocations, acknowledges inactive recording,
presses the public camera **once**, observes for up to **60 seconds** for a completed
public snapshot row, then reattaches the Timelines view via public tabs to refresh
its Export button, waits up to the ordinary **8 seconds** for Export readiness and
rechecks inactivity. Both waits remain within the unchanged overall capture
budget (default 120 seconds); cancellation/resource checks still run, including
after native observation returns. A late acknowledgment cannot override those
limits. Timeout codes distinguish `inactive-snapshot-completion-timeout` from
`inactive-snapshot-export-readiness-timeout`; neither means the native work did
not run, and neither permits another camera request. Ordinary UI acknowledgments
keep their eight-second limit. It never starts/resumes recording or requests allocation tracking.
Cleanup still acknowledges inactivity, restores configuration, revokes and
acknowledges detach. Native snapshots may collect/allocate; dispatched native
work cannot be cancelled by a CLI cancellation request or Inspector revocation.
An empty isolated success does not qualify an already-large production heap.
The longer completion observation and specific timeout diagnostics have portable
regression coverage. T1368 also qualified development and release archive/cleanup
on the supported Safari/macOS pair: one camera and one archived snapshot each,
with stop/configuration restore/native revocation/detach acknowledged. Development
and release exports were 59,239,903 and 4,798,513 bytes respectively; separate bounded
offline analysis validated their graph structures. Neither native case required
more than eight seconds before export, so they do not retrospectively identify
the earlier generic timeout's failed predicate. Slow-completion behavior is proved
by deterministic delayed-acknowledgment tests, not a claimed native reproduction.
These are capture mechanics, not production-heap safety or a memory-growth repair.

The private `snapshot/native-timeline.json` is an **archive for a separate bounded
offline reference-query consumer**, not a fully validated heap. `analysis.json`
and capture/status JSON mark `validatedSnapshotExportMetadata`,
`fullHeapGraphValidated: false`, `referencesValidated: false` and
`validatedCheckpoints: 0`. Success means the admitted archive operation completed,
not graph/reference/retainer analysis. No automatic camera-to-object-ID continuity
across attachments or separate recordings is claimed.

`analyze <absolute-file> --mode snapshot` streams outer JSON syntax and selected
metadata/header only: one heap record, version/instruments, finite time bounds,
no gaps, snapshot/target identity and Inspector-v3 header. There need not be Memory
samples in an inactive recording. Embedded graph bodies, unqueried integrity,
weak/ephemeron strength and ownership remain **unvalidated**, even if malformed.
It never constructs a full graph/index or computes dominators/creator stacks.
Standalone files cannot prove an external process cohort.

This mode retains the native **128 MiB input ceiling**, reads 64 KiB chunks and
limits inspection to 20 seconds, depth32,100k outer values,128keys/object and an
8 MiB conservative cumulative metadata allocation estimate. These are cooperative
checks/estimates, not hard OS memory limits. It does not relax the full analyzer's
1M-node/4M-edge caps or turn a rejected full capture green. Do not feed a large
native wrapper to an independently smaller full-owner parser. A separately
admitted streaming query must enforce its own selected-node/edge/path, time,
memory, disk and privacy bounds; its selected paths cannot certify the whole
source, global dominance, exclusive ownership, a leak or physical savings.

## Memory-only observation

Use `capture --mode memory --observe-seconds 15` with the same explicit PID,
bridge port, fresh output directory and authorization/opt-in gates. `heaps` is
still the default mode; `--observe-seconds` is accepted only with `memory`.
Observation is bounded to 1–60 seconds within the existing overall duration
budget (default 120 seconds, including native UI/export work).

Memory mode enables **only Memory**, explicitly disabling JavaScript Allocations
and every other instrument. It starts once, observes, stops, and saves one native
`memory/native-timeline.json`. It never invokes the camera, resumes recording,
forces GC or requests a heap graph. Safari 26.6.2 still exports an implicit
rendering-frame instrument and incidental network/script/frame/layout records with
only Memory selected. The parser counts these as `incidentalRecords` without copying
URLs or script payloads into analysis. Raw exports must therefore remain private.
It accepts only this observed envelope or Memory alone. The validator refuses
heap records/snapshot fields, other instruments or record types, discontinuities,
unordered/post-end samples, unknown/duplicate
or missing categories and invalid byte counts. Safari may export sampling intervals
starting before recording start: these are validated but excluded from summaries,
with `excludedLeadingSamples` reported explicitly. At least two in-window samples are required;
a very short recording can fail that requirement rather than fabricate evidence.
Legacy three-counter summaries normalize missing layout to zero; newly produced
summaries always include all four counters. A rejected live export remains rejected
in its original manifest even if a later, separately recorded offline analysis
validates the observed closed envelope.

`capture`/`status` mark `captureMode: memory`, `validatedMemoryTimeline`, and retain
`validatedCheckpoints: 0` (no A/B/C heap checkpoints). On validated exports,
`memorySummary` reports sample count/span and first/last/min/max/delta bytes for
`javascript`, `jit`, `images`, `layers`, `page`, `other`. Missing categories are not
zero. Full private analysis includes cohort-bound before/after footprint samples;
readback may be cached, and sample counts must be distinguished from observations.
Category bytes are **not heap retainers**, and need not sum to process footprint.

For a local file use `analyze <absolute-file> --mode memory`; file validation alone
cannot prove the external process cohort. Raw exports stay private even though this
mode does not request heaps; only validated numeric summaries are model-safe.
Cancellation uses the same bounded cleanup and does not force a final export.

This aims to reduce capture overhead, not guarantee safety: attaching, recording,
serialization and native instrumentation still consume resources and take Safari
focus. A Memory-only test on an empty fixture does not qualify an already-high-memory
production app. It grants no new live opt-in or restart authority. Keep all existing
permission/version/identity/resource gates and default cleanup behavior.

## Artifacts and interpretation

A private run contains `manifest.json`, `analysis.json`, bounded memory diagnostic
exports, and `A/`, `B/`, `C/native-timeline.json`. Directories are 0700; receipts and
finished native files are 0600. Manifests retain partial state, timestamps, actual
snapshot IDs, sizes/SHA-256 hashes, gaps, budgets, tool source fingerprints and
cleanup results. C must retain all earlier native graphs.

```bash
python3 scripts/web_inspector_cli.py status "$RUN"
python3 scripts/web_inspector_cli.py cancel "$RUN"
python3 scripts/web_inspector_cli.py analyze "$RUN/C/native-timeline.json"
```

`status` reads persisted state, **not process liveness**. `cancel` creates a private
cooperative request; it is not a stop acknowledgment and never signals a PID.
SIGINT/SIGTERM also request bounded cleanup. Wait for terminal cleanup evidence.
Only completed artifacts can be retained; detach may discard an unsaved Inspector
recording. Cleanup does not force another expensive capture/export to hide a failure.
Standalone `analyze` validates native structure but cannot establish an external
process cohort from a file alone; capture-owned comparisons use admitted identities.

Successful capture/status JSON includes compact, numeric A→B/B→C/A→C shallow JS
byte deltas for LLM use without opening private exports or diagnostic reports.
Comparisons report shallow JS byte/group deltas and observed new/shared node IDs.
They do **not** report dominator retained size, inbound root paths, cumulative
allocation churn or historical allocation stacks. No explicit GC is requested;
snapshot-triggered collection and idle time are not a verified GC barrier.
Non-allowlisted class names become opaque hash tokens. Hashing is not anonymization.

Physical footprint is separate: primary totals cover the app and WebContent;
GPU/network helpers are separate and can be unavailable. Native collection
revalidates cohort identities, but successful primary values can be cached for
30 seconds. Inspect `sampleId`, `measuredAtMs`, `footprintAgeMs` and the count of
distinct samples; repeated observations are not independent measurements.

**Keep raw exports and diagnostic/analysis files local.** They can contain heap
strings, paths, session content, credentials and incidental network metadata.
Never send them to an LLM, PR, Gist or cloud-sync folder without separate review
and authorization. The tool performs no upload. Share only reviewed numeric
summaries, not arbitrary native strings or file-browser dumps.

## Bounds and failure recovery

Defaults: 120 seconds after preflight, two-second intervals before/after each
camera request, 24 native snapshots, 128 MiB per native export, 384 MiB total
native exports, at least 2 GiB free disk, and 15% system memory-free admission.
Use `capture --help` for bounded overrides. Parser hard ceilings include one
million nodes/four million edges per graph. Output paths with control characters
or unsupported lengths are rejected before capture.

These are admission/observation limits, **not a hard native memory or disk cap**.
WebKit creates automatic snapshots, serialization can be expensive, and an
in-flight operation may finish after a limit/cancellation request. Starting JavaScript
Allocations can already trigger native work before the first camera request: zero
explicit snapshot attempts is not proof of zero automatic snapshots or zero overhead.
Snapshot counts are verified from exports; the controller cannot forcibly abort WebKit safely.
Compiler preflight has its own 60-second bound, native effects 15-second bounds,
and cleanup a separate 30-second deadline. File-write failure must not skip cleanup.

| Exit | Meaning                                                                                  |
| ---- | ---------------------------------------------------------------------------------------- |
| 0    | Capture and required cleanup succeeded; or requested offline/receipt operation completed |
| 2    | Unsupported platform/tool/format or invalid command usage                                |
| 3    | Missing effective permission/native opt-in                                               |
| 4    | Target/cohort identity failure                                                           |
| 5    | Partial/invalid artifact or controller operation                                         |
| 6    | Cooperative interruption/cancellation                                                    |
| 7    | Incomplete cleanup; inspect capture outcome and cleanup fields                           |
| 8    | Resource/time budget or pressure admission failure                                       |
| 9    | Concurrent capture/existing Inspector/unsafe lock                                        |

Never retry an uncertain expensive snapshot to obtain a green receipt. Preserve
its run and diagnose it. A missing snapshot-list AX label is not proof that no
heap exists; the validated native export is authoritative. Never search personal
folders for an unknown save or overwrite an earlier artifact.

After abrupt termination, lost AX access, focus theft or incomplete cleanup,
verify the exact target manually, stop its recording if needed, disable inspection
in its About panel, and verify detach. Do not kill/reload/restart the app to make
cleanup look successful. A killed controller cannot guarantee a final manifest;
keep the last receipt and any native artifacts. The kernel releases its lock on
exit, but a remaining Inspector still blocks another capture.

Default lock/compiler cache: `~/Library/Caches/com.pivan.app/web-inspector`.
`PIVAN_WEB_INSPECTOR_STATE_ROOT` is a private fixture/test override, not a way to
bypass exclusion: concurrent callers must share the same state root. The lock
coordinates this CLI only; it cannot prevent human/other-tool interference.

## Maintainers and proof

- `scripts/web_inspector_cli.py`: command/result boundary.
- `scripts/web_inspector/controller.py`: lifecycle, budgets and receipts.
- `scripts/web_inspector/artifacts.py`: bounded offline schema/graph analysis.
- `scripts/web_inspector/safari.py` and `safari_ax.m`: the single proved public AX
  adapter, process admission and guarded native Save input. Save-browser subtrees
  are pruned; native effects recheck identity and semantic controls/ancestor rows.
- `scripts/web_inspector/model.py` and `storage.py`: policy/admission and private
  artifact/lock ownership. No app-domain or production-authority changes.

Run `python3 -m unittest scripts.tests.test_web_inspector_cli`. Portable contracts
are enrolled in hosted CI and local final validation; macOS local final validation
also compiles native syntax. Mocks are not native GUI proof. Revalidate real
isolated release and development captures after changing the native route; Memory
mode additionally needs actual Memory-only exports and cancellation cleanup, not
heap fixtures with snapshot records removed.

T1035 exercised real CLI-driven release and development exports on the version
pair above: selected A3/B6/C9, nine native graphs, two declared pauses, preserved
prior graph hashes and stable app/WebContent cohorts. Development completed all
stop/configuration-restore/revocation/detach acknowledgments in 42.7 seconds.
An earlier release cleanup race was retained as incomplete and independently
rechecked without another snapshot; its fix has a regression test. Task-local
manifests retain exact hashes, source fingerprints and process-stop evidence.
No production leak, installed-app release or historical retainer result is claimed.

T1239 additionally qualified Memory-only capture on the same Safari/macOS pair:
actual disposable development/release exports contained 31/30 in-window Memory
samples over approximately 15 seconds, one excluded leading sample each, no heap
records/requests, and successful stop/restore/revocation/detach. Both builds also
refused capture before native opt-in and completed cooperative cancellation during
recording without forcing an export. Incidental network/script/frame records were
present despite disabled corresponding selectable instruments and are counted,
not disclosed in summaries. The first strict-parser refusal is retained separately
from corrected-source captures; a prior heap-mode focus refusal likewise remains
historical evidence. These fixtures prove capture mechanics, not the safety of
profiling an already-high-memory production process or prevention of its growth.

The subsequent modal-independent native bridge was qualified separately at
`5c40f667f9738322f710e314903237be9eadea18` on isolated development and release
builds. About was closed before admission and stayed closed through capture and
cleanup. The CLI refused default-off capture; the native bridge refused
stale-identity and unknown-field requests. Rejected mutations left enabled state
unchanged. Memory-only exports
contained 31/30 in-window samples, no explicit heap requests, and complete
stop/restore/revocation/detach. Both cooperative cancellation scenarios produced
no export and acknowledged all cleanup, followed by separate native disabled
readback. Release smoke included a populated synthetic document. Owned fixtures
were stopped. This qualifies the automation path, not a production memory fix or
permission to update/restart the installed app.
