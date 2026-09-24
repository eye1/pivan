# Opt-in native Web Inspector memory capture

## Validation status

T1034 implementation is **not yet release-certified**. Isolated development smoke
verified native default-off, enable, About close/reopen and disable readback on
macOS 26.6.2. Safari discovery/attachment, disconnect, Memory timeline and A/B/C
heap captures remain a **manual acceptance gate**: the executing session's
non-prompting Accessibility trust check returned false. No release-equivalent
app or production incident capture has been certified. The recipe below is the
capture protocol to verify, not a claim that these captures already exist.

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
WebKit inspector method, production bridge mutation command, dependency upgrade,
relaunch, session closure or forced GC is added. Inspection lets a trusted local
debugger read sensitive content and execute code; never enable it unattended.

## Isolated release-path acceptance protocol

Do not use or restart the operator's installed app. Build the reviewed task head
in its source worktree using the normal production build path, then launch only
that task-owned bundle with a fresh HOME, synthetic workspace and isolated ports.
The [production smoke helper](dev-bridge.md#production-build) can select an exact
bundle with `PIVAN_PROD_APP_PATH`; it must never resolve the installed app for this
exercise. Keep HOME, logs and repository roots in task scratch, scrub credentials,
and retain app/process identity. Full-control smoke is only for this disposable
fixture, never the live production app. Stop only the owned process afterward.

1. Record source SHA and dirty status, release/debug mode, bundle path/identifier,
   app PID/birth identity, WebView URL, macOS build, Safari version and WebKit
   version if exposed. Record unavailable version fields as unavailable.
2. Before opt-in, confirm native disabled status **and** Safari cannot discover or
   attach to this exact target. After opt-in, select the correct target and verify
   its location/build. Do not inspect unrelated Safari tabs or operator windows.
3. Capture the actual native Memory timeline and comparable JavaScript heap or
   allocation snapshots using controls available in that Safari version. Record
   actual tab/category names and export formats; screenshots alone are not heaps.
4. Capture **A** after a stated idle/settle interval. Repeat a counted synthetic
   workload, then capture **B**. Repeat the identical count, return to the same UI
   state and settle again for **C**. For a no-provider fixture, use a fixed count
   of About open/close and synthetic-file view cycles. It proves capture mechanics,
   not reproduction of the reported long-running parallel-session growth.
5. If the tool exposes collection, record the exact GC control and when used;
   otherwise state **no forced GC available**, keep settle intervals comparable
   and do not infer collection from waiting. Demonstrate supported snapshot
   comparison and retainer/reference navigation, recording limitations explicitly.
6. Disable in Pivan and verify native false, external target removal/refusal and
   whether an attached inspector detaches. Repeat a fresh process to verify
   default-off. This external behavior is pending verification, not guaranteed by
   a frontend boolean.

Keep a local manifest with capture timestamps, A/B/C IDs, workload counts, settle
and GC method, process/cohort identities, units, artifact paths and checksums.
Keep raw heaps/timelines under task scratch; they can contain transcripts, tokens,
paths and secrets. Use disposable synthetic inputs by default. Inspect/redact
screenshots before attaching only safe summaries/assets to a PR. Never upload raw
production heaps without separate explicit authorization.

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
exists on older systems. The locked tauri-runtime-wry 2.11.1 `WithWebview` transfers
three +1 native references; the ARC boundary consumes all three exactly once.
Recheck this ownership contract when updating Tauri/runtime dependencies.

Both `tauri.conf.json` and the replacement window array in `launch-dev.sh` specify
`devtools: false`. Do not enable the Cargo devtools feature as a substitute for a
runtime opt-in gate. UI state is a dialog-local projection; no Redux/localStorage
preference or shared secondary authority is introduced.
