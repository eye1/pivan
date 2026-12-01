#!/usr/bin/env bash
set -euo pipefail

. "$(cd "$(dirname "$0")" && pwd -P)/python_runtime.sh"

PORT=${PIVAN_DEV_BRIDGE_PORT:-${PIVAN_SMOKE_BRIDGE_PORT:-17654}}
URL="http://127.0.0.1:${PORT}"

usage() {
  cat <<'USAGE'
Usage:
  scripts/dev_bridge.sh health
  scripts/dev_bridge.sh wait-health [timeout-ms]
  scripts/dev_bridge.sh get-state
  scripts/dev_bridge.sh get-memory
  scripts/dev_bridge.sh get-dom-stats
  scripts/dev_bridge.sh get-about-info
  scripts/dev_bridge.sh get-rendering-status <expected-about-json-file> [sample-ms]
  scripts/dev_bridge.sh memory-diagnostic-export [profiler-limit]
  scripts/dev_bridge.sh open-about
  scripts/dev_bridge.sh open-cockpit
  scripts/dev_bridge.sh toggle-cockpit
  scripts/dev_bridge.sh open-pi-session
  scripts/dev_bridge.sh close-pi-session [session-id]
  scripts/dev_bridge.sh send-pi-input <text>
  scripts/dev_bridge.sh capture-self <out> [css-selector] [method]
  scripts/dev_bridge.sh open-git-diff <path>
  scripts/dev_bridge.sh close-active-tab
  scripts/dev_bridge.sh close-all-diff-tabs
  scripts/dev_bridge.sh dispatch '<redux-action-json>'
  scripts/dev_bridge.sh click-selector '<css-selector>' [index]
  scripts/dev_bridge.sh contextmenu-selector '<css-selector>' [index]
  scripts/dev_bridge.sh focus-selector '<css-selector>' [index]
  scripts/dev_bridge.sh press-escape-selector '<css-selector>' [index]
  scripts/dev_bridge.sh set-input-value '<css-selector>' <value> [index]
  scripts/dev_bridge.sh scroll-selector '<css-selector>' <scroll-top> [scroll-left] [index]
  scripts/dev_bridge.sh assert-selector '<css-selector>' [index]
  scripts/dev_bridge.sh assert-text <text> [css-selector]
  scripts/dev_bridge.sh wait-for-selector '<css-selector>' [timeout-ms] [index]
  scripts/dev_bridge.sh wait-for-text <text> [timeout-ms] [css-selector]
  scripts/dev_bridge.sh demo-status
  scripts/dev_bridge.sh demo-scene-patch '<actions-json>'
  scripts/dev_bridge.sh demo-run-script <script>
  scripts/dev_bridge.sh demo-capture <out> [css-selector] [scale] [method]
  scripts/dev_bridge.sh raw '<command-json>'
  scripts/dev_bridge.sh help [<command>|results]

Details:
  scripts/dev_bridge.sh help <command>   purpose, arguments, defaults, limits, example, result
  scripts/dev_bridge.sh help results     response envelope, exit statuses, timeouts, modes

Help is local and contacts no app.
Port: PIVAN_DEV_BRIDGE_PORT, else PIVAN_SMOKE_BRIDGE_PORT, else 17654.
USAGE
}

# Help for one command. Text only: no request, no interpreter. Every dispatch label at the
# end of this file has a topic here; scripts/tests/test_dev_bridge_help_cli.py compares them.
command_help() {
  case "$1" in
    results)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh help results

How every bridge command reports its outcome.

Target: http://127.0.0.1:<port>. The wrapper reads PIVAN_DEV_BRIDGE_PORT, then
  PIVAN_SMOKE_BRIDGE_PORT, then uses 17654. A port only says that some app answers: compare
  get-about-info with your launcher receipt before trusting results.

Request: each command is a JSON object sent to POST /command. The full bridge passes it to the
  app frontend and waits for the frontend's result.

Output: the response body on stdout, then a newline. For an answered command:
  {"ok":true,"accepted":"get-state","requestId":"bridge-...","result":{"ok":true,...}}

Exit status:
  0      HTTP 2xx. The app acknowledged the command and result.ok is not false. This is an
         acknowledgement, not proof that the scenario under test passed.
  22     Any other HTTP status. The body is still printed; keep it before running more commands.
           409  result.ok is false: a failed assertion or wait, a missing target, invalid input
                or a refused operation (native permission refusals included). Read result.error.
           504  No result arrived in time. The outcome is unknown: the effect may have happened
                or may still happen. Check state before repeating a command that has effects.
           403  A production capture-only bridge refused a command outside its allowlist.
           400, 413  Malformed request: invalid JSON, no string "type", or a body over 64 KiB.
  1 or 2 The wrapper rejected the arguments and sent nothing. wait-health also exits 1 when
         its deadline passes.
  other  curl could not complete the request (for example 7 when nothing listens on the port).

