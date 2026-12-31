# Dev bridge — Helpers and small recipes

← [Dev bridge runbook](../dev-bridge.md)

Read this page for one of the small smoke recipes below. Follow the [runbook's launch and isolation rules](../dev-bridge.md#launch-modes) and the [smoke evidence contract](screenshots.md#smoke-evidence-contract). Raw commands here have no wrapper form; send them with `scripts/dev_bridge.sh raw` (see `scripts/dev_bridge.sh help raw`).

## Evidence selection examples

Use these examples with the [risk-selected smoke recipe](../dev-bridge.md#risk-selected-smoke-recipe) to judge what the current scenario proves:

- **Static/native-IO recovery:** assert compact output, actual saved-original recovery,
  missing-file error and file-arrival retry on the owned app; inspect changed captures.
  Those passing outcomes can finish quietly despite zero optional frame callbacks.
  They do not certify animation, trusted input or installed-app behavior.
- **Unchanged live-follow owner:** review source/tests/shared CSS/config/dependencies
  and incoming consumers. Retain source-qualified prior real-follow evidence only
  where those relevant inputs are demonstrably unchanged; run current changed-path
  assertions. Uncertain impact requires fresh affected coverage, not assumed reuse.
- **Changed frame-dependent follow:** collect identity-bound real callbacks and run
  the original reflow/growth/pause/resume/outer-scroll assertions. Static captures or
  nonzero callbacks alone are insufficient; failed required progress warrants diagnosis
  and, if necessary, explicitly authorized presentation, not a quiet-success claim.
- **Failed static/layout assertion:** a populated Sources tree with a 1px virtual
  viewport fails usability even if the footer PNG looks correct. Diagnose actual
  tree sizing/selection across resize and tab reveal; a later production-observer
  sizing pass can resolve that invariant independently of optional frame telemetry.
  Preserve the original failure; do not assume visibility is the cause or the fix.

## Quit confirmation (development only)

Send `raw '{"type":"request-quit","source":"menu"}'` to exercise the native user-quit entry point. Sources are `menu` (the default), `dock` and `close-button`; the last requests a real Tauri window close. A second menu/Dock request confirms, while repeated close-button requests keep one dialog. These synthetic requests do not prove trusted ⌘Q, menu or Dock input, or macOS shutdown/logout handling. `raw '{"type":"close-window"}'` remains a no-prompt programmatic exit; supervisor `stop` remains signal-based. After a scenario quits the app, finish with [`stop --expect-exit`](disposable-launcher.md#receipt-readiness-and-stop).

## Minimal Pi bridge smoke

In the [owned development instance](../dev-bridge.md#quick-path-for-task-smoke), use the local `/name` command to rename a Pi session without sending a model prompt. Set `PIVAN_DEV_BRIDGE_PORT` to the verified instance's port:

```bash
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 10000 '.pi-session-tab-button.active'
```

The cockpit should be open with `SmokeBridge` selected in Sidebar AI Sessions. Use the [capture helper](screenshots.md#screenshot-capture) to inspect the result.

## First-run wizard smoke

Use the [isolated foreground launch](diagnostics.md#operator-driven-manual-diagnostic-instance) with a fresh private profile, unused ports and `WORKSPACE` pointing to a **nonexistent** path instead of a real workspace. The development resolver searches every ancestor of that path for a Pivan workspace, so no ancestor may be one: task scratch inside the operator workspace does not qualify, while a nonexistent child of the physical source worktree usually does. Keep the profile, logs and evidence in task scratch. Before any interaction, `get-about-info` must report a null `workspaceRoot`; if it names a workspace, stop the instance you launched and claim no pass. With no saved selection, the app should open the wizard. In a separate shell, point the bridge at that instance and check `.workspace-setup-wizard` and `.pi-readiness-panel`. Check the folder and clone setup surfaces without selecting a real workspace, running a clone or changing Pi settings. Stop only the foreground instance you launched.

## Tooltip focus and Escape smoke (full bridge only)

```bash
# Memory is a deliberate modal, unlike other hover/focus status-widget popovers.
scripts/dev_bridge.sh focus-selector '.memory-indicator' 0
scripts/dev_bridge.sh assert-selector 'button.memory-indicator[aria-expanded="false"]'
scripts/dev_bridge.sh assert-selector 'body:not(:has(.status-details-toggle))'
scripts/dev_bridge.sh click-selector '.memory-indicator' 0
scripts/dev_bridge.sh wait-for-selector '.memory-details-dialog[role="dialog"][aria-modal="true"]' 5000
scripts/dev_bridge.sh assert-selector '.memory-details-header .modal-close'
scripts/dev_bridge.sh capture-self tmp/screenshots/memory-modal.png
scripts/dev_bridge.sh press-escape-selector '.memory-details-dialog' 0
scripts/dev_bridge.sh wait-for-selector 'body:not(:has(.memory-details-dialog))' 5000
scripts/dev_bridge.sh assert-selector 'button.memory-indicator[aria-expanded="false"]'
```

In a hidden WebView, CSS `:focus` can be false even when `document.activeElement`
is correct. The focus command verifies the latter; use connected tests or an
isolated in-document fixture to verify initial modal focus and dismissal restoration,
not a CSS pseudo-class alone. The modal's internal scrolling region remains between
header close and Copy values in keyboard traversal.

Both commands accept a nonempty CSS selector and optional nonnegative safe-integer index (default `0`). Invalid selectors/indexes, missing HTML targets, and failed focus return structured failures and nonzero CLI exits. Focus succeeds only when `document.activeElement` is the addressed light-DOM target; it does not alter tabindex or disabled state. Already-focused targets succeed.

Escape dispatches a synthetic bubbling, cancelable `keydown` with `key`/`code` `Escape` to the addressed target without focusing it. `escapeDispatched`, `defaultPrevented`, and `isTrusted: false` describe delivery, not application handling; cancellation is successful delivery. Assert tooltip closure separately. This is not trusted/native input, Tab navigation, arbitrary keys, shadow-DOM traversal, or accessibility certification. Neither command is allowed in production capture-only mode.

## Synthetic Enter smoke

The full development bridge accepts `raw '{"type":"press-enter-selector","selector":".pi-input-textarea","altKey":true}'` (`altKey` optional, default false; optional zero-based `index`). It delivers a bubbling, cancelable synthetic `Enter` keydown, with the Option modifier when requested, and does not move focus. `keyDispatched`, `altKey`, `defaultPrevented` and `isTrusted: false` report delivery, not application behavior; set the text first with `set-input-value`. This is not trusted/native input and is refused in production capture-only mode.

A Sidebar AI Sessions row (`.pi-session-tab-button`) ignores a bare `click-selector`: arm it first with `press-enter-selector` on the same row.

## Synthetic arrow-key smoke

The full development bridge accepts `raw '{"type":"press-arrow-selector","selector":".target","key":"ArrowDown"}'` (or `ArrowUp`, with optional zero-based `index`). It delivers a bubbling, cancelable synthetic keydown without moving focus; `keyDispatched`, `defaultPrevented` and `isTrusted: false` report delivery, not application behavior. Focus the target first and assert the resulting selection separately. This is not trusted/native input or accessibility certification.

## Synthetic composer Ctrl+C smoke

For an isolated running Session fixture, use `raw '{"type":"press-ctrl-c-selector","selector":".pi-input-textarea"}'` (optional zero-based `index`). This full-development-bridge command dispatches only a synthetic Ctrl+C keydown to a textarea. It does not move focus, change selection or use the OS clipboard. Check the fixture's `abort` request and resulting Session state; `defaultPrevented` and `isTrusted: false` describe event delivery, not abort success.

## Editor shortcut smoke

Use `raw '{"type":"press-editor-shortcut","selector":".editor-panel","key":"7"}'` in the full development bridge. It accepts `1`–`7` or `e` (command only), and `N` (shift-command). It uses the same synthetic keydown semantics as the arrow command. Assert the resulting Sidebar or main surface, Recent files picker or New AI Session dialog separately.

## Edit shortcuts in a disposable app

Start a fresh disposable app (not a relaunch). Use `raw` with `type: "edit-shortcuts-smoke"`, the launcher's `expectedInstance` and absolute `expectedWorkspace`, and one action. Open a Markdown fixture and select part of its preview with `select-text`. `copy-preview` sends Cmd+C through the app listener and intercepts the write for just that synthetic event; assert the returned `clipboard` text. `select-preview` requires partial preview selection and asserts the resulting whole-preview range. `select-field` requires a visible, nonempty Workspace filename search and asserts its full input selection. Both Select All actions emit the exact `native-edit-menu-action` inside the owned app. They exercise the frontend consumer, not native menu activation, permissions, trusted input or the system clipboard.

## Synthetic image paste

The raw `paste-test-image` command dispatches a synthetic paste event carrying image bytes to the textarea at `selector`/`index`; `name`, `mimeType` and `dataBase64` are optional. It accepts optional `clipboardText` with synthetic image bytes and reports `defaultPrevented` and the textarea `value`: it tests the real paste owner, not an OS clipboard keystroke.

## Synthetic Workspace file drop

Use a fresh [disposable dev launch](disposable-launcher.md), then open Files → Workspace.
Put real test entries in the fixture’s `artifacts/.drop-smoke/`; for a cross-volume
copy, mount a disposable volume at `artifacts/.drop-smoke/volume/`. Send the raw
`workspace-drop-smoke` command with `expectedInstance`, `expectedWorkspace`
(the absolute fixture root), `action` (`enter`, `over`, `drop` or `leave`),
`row` (the workspace-relative path of a visible row, e.g. `scratch.noindex`),
and `sources` (up to 16 simple names, optionally prefixed `volume/`). Use an empty
`sources` list for a pathless drop. `leave` needs no row or sources.

The command sends a synthetic Tauri event to the normal drop listener. Assert
highlight and clash controls, final bytes and which originals remain. Inspect
and record the captures; this does not prove a trusted Finder drag.

## Synthetic chat file drop

Use a fresh disposable `pi-fidelity` RPC fixture, open a live chat, and put test
files named `notes.txt`, `remove.txt`, `pixel.png` or `tree.txt` in the fixture’s
`artifacts/.drop-smoke/`. The dev-only raw `chat-drop-smoke` command takes the
matching `expectedInstance` / `expectedWorkspace`, an `action` (`enter`, `over`,
`drop`, `leave`), a `position` (`x` and `y`, use the composer or tree row center
from `assert-selector` on macOS), and `sources` (the fixture names, or
`missing.txt` for a refusal). An empty list simulates no local paths.

Assert the composer highlight, draft, previews, removal and file-only send. The
fixture injects a typed drop into the production window-event handler and uses the
ordinary composer/RPC path. It does not drive Finder, send trusted input, or call a provider. Target a
Workspace row with both surfaces mounted to assert that only the tree transfers
that drop. Inspect captures and record the input-layer limits separately.

## Synthetic chart hover

For a chart without a dedicated probe, `raw '{"type":"pointer-selector","selector":".change-size-chart svg","event":"mousemove","x":100,"y":17}'` sends a synthetic mouse movement at bounded coordinates relative to the selected element. For React mouse enter and leave, use `mouseover` and `mouseout` without coordinates. Assert and inspect the resulting tooltip separately. This does not move the OS pointer or prove trusted input.

## Kanban analytics chart probe

With analytics open in the expected isolated development instance, send
`raw '{"type":"kanban-velocity-smoke","expectedInstance":"t0123smoke","zoom":{"startValue":2,"endValue":8},"tooltipIndex":8}'`.
The development-only command applies optional ECharts zoom/tooltip actions and returns
current chart options. Add `"chart":"cost"` to probe **Cost by session type** instead
of the velocity chart. Indices must be ordered integers within the visible period.
Omit both options to observe the chart after refresh or navigation; assert the
returned range and resulting DOM tooltip separately. This exercises programmatic
chart actions, not trusted pointer input. Missing charts, foreign instances and
production builds refuse without chart actions.

Previous period stays disabled until a fixture task is Done in its checklist and its
`kanban.json` has a `toLane: Done` transition dated before the shown period.

## Fixed GUI prompt read

For side-effect-free fixed GUI prompt authority smoke, the full development bridge accepts `raw '{"type":"get-bundled-prompt","id":"epic-assistant"}'`. It returns the bundled prompt template with compiled content and logical provenance. Native fixed-ID validation rejects unknown IDs; no workspace file, launch or state mutation is involved. This command is not available in the minimal production bridge.
