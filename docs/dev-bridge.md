# RepoHub — Bridge and Screenshot Smoke Tests

The bridge is a local HTTP control surface for driving the live Tauri app from CLI scripts. Use it for smoke tests, visual review loops, production-memory checks, and setting up Redux/UI state without manual clicking.

It is intentionally local and opt-in:

- It binds only to `127.0.0.1`.
- Dev builds enable it by default; disable with `REPOHUB_DEV_BRIDGE=0`.
- Production builds expose a narrow capture-only endpoint by default so normal task screenshots can be app-owned; full UI-driving commands remain opt-in with `REPOHUB_SMOKE_BRIDGE=1` or `REPOHUB_DEV_BRIDGE=1`.
- Change the port with `REPOHUB_DEV_BRIDGE_PORT`, `REPOHUB_SMOKE_BRIDGE_PORT`, or `REPOHUB_CAPTURE_BRIDGE_PORT`; default is `17654`.

## Start the app with bridge enabled

### Dev build

Prepare a fresh task worktree before launching so `npx tauri dev`, bridge scripts, and later validation commands use local dependencies instead of failing on missing `vite`, `tauri`, `vitest`, or `prettier` binaries:

```bash
# From the RepoHub repo root or task worktree
scripts/prepare_worktree.sh
```

```bash
# From the RepoHub repo root
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

For feature worktrees, `launch-dev.sh` prints the isolated bridge port. Use it when driving that instance, and prefer the bounded wait helper before the first bridge command so Rust/Vite startup does not race the smoke script:

```bash
REPOHUB_DEV_BRIDGE_PORT=<printed-port> scripts/dev_bridge.sh wait-health 60000
```

For repeatable per-task smoke runs, set all instance ports explicitly and carry the same bridge port into every bridge command:

```bash
REPOHUB_DEV_INSTANCE_ID=t191 REPOHUB_DEV_PORT=15191 REPOHUB_DEV_BRIDGE_PORT=18191 \
  KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
REPOHUB_DEV_BRIDGE_PORT=18191 scripts/dev_bridge.sh wait-health 60000
REPOHUB_DEV_BRIDGE_PORT=18191 scripts/dev_bridge.sh open-cockpit
```

### Production build

For production smoke tests, install the app to a stable path first. Normal production exposes capture-only screenshot support by default. If the operator asks an agent to “rebuild and restart production,” use the signed install flow and restart the installed app with `launch-prod.sh`; it launches the binary inside the stable `.app` directly rather than using LaunchServices `open`, which preserves the shell environment and app-owned screenshot behavior in normal task flow:

```bash
# From the RepoHub repo root
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
pkill -f "RepoHub GUI.app/Contents/MacOS/repohub-gui" 2>/dev/null || true
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-prod.sh
```

Default path: `~/Applications/RepoHub GUI.app`. The installer builds the release bundle unless `--skip-build` is passed, copies it to the stable path, optionally signs it with `REPOHUB_CODESIGN_IDENTITY` / `--sign`, removes quarantine metadata, and prints identity diagnostics plus Screen Recording guidance. If `security find-identity -v -p codesigning` shows no identities, create one through Xcode → Settings → Accounts → Manage Certificates → `+` → Apple Development, then rerun `./install-prod.sh --sign "<identity name>"`.

Before asking the operator to re-add Screen Recording, inspect the current app identity:

```bash
scripts/prod_app_identity.sh
```

If the diagnostics still show the default stable path, `bundle_identifier=com.repohub.gui`, and the same `TeamIdentifier` as the already-allowed app, do not re-prompt just because the app was rebuilt. Re-escalate only when a screenshot actually fails, the launch path falls back to the target bundle/raw binary, the signature/team changes, or the app is not present in System Settings.

For full UI-driving production smoke, use the dedicated helper to launch the same installed app binary with full bridge opt-in:

```bash
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks scripts/launch_prod_smoke_bridge.sh
# optional validation without launching:
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks REPOHUB_DRY_RUN=1 scripts/launch_prod_smoke_bridge.sh
```

Do **not** use `REPOHUB_SMOKE_BRIDGE=1 open "RepoHub GUI.app"` for smoke runs; LaunchServices is not reliable for passing shell env vars into the app. The helper script prefers:

```bash
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks \
  REPOHUB_SMOKE_BRIDGE=1 \
  "$HOME/Applications/RepoHub GUI.app/Contents/MacOS/repohub-gui"
