# RepoHub — Bridge and Screenshot Smoke Tests

The bridge is RepoHub's local HTTP control surface for task smoke tests. It lets scripts drive a live Tauri app, inspect state/DOM, set up UI state, and request app-owned screenshots without manual clicking.

Use this file as the bridge/smoke quick reference. Use the source scripts for exact, high-churn syntax:

- `scripts/dev_bridge.sh` — CLI wrapper for bridge commands.
- `scripts/capture_app_window.sh` — production-owned screenshot capture helper.
- `scripts/smoke_pi_bridge.sh` — minimal Pi/cockpit smoke helper.
- `scripts/launch_prod_smoke_bridge.sh` — full production bridge opt-in helper.
- `src-tauri/src/dev_bridge.rs` — backend bridge modes, command result envelope, and capture endpoint.

The bridge is local and opt-in:

- Binds only to `127.0.0.1`.
- Dev builds enable the full bridge by default; disable with `REPOHUB_DEV_BRIDGE=0`.
- Production builds expose a narrow capture-only endpoint by default so the stable production app can own macOS Screen Recording for screenshots.
- Full production UI-driving commands require the explicit smoke/test opt-in `REPOHUB_SMOKE_BRIDGE=1`; production/release builds ignore the generic `REPOHUB_DEV_BRIDGE` flag for full control.
- Production capture-only mode also accepts the narrow `ui-profiler-enable`, `ui-profiler-summary`, `ui-profiler-reset`, and `ui-profiler-disable` diagnostics. These commands do not drive UI intent; they only toggle/fetch the bounded in-memory UI-blocking profiler.
- Ports come from `REPOHUB_DEV_BRIDGE_PORT`, `REPOHUB_SMOKE_BRIDGE_PORT`, `REPOHUB_CAPTURE_BRIDGE_PORT`, or `REPOHUB_PROD_BRIDGE_PORT`; default is `17654`.

## Quick path for task smoke

1. **Prepare the task worktree** so local binaries exist:
   ```bash
   scripts/prepare_worktree.sh
   ```
2. **Launch the app** with an explicit task instance when repeatability matters:
   ```bash
   REPOHUB_DEV_INSTANCE_ID=t123 REPOHUB_DEV_PORT=15123 REPOHUB_DEV_BRIDGE_PORT=18123 \
     KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
   ```
3. **Wait for both bridge layers** before driving the app:
   ```bash
   REPOHUB_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh wait-health 60000
   ```
4. **Drive or assert the behavior** using semantic commands first:
   ```bash
   REPOHUB_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh open-cockpit
   REPOHUB_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh open-pi-session
   REPOHUB_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
   ```
5. **Capture evidence**:
   - Visual change: save a targeted app-window screenshot under `tmp/screenshots/` using production-owned capture.
   - Docs-only/non-visual change: record `Screenshot: not applicable — <reason>` plus alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

Do not launch `src-tauri/target/debug/repohub-gui` directly for dev smoke; Vite will not be running and the webview can be blank.

## Launch modes

### Dev build

For ordinary feature work, launch from the repo or task worktree:

```bash
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

Feature worktrees get isolated Vite/bridge ports and a unique dev app id. Use the bridge port printed by `launch-dev.sh`, or set all ports explicitly as shown in the quick path.

Use `wait-health` immediately after launch. It waits for `/health` and for the frontend bridge handler to complete a safe `get-state`; this avoids the startup window where Rust is listening but the UI has not subscribed yet.

### Production build

Normal production exposes capture-only screenshot support by default. For rebuild/restart tasks, install to the stable app path and launch the installed binary directly so the app keeps a durable Screen Recording/TCC identity:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
pkill -f "RepoHub GUI.app/Contents/MacOS/repohub-gui" 2>/dev/null || true
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-prod.sh
```

Before asking the operator to re-add Screen Recording, inspect the current app identity:

```bash
scripts/prod_app_identity.sh
```

Do not re-prompt merely because the app was rebuilt if diagnostics still show the stable installed path, `bundle_identifier=com.repohub.gui`, and the same `TeamIdentifier`. Re-escalate only when screenshot capture actually fails, the app path/signature/team changed, the app is missing from System Settings, or launch fell back to the target bundle/raw binary.

