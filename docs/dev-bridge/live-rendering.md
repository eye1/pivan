# Dev bridge — Live rendering and hidden WebView

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task changes frame-dependent behavior (animation, follow, scrolling), when it needs `--present-window`, `get-rendering-status` or a [real app switch](#real-app-switch), or when a required assertion fails although DOM assertions and captures work. Start from the [risk-selected recipe](../dev-bridge.md#risk-selected-smoke-recipe): if the required assertions pass quietly, none of this page is needed.

## Explicitly authorized visible window

**`--present-window`** (explicitly authorized visible runs) makes only the development window visible and focused without background throttling; it may take focus. The receipt records `presentWindow`. Readiness still does not prove visibility: use the read-only [rendering observation](#bounded-rendering-observation-development-only), then the scenario assertions and captures. `scroll-selector` emits a synthetic scroll and is not a read-only substitute.

## Real app switch

For behavior that depends on leaving Pivan and coming back. The bridge cannot switch
apps, so drive the switch from a scratch helper outside the app; do not add a bridge
route or patch source for it. The helper uses Accessibility because AppKit activation
or `hide` from outside can be refused or have no effect.

**Before running.** It takes focus: get explicit authorization for the exact owned
disposable instance, launched with `--present-window`. Never target the installed app.
The helper needs Accessibility access that its host already has. If it is missing,
report that and stop; do not prompt for or change permissions.

Save as `app-switch.swift` in task scratch and compile with `/usr/bin/swiftc`:

```swift
import AppKit
import ApplicationServices

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 5, let pid = Int32(args[1]), let quiet = Double(args[4]),
      ["switch", "minimize", "back"].contains(args[3]),
      let app = NSRunningApplication(processIdentifier: pid),
      app.executableURL?.resolvingSymlinksInPath()
        == URL(fileURLWithPath: args[2]).resolvingSymlinksInPath(),
      let finder = NSRunningApplication
        .runningApplications(withBundleIdentifier: "com.apple.finder").first
else { fail("usage: pid executable switch|minimize|back quiet-seconds (owned app only)") }
guard AXIsProcessTrusted() else { fail("no Accessibility access") }

let inputs: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown]
guard !inputs.contains(where: {
    CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) < quiet
}) else { fail("desktop in use; focus not changed") }

func front() -> pid_t? { NSWorkspace.shared.frontmostApplication?.processIdentifier }

func set(_ element: AXUIElement, _ attribute: String, _ value: Bool) {
    let flag: CFBoolean = value ? kCFBooleanTrue : kCFBooleanFalse
    guard AXUIElementSetAttributeValue(element, attribute as CFString, flag) == .success
    else { fail("could not set \(attribute)") }
}

let action = args[3]
let target = action == "back" ? app : finder
let expected = action == "back" ? finder.processIdentifier : pid
guard front() == expected else { fail("unexpected app in front; focus not changed") }

let owned = AXUIElementCreateApplication(pid)
if action != "switch" {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(owned, kAXWindowsAttribute as CFString, &value) == .success,
          let windows = value as? [AXUIElement], windows.count == 1
    else { fail("expected exactly one owned window") }
    set(windows[0], kAXMinimizedAttribute, action == "minimize")
}
set(AXUIElementCreateApplication(target.processIdentifier), kAXFrontmostAttribute, true)

let deadline = Date(timeIntervalSinceNow: 3)
while front() != target.processIdentifier && Date() < deadline {
    RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.03))
}
guard front() == target.processIdentifier else { fail("front app did not change") }
print("\(action): testPid=\(pid) frontPid=\(target.processIdentifier)")
```

`PID` is the receipt's `appPid`, verified against About; `EXE` is the absolute path of
that instance's debug executable. The helper refuses unless the test app is already
frontmost, and nothing in it brings the app forward. Bring the owned window to the front
yourself (a click on that window), confirm the front process is `PID`, then run:

```bash
started=$(date +%s)
"$HELPER" "$PID" "$EXE" switch 6    # or: minimize
# observe with get-rendering-status
"$HELPER" "$PID" "$EXE" back $(( $(date +%s) - started ))
# observe again, then run the scenario assertions
```

`switch` only deactivates the app: the WebView can stay visible if the window is not
covered. Use `minimize` when the scenario needs a hidden WebView, and confirm that it
became hidden. The last argument
is how long there must have been no key or mouse press; on `back` it spans the whole
time away. If the helper refuses, do not retry over the operator's input; after a
partial step, inspect which app is in front before doing anything else.

Report the helper's front-app result separately from WebKit's visibility and frame
count. `focused` can remain true in a hidden WebView, so it does not show that the
app was left. A switch proves neither trusted input nor a correct first frame.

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

CSS/HTML-hidden elements, `document.visibilityState`, `document.hasFocus()`, native app-hidden/on-screen facts and actual frame progress are separate observations. Nonzero geometry or an on-screen native window guarantees none of the others. Stock `get-dom-stats` uses element hidden/style checks and DOM counts; its `visible` fields are not document visibility telemetry. Stock `get-window-bounds` and `set-window-bounds` return native outer geometry in `bounds` (physical px, the window's position and size) and, alongside it, `layout` in CSS px: `viewportWidth` (window inner width) and `layoutWidth` (rendered width of `.app-shell`, the root layout whose minimum comes from `body`; `null` when absent). `set-window-bounds` measures after its settle delay. Use `layout` to see whether a resize narrowed the app; it is not a visibility or focus signal. `scroll-selector` returns `documentVisibility` alongside geometry; it still emits a synthetic scroll even when offsets are omitted. The development-only `get-rendering-status` provides bounded actual callbacks and document focus/visibility without events. There is no stock native present/show/focus endpoint or arbitrary-JavaScript evaluator. Do not invent one via `raw`.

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
   Use semantic commands for the actual interaction, then [capture and inspect](screenshots.md#screenshot-capture) its DOM appearance. With a Session Write preview present, `raw '{"type":"scroll-selector","selector":".pi-code-preview"}'` on the same wrapper/port returns geometry and `documentVisibility` without setting offsets (it still dispatches scroll). Choose the actual scenario's target; a missing selector is not a hidden-document diagnosis. Keep CSS/scroll/layout results separate from the failed live invariant. Only when required frame progress or a scheduling hypothesis is relevant, use `PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250` after comparing saved expected About to the receipt; retain bounded real-frame/focus results with tested source/configuration. Observation completion, hidden/zero callbacks and unavailable telemetry do not themselves decide the scenario. On older runtimes record **unavailable**, not inferred values. New instrumentation or native controls remain separately scoped work.
3. **Separate noise and permission gates.** Provider/model/startup failures need their own original diagnostic; do not start a provider worker merely to seed UI data. Use deterministic synthetic fixtures for UI invariants or a local command such as `/name` when testing that path. Fixture-only banners (for example, missing task-created-channel provenance) are not real task controls or evidence that follow failed; fixtures also cannot authorize a real Start. A mocked frame clock is useful regression coverage, never a replacement for live frame-dependent assertions. A native permission refusal is a separate gate: do not add permissions, change TCC/Accessibility/Screen Recording or switch to an alternate bypass. DOM self-capture does not need Screen Recording.
4. **Try only supported, hypothesis-driven recovery.** Correct a proven fixture/selector/readiness/identity mistake and re-exercise the unchanged assertion. If launch state is suspect and relaunch is authorized, retain evidence, stop only the owned instance through its live supervisor, then use a fresh disposable instance with distinct free ports and verify readiness/identity again. Never restart the operator app or kill by stored PID/name. Fresh launch is an isolation experiment, not a promised visibility fix. One unchanged retry needs evidence of transient timing/infrastructure; deterministic failures need diagnosis, not reruns to green. Stop unchanged loops and stop when no useful safe hypothesis remains; keep missing frame telemetry and unsupported recovery explicit.
5. **Escalate only the unresolved required invariant after supported investigation.** If required assertions passed, finish quietly with exact limits, not a manual-visibility handoff. Otherwise name the still-failed invariant and why missing live/native evidence is necessary. Request manual visibility of the exact owned dev instance only when that is the supported next hypothesis and current policy permits seeking it, or an explicitly accepted fallback/blocker under the active task policy. Include instance/workspace/ports and current live ownership (or that it was stopped), tested revision/configuration, failed assertion, attempts/results, original error/log/DOM and inspected capture references, unavailable telemetry and the exact next action. Manual visibility alone is not a pass or an accepted fallback: after it changes, recheck the same failed scenario assertions (for changed follow: real resize/growth/follow, scrollback-pause, bottom-resume and adjacent outer-scroll behavior). Failed required smoke still blocks delivery unless the applicable authority explicitly accepts a disposition; do not silently substitute static evidence. Retain original failures even after recovery.


<a id="observed-macos-case-and-remaining-gap"></a>

### Live-rendering limits

Temporary visibility/focus/frame fields on `get-dom-stats` are not shipped commands.
Use the supported `--present-window`, `scroll-selector.documentVisibility` and
`get-rendering-status` routes above; none guarantees frame progress or isolates a
universal visibility fix. Unit clocks and DOM captures do not certify macOS live
rendering. If required live progress still fails, retain original failures and
report the boundary; do not silently substitute static evidence or change permissions.

<a id="native-snapshot-feasibility-decision"></a>

## Native WebKit stills

The macOS development bridge can snapshot its own main WKWebView without Screen
Recording or showing or focusing the window. It uses public
`takeSnapshotWithConfiguration:completionHandler:` on the main thread with
`afterScreenUpdates` enabled. The quiet demo launcher is supported; an unresponsive
WebView can still time out. Wait for the intended DOM state before requesting a still.

The snapshot covers the viewport, or the on-screen rectangle enclosing the selector
rounded outward to whole CSS points. Scroll the element into view before capturing;
missing, empty or out-of-viewport rectangles are refused. This is a crop of what WebKit
renders, not an isolated DOM subtree, a full page, or a shot including window chrome.

The adapter requests the raster at the capture scale, refuses a size mismatch rather
than resampling, and encodes sRGB PNG off the main thread. The native acknowledgement
has a 20-second deadline. Errors and late completions publish no image; a failed native
capture never silently falls back. See [Screenshot capture](screenshots.md#screenshot-capture)
for method selection and labels. Snapshot success does not establish a live frame
clock, native presentation, trusted input or fidelity of untested media.

### Comparison with the Garmin Trainer recipe

Pivan's default `capture-self` is DOM reconstruction. The separate
[Garmin Trainer (E0007) recipe](https://github.com/codexa-bh/ai-garmin-trainer/blob/main/docs/dev-bridge.md#ordinary-artifact-isolated-scenario)
delivers nonactivating, hydrated real-app actions and native captures under its own
admission contract. That supports the quiet-first principle, not Pivan capability
parity: do not copy its controller commands, infer native proof from a Pivan PNG or
assume either route proves trusted input, real services or normal installed behavior.
