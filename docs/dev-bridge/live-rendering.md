# Dev bridge — Live rendering and hidden WebView

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task changes frame-dependent behavior (animation, follow, scrolling), when it needs `--present-window` or `get-rendering-status`, or when a required assertion fails although DOM assertions and captures work. Start from the [risk-selected recipe](../dev-bridge.md#risk-selected-smoke-recipe): if the required assertions pass quietly, none of this page is needed.

## Explicitly authorized visible window

**`--present-window`** (explicitly authorized visible runs, T1515) makes only the development window visible and focused without background throttling; it may take focus. The receipt records `presentWindow`. Readiness still does not prove visibility: use the read-only [rendering observation](#bounded-rendering-observation-development-only), then the scenario assertions and captures. `scroll-selector` emits a synthetic scroll and is not a read-only substitute.

## Bounded rendering observation (development-only)

`get-rendering-status` observes actual `requestAnimationFrame` callbacks without
layout reads, DOM events, focus/show/scroll/resize, application writes or worker starts.
It requires an expected native About identity; verify the launcher receipt first,
not merely whichever app answers a port:

```bash
PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-about-info > "$EVIDENCE/expected-about.json"
# Compare workspace, development mode, instance, Vite/bridge ports and owned PID
# with the receipt; retain HMR port, source/dirty inputs and config separately.
PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250
```

The file accepts the saved `get-about-info` envelope or a plain identity object.
The required exact tuple is `pid`, absolute `workspaceRoot`, `buildMode`,
`devInstanceId`, string `devPort`/`devBridgePort`, and `commitSha` (string/null).
The native About route is read before and after the sample. Missing fields refuse;
mismatch refuses rather than targeting another instance. A PID is not a process-birth
identity; receipt ownership is still necessary. About's compiled SHA (even `-dirty`)
is not an inventory of dirty/HMR inputs or proof of artifact equivalence.

Raw request: `{"type":"get-rendering-status","expectedIdentity":{...},"sampleMs":250,"responseTimeoutMs":10000}`.
Sample default250ms; integer range1..1000ms. The independent deadline is sample+5000ms
for both identity reads and sampling; transport timeout must leave at least500ms
headroom (maximum60000ms). The wrapper uses10000ms. One observation may be active
per bridge hook; overlap returns `busy`. Timers and queued frames are cleared on
settlement, failure and hook teardown. No recurring monitor is installed. Late
native responses are ignored after settlement; an already-admitted About read cannot
be cancelled natively. A frozen/suspended JS event loop can delay all JS timers;
HTTP504 remains an unknown acknowledgement, never an inferred rendering result.

Result fields: `status`, `reason`, `sampleMs`, `callbackCount`, `elapsedMs` (actual
sample interval, null if incomplete), `before`/`after` visibility/focus, and
`expectedIdentity`/`observedIdentity`/`finalIdentity` (null if unavailable).
`progress` and `stalled` both complete the **observation** (`ok:true`), not a smoke
assertion. `stalled` means no callbacks in the interval, including visible/focused
stalls; hidden/unfocused can still progress. `unsupported`, `invalid-input`,
`identity-unavailable`, `identity-mismatch`, `timeout`, `cancelled`, `unavailable`
and `busy` return `ok:false`/HTTP409. Zero is never used as unsupported success.
Production capture-only continues to reject the command; production full-smoke
frontend also refuses it. Old runtimes report unsupported/unknown, not telemetry.

Callbacks prove scheduling during that sample only: not physical presentation,
smoothness, trusted input, future progress or changed/adjacent scenario correctness.
Preserve the original409/504 body and distinguish identity, transport and rendering
failures. Do not automatically present/relaunch/retry to turn a result green.

## Hidden WebView diagnosis and recovery

Use this sequence for a failed required invariant, including a live interaction that
stalls on macOS. First distinguish that failure from an optional hidden/zero-frame
observation: if the required assertions pass quietly, report the telemetry limit and
finish without presentation escalation. Keep original assertions unchanged; a screenshot
or forced layout cannot certify frame-dependent behavior.

### Evidence layers

| Observation                                                       | Proves                                                                                  | Does not prove                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `health`; `wait-health`; disposable receipt plus `get-about-info` | Transport; frontend command completion; verified instance/workspace/ports and owned PID | Visible or frame-producing WebView                                  |
| `get-dom-stats`, layout geometry, `dispatch`, `scroll-selector`   | DOM/state, synchronous layout or explicit offset/event mutation                         | A scheduled animation callback or live follow executed              |
| `capture-self` and inspected PNG                                  | Current DOM-rendered appearance of the targeted app                                     | Native presentation, trusted input or live frame progress           |
| Real frame callbacks and scenario assertions                      | Observed frame progress and the exercised behavior, such as resize-follow/pause/resume  | Every interaction, or correctness in another instance/configuration |

CSS/HTML-hidden elements, `document.visibilityState`, `document.hasFocus()`, native app-hidden/on-screen facts and actual frame progress are separate observations. Nonzero geometry or an on-screen native window guarantees none of the others. Stock `get-dom-stats` uses element hidden/style checks and DOM counts; its `visible` fields are not document visibility telemetry. Stock `get-window-bounds` reads geometry only. `scroll-selector` now returns `documentVisibility` alongside geometry; it still emits a synthetic scroll even when offsets are omitted. The development-only `get-rendering-status` provides bounded actual callbacks and document focus/visibility without events. There is no stock native present/show/focus endpoint or arbitrary-JavaScript evaluator. Do not invent one via `raw`.

### Bounded decision sequence

1. **Identify the failed required invariant, then bind its instance.** Apply the [risk-selected recipe](../dev-bridge.md#risk-selected-smoke-recipe): compare changed risks, incoming impact and demonstrably unchanged source-qualified evidence before selecting more smoke. Name the actual failed static/layout, live, identity or integration assertion; optional telemetry alone is not that failure. Record source revision and dirty/temporary diagnostic changes, expected scenario and exact failed assertion, workspace/profile, instance, all three ports and receipt/app identity. Use the [disposable launcher](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures) for synthetic fixtures, with task-resolved evidence/disposable storage when managed. Read its receipt, launch/readiness logs and `about.json`. Backend health alone is insufficient. An identity mismatch or occupied port is not a rendering failure: do not drive/kill the occupant; choose a fresh instance and unused port triple only after inspecting the refusal and partial allocation.
2. **Use existing commands to isolate the layer.** Against the verified full development bridge, collect bounded state/DOM and preserve original result bodies, status codes and logs in evidence. For example, with `BRIDGE_PORT` set to that instance's bridge port:
   ```bash
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh wait-health 60000
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-about-info
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-state
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-dom-stats
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh raw '{"type":"get-window-bounds"}'
   ```
   Use semantic commands for the actual interaction, then [capture and inspect](../dev-bridge.md#screenshot-capture) its DOM appearance. With a Session Write preview present, `raw '{"type":"scroll-selector","selector":".pi-code-preview"}'` on the same wrapper/port returns geometry and `documentVisibility` without setting offsets (it still dispatches scroll). Choose the actual scenario's target; a missing selector is not a hidden-document diagnosis. Keep CSS/scroll/layout results separate from the failed live invariant. Only when required frame progress or a scheduling hypothesis is relevant, use `PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250` after comparing saved expected About to the receipt; retain bounded real-frame/focus results with tested source/configuration. Observation completion, hidden/zero callbacks and unavailable telemetry do not themselves decide the scenario. On older runtimes record **unavailable**, not inferred values. New instrumentation or native controls remain separately scoped work.
3. **Separate noise and permission gates.** Provider/model/startup failures need their own original diagnostic; do not start a provider worker merely to seed UI data. Use deterministic synthetic fixtures for UI invariants or a local command such as `/name` when testing that path. Fixture-only banners (for example, missing task-created-channel provenance) are not real task controls or evidence that follow failed; fixtures also cannot authorize a real Start. A mocked frame clock is useful regression coverage, never a replacement for live frame-dependent assertions. A native permission refusal is a separate gate: do not add permissions, change TCC/Accessibility/Screen Recording or switch to an alternate bypass. DOM self-capture does not need Screen Recording.
4. **Try only supported, hypothesis-driven recovery.** Correct a proven fixture/selector/readiness/identity mistake and re-exercise the unchanged assertion. If launch state is suspect and relaunch is authorized, retain evidence, stop only the owned instance through its live supervisor, then use a fresh disposable instance with distinct free ports and verify readiness/identity again. Never restart the operator app or kill by stored PID/name. Fresh launch is an isolation experiment, not a promised visibility fix. One unchanged retry needs evidence of transient timing/infrastructure; deterministic failures need diagnosis, not reruns to green. Stop unchanged loops and stop when no useful safe hypothesis remains; keep missing frame telemetry and unsupported recovery explicit.
5. **Escalate only the unresolved required invariant after supported investigation.** If required assertions passed, finish quietly with exact limits, not a manual-visibility handoff. Otherwise name the still-failed invariant and why missing live/native evidence is necessary. Request manual visibility of the exact owned dev instance only when that is the supported next hypothesis and current policy permits seeking it, or an explicitly accepted fallback/blocker under the active task policy. Include instance/workspace/ports and current live ownership (or that it was stopped), tested revision/configuration, failed assertion, attempts/results, original error/log/DOM and inspected capture references, unavailable telemetry and the exact next action. Manual visibility alone is not a pass or an accepted fallback: after it changes, recheck the same failed scenario assertions (for changed follow: real resize/growth/follow, scrollback-pause, bottom-resume and adjacent outer-scroll behavior). Failed required smoke still blocks delivery unless the applicable authority explicitly accepts a disposition; do not silently substitute static evidence. Retain original failures even after recovery.

### Observed macOS case and remaining gap (T1513)

T1513 (2026-11-03) obtained working stock capture/dispatch/scroll/layout while temporary read-only diagnostics reported a hidden, unfocused document with zero animation callbacks. Native inspection separately reported app-hidden false and a main window on-screen; that did not prove WebView visibility. The live follow owner, [`useToolPreviewFollow.ts`](../../src/features/session-interaction/hooks/useToolPreviewFollow.ts), schedules `requestAnimationFrame` and reacts to `ResizeObserver`; its [unit tests](../../src/__tests__/PiToolPreviewFollow.test.tsx) stub those clocks/metrics and do not certify macOS rendering. A temporary native `window.show` experiment failed with HTTP `409`, `core:window:allow-show`; this was not a stock bounds/capture command, and no permission bypass was used. No operator clicking was established as the cause.

The base [`tauri.conf.json`](../../src-tauri/tauri.conf.json) sets `backgroundThrottling: "disabled"`, but [`launch-dev.sh`](../../launch-dev.sh) omits it in its generated replacement window array. A fresh diagnostic run explicitly retaining that setting still produced hidden/zero-frame live-follow failure: omission is not a sufficient explanation or proven fix. A later fresh run combining temporary startup `visible=true`, `focus=true`, `alwaysOnTop=true` and disabled throttling reported visible/focused state and **16 real frame callbacks**. Unchanged Edit/Write resize-follow, manual pause and resume assertions then passed without manual operator action; subsequent cap/Debug checks passed too. Original failures were retained and temporary source edits removed.

Those `get-dom-stats` visibility/focus/frame fields and startup edits were **temporary T1513 diagnostics**, not shipped fields on that command. T1515 subsequently adds the explicit disposable `--present-window` startup option described above; it is not a runtime show/focus endpoint or a guarantee of frame progress. The later `scroll-selector.documentVisibility` readback is supported, but is not a frame-progress probe. The combined result isolates neither a sole causal flag nor a universal fix, and is not a copy-paste recovery step. T1520 adds the bounded `get-rendering-status` observation, not launch-config parity or a universal visibility fix; this recipe grants no code/config/capability changes. If the opt-in still does not produce visible live progress, report that boundary honestly rather than promising presentation or silently substituting static evidence. Preserve the source task's durable evidence summary; expiring local logs are not a new smoke pass for this documentation.

## Native snapshot feasibility decision (T1520)

**Defer replacement; retain labeled `self-dom`.** Current capture uses html2canvas
with clone-only color normalization, then the native PNG validator/atomic writer;
it is DOM reconstruction, not WebKit/native pixels. Unsupported CSS, canvas/media
and color reproduction can differ from the real viewport. Native feasibility here
is source/API inspection, **not an implemented or tested snapshot**.

- Existing `web_inspector_ops.rs::inspect` dispatches `with_webview` to the UI thread
  and borrows Wry's native WKWebView handle. This is a plausible integration seam,
  not a new capture capability or permission grant.
- Public WebKit `WKWebView.h` declares `takeSnapshotWithConfiguration:completionHandler:`
  on macOS10.13+, returning an NSImage or NSError asynchronously. The installed SDK
  marks the view/completion UI-actor-bound. `WKSnapshotConfiguration.h` documents a
  rect contained within view bounds, width in points/device scaling, and optional
  `afterScreenUpdates` (10.15+, defaultYES). A future adapter must dispatch on the
  main thread, keep ownership valid until completion and avoid blocking that thread;
  use bounded acknowledgement, error/late-completion handling and atomic PNG publication.
- This targets the WebView viewport, not desktop/window chrome or a CSS-selector
  subtree. Converting DOM selector geometry to clipped/scaled native coordinates
  would need a separately reviewed contract. No offscreen/full-document/hidden-view
  guarantee follows from the header's **visible viewport** contract.
- Native WebKit rasterization may better match supported CSS/color/composited content
  than html2canvas, but canvas, video/protected media, color profiles, hidden/offscreen
  timing, scale and stalled-renderer results are **untested**. A snapshot still cannot
  prove live scenario progress, trusted input or every production artifact.
- A future experiment must bind the same caller/window/native identity, output path,
  method label and errors, with no desktop capture/TCC, show/focus or arbitrary native
  invoke expansion. An in-process API is not evidence of macOS permission behavior.
  Adding/expanding Objective-C completion/encoding support is outside this ticket.
  Do not silently fall back and label DOM reconstruction native; preserve failures
  and request any necessary accepted fallback under active smoke policy.

Evidence: current native inspection/screenshot source and local Xcode SDK public
`WKWebView.h`/`WKSnapshotConfiguration.h` inspected; no snapshot call, new dependency,
permission/configuration or capture replacement was introduced. A separate bounded
native experiment could establish fidelity/visibility before any adoption decision.

### Comparison with the Garmin Trainer recipe

Pivan's `capture-self` is DOM reconstruction, not a native snapshot. The separate
[Garmin Trainer (E0007) recipe](https://github.com/codexa-bh/ai-garmin-trainer/blob/main/docs/dev-bridge.md#ordinary-artifact-isolated-scenario)
delivers nonactivating, hydrated real-app actions and native captures under its own
admission contract. That supports the quiet-first principle, not Pivan capability
parity: do not copy its controller commands, infer native proof from a Pivan PNG or
assume either route proves trusted input, real services or normal installed behavior.