For full UI-driving production smoke, use the helper that launches the installed app binary with bridge env inherited:

```bash
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks scripts/launch_prod_smoke_bridge.sh
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks REPOHUB_DRY_RUN=1 scripts/launch_prod_smoke_bridge.sh
```

Do not rely on `REPOHUB_SMOKE_BRIDGE=1 open "RepoHub GUI.app"`; LaunchServices is not reliable for passing shell env vars into the app.

## Command wrapper

Use `scripts/dev_bridge.sh` instead of hand-written `curl` for routine work. Run `scripts/dev_bridge.sh help` for the exact current usage.

Core commands by category:

- Health/readiness: `health`, `wait-health` (`wait-health [timeout-ms]` is the standard post-launch gate).
- State/diagnostics: `get-state`, `get-memory`, `get-dom-stats`, and `ui-profiler-*` production-safe responsiveness profiler commands.
- Cockpit/Pi flow: `open-cockpit`, `toggle-cockpit`, `open-pi-session`, `send-pi-input` (`/name` avoids model/API dependency).
- Diff/tab flow: `open-git-diff`, `close-active-tab`, `close-all-diff-tabs`.
- DOM assertions: `assert-selector`, `wait-for-selector`, `assert-text`, `wait-for-text` (failures return HTTP `409`).
- DOM interactions: `click-selector`, `contextmenu-selector`, `set-input-value`, `scroll-selector`.
- State setup/debug: `dispatch`; prefer semantic commands for happy-path smoke.
- Screenshot internals: `capture-window` (normally called by `capture_app_window.sh`).
- Raw/debug: `raw`.

Examples: `scripts/dev_bridge.sh get-state`, `scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000`, `scripts/dev_bridge.sh open-git-diff "$PWD/src/App.tsx"`, `scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'`.

### Command result semantics

Bridge commands are sent as JSON to `POST /command`. Full bridge mode emits the command to the frontend, waits for the frontend handler, and returns a structured result:

```json
{
  "ok": true,
  "accepted": "get-state",
  "requestId": "bridge-...",
  "result": { "ok": true, "tabCount": 3 }
}
```

If a smoke assertion fails, the bridge returns HTTP `409` and `curl -f`/the wrapper exits non-zero. If no frontend result arrives before `responseTimeoutMs`/`timeoutMs`, it returns HTTP `504`. `capture-window` is handled in the backend and is available even in production capture-only mode.

## Screenshot capture

Use targeted app-window screenshots rather than full desktop screenshots. Normal task screenshots should go through the stable production RepoHub app's capture endpoint, even when the screenshot target is a dev build. That keeps Screen Recording permission attached to the stable production app instead of every generated dev identity.

```bash
SCREENSHOT="tmp/screenshots/T123-window-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "$SCREENSHOT" \
  "RepoHub Dev t123"
```

The target owner/title is the window to capture (`"RepoHub Dev t123"` for isolated dev windows, `"RepoHub"` for production). The bridge port is the stable production app that owns capture permission.

`capture_app_window.sh`:

1. verifies the production capture endpoint is healthy;
2. runs `scripts/window_id.swift --json` to locate, activate, and record the target Tauri window ID plus bounds;
3. asks RepoHub to run `capture-window` from inside the app-owned process tree;
4. first attempts macOS window-ID capture and, if that produces no valid PNG, retries with a rectangle capture using the located window bounds;
5. verifies the PNG signature and prints diagnostics including the capture method.

If both window-ID and rectangle capture fail, record the helper output and `scripts/prod_app_identity.sh` diagnostics. Do not fall back to terminal/dev-owned `screencapture` for visual task evidence unless the operator explicitly accepts a blocker/fallback.

### Smoke evidence contract

Every E0007 task needs a final smoke phase before close.

- **Visual UI behavior:** launch the app, exercise the changed behavior end to end and adjacent surfaces likely to regress, save a targeted screenshot under `tmp/screenshots/`, and record the exact path.
- **Non-visual or docs-only behavior:** screenshots can be omitted only when they would not prove the change better than textual evidence. Record `Screenshot: not applicable — <reason>` and alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, memory output, or command logs.
- **Capture failures:** repeated screenshot failure is not completion evidence by itself. Record a valid PNG path or an explicit operator-accepted blocker/fallback with `capture_app_window.sh` and `prod_app_identity.sh` diagnostics.
- **PR assets:** when automatic visual smoke captured screenshots and a source branch exists, run `scripts/pr_smoke_assets.sh --task <TNNN> --label "<scenario>" --screenshot <path>`, commit the generated `.github/pr-assets/<task-id>/` files, and include the durable GitHub file links in the PR body/comment.