Timeouts: the app waits responseTimeoutMs (else timeoutMs, else 10000, or 30000 for native stills)
  for the frontend result, limited to 1..120000 ms.

Modes: development builds run the full bridge unless PIVAN_DEV_BRIDGE=0. Production builds run
  capture-only by default, and the full bridge only when launched with PIVAN_SMOKE_BRIDGE=1
  (docs/dev-bridge/production.md). Each command's help names the modes that accept it.

Input: selector, click, key, scroll and value commands deliver synthetic DOM events. None is
  trusted native input. Ordinary capture-self still renders the DOM by default.
HELP
      return 0
      ;;
    health)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh health

Ask the native bridge listener whether it is up (GET /health).

Mode: any enabled bridge mode.
Result: {"ok":true,"name":"pivan-dev-bridge","mode":"full"|"capture-only","endpoints":[...],
  "resultCommands":true|false,"captureSelf":true}.
Failure: curl's exit status when nothing answers on the port.
Limit: proves only that the native listener answers. It does not show that the frontend is
  ready, which app owns the port or that anything is visible. After launch use wait-health.
Example:
  PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh health
HELP
      ;;
    wait-health)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh wait-health [timeout-ms]

Standard gate after launch: wait until the native listener answers /health and the frontend
completes a get-state command.

Arguments:
  timeout-ms  non-negative integer; default PIVAN_DEV_BRIDGE_WAIT_TIMEOUT_MS, else 60000.
Mode: full bridge only.
  Production's default mode refuses get-state, so this command times out there; use health.
Result: the /health JSON on stdout, exit 0. Progress and diagnostics go to stderr.
Failure: exit 1 when the deadline passes; exit 2 for a non-integer timeout or extra arguments.
Limit: readiness is not identity, visibility or rendering. Confirm the instance with
  get-about-info. A timeout means not ready, never success.
Example:
  PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh wait-health 60000
HELP
      ;;
    get-state)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh get-state

Read the app's tab and Cockpit state. Changes nothing.

Mode: full bridge only.
Result: result has activeTabId, cockpitVisible, selectedDiffPath, tabCount,
  tabs[{id,kind,path,name,isDirty}] and webview (origin identity).
Example:
  scripts/dev_bridge.sh get-state
HELP
      ;;
    get-memory)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh get-memory

Read the app's physical-footprint memory snapshot. Changes nothing.

Mode: full bridge only. For an already-running production app use memory-diagnostic-export.
Result: result.memory. Unavailable values are null, not zero.
Example:
  scripts/dev_bridge.sh get-memory
HELP
      ;;
    get-dom-stats)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh get-dom-stats

Read DOM and lifecycle counters: element and hidden counts, tab panels, Cockpit, Pi sessions,
tool-output viewports, editor surfaces, top tags and classes. Changes nothing.

Mode: full bridge only.
Result: result.dom.
Limit: its "visible" fields are element style checks. They are not document visibility, focus
  or frame progress.
Example:
  scripts/dev_bridge.sh get-dom-stats
HELP
      ;;
    get-about-info)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh get-about-info

Read the app's native About identity. Changes nothing.

Mode: full bridge only.
Result: result.about with version, buildMode, commitSha, workspaceRoot, devInstanceId, devPort,
  devBridgePort, pid, os and arch.
Use: compare it with the launcher receipt before trusting other results from that port, and
  save it as the expected identity for get-rendering-status.
Limit: a pid is not a process-birth identity, and commitSha (even "-dirty") does not list
  dirty or hot-reloaded inputs.
Example:
  scripts/dev_bridge.sh get-about-info > "$EVIDENCE/expected-about.json"
HELP
      ;;
    demo-status)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh demo-status

Report demo mode: the base mock and overlay identities (name and SHA-256), the named
passthrough allowlist, and every native call that had no mock so far, with counts.

Mode: full bridge only, in a demo run started by scripts/launch_dev_smoke.sh demo-open.
Result: result.active true plus mock, passthrough and unmocked. Outside demo mode the app
  refuses with 409 and result.active false.
Limit: lists calls the frontend made, not what a screen would have shown with real data.
Example:
  scripts/dev_bridge.sh demo-status
HELP
      ;;
    demo-scene-patch)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh demo-scene-patch '<actions-json>'