```

If the installed app is missing, it falls back to `src-tauri/target/release/bundle/macos/RepoHub GUI.app`, but that fallback is less reliable for macOS Screen Recording permission persistence across rebuilds.

Confirm the capture/full bridge is up:

```bash
curl -fsS http://127.0.0.1:17654/health
# or, for a non-default isolated dev bridge, wait until startup is healthy:
REPOHUB_DEV_BRIDGE_PORT=<printed-port> scripts/dev_bridge.sh wait-health 60000
```

Expected response:

```json
{"ok":true,"name":"repohub-dev-bridge",...}
```

## CLI wrapper

Use `scripts/dev_bridge.sh` instead of hand-writing `curl` for routine operations.

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh wait-health 60000
scripts/dev_bridge.sh get-state
scripts/dev_bridge.sh get-memory
scripts/dev_bridge.sh get-dom-stats
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh toggle-cockpit
scripts/dev_bridge.sh open-pi-session
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
scripts/dev_bridge.sh open-git-diff '/Users/me/km-repo-tasks/README.md'
scripts/dev_bridge.sh close-all-diff-tabs
scripts/dev_bridge.sh assert-selector '.tab-panel-inner.is-active'
scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000
scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 0
scripts/dev_bridge.sh set-input-value '.workspace-setup-panel input' '/tmp/not-a-workspace'
scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'
```

## Supported commands

All commands are sent as JSON to `POST /command`.

`POST /command` now returns a structured command result. The backend injects a `requestId`, emits the command to the frontend, waits for the frontend handler to report completion, and returns:

```json
{
  "ok": true,
  "accepted": "get-state",
  "requestId": "bridge-...",
  "result": { "ok": true, "tabCount": 3 }
}
```

If a smoke assertion fails, the bridge returns HTTP `409` and `curl -f` exits non-zero. If no frontend result arrives before `responseTimeoutMs`/`timeoutMs`, the bridge returns HTTP `504`.

### `wait-health`

Poll until `GET /health` succeeds and the frontend bridge handler completes a safe `get-state` command, or until a bounded timeout elapses. This avoids the startup window where the Rust bridge is listening but the UI has not subscribed to bridge commands yet. The port comes from `REPOHUB_DEV_BRIDGE_PORT`, then `REPOHUB_SMOKE_BRIDGE_PORT`, then default `17654`. The optional argument is a timeout in milliseconds; the default is `60000` and can be overridden with `REPOHUB_DEV_BRIDGE_WAIT_TIMEOUT_MS`.

```bash
REPOHUB_DEV_BRIDGE_PORT=18191 scripts/dev_bridge.sh wait-health 60000
```

Use `wait-health` immediately after `launch-dev.sh` and before `open-cockpit`, `get-state`, or other bridge commands. Use `health` only for an immediate one-shot backend listener check.

### First-run wizard smoke helper

To smoke the setup wizard without mutating a real workspace or Pi global config, launch an isolated dev app with a missing workspace root, then run the helper:

```bash
REPOHUB_DEV_INSTANCE_ID=t270 REPOHUB_DEV_PORT=15270 REPOHUB_DEV_BRIDGE_PORT=18270 \
  KM_REPO_TASKS_ROOT=/tmp/repohub-missing-t270 ./launch-dev.sh
REPOHUB_DEV_BRIDGE_PORT=18270 scripts/smoke_first_run_wizard.sh
```

The helper waits for the wizard, prerequisite panel, and Pi readiness panel; fills an invalid workspace path through `set-input-value`; validates the non-mutating invalid-folder path; and checks the clone confirmation surface without running `git clone`.

### `get-state`

Return a compact app-state snapshot useful for scripted smoke checks.

```bash
scripts/dev_bridge.sh get-state
```

Result includes active tab id, cockpit visibility, selected git diff path, tab count, and a compact list of open tabs.

### `get-memory`

Return the same memory snapshot used by the toolbar memory badge.

```bash
scripts/dev_bridge.sh get-memory
```

Result shape:

```json
{
  "memory": {
    "appPid": 123,
    "appRssKb": 100000,
    "webContentCount": 1,
    "webContentTotalRssKb": 300000,
    "webContentLargestRssKb": 300000,
    "totalRssKb": 400000
  }
}
```

### `get-dom-stats`

Return a small DOM census for smoke/memory diagnostics, including total element count, active/inactive tab panels, and rendered read-only diff viewer counts.

```bash
scripts/dev_bridge.sh get-dom-stats
```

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

Create/select a new Pi RPC session, list it in the Sidebar Pi Sessions tab, and dock its full harness UI in the Cockpit Session tab.

```bash
scripts/dev_bridge.sh open-pi-session
```

### `send-pi-input`

