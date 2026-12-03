# Dev bridge — Helpers and small recipes

← [Dev bridge runbook](../dev-bridge.md)

Read this page for a ready-made helper script or one of the small recipes below. The runbook's launch, isolation and [evidence](../dev-bridge.md#smoke-evidence-contract) rules apply. Raw commands here have no wrapper form; send them with `scripts/dev_bridge.sh raw` (see `scripts/dev_bridge.sh help raw`).

## Quit confirmation (development only)

Send `raw '{"type":"request-quit","source":"menu"}'` to exercise the native user-quit entry point. Sources are `menu` (the default), `dock` and `close-button`; the last requests a real Tauri window close. A second menu/Dock request confirms, while repeated close-button requests keep one dialog. These synthetic requests do not prove trusted ⌘Q, menu or Dock input, or macOS shutdown/logout handling. `raw '{"type":"close-window"}'` remains a no-prompt programmatic exit; supervisor `stop` remains signal-based. After a scenario quits the app, finish with [`stop --expect-exit`](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures).

## Minimal Pi bridge smoke

`smoke_pi_bridge.sh` drives the bridge selected by `scripts/dev_bridge.sh`, then captures via the selected app's self-snapshot endpoint. It waits for health, opens the cockpit, opens a Pi session, sends a prompt, and captures the app DOM.

```bash
SCREENSHOT="tmp/screenshots/T0123-pi-bridge-smoke-$(date +%Y%m%d-%H%M%S).png"
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_CAPTURE_BRIDGE_PORT=17654 \
PIVAN_SMOKE_WINDOW_OWNER="Pivan Dev t0123" \
  scripts/smoke_pi_bridge.sh "$SCREENSHOT" \
  "Smoke test: reply with exactly 'pivan smoke ok' and do not edit files."
```

For deterministic UI-only smoke that avoids model/API dependency, use a local slash command:

```bash
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
```

Expected state: cockpit is open, a Pi tab exists, and the active tab label is `SmokeBridge`.

## Wizard smoke helper

To smoke first-run setup without mutating a real workspace or Pi global config, launch an isolated dev app with a missing workspace root and run:

```bash
PIVAN_DEV_INSTANCE_ID=t0270 PIVAN_DEV_PORT=15270 PIVAN_DEV_BRIDGE_PORT=18270 \
  PIVAN_WORKSPACE_ROOT=/tmp/pivan-missing-t0270 ./launch-dev.sh
PIVAN_DEV_BRIDGE_PORT=18270 scripts/smoke_first_run_wizard.sh
```

The helper validates the wizard/prerequisite/Pi-readiness path, invalid-folder handling, and clone-confirmation surface without running `git clone`.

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

## Synthetic arrow-key smoke

The full development bridge accepts `raw '{"type":"press-arrow-selector","selector":".target","key":"ArrowDown"}'` (or `ArrowUp`, with optional zero-based `index`). It delivers a bubbling, cancelable synthetic keydown without moving focus; `keyDispatched`, `defaultPrevented` and `isTrusted: false` report delivery, not application behavior. Focus the target first and assert the resulting selection separately. This is not trusted/native input or accessibility certification.

## Synthetic image paste

The raw `paste-test-image` command dispatches a synthetic paste event carrying image bytes to the textarea at `selector`/`index`; `name`, `mimeType` and `dataBase64` are optional. It accepts optional `clipboardText` with synthetic image bytes and reports `defaultPrevented` and the textarea `value`: it tests the real paste owner, not an OS clipboard keystroke.

## Kanban analytics chart probe

With analytics open in the expected isolated development instance, send
`raw '{"type":"kanban-velocity-smoke","expectedInstance":"t0123smoke","zoom":{"startValue":2,"endValue":8},"tooltipIndex":8}'`.
The development-only command applies optional ECharts zoom/tooltip actions and returns
current chart options. Indices must be ordered integers within the visible period.
Omit both options to observe the chart after refresh or navigation; assert the
returned range and resulting DOM tooltip separately. This exercises programmatic
chart actions, not trusted pointer input. Missing charts, foreign instances and
production builds refuse without chart actions.

## Fixed GUI prompt read

For side-effect-free fixed GUI prompt authority smoke, the full development bridge accepts `raw '{"type":"get-bundled-prompt","id":"epic-assistant"}'`. It returns the bundled prompt template with compiled content and logical provenance. Native fixed-ID validation rejects unknown IDs; no workspace file, launch or state mutation is involved. This command is not available in the minimal production bridge.