Replay existing user-intent actions to set a demo scene: a JSON array of 1-50
{"type": ..., "payload": ...} objects, such as task selection, live session, cockpit
visibility and tab, sidebar view and Kanban details. The whole list is checked first; one
action outside the allowlist refuses the patch and dispatches nothing.

Mode: full bridge only, in a demo run started by scripts/launch_dev_smoke.sh demo-open.
Result: result.applied lists the dispatched action types. A refusal returns 409 with
  result.allowed. Outside demo mode the app refuses with 409.
Limit: not a state setter. React-local state (Pi session tabs, cockpit panes) uses click,
  scroll and set-input-value instead.
Example:
  scripts/dev_bridge.sh demo-scene-patch '[{"type":"uiPrefs/cockpitShown"}]'
HELP
      ;;
    demo-run-script)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh demo-run-script <script>

Play a named event script from the demo mock, for example a live session streaming text and
tool calls. Events are delivered with their scripted delays.

Mode: full bridge only, in a demo run started by scripts/launch_dev_smoke.sh demo-open.
Result: result.steps is the number of scripted events. An unknown name or a non-demo run
  refuses with 409.
Example:
  scripts/dev_bridge.sh demo-run-script live-session
HELP
      ;;
    demo-capture)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh demo-capture <out> [css-selector] [scale] [method]

Write a PNG of the demo app at an explicit scale, once fonts are ready.

Arguments:
  out           PNG path. A relative path is resolved against your current directory.
  css-selector  default: the whole viewport (document body for self-dom). Pass "" to omit.
  scale         integer 1-3, output pixels per CSS pixel; default 2.
  method        native (default, WebKit pixels) or self-dom (DOM reconstruction).
Mode: full bridge, in a demo run started by scripts/launch_dev_smoke.sh demo-open.
Result: outputPath, captureMethod (native-webkit or self-dom), fileSize, pngSignatureOk and scale.
  Native results also report width and height in pixels.
Failure: HTTP 409 outside demo mode, for invalid arguments, or for failed capture. Native selector
  crops must be fully in the viewport. A native error never falls back to self-dom.
Limit: no native window chrome. Wait for the scene with wait-for-selector or wait-for-text first.
  The scene runner (npm run demo:scene) calls this.
Example:
  scripts/dev_bridge.sh demo-capture "$OUT/board.png" "" 2 self-dom
HELP
      ;;
    get-rendering-status)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh get-rendering-status <expected-about-json-file> [sample-ms]

Count real requestAnimationFrame callbacks for a short sample, bound to one verified instance.
It reads no layout and sends no events, focus, scroll or resize.

Arguments:
  expected-about-json-file  saved get-about-info output, or a plain identity object. Needs pid,
                            workspaceRoot, buildMode, devInstanceId, devPort, devBridgePort and
                            commitSha. Compare it with the launcher receipt first.
  sample-ms                 integer 1..1000; default 250. The wrapper waits up to 10000 ms.
Mode: development builds only. Production refuses it in both bridge modes.
Result: result has status, reason, sampleMs, callbackCount, elapsedMs, before/after
  visibility and focus, and expected/observed/final identity. "progress" and "stalled" both
  complete the observation (exit 0); neither is a smoke verdict.
Failure: exit 2 without a request for a bad sample or identity file. unsupported, invalid-input,
  identity-unavailable, identity-mismatch, timeout, cancelled, unavailable and busy are
  HTTP 409 (exit 22).
Limit: use it only when frame progress is required or to test a scheduling hypothesis for a
  failed assertion. Callbacks during the sample do not prove presentation, smoothness or
  scenario success. Do not relaunch, present or retry to turn a result green.
More: docs/dev-bridge/live-rendering.md
Example:
  scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250
HELP
      ;;
    memory-diagnostic-export)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh memory-diagnostic-export [profiler-limit]

Export bounded, redacted memory diagnostics: build identity, footprint buckets, process
summaries, DOM and session counters, and a UI-profiler summary. Read-only.

Arguments:
  profiler-limit  integer number of profiler rows; the app uses 15 when omitted.
Mode: full bridge or production capture-only. This is the supported way to observe an
  already-running production app without restarting it.
Result: result.export (schema pivan.memory-diagnostic.v2). The wrapper waits up to 20000 ms.
Limit: no prompts, transcripts, tool bodies, file contents or secrets are included. It is not
  a heap snapshot. Interpretation: docs/dev-bridge/diagnostics.md
Example:
  scripts/dev_bridge.sh memory-diagnostic-export 15 > "$OUT/memory-diagnostic-export.json"
HELP
      ;;
    open-about)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh open-about

Ask the app to open its About dialog.