Send text to the active Pi session. This uses the same Pi Harness send path as user input, so slash commands work too.

```bash
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
scripts/dev_bridge.sh send-pi-input 'Smoke test: reply with exactly repohub gui smoke ok and do not edit files.'
```

If no Pi session is active, call `open-pi-session` first. The command uses the same shell seam as the Editor toolbar New Pi Session action.

### `open-git-diff`

Open or activate a read-only git diff tab for a changed file path. The path may be absolute or workspace-relative, matching the normal git diff tab action.

```bash
scripts/dev_bridge.sh open-git-diff '/Users/me/km-repo-tasks/repos/repohub-gui/src/App.tsx'
scripts/dev_bridge.sh wait-for-selector '[data-testid="git-read-only-diff-viewer"]' 5000
```

### `close-active-tab` / `close-all-diff-tabs`

Close the currently active tab or all git/agent diff tabs. These are useful for memory smoke loops that need to check cleanup after opening many diffs.

```bash
scripts/dev_bridge.sh close-active-tab
scripts/dev_bridge.sh close-all-diff-tabs
```

### `set-input-value`

Set an `<input>` or `<textarea>` value through the same DOM events React listens to. This is useful for wizard and modal smoke flows; it does not click submit buttons or run mutating actions by itself.

```bash
scripts/dev_bridge.sh set-input-value '.workspace-setup-panel input' '/tmp/not-a-workspace'
```

### `assert-selector`

Assert that a CSS selector exists. Optional second argument is zero-based index.

```bash
scripts/dev_bridge.sh assert-selector '.tab-panel-inner.is-active'
scripts/dev_bridge.sh assert-selector '.agent-diff-edit-tab' 1
```

### `wait-for-selector`

Poll until a CSS selector exists or timeout elapses. Arguments: selector, timeout milliseconds (default `5000`), optional zero-based index.

```bash
scripts/dev_bridge.sh wait-for-selector '[data-testid="git-read-only-diff-viewer"]' 5000
```

### `assert-text`

Assert that text appears in the document, or inside an optional selector.

```bash
scripts/dev_bridge.sh assert-text 'SmokeBridge'
scripts/dev_bridge.sh assert-text 'File missing in working tree' '.diff-viewer-pane'
```

### `wait-for-text`

Poll until text appears in the document, or inside an optional selector. Arguments: text, timeout milliseconds (default `5000`), optional selector.

```bash
scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000
scripts/dev_bridge.sh wait-for-text 'File missing in working tree' 5000 '.diff-viewer-pane'
```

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
# From the RepoHub repo root
./install-prod.sh
scripts/launch_prod_smoke_bridge.sh
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name ProdSmoke'
SCREENSHOT="tmp/screenshots/T123-prod-memory-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh "$SCREENSHOT" "RepoHub"
```

For memory snapshots, use the toolbar memory badge or the bridge:

```bash
scripts/dev_bridge.sh get-memory
```

## Screenshot capture

Use targeted app-window screenshots instead of full desktop screenshots. Current production builds expose a local capture-only endpoint by default; the target owner/title is the window to capture, while the bridge port is the stable production RepoHub app that owns Screen Recording.

```bash
SCREENSHOT="tmp/screenshots/T123-window-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "$SCREENSHOT" \
  "RepoHub Dev t123"
