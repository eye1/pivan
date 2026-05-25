# RepoHub GUI — Bridge and Screenshot Smoke Tests

The bridge is a local HTTP control surface for driving the live Tauri app from CLI scripts. Use it for smoke tests, visual review loops, production-memory checks, and setting up Redux/UI state without manual clicking.

It is intentionally local and opt-in:

- It binds only to `127.0.0.1`.
- Dev builds enable it by default; disable with `REPOHUB_DEV_BRIDGE=0`.
- Production builds disable it by default; enable only for smoke runs with `REPOHUB_SMOKE_BRIDGE=1` or `REPOHUB_DEV_BRIDGE=1`.
- Change the port with `REPOHUB_DEV_BRIDGE_PORT` or `REPOHUB_SMOKE_BRIDGE_PORT`; default is `17654`.

## Start the app with bridge enabled

### Dev build

```bash
cd repohub-gui
nohup npx tauri dev > /tmp/tauri-dev.log 2>&1 &
```

### Production build

First build the app:

```bash
cd repohub-gui
./build-prod.sh
```

Then launch the app binary directly so the bridge environment is inherited:

```bash
scripts/launch_prod_smoke_bridge.sh
```

Do **not** use `REPOHUB_SMOKE_BRIDGE=1 open "RepoHub GUI.app"` for smoke runs; LaunchServices is not reliable for passing shell env vars into the app. The helper script runs:

```bash
REPOHUB_SMOKE_BRIDGE=1 \
  "src-tauri/target/release/bundle/macos/RepoHub GUI.app/Contents/MacOS/repohub-gui"
```

Confirm the bridge is up:

```bash
curl -fsS http://127.0.0.1:17654/health
# or
scripts/dev_bridge.sh health
```

Expected response:

```json
{"ok":true,"name":"repohub-dev-bridge",...}
```

## CLI wrapper

Use `scripts/dev_bridge.sh` instead of hand-writing `curl` for routine operations.

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh toggle-cockpit
scripts/dev_bridge.sh open-pi-session
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 0
scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'
```

## Supported commands

All commands are sent as JSON to `POST /command`.

### `open-cockpit`

Open cockpit if it is not already visible.

```bash
scripts/dev_bridge.sh open-cockpit
```

### `toggle-cockpit`

Toggle cockpit visibility.

```bash
scripts/dev_bridge.sh toggle-cockpit
```

### `open-pi-session`

Create/select a new Pi RPC session tab in the bottom Pi panel.

```bash
scripts/dev_bridge.sh open-pi-session
```

### `send-pi-input`

Send text to the active Pi session. This uses the same Pi panel send path as user input, so slash commands work too.

```bash
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
scripts/dev_bridge.sh send-pi-input 'Smoke test: reply with exactly repohub gui smoke ok and do not edit files.'
```

If no Pi session is active, call `open-pi-session` first.

### `dispatch`

Dispatch a serializable Redux action. This is useful for cheap state setup, but prefer user-level commands for end-to-end smoke flows when possible.

```bash
scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
```

The bridge does not validate Redux action names beyond requiring `action.type`; invalid actions are accepted by the bridge but ignored by Redux reducers.

### `click-selector`

Click a DOM element by CSS selector and zero-based index. Use this only for smoke tests where no semantic bridge command exists yet.

```bash
scripts/dev_bridge.sh click-selector '.task-cockpit-turn-file-main' 0
scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 1
```

### `raw`

Send any command JSON directly:

```bash
scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'
```

## Production memory smoke loop

A quick production-memory smoke sequence:

```bash
cd repohub-gui
./build-prod.sh
scripts/launch_prod_smoke_bridge.sh
scripts/dev_bridge.sh health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name ProdSmoke'
scripts/capture_app_window.sh /tmp/repohub-gui-prod-smoke.png
```

For memory snapshots, use the toolbar memory badge or the `get_memory_snapshot` Tauri command wrapper if available from the test harness.

## Screenshot capture

Use targeted app-window screenshots instead of full desktop screenshots.

```bash
scripts/capture_app_window.sh /tmp/repohub-gui-window.png
```

Implementation:

- `scripts/window_id.swift` locates an on-screen Tauri window by owner/title substring (`repohub-gui` by default) and activates it.
- `scripts/capture_app_window.sh` calls `screencapture -l <window-id>`.

macOS Screen Recording permission is required for the terminal/harness running the script. If permission is missing, `screencapture` may fail or capture a blank/blocked image.

## Smoke-test helper

`smoke_pi_bridge.sh` runs a minimal end-to-end GUI smoke path:

1. bridge health check
2. open cockpit
3. open Pi session
4. send prompt
5. capture window screenshot

```bash
scripts/smoke_pi_bridge.sh /tmp/repohub-gui-smoke.png \
  "Smoke test: reply with exactly 'repohub gui smoke ok' and do not edit files."
```

For a deterministic UI-only smoke that does not call the model, use a slash command:

```bash
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
sleep 1
scripts/capture_app_window.sh /tmp/repohub-gui-rename-smoke.png
```

Expected visual state: cockpit is open, a Pi tab exists, and the active tab label is `SmokeBridge`.

## Architecture

Backend:

- `src-tauri/src/dev_bridge.rs`
- started from `src-tauri/src/lib.rs` during Tauri setup
- tiny local HTTP parser over `TcpListener`
- emits Tauri event `repohub-dev-bridge`

Frontend:

- `src/services/devBridgeEvents.ts` wraps the Tauri event subscription
- `src/hooks/useDevBridge.ts` handles global Redux/cockpit commands
- `src/surfaces/PiSessionPanel.tsx` handles Pi-tab-local commands (`open-pi-session`, `send-pi-input` routing)
- `src/surfaces/PiHarnessPanel.tsx` receives `send-pi-input` via a bridge DOM event and calls the normal send path

Scripts:

- `scripts/dev_bridge.sh`
- `scripts/launch_prod_smoke_bridge.sh`
- `scripts/capture_app_window.sh`
- `scripts/window_id.swift`
- `scripts/smoke_pi_bridge.sh`

## Future smoke-test automation

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. Redux `dispatch` is an escape hatch for setup/debugging; primary happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, `select-cockpit-file`, or similar future commands.

The main missing pieces for stronger automated smoke tests are `wait-*` and `assert-*` commands, for example:

- `wait-for-pi-idle`
- `wait-for-cockpit-turn`
- `assert-text`
- `assert-selector`
- `assert-memory-below`

Adding these would make bridge-driven smoke flows more test-like without forcing local component state into Redux or bypassing real user behavior.

## Caveats

- The bridge is for smoke/control loops, not always-on production automation.
- Production bridge use must be explicitly opt-in per launch.
- Pi tab state is local React state in `PiSessionPanel`, so not everything can be done via pure Redux dispatch.
- `send-pi-input` requires an active Pi session and may still depend on model/API availability unless the input is a local slash command such as `/name`.
- Screenshots review current live Tauri state; browser/Vite preview screenshots are not equivalent.