Mode: full bridge only.
Result: {"ok":true,"opened":"about"}. This acknowledges the request; assert the dialog with
  wait-for-selector or wait-for-text.
Example:
  scripts/dev_bridge.sh open-about
HELP
      ;;
    open-cockpit)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh open-cockpit

Show the Cockpit if it is hidden. Does nothing when it is already visible.

Mode: full bridge only.
Result: {"ok":true,"cockpitVisible":true}.
Example:
  scripts/dev_bridge.sh open-cockpit
HELP
      ;;
    toggle-cockpit)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh toggle-cockpit

Toggle Cockpit visibility. Use open-cockpit when you need a known end state.

Mode: full bridge only.
Result: {"ok":true,"toggled":"cockpit"}.
Example:
  scripts/dev_bridge.sh toggle-cockpit
HELP
      ;;
    open-pi-session)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh open-pi-session

Open a new AI session tab in the app and show the Cockpit. It sends no prompt.

Mode: full bridge only.
Result: result.sessionId, the id to pass to close-pi-session.
Limit: the session is real. Use it only in an instance you own, and do not use it to start
  provider work that your task has not authorized.
Example:
  scripts/dev_bridge.sh open-pi-session
HELP
      ;;
    close-pi-session)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh close-pi-session [session-id]

Close one AI session: the given one, or the active one when no id is given.

Mode: full bridge only.
Result: result.sessionId of the closed session.
Failure: HTTP 409 when there is neither an id nor an active session, or when closing fails.
Example:
  scripts/dev_bridge.sh close-pi-session
HELP
      ;;
    send-pi-input)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh send-pi-input <text>

Send text to the active AI session through the normal send path. All arguments are joined with
single spaces into one message.

Mode: full bridge only.
Result: result.sessionId and result.textLength. This acknowledges that the text was handed to
  the session, not that the session answered or finished.
Failure: exit 2 without text; HTTP 409 without an active session or with blank text.
Limit: an ordinary prompt reaches a real model and may run tools, so it needs that authority
  and working provider access. For deterministic smoke send a local slash command.
Example:
  scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
HELP
      ;;
    capture-self)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh capture-self <out> [css-selector] [method]

Write a PNG of the app, or of the first element matching css-selector.

Arguments:
  out           PNG path. A relative path is resolved against your current directory. Missing
                parent directories are created.
  css-selector  default: the whole document body (viewport for native). Pass "" to omit.
  method        self-dom (default, DOM reconstruction) or native (WebKit pixels).
Mode: full bridge or production capture-only for self-dom; native requires a macOS development build.
Result: outputPath, captureMethod (self-dom or native-webkit), captureOwnerPid, fileSize and
  pngSignatureOk. Native also reports width and height in pixels. The wrapper waits 30000 ms.
Failure: HTTP 409 on missing selectors or refused captures (including native crops outside the
  viewport). A native error never falls back to self-dom.
Limit: a PNG does not prove the window is visible or that frames advance. Open and inspect the
  image before citing it. scripts/capture_app_window.sh still uses self-dom.
Example:
  scripts/dev_bridge.sh capture-self "$EVIDENCE/screenshots/cockpit.png" '.task-cockpit-surface'
HELP
      ;;
    open-git-diff)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh open-git-diff <path>

Open a Git diff tab for a file.

Arguments:
  path  the file to diff; use an absolute path.
Mode: full bridge only.
Result: result.path. This acknowledges the request; assert the tab with get-state or a selector.
Example:
  scripts/dev_bridge.sh open-git-diff "$PWD/src/App.tsx"
HELP
      ;;
    close-active-tab)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh close-active-tab

Close the active editor tab, if there is one.

Mode: full bridge only.
Result: result.closed is 0 or 1; result.tabId names the closed tab.
Example:
  scripts/dev_bridge.sh close-active-tab
HELP
      ;;
    close-all-diff-tabs)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh close-all-diff-tabs

Close every Git diff and agent diff tab in the instance.

Mode: full bridge only.
Result: result.closed (count) and result.tabIds.
Limit: it closes tabs you did not open too. Use it only in an instance you own.
Example:
  scripts/dev_bridge.sh close-all-diff-tabs
HELP
      ;;
    dispatch)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh dispatch '<redux-action-json>'

Dispatch one Redux action object in the app.

Arguments:
  redux-action-json  a JSON object with a string "type" and an optional "payload".
Mode: full bridge only.
Result: result.dispatched, the action type.
Failure: nonzero exit without a request for invalid JSON; HTTP 409 when "type" is missing.
Limit: an escape hatch for setup and debugging. It bypasses the user-intent path, so prefer
  semantic commands (open-cockpit, open-pi-session, send-pi-input) for happy-path smoke. Not
  every state is in Redux: Pi session tabs are local React state.