```

Launch `scripts/launch_prod_smoke_bridge.sh` only when the smoke also needs full UI-driving commands from production. Screenshots alone should not require a second production instance.

### Smoke evidence contract

Task smoke evidence should record a saved screenshot path whenever the changed behavior has a visual surface. Use repo-local scratch paths such as `tmp/screenshots/<task-id>-<short-scenario>-<YYYYMMDD-HHMMSS>.png`; task files should quote the exact path that was produced.

Screenshots can be omitted when the task is non-visual or when the screenshot would not prove the behavior better than bridge/DOM assertions. For visual tasks where a screenshot should work, repeated capture failure is not completion evidence by itself: record either a valid PNG path or an explicit operator-accepted blocker/fallback. If screenshot capture fails, include `scripts/capture_app_window.sh` output and `scripts/prod_app_identity.sh` output with the failure so the next step can distinguish stable installed app identity from target-bundle fallback, changed signing state, missing capture endpoint, target-window miss, or TCC denial.

Implementation:

- `scripts/window_id.swift` locates an on-screen Tauri window by owner/title substring (`repohub-gui` by default) and activates it.
- `scripts/capture_app_window.sh` locates the target window, verifies the stable production capture endpoint is healthy, then asks RepoHub to capture from inside the app-owned process tree. This is the single public screenshot helper for task smoke evidence.

macOS Screen Recording permission is required for the responsible process running the capture. For normal task smoke, the responsible process must be the stable production RepoHub app, not the dev build and not the terminal. Production RepoHub may create/launch dev builds during agentic coding, but screenshot requests should go through the production capture endpoint so only the stable signed production app needs Screen Recording permission. Dev builds are screenshot targets only; they should not capture other apps.

If `scripts/capture_app_window.sh` fails, include the helper output and `scripts/prod_app_identity.sh` output so the next step is based on the actual path/signature/fallback/process state. Do not ask the operator to grant Screen Recording to each generated dev identity.

## Smoke-test helper

`smoke_pi_bridge.sh` runs a minimal end-to-end GUI smoke path. It drives the bridge selected by `scripts/dev_bridge.sh`, but captures via the production-owned capture endpoint; set `REPOHUB_CAPTURE_BRIDGE_PORT` to the stable production capture endpoint and `REPOHUB_SMOKE_WINDOW_OWNER` to the target app label when smoking a dev build.

1. bounded bridge health wait
2. open cockpit
3. open Pi session
4. send prompt
5. capture window screenshot

```bash
SCREENSHOT="tmp/screenshots/T123-pi-bridge-smoke-$(date +%Y%m%d-%H%M%S).png"
scripts/smoke_pi_bridge.sh "$SCREENSHOT" \
  "Smoke test: reply with exactly 'repohub gui smoke ok' and do not edit files."
```

For production-owned screenshots of a dev build/task window, target the dev app's owner/title. `REPOHUB_CAPTURE_BRIDGE_PORT` defaults to the production bridge port `17654`:

```bash
SCREENSHOT="tmp/screenshots/T123-native-window-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh "$SCREENSHOT" "RepoHub Dev t123"
```


For a deterministic UI-only smoke that does not call the model, use a slash command:

```bash
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
sleep 1
SCREENSHOT="tmp/screenshots/T123-rename-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "$SCREENSHOT" \
  "RepoHub Dev t123"
```

Expected visual state: cockpit is open, a Pi tab exists, and the active tab label is `SmokeBridge`.

If this deterministic smoke is targeting the production app itself rather than a dev build, use `"RepoHub"` as the target owner/title.

## Architecture

Backend:

- `src-tauri/src/dev_bridge.rs`
- started from `src-tauri/src/lib.rs` during Tauri setup
- tiny local HTTP parser over `TcpListener`
- emits Tauri event `repohub-dev-bridge`

Frontend:

- `src/services/devBridgeEvents.ts` wraps the Tauri event subscription
- `src/hooks/useDevBridge.ts` handles global Redux/cockpit commands
- `src/surfaces/PiSessionPanel.tsx` owns the Pi session shell/provider, Sidebar session list, Cockpit harness dock, and `open-pi-session` / `send-pi-input` bridge routing
- `src/surfaces/PiHarnessPanel.tsx` receives `send-pi-input` via a bridge DOM event and calls the normal send path

Scripts:

- `scripts/dev_bridge.sh` (`wait-health` is the standard bounded readiness gate after `launch-dev.sh`)
- `scripts/launch_prod_smoke_bridge.sh`
- `scripts/capture_app_window.sh`
- `scripts/window_id.swift`
- `scripts/smoke_pi_bridge.sh`

## Future smoke-test automation

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. Redux `dispatch` is an escape hatch for setup/debugging; primary happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, `select-cockpit-file`, or similar future commands.

Current bridge-driven smoke flows should prefer the semantic commands above and use Redux `dispatch` only as an escape hatch. Useful AI-agent patterns:

```bash
scripts/dev_bridge.sh open-git-diff "$PWD/src/App.tsx"
scripts/dev_bridge.sh wait-for-selector '[data-testid="git-read-only-diff-viewer"]' 5000
scripts/dev_bridge.sh get-memory
scripts/dev_bridge.sh assert-text 'src/App.tsx' '.editor-tab.active'
```

Remaining useful future additions:

- `wait-for-pi-idle`
- `wait-for-cockpit-turn`
- `assert-memory-below`
- `close-tab-by-id`

## Caveats

- The capture-only endpoint is for app-owned screenshot evidence, not general production automation.
- Full production bridge use for UI-driving commands remains explicitly opt-in per launch.
- Pi session tab/list state is local React state in `PiSessionShellProvider`, so not everything can be done via pure Redux dispatch.
- `send-pi-input` requires an active Pi session and may still depend on model/API availability unless the input is a local slash command such as `/name`.
- Screenshots review current live Tauri state; browser/Vite preview screenshots are not equivalent.
