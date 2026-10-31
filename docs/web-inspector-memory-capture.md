# Opt-in native Web Inspector memory capture

Start with [memory investigation](memory-investigation.md): dependency/fix triage,
production/development setup and native-versus-JS classification. Use Inspector
only when its data can discriminate the remaining hypothesis.

## Opt-in and lifetime

On macOS 13.3+, open Pivan **About → Diagnostics → Web Inspector memory capture**,
choose **Enable Web Inspector**, then close About. In Safari's Develop menu select
this Mac, the admitted Pivan app and its main WebView. Enable Safari's developer
features in its settings if that menu is absent. Verify location/build and process
identity; do not inspect unrelated Safari tabs or another Pivan instance.

The native `WKWebView.isInspectable` property is authoritative, not a stored
preference. Closing About or Safari does not revoke it; explicit disable or process
exit does. A failed acknowledgement leaves state unknown: query again rather than
assume rollback. Inspection exposes sensitive content and code execution to a
trusted local debugger; do not leave it enabled unattended without agreement.

- **Production:** preserve the running app/sessions and the operator's chosen
  Inspector state. Enabling, recording, snapshots, disabling and restart are
  separate effects, not implied by permission to read aggregate diagnostics.
- **Development:** use an owned instance/profile on the same approved workspace
  for a representative comparison; see [setup](memory-investigation.md#set-up-production-or-development-observation).
  Separate ports/history do not isolate shared files, tasks, watcher or catalog state.
- **Automation:** the [CLI](web-inspector-cli.md) requires explicit target authority,
  native opt-in and supported Safari/macOS. Its qualified adapter is **26.6.2**;
  an engine update to 27.2 does not requalify that UI adapter. Never bypass its gates.

The bridge offers native **status** and **disable-only revocation**, bound to the
expected app birth identity; no enable command or private Inspector API exists.
Old apps lacking those commands need an authorized update, not UI scraping.

## Capture the smallest useful evidence

1. **Start with Memory only.** In Timelines, select Memory and disable JavaScript
   Allocations, Screenshots and unrelated instruments. A short category timeline
   may answer JS versus native without requesting a heap. Verify current UI labels
   and actual enabled instruments; old screenshots are not a version contract.
2. **Request heaps only for a JS ownership question.** Enable JavaScript Allocations
   and take explicit snapshots through the public snapshot control. Snapshots and
   starting allocation recording can trigger expensive native work/collection;
   an already-large production renderer is not qualified by an empty fixture test.
3. **Name lifecycle states.** Record idle baseline, completed-open, normal close
   and timed idle checkpoints around a fixed counted workload. Repeat comparable
   cycles; keep build, document/cohort, catalog, geometry/focus and allocator visible.
   The CLI observes checkpoints but does not run the workload for you.
4. **Export and validate.** Use the top-level timeline export to a new private
   location. Record actual snapshot IDs/times, instruments, gaps and cohort—not
   assumed camera-request numbers. Safari may reuse a previous save destination.
   The [offline tools](../tools/memory-analysis/README.md) validate supported graph
   formats; a successful file save or metadata-only archive is not full-graph proof.
5. **Reconcile cleanup.** Stop recording and verify the agreed final state.
   Restore/disable/detach only as authorized. The CLI normally revokes inspection;
   `--leave-enabled` skips revocation, **not** stop/restore/detach. Choose explicitly
   when the operator requires inspection to remain enabled. Preserve incomplete
   cleanup; never restart the app or repeat an uncertain capture to obtain green.

Manual uninterrupted recording can retain continuous observations. The CLI's
A/B/C heap exports require declared stop/export/resume gaps; they are **not**
continuous allocation history. See its [capture](web-inspector-cli.md#capture),
[Memory-only](web-inspector-cli.md#memory-only-observation) and
[inactive snapshot](web-inspector-cli.md#single-inactive-snapshot-archive) contracts
for exact controls, budgets, cancellation and interpretation.

## Interpreting a long-running capture

- Live/reachable JS estimates, cumulative allocations and process physical footprint
  are different metrics. Native graphics, caches and allocator capacity need not
  appear in JS accounting; neither add overlapping categories nor subtract them
  to invent an ownership total.
- An outgoing reference tree is not an inbound root path. Encoded paths/dominance
  do not certify weak/ephemeron strength, exclusive ownership or physical savings.
- Waiting is not a verified GC barrier. Record any explicit GC separately; do not
  add forced GC/pressure to make a release result appear.
- Attachment/recording/export acknowledgements are not evidence of target-data
  coverage. A timeout/controller exit cannot safely cancel work already in WebKit.
- Keep raw heaps/timelines/screenshots private: they may contain transcript strings,
  paths, credentials and incidental network data even in Memory-only mode. Publish
  reviewed numeric/static summaries, not raw exports.

## Isolated release-path acceptance protocol

When validating the capture mechanism rather than reproducing a real-workspace
incident, use an authorized task-owned release bundle or dev fixture. The
[disposable launcher](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures)
requires scratch-only workspace data; do not bypass it for a live workspace.

Qualify source/build, native app/WebContent births and WebView; verify default-off
then explicit opt-in, actual instruments/graphs, saved export continuity and agreed
cleanup. A synthetic fixture needs its own Git root with no remotes, isolated
HOME/catalog/history and auto-sync off. Fresh HOME alone does not prevent Git from
finding an enclosing repository. Fixture success proves tool mechanics, not the
safety of capturing a high-memory production target or a reproduction of its leak.

## Verified capture evidence (T1034)

T1034 demonstrated operator-assisted release Memory/heap capture and public
snapshot comparison on Safari/macOS 26.6.2. T1035/T1239/T1368 subsequently qualified
CLI heap, Memory-only and inactive-snapshot modes on that version pair, with
portable contracts and separate native acceptance. Detailed CLI behavior and
known incomplete-cleanup cases remain in [the specialist reference](web-inspector-cli.md#maintainers-and-proof).
These are historical capability checks, not current-version or production-recovery proof.

## Maintainer boundary

[`web_inspector_ops.rs`](../src-tauri/src/web_inspector_ops.rs) owns main-window
admission; [`web_inspector.m`](../src-tauri/src/web_inspector.m) uses public WebKit
APIs with runtime/selector checks. The runtime-wry 2.12.3 callback supplies borrowed
handles: the ARC adapter uses `__bridge`, not `__bridge_transfer`. Reaudit this
contract when updating dependencies. Do not enable Cargo devtools or change
`devtools: false` as a substitute for runtime opt-in.