Example:
  scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
HELP
      ;;
    click-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh click-selector '<css-selector>' [index]

Call click() on the element at position index among the selector's matches.

Arguments:
  index  zero-based integer; default 0.
Mode: full bridge only.
Result: result.selector and result.index. This acknowledges the click, not its effect: assert
  the outcome separately.
Failure: HTTP 409 when no element is at that position.
Limit: a synthetic click, not trusted native input.
Example:
  scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 0
HELP
      ;;
    contextmenu-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh contextmenu-selector '<css-selector>' [index]

Dispatch a synthetic, bubbling, cancelable contextmenu mouse event on the element at position
index, 8 CSS pixels inside its top-left corner.

Arguments:
  index  zero-based integer; default 0.
Mode: full bridge only.
Result: result.selector and result.index. Assert the menu separately.
Failure: HTTP 409 when no element is at that position.
Limit: a synthetic event, not a trusted native right-click.
Example:
  scripts/dev_bridge.sh contextmenu-selector '.file-node-button' 0
HELP
      ;;
    focus-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh focus-selector '<css-selector>' [index]

Focus the element at position index. It succeeds only when document.activeElement is that
element afterwards; an element that already has focus succeeds.

Arguments:
  css-selector  must not be empty.
  index         non-negative integer; default 0.
Mode: full bridge only.
Result: result.focused is true, with selector and index.
Failure: exit 2 without a request for an empty selector or bad index. HTTP 409 for an invalid
  selector, a missing HTML target or focus that did not land.
Limit: it focuses a DOM element and does not activate the native window. It does not change
  tabindex or disabled state, and it does not reach into shadow DOM. In a hidden WebView the
  CSS :focus pseudo-class can be false although document.activeElement is correct.
Example:
  scripts/dev_bridge.sh focus-selector '.memory-indicator' 0
HELP
      ;;
    press-escape-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh press-escape-selector '<css-selector>' [index]

Dispatch a synthetic, bubbling, cancelable keydown with key and code "Escape" to the element at
position index, without focusing it.

Arguments:
  css-selector  must not be empty.
  index         non-negative integer; default 0.
Mode: full bridge only.
Result: result has escapeDispatched, defaultPrevented and isTrusted (false). These describe
  delivery, not application handling: assert that the dialog or tooltip closed.
Failure: exit 2 without a request for an empty selector or bad index. HTTP 409 for an invalid
  selector or a missing HTML target.
Limit: not trusted native input, Tab navigation, arbitrary keys, shadow-DOM traversal or an
  accessibility check.
Example:
  scripts/dev_bridge.sh press-escape-selector '.memory-details-dialog' 0
HELP
      ;;
    set-input-value)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh set-input-value '<css-selector>' <value> [index]

Set the value of an input, a textarea or an enabled select, then dispatch synthetic input and
change events.

Arguments:
  value  the new value. For a select it must be the value of an option that is not disabled.
  index  zero-based integer; default 0.
Mode: full bridge only.
Result: result.selector, result.index and result.value.
Failure: HTTP 409 for a missing target, another element type, a disabled select, or a disabled
  or unknown option. No change event is dispatched in those cases.
Limit: synthetic input and change delivery. It is never native keyboard input or file upload.
Example:
  scripts/dev_bridge.sh set-input-value '.workspace-setup-panel input' '/tmp/not-a-workspace'
HELP
      ;;
    scroll-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh scroll-selector '<css-selector>' <scroll-top> [scroll-left] [index]

Set an element's scroll offsets and dispatch a synthetic scroll event.

Arguments:
  scroll-top   integer pixels.
  scroll-left  integer pixels; default 0.
  index        zero-based integer; default 0.
Mode: full bridge only.
Result: result has scrollTop, scrollLeft, scrollHeight, clientHeight, width, height, visible,
  className, syntheticWheel and documentVisibility.
Failure: HTTP 409 when no element is at that position.
Raw form: the JSON fields are scrollTop and scrollLeft, not top and left. Omit both to read the
  geometry (a scroll event is still dispatched). A numeric wheelDeltaY first dispatches a
  synthetic wheel event:
  scripts/dev_bridge.sh raw '{"type":"scroll-selector","selector":".pi-code-preview"}'
Limit: success proves the offset change and event delivery. It does not prove that a later
  frame-driven follow callback ran, and it is not trusted wheel input. Because it always emits
  a scroll event it is not a read-only probe.
