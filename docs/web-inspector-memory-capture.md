# Opt-in native Web Inspector memory capture

## Validation status

T1034 verified the release-build path with an isolated app on macOS 26.6.2
(build 25G83), Safari 26.6.2 and WebKit build 21624.5.1.11.3. Operator-assisted
Safari checks demonstrated external default-off, explicit discovery/attachment,
actual Memory recording and heap graphs, snapshot comparison/reference expansion,
and runtime disable closing the Inspector and removing its Safari target.
Development smoke additionally covered About close/reopen and repeated controls.

This is capability proof, **not** a reproduced production leak, an installed-app
test, or authorization to publish/install/restart. That T1034 session lacked
Accessibility trust, so the operator drove native Inspector controls. Raw captures
remain local-only; see [verified evidence](#verified-capture-evidence-t1034).

T1035 adds an [opt-in CLI capture and offline analysis workflow](web-inspector-cli.md)
using proved public Accessibility APIs. It automates native A/B/C exports, target
admission and cleanup without enabling inspection or restarting the app. Its
explicit export pauses differ from the continuous manual protocol below.
The CLI also has a [single inactive snapshot archive](web-inspector-cli.md#single-inactive-snapshot-archive)
mode, without allocation tracking: exported envelope/header inspection and a
separate bounded reference-query handoff are not full-graph/leak/prevention proof.

## Opt-in and lifetime

On macOS 13.3+ open **About → Diagnostics → Web Inspector memory capture**.
Choose **Enable Web Inspector**, then use Safari's Develop menu to select this
Mac, the isolated Pivan app and its main WebView. Safari versions differ; enable
Safari's web-developer features in its settings if the Develop menu is absent.
Opening an inspector is a Safari action, not a success inferred from a Pivan
button. Confirm the inspected location and app identity before recording.

The native WKWebView `isInspectable` property is authoritative. Pivan queries it
when About opens and after explicit enable/disable. It is not a stored preference:
access lasts until **Disable Web Inspector** or process exit. Closing About does
not revoke it; closing Safari alone does not revoke it. A failed acknowledgement
means state is unknown, not rolled back: refresh/reopen About to query it.

Only the main WebView is targeted. Unsupported platforms return unavailable.
The default context menu stays suppressed. No inspector network endpoint, private
WebKit inspector method, bridge enable command, dependency upgrade,
relaunch, session closure or forced GC is added. For automated capture, the
loopback bridge exposes native status and **disable-only** revocation bound to the
expected app birth identity. These do not enable inspection or depend on About;
after opting in, close the dialog and let the CLI handle admitted-capture cleanup.
This requires an app with the new native bridge commands; older apps are not
silently handled through UI scraping. Inspection lets a trusted local
debugger read sensitive content and execute code; never enable it unattended.

## Isolated release-path acceptance protocol

The numbered steps describe the manual continuous-recording protocol. The
[CLI checkpoint protocol](web-inspector-cli.md#capture) instead stops/exports/resumes
and records native gaps; do not claim those gaps are continuous allocation history.

Do not use or restart the operator's installed app. Build the reviewed task head
in its source worktree using the normal production build path, then launch only
that task-owned bundle with a fresh HOME, synthetic workspace and isolated ports.
The [production smoke helper](dev-bridge.md#production-build) can select an exact
bundle with `PIVAN_PROD_APP_PATH`; it must never resolve the installed app for this
exercise. Keep HOME, logs and repository roots in task scratch, scrub credentials,
and retain app/process identity. Full-control smoke is only for this disposable
fixture, never the live production app. Stop only the owned process afterward.

**Git isolation is essential.** Initialize a fixture-local Git repository with no
remotes and verify `git -C <fixture> rev-parse --show-toplevel` equals the canonical
fixture root. Otherwise Git can discover the enclosing real workspace even with
an isolated HOME. Keep repository/worktree catalog roots inside scratch as well.
Preseed the scratch HOME's `Library/Application Support/com.pivan.app/workspace-auto-sync.json`
with schema version 1, revision 0 and `workspaces: {"<absolute-fixture-root>": false}`.
The production smoke helper seeds `workspace.json` before startup, which would
otherwise look like a legacy selection and migrate automatic sync to enabled.
This is fixture preparation, not a change to operator settings or a security sandbox.

1. Record source SHA and dirty status, release/debug mode, bundle path/identifier,
   app PID/birth identity, WebView URL, macOS build, Safari version and WebKit
   version if exposed. Record unavailable version fields as unavailable.
2. Before opt-in, confirm native disabled status **and** Safari cannot discover or
   attach to this exact target. After opt-in, select the correct target and verify
   its location/build. Do not inspect unrelated Safari tabs or operator windows.
3. In **Timelines**, use the pencil beside **Enabled Timelines** to select
   **Memory** and **JavaScript Allocations**; omit Screenshots/unneeded instruments
   to reduce overhead and export size. Uncheck **Stop recording once page loads**.
   Start recording; the square Stop control indicates an active recording. Keep it
   running throughout A/B/C. Record actual instrument names/formats: screenshots
   alone are not heaps.
4. Capture **A** after a stated idle/settle interval. Repeat a counted synthetic
   workload, then capture **B**. Repeat the identical count, return to the same UI
   state and settle again for **C**. For a no-provider fixture, use a fixed count
   of About open/close and synthetic-file view cycles. It proves capture mechanics,
   not reproduction of the reported long-running parallel-session growth.
5. Take explicit snapshots with the **camera beside Import above Snapshot List**.
   Automatic snapshots may also appear; record exact IDs/times, not assumed
   consecutive numbers. After C, stop and use the **top-level Export** to save the
   whole timeline as JSON. Verify the save destination: Safari may reuse an old
   filename/location. The opposing-arrows **Compare Snapshots** control accepts
   two snapshots; Instances groups expand into objects and outgoing references.
   An outgoing object tree is **not** itself an inbound retainer/path-to-root proof.
6. Record any explicit GC control actually used. For T1034, no explicit GC command
   was requested, and forced-GC control availability/snapshot-triggered collection
   was not verified. Comparable idle settles were used; waiting does not prove GC.
   Inspect surviving objects/references and document any missing inbound-root view.
7. Disable in Pivan and verify native false, external target removal/refusal and
   whether an attached inspector detaches. On the tested version the Inspector
   closed and its Safari target disappeared. Fresh release process startup also
   returned disabled; verify this again when changing framework/tool versions.

Keep a local manifest with capture timestamps, A/B/C IDs, workload counts, settle
and GC method, process/cohort identities, units, artifact paths and checksums.
Keep raw heaps/timelines under task scratch; they can contain transcripts, tokens,
paths and secrets. Use disposable synthetic inputs by default. Inspect/redact
screenshots before attaching only safe summaries/assets to a PR. Never upload raw
production heaps without separate explicit authorization.

## Verified capture evidence (T1034)

- Source: `de47a38cb5790e259c9a768a83cf62ad11fc19bc`, release build, app 0.1.46.
  Scratch config changed only product/bundle/window identity to **Pivan T1034 Capture**,
  `com.pivan.app.t1034.capture`; main label and `devtools: false` were preserved.
  WebView: `pivan://localhost`, Inspector target `page-9`.
- Corrected fixture app identity: `18161:13920392339504`; verified WebContent:
  `18177:13920395190268`. Fresh HOME, fixture-local Git, no remotes, empty scratch
  repository/worktree roots, automatic sync off and no provider sessions.
- A: **Page Snapshot 6**, 40.062741s; B: **25**, 232.182458s; C: **44**, 420.244626s
  from recording start. Each B/C workload used ten About close/reopen cycles
  (0.2s closed, 0.5s open) and a ten-second idle settle. Human capture latency adds
  further idle time. A's displayed Size/Live Size was 5.86/5.80 MB; do not substitute
  exported JSON file length for heap bytes or treat later Live Size as immutable.
- Native timeline: **839 Memory records, 44 heap snapshots, no pause intervals**.
  Exported Memory category keys are `javascript`, `jit`, `images`, `layers`, `page`
  and `other`; zero values in one sample do not establish universal category absence.
  JSON contains schema-v3 heap graphs with nodes/edges, not just aggregate metrics.
- Full native export: 200,005,428 bytes, SHA-256
  `978f92358a6ebaf6e1efb9b1971d2c96cb03aa79a0dd84daf69a196aadb55716`.
  Exact extracted graph strings: A
  `75e200450018b4ad7677c5214feee41c2f14cf818777570d937c70070d9dabc6`, B
  `c9097f21b025b7eb2894fb77e36e16d02e37106e3fec9c21ea49c3adbffee7f8`, C
  `37aa816e39c93e664d605b1bf05220dc972b8403bdf18fac2a990df76d2c608a`.
- Local inventory: task scratch `release-isolated-02/` holds native `captures/`,
  `export-summary.json`, `selected-heaps-summary.json`, workload B/C command/timestamp
  logs, About/cohort/tool-version evidence and process-stop receipt. No raw export
  or heap is committed/uploaded. The inspected PR UI assets contain only controls,
  status and privacy/lifetime warnings.
- Comparison and expanded object-reference navigation were demonstrated on an
  earlier run of the same build/tool version. Its missing fixture Git boundary
  exposed real parent-workspace diagnostic metadata; those captures are **not**
  synthetic-only acceptance evidence. The old full export was subsequently
  overwritten by the operator's replacement export; old hashes/summaries and
  extracted graphs remain private. The corrected A/B/C export above is authoritative.
  A dedicated inbound-retainer/path-to-root panel was not demonstrated.
- Post-capture physical footprint was measured separately (kB): backend 26,274,
  WebContent 163,778, GPU 153,778, networking 6,017; primary total 190,052 excludes
  auxiliary helpers. These are not Inspector heap totals or a production leak result.
- After final capture, the operator confirmed **Disable Web Inspector** closed the
  attached Inspector and removed the target from Safari. Native disabled readback
  was captured, then only the identity-verified fixture process was stopped.

## Interpreting a long-running capture

For separately authorized real investigations, repeat captures around the same
counted serial/parallel session and streaming/tool-output workload. Record active
versus completed sessions and retained UI state; do not compare unlike workloads
or changed WebContent cohorts as though they were one run.

Use the existing [memory diagnostic export](dev-bridge.md#production-memory-diagnostic-export)
for **verified physical footprint** and stable process identities. Record backend,
WebContent, GPU/network helpers and provider children separately. Unavailable
metrics are not zero; RSS is not a replacement for physical footprint.

- **Retained/live bytes** describe reachable/live allocations at a capture; use
  surviving objects and retainer paths for a source-owner hypothesis.
- **Cumulative allocations** measure churn and may rise while live memory stays
  bounded. Growth alone is not proof of retention.
- **RSS/physical footprint** are OS process metrics, not JavaScript heap size.
  Native WebKit caches, graphics/backing stores, allocator overhead and helpers
  need not appear in Inspector's JavaScript accounting.
- Record the categories the current tool actually exposes. Do not promise that
  Inspector totals reconcile exactly with process footprint, or that a plateau
  proves a leak. Inspection itself adds memory and changes timing/GC.

Instruments is complementary for native attribution, not a guaranteed fallback.
Prior Pivan work encountered SIP/restricted-process denial attaching to WebContent;
MallocStackLogging propagation was inconclusive. Do not weaken SIP, entitlements
or signing, run root profiling, or promise allocation stacks are available. Record
attach denial and request a separately authorized investigation when necessary.

## Maintainer boundary

`web_inspector_ops.rs` owns main-window admission and acknowledged native calls;
`web_inspector.m` uses only the public WebKit property with runtime/selector checks.
The Objective-C declaration supports older SDKs without pretending the runtime API
exists on older systems. The locked tauri-runtime-wry 2.12.3 `WithWebview` borrows
native handles via `Retained::as_ptr`, with scoped runtime owners keeping them alive
through the callback. The ARC boundary borrows only the view with `__bridge`; it
must not consume a transferred +1 reference. Recheck this ownership contract when
updating Tauri/runtime dependencies.

Both `tauri.conf.json` and the replacement window array in `launch-dev.sh` specify
`devtools: false`. Do not enable the Cargo devtools feature as a substitute for a
runtime opt-in gate. UI state is a dialog-local projection; no Redux/localStorage
preference or shared secondary authority is introduced.