## Smoke helpers

### Minimal Pi bridge smoke

`smoke_pi_bridge.sh` drives the bridge selected by `scripts/dev_bridge.sh`, then captures via the production-owned capture endpoint. It waits for health, opens the cockpit, opens a Pi session, sends a prompt, and captures the target window.

```bash
SCREENSHOT="tmp/screenshots/T123-pi-bridge-smoke-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_DEV_BRIDGE_PORT=18123 \
REPOHUB_CAPTURE_BRIDGE_PORT=17654 \
REPOHUB_SMOKE_WINDOW_OWNER="RepoHub Dev t123" \
  scripts/smoke_pi_bridge.sh "$SCREENSHOT" \
  "Smoke test: reply with exactly 'repohub gui smoke ok' and do not edit files."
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

### Wizard smoke helper

To smoke first-run setup without mutating a real workspace or Pi global config, launch an isolated dev app with a missing workspace root and run:

```bash
REPOHUB_DEV_INSTANCE_ID=t270 REPOHUB_DEV_PORT=15270 REPOHUB_DEV_BRIDGE_PORT=18270 \
  KM_REPO_TASKS_ROOT=/tmp/repohub-missing-t270 ./launch-dev.sh
REPOHUB_DEV_BRIDGE_PORT=18270 scripts/smoke_first_run_wizard.sh
```

The helper validates the wizard/prerequisite/Pi-readiness path, invalid-folder handling, and clone-confirmation surface without running `git clone`.

### UI-blocking profiler smoke

Use the production-safe UI-blocking profiler when typing or multi-session work feels stuttery and you need ranked event/action evidence without browser devtools or a source rebuild.

```bash
# Start a fresh bounded collection window through the local bridge.
node scripts/ui-blocking-profiler.mjs enable

# Exercise several Pi sessions and representative typing, then fetch ranked tables.
node scripts/ui-blocking-profiler.mjs summary --limit=15

# Turn collection off when finished.
node scripts/ui-blocking-profiler.mjs disable --limit=15
```

The summary ranks buckets by total blocking time and by frequency across Redux actions, Pi RPC handlers, file-watcher routes/dispatches, existing perf-trace timing points, and main-thread stalls. Main-thread stalls are attributed to recent safe event/action context when available; otherwise they use an explicit `unattributed` bucket. Metadata is bounded and redacts prompt/content/text/body/secret-like fields.

Screenshot: not required for the profiler itself because the durable evidence is the fetched JSON/table output; capture a visual screenshot only when validating a UI surface around the workload.

### Memory-retention diagnostics smoke

Use `scripts/memory_retention_smoke.mjs` when investigating renderer/process memory retention or validating changes near Cockpit Session, General, AI Trace, Diff, editor diff, markdown, or process-tree diagnostics. The helper is reusable task evidence, not a production profiler: it records bridge-accessible memory buckets plus DOM/surface proxies while switching representative surfaces.

What it captures:

- `get-memory` buckets: backend RSS, WebContent, WebKit GPU, WebKit Networking, direct Pi children, defunct direct Pi children, other direct children, badge total, and process-tree total.
- `get-dom-stats` proxies: total/hidden elements, details/pre/code counts, active Cockpit tab, Session rows, General quadrants, AI Trace rich surfaces, Diff pane state, Pi session panels, markdown previews, editor surfaces, and top tags/classes.
- Surface transitions: Cockpit open, Session, General, AI Trace, Session return, optional editor diff open/close, and Cockpit Diff.

Run it against an isolated dev app:

```bash
# From a task worktree.
scripts/prepare_worktree.sh

REPOHUB_DEV_INSTANCE_ID=t471 REPOHUB_DEV_PORT=15371 REPOHUB_DEV_BRIDGE_PORT=18371 \
  KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh

REPOHUB_DEV_BRIDGE_PORT=18371 scripts/dev_bridge.sh wait-health 60000
REPOHUB_DEV_BRIDGE_PORT=18371 scripts/dev_bridge.sh get-memory

REPOHUB_DEV_BRIDGE_PORT=18371 npm run memory-retention:smoke -- \
  --port 18371 \
  --out tmp/memory-retention-smoke.json \
  --diff-path src/components/MemoryIndicator.tsx \
  --settle-ms 750
```

If `--diff-path` is omitted, the helper still samples Cockpit tab transitions but skips the editor diff open/close leg. Use a small, stable source file for `--diff-path`; the goal is to exercise the diff/editor surface, not to benchmark a huge diff.

The helper prints a compact line per sample and writes the full JSON report to `--out`. Keep full reports under `tmp/` unless the task explicitly needs a durable artifact. For PRs, summarize the before/after lines and attach a screenshot only when the task changed a visual surface. For non-visual diagnostics/docs changes, record `Screenshot: not applicable — memory/DOM JSON and command output are the primary evidence`.

Interpretation guidance:

- A stable WebContent/WebKit plateau is not automatically a product leak. Treat it as a candidate only when repeated samples show unbounded growth, a hidden mounted surface count stays unexpectedly high, or a specific transition creates memory that never plateaus/releases across a controlled repro.
- `processTreeTotalRssKb` includes helper and child processes; use the individual buckets before attributing memory to WebContent.
- `directPiChildren` is expected while live Pi sessions or dev helpers are running. `defunctDirectPiChildren > 0` is cleanup/reaping evidence but does not itself explain RSS pressure because zombies have no resident memory.
- DOM counts are proxies for mounted/hidden policy; they do not expose WebKit layer/IOSurface ownership or allocation stacks.
- Dev builds include Vite/React/debug overhead and are not a substitute for production profiling.

Safety and profiling boundary:

- Do not relaunch, kill, or instrument a currently open production app without explicit task/operator approval.
- Do not run root-only `footprint`, MallocStackLogging, Instruments, or production full-control smoke against the live app unless the task explicitly authorizes that profiling path.
- Use production profiles or approved launch-time profiling for conclusions about the production WebKit graphics/backing-store owner. Use this smoke to make future repros repeatable and to identify which surfaces/process buckets deserve deeper profiling.

For lightweight production memory checks, launch the production smoke bridge, run `wait-health`, exercise cockpit/Pi flow, record `get-memory`, and capture the production window through `capture_app_window.sh`. That path still records process-level evidence only; it is not a replacement for an approved profiler capture.

## Architecture and source routing

Backend:

- `src-tauri/src/dev_bridge.rs` — local HTTP server, bridge modes, command envelope, frontend-result wait, backend `capture-window` command.
- `src-tauri/src/screenshot_ops.rs` — app-owned native screenshot implementation.
- Started from `src-tauri/src/lib.rs` during Tauri setup.

Frontend:

- `src/services/devBridgeEvents.ts` — Tauri event subscription wrapper.
- `src/hooks/useDevBridge.ts` — global bridge command handling.
- `src/surfaces/PiSessionPanel.tsx` — Pi session shell/provider, sidebar session list, cockpit dock, `open-pi-session`, and `send-pi-input` routing.
- `src/surfaces/PiHarnessPanel.tsx` — receives `send-pi-input` through the normal harness send path.

Scripts:

- `scripts/dev_bridge.sh`
- `scripts/capture_app_window.sh`
- `scripts/window_id.swift`
- `scripts/smoke_pi_bridge.sh`
- `scripts/launch_prod_smoke_bridge.sh`
- `scripts/smoke_first_run_wizard.sh`

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. `dispatch` is an escape hatch for setup/debugging; happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, or future semantic commands.

## Caveats

- Capture-only production bridge is for app-owned screenshots, not general production automation.
- Full production bridge use remains an explicit smoke opt-in through `REPOHUB_SMOKE_BRIDGE=1`; do not use `REPOHUB_DEV_BRIDGE` for production full-control smoke.
- Pi session tab/list state is local React state in `PiSessionShellProvider`, so not every state transition can be driven through Redux alone.
- `send-pi-input` can depend on model/API availability unless the input is local, such as `/name`.
- Screenshots review current live Tauri state; browser/Vite preview screenshots are not equivalent.