Example:
  scripts/dev_bridge.sh scroll-selector '.markdown-preview-wrapper' 1200
HELP
      ;;
    assert-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh assert-selector '<css-selector>' [index]

Succeed when an element exists at position index among the selector's matches, and report its
box and a few computed styles. It does not scroll, focus or dispatch events.

Arguments:
  index  zero-based integer; default 0.
Mode: full bridge only.
Result: result has bounds {x,y,width,height} in fractional CSS pixels, clientWidth, scrollWidth
  and style with padding-top/bottom/left/right, row-gap, column-gap, font-size, line-height
  and min-height.
Failure: HTTP 409 "selector not found" (exit 22).
Limit: existence in the DOM, not visibility on screen.
Example:
  scripts/dev_bridge.sh assert-selector '.tab-panel-inner.is-active'
HELP
      ;;
    assert-text)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh assert-text <text> [css-selector]

Succeed when the rendered text of the page contains text exactly as given (case-sensitive).

Arguments:
  css-selector  search only the first element matching it; default: the whole document body.
Mode: full bridge only.
Result: result.text and result.selector.
Failure: HTTP 409 "text not found" (exit 22).
Example:
  scripts/dev_bridge.sh assert-text 'SmokeBridge' '.task-cockpit-surface'
HELP
      ;;
    wait-for-selector)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh wait-for-selector '<css-selector>' [timeout-ms] [index]

Wait until an element exists at position index among the selector's matches.

Arguments:
  timeout-ms  integer; default 5000. The wrapper waits timeout-ms + 1000 for the answer.
  index       zero-based integer; default 0. Note the order: timeout comes before index.
Mode: full bridge only.
Result: result.selector and result.index.
Failure: HTTP 409 "selector wait timed out" (exit 22).
Example:
  scripts/dev_bridge.sh wait-for-selector '.memory-details-dialog[role="dialog"]' 5000
HELP
      ;;
    wait-for-text)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh wait-for-text <text> [timeout-ms] [css-selector]

Wait until the rendered text of the page contains text exactly as given (case-sensitive).

Arguments:
  timeout-ms    integer; default 5000. The wrapper waits timeout-ms + 1000 for the answer.
  css-selector  search only the first element matching it; default: the whole document body.
Mode: full bridge only.
Result: result.text and result.selector.
Failure: HTTP 409 "text wait timed out" (exit 22).
Example:
  scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000
HELP
      ;;
    raw)
      cat <<'HELP'
Usage: scripts/dev_bridge.sh raw '<command-json>'

Post a JSON command body to the bridge unchanged, for bridge commands that have no wrapper
form. The wrapper does not validate it.

Arguments:
  command-json  a JSON object with a string "type". Optional transport fields: requestId and
                responseTimeoutMs (default 10000, at most 120000). At most 64 KiB.
Mode: decided by the app for the command you send. A production capture-only bridge answers
  HTTP 403 for anything outside its allowlist, and development-only commands refuse elsewhere.
Result: the normal envelope. An unknown type is HTTP 409 "unknown command".
Limit: this reaches only commands the bridge already implements. It is not arbitrary native
  invocation or JavaScript evaluation, and it cannot widen what a bridge mode allows. The
  commands documented for raw use are on the scenario pages under docs/dev-bridge/.
Example:
  scripts/dev_bridge.sh raw '{"type":"get-window-bounds"}'
HELP
      ;;
    *)
      return 1
      ;;
  esac
  printf '\n%s\n' "Exit statuses, HTTP 409/504 and the response envelope: scripts/dev_bridge.sh help results"
}

post_json() {
  tmp_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge.XXXXXX")
  status=$(curl -sS -o "$tmp_body" -w '%{http_code}' -X POST "$URL/command" \
    -H 'Content-Type: application/json' \
    --data-binary "$1") || {
      code=$?
      cat "$tmp_body"
      rm -f "$tmp_body"
      printf '\n'
      exit "$code"
    }
  cat "$tmp_body"
  rm -f "$tmp_body"
  printf '\n'
  case "$status" in
    2*) ;;
    *) exit 22 ;;
  esac
}

wait_health() {
  if [ -n "${1:-}" ]; then
    timeout_ms=$1
  else
    timeout_ms=${PIVAN_DEV_BRIDGE_WAIT_TIMEOUT_MS:-60000}
  fi

  case "$timeout_ms" in
    ''|*[!0-9]*) echo "wait-health timeout must be a non-negative integer in milliseconds" >&2; exit 2 ;;
  esac

  deadline=$(( $(date +%s) + (timeout_ms + 999) / 1000 ))
  echo "Waiting for dev bridge health at $URL/health (timeout ${timeout_ms}ms)..." >&2

  while :; do
    tmp_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge-health.XXXXXX")
    ready_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge-ready.XXXXXX")
    if curl -fsS --max-time 2 -o "$tmp_body" "$URL/health" >/dev/null 2>&1; then
      ready_status=$(curl -sS --max-time 3 -o "$ready_body" -w '%{http_code}' -X POST "$URL/command" \
        -H 'Content-Type: application/json' \
        --data-binary '{"type":"get-state","responseTimeoutMs":1000}' 2>/dev/null || true)
      case "$ready_status" in
        2*)
          cat "$tmp_body"
          rm -f "$tmp_body" "$ready_body"
          printf '\n'
          exit 0
          ;;
      esac
    fi
    rm -f "$tmp_body" "$ready_body"

    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "Dev bridge did not become healthy within ${timeout_ms}ms: $URL/health" >&2
      echo "Set PIVAN_DEV_BRIDGE_PORT to the bridge port printed by launch-dev.sh for isolated worktrees." >&2
      echo "The bridge must answer /health and complete a get-state command before wait-health succeeds." >&2
      exit 1
    fi

    sleep 1
  done
}

json_type() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1]}))' "$1"
}

json_capture_self() {
  pivan_python -c 'import json,os,sys
out,selector,*methods=sys.argv[1:]
payload={"type":"capture-self","out":os.path.abspath(out),"responseTimeoutMs":30000}
if selector: payload["selector"] = selector
if methods:
    if methods[0] not in ("native", "self-dom"): sys.exit("capture-self method must be native or self-dom")
    payload["method"] = methods[0]
print(json.dumps(payload))' "$@"
}

json_with_path() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1],"path":sys.argv[2]}))' "$1" "$2"
}

json_selector() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1],"selector":sys.argv[2],"index":int(sys.argv[3])}))' "$1" "$2" "$3"
}

json_set_input_value() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":"set-input-value","selector":sys.argv[1],"value":sys.argv[2],"index":int(sys.argv[3])}))' "$1" "$2" "$3"
}

json_scroll_selector() {
  pivan_python -c 'import json,sys; payload={"type":"scroll-selector","selector":sys.argv[1],"scrollTop":int(sys.argv[2]),"scrollLeft":int(sys.argv[3]),"index":int(sys.argv[4])}; print(json.dumps(payload))' "$1" "$2" "$3" "$4"
}

json_wait_selector() {
  pivan_python -c 'import json,sys; timeout=int(sys.argv[3]); print(json.dumps({"type":"wait-for-selector","selector":sys.argv[1],"timeoutMs":timeout,"responseTimeoutMs":timeout+1000,"index":int(sys.argv[2])}))' "$1" "$2" "$3"
}

json_text() {
  pivan_python -c 'import json,sys; payload={"type":sys.argv[1],"text":sys.argv[2]};
if len(sys.argv) > 3 and sys.argv[3]: payload["selector"] = sys.argv[3]
print(json.dumps(payload))' "$1" "$2" "${3:-}"
}

json_wait_text() {
  pivan_python -c 'import json,sys; timeout=int(sys.argv[2]); payload={"type":"wait-for-text","text":sys.argv[1],"timeoutMs":timeout,"responseTimeoutMs":timeout+1000};
if len(sys.argv) > 3 and sys.argv[3]: payload["selector"] = sys.argv[3]
print(json.dumps(payload))' "$1" "$2" "${3:-}"
}

case "${1:-}" in
  health)
    curl -fsS "$URL/health"
    printf '\n'
    ;;
  wait-health)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    wait_health "${2:-}"
    ;;
  get-state|get-memory|get-dom-stats|get-about-info|open-about|open-cockpit|toggle-cockpit|open-pi-session|close-active-tab|close-all-diff-tabs)
    json_type "$1" | while IFS= read -r json; do post_json "$json"; done
    ;;
  get-rendering-status)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys
try:
    duration = int(sys.argv[2])
    if not sys.argv[2].isdigit() or not 1 <= duration <= 1000: raise ValueError("sample-ms must be 1..1000")
    with open(sys.argv[1], encoding="utf-8") as source: saved = json.load(source)
    identity = saved.get("result", {}).get("about", saved)
    keys = ("pid", "workspaceRoot", "buildMode", "devInstanceId", "devPort", "devBridgePort", "commitSha")
    expected = {key: identity[key] for key in keys}
    print(json.dumps({"type":"get-rendering-status", "sampleMs":duration, "expectedIdentity":expected, "responseTimeoutMs":10000}))
except (ValueError, TypeError, KeyError, AttributeError, OSError) as error:
    print("get-rendering-status: invalid duration or expected About identity file: " + str(error), file=sys.stderr)
    sys.exit(2)' "$2" "${3-250}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  memory-diagnostic-export)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; payload={"type":"memory-diagnostic-export","responseTimeoutMs":20000};
if len(sys.argv) > 1 and sys.argv[1]: payload["limit"] = int(sys.argv[1])
print(json.dumps(payload))' "${2:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  close-pi-session)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    if [ $# -eq 2 ]; then
      pivan_python -c 'import json,sys; print(json.dumps({"type":"close-pi-session","sessionId":sys.argv[1]}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    else
      json_type "$1" | while IFS= read -r json; do post_json "$json"; done
    fi
    ;;
  capture-self)
    if [ $# -lt 2 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json=$(json_capture_self "$2" "${3:-}" "${@:4}") || exit 2
    post_json "$json"
    ;;
  open-git-diff)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    json_with_path "$1" "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  send-pi-input)
    shift
    if [ $# -eq 0 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; print(json.dumps({"type":"send-pi-input","text":" ".join(sys.argv[1:])}))' "$@" | while IFS= read -r json; do post_json "$json"; done
    ;;
  dispatch)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; print(json.dumps({"type":"dispatch","action":json.loads(sys.argv[1])}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  focus-selector|press-escape-selector)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json=$(pivan_python -c 'import json,re,sys
command,selector,index=sys.argv[1:]
if not selector.strip():
    sys.exit(command + " requires a nonempty selector")
if not re.fullmatch(r"[0-9]+", index) or int(index) > 9007199254740991:
    sys.exit(command + " requires a nonnegative integer index")
print(json.dumps({"type":command,"selector":selector,"index":int(index)}))' "$1" "$2" "${3-0}") || exit 2
    post_json "$json"
    ;;
  click-selector|contextmenu-selector|assert-selector)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json_selector "$1" "$2" "${3:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  set-input-value)
    if [ $# -lt 3 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_set_input_value "$2" "$3" "${4:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  scroll-selector)
    if [ $# -lt 3 ] || [ $# -gt 5 ]; then usage >&2; exit 2; fi
    json_scroll_selector "$2" "$3" "${4:-0}" "${5:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  assert-text)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json_text "$1" "$2" "${3:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  wait-for-selector)
    if [ $# -lt 2 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_wait_selector "$2" "${4:-0}" "${3:-5000}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  wait-for-text)
    if [ $# -lt 2 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_wait_text "$2" "${3:-5000}" "${4:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  demo-status)
    if [ $# -ne 1 ]; then usage >&2; exit 2; fi
    json_type "$1" | while IFS= read -r json; do post_json "$json"; done
    ;;
  demo-scene-patch)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    json=$(pivan_python -c 'import json,sys
try:
    actions=json.loads(sys.argv[1])
except ValueError as error:
    sys.exit("demo-scene-patch requires a JSON array: " + str(error))
if not isinstance(actions, list):
    sys.exit("demo-scene-patch requires a JSON array of actions")
print(json.dumps({"type":"demo-scene-patch","actions":actions}))' "$2") || exit 2
    post_json "$json"
    ;;
  demo-run-script)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; print(json.dumps({"type":"demo-run-script","script":sys.argv[1]}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  demo-capture)
    if [ $# -lt 2 ] || [ $# -gt 5 ]; then usage >&2; exit 2; fi
    json=$(pivan_python -c 'import json,os,sys
out,selector,scale,*methods=sys.argv[1:]
try:
    payload={"type":"demo-capture","out":os.path.abspath(out),"scale":int(scale or 2),"responseTimeoutMs":60000}
except ValueError:
    sys.exit("demo-capture scale must be an integer")
if selector: payload["selector"] = selector
if methods:
    if methods[0] not in ("native", "self-dom"): sys.exit("demo-capture method must be native or self-dom")
    payload["method"] = methods[0]
print(json.dumps(payload))' "$2" "${3:-}" "${4:-}" "${@:5}") || exit 2
    post_json "$json"
    ;;
  raw)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    post_json "$2"
    ;;
  -h|--help|help|"")
    if [ "${1:-}" = help ] && [ $# -ge 2 ]; then
      if [ $# -gt 2 ]; then
        echo "help takes at most one topic: scripts/dev_bridge.sh help [<command>|results]" >&2
        exit 2
      fi
      command_help "$2" || {
        echo "Unknown help topic: $2. Run scripts/dev_bridge.sh help for the command list." >&2
        exit 2
      }
    else
      usage
    fi
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
