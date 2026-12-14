# Dev bridge — Demo mode

← [Dev bridge runbook](../dev-bridge.md)

Read this page to open the real development app on fictional data, to render committed scenes to PNG stills (for example blog screenshots), or when changing the demo transport, its mocks, its scenes or the demo bridge commands. Demo mode runs on the [disposable launcher](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures); its isolation, readiness, stop and capture rules apply unchanged, and so does the [evidence contract](../dev-bridge.md#smoke-evidence-contract). Demo captures are not product images: the [curated product-image rule](../dev-bridge.md#curated-product-images) still decides what may be committed.

## Open the app in demo mode

```bash
scripts/prepare_dev_checkout.sh
npm run demo:open -- --scratch "$SCRATCH" [--task-path "$PIVAN_TASK_PATH"] \
  [--instance demo] [--overlay mine.json]... [--present-window]
```

`demo:open` runs `scripts/launch_dev_smoke.sh demo-open`. It creates a fresh marked workspace (`AGENTS.md` is exactly `# Disposable Pivan demo workspace`, with its own Git repository), picks three free ports unless `--port/--hmr-port/--bridge-port` are given, and starts the launcher with `--demo`. It prints the bridge port and the `stop --run-dir` command. `--present-window` follows the runbook's authorization rule. `start --demo` with your own marked workspace works too; `--demo` is exclusive with `--rpc-fixture`, `--branch-health-fixture` and `--git-comparison-fixture`, and `--overlay` requires `--demo`.

Before any run directory exists, the launcher composes the committed base mock with the overlays (`scripts/demo_mock_compose.mjs`). An invalid mock or overlay refuses with `<file>: <JSON path>: <reason>`. The receipt's `demo` object records the composed file and the base and overlay names with SHA-256.

## The gate

All three must hold, or the app uses the real backend exactly as before:

- a development build (`import.meta.env.DEV`);
- `VITE_PIVAN_DEMO=1`, which only the launcher sets in its allowlisted child environment (`launch-dev.sh` refuses the variable without a composed mock);
- the marked workspace, which the dev server checks before serving `/__pivan_demo/mock.json`.

After every `npm run build`, the `postbuild` hook runs `scripts/check_no_demo_in_bundle.mjs`, which fails if demo code, demo commands or mock data reach the production bundle.

## Transport

All frontend `invoke`, `listen` and `emit` calls go through `src/services/nativeTransport.ts`; a lint rule rejects direct `@tauri-apps/api/core|event` imports elsewhere. In demo mode the scripted adapter (`src/demo/demoTransport.ts`) answers from the mock. It fails closed: a command, channel or emit without a mock rejects with `demo mock missing: <name>` and is counted for `demo-status`. Only the named passthrough allowlist in that module reaches the backend: the bridge result transport, `write_self_screenshot`, `capture_native_snapshot` and `get_about_info`, plus the bridge and native Edit-menu channels. Window and opener/dialog plugin calls stay outside the seam.

The app still renders when a startup call has no mock; the failure shows as the app's ordinary error state.

## Mocks and overlays

The committed base mock is `demo/mocks/base.ts`: a typed module (checked by `tsc` against the service types) whose default export takes the compose time, so dates stay recent. Everything in it is fictional, and `src/__tests__/demoMocks.repo.test.ts` validates every committed mock and rejects home paths, real accounts, repositories, workspace names, e-mail addresses and tokens. Mocks cover the shot-list surfaces only; add a mock when a scene needs it, not in advance.

The format (`src/demo/mockFormat.ts`, schema `pivan.demo-mock.v1`):

- `commands`: per command, `{ "value": … }`, `{ "sequence": [ … ] }` (the last item repeats), `{ "error": "…" }`, each with optional `delayMs`, or `{ "cases": [{ "match": { …args }, …response }], "default": … }`. The first case whose named arguments are deeply equal wins.
- `channels`: event channels the app may subscribe to.
- `scripts`: named lists of `{ "channel", "payload", "delayMs" }`. A `load` script runs at install; events before a subscription are buffered.

An overlay (schema `pivan.demo-overlay.v1`) is a regular JSON file of at most 2 MiB, not a symlink. Overlays apply in order: an entry replaces the same name, `null` removes it, `channels.add/remove` edit the channel list, and `"base": null` starts from an empty mock. Keep overlays uncommitted, for example in workspace `artifacts/` or task scratch.

```json
{
  "schema": "pivan.demo-overlay.v1",
  "commands": { "read_log_tail": null, "get_storage_usage": { "value": null } }
}
```

## Setting a scene

- `scripts/dev_bridge.sh demo-scene-patch '<actions-json>'` replays 1–50 existing user-intent actions (task and epic selection, live session, cockpit visibility and tab, sidebar view, Kanban details and similar). The whole list is checked against the allowlist in `src/app/devBridgeDemo.ts` before anything is dispatched. It is not a state setter.
- React-local state, such as Pi session tabs, the Velocity dialog or cockpit panes, uses the ordinary `click-selector`, `scroll-selector` and `set-input-value` commands.
- `scripts/dev_bridge.sh demo-run-script <name>` plays a mock script, for example `live-session` for a streaming session.
- `scripts/dev_bridge.sh demo-status` lists the mock identities, the passthrough allowlist and every unmocked call with its count.

- `scripts/dev_bridge.sh demo-capture <out> [css-selector] [scale] [method]` writes a PNG once fonts are ready, at an integer scale of 1–3 (default 2). The default `native` uses [WebKit viewport pixels](live-rendering.md#native-webkit-stills); explicitly pass `self-dom` to reconstruct the DOM instead.

Outside demo mode the four demo commands return 409 with `demo mode is not active`.

Example: open the base mock's offline-maps task in the Cockpit on its Indicators tab.

```bash
scripts/dev_bridge.sh demo-scene-patch '[
  {"type":"selection/taskOpened","payload":{"epicId":"E0003","taskPath":"/demo/northwind/epics/E0003-trailhead-mobile-app/T0141-offline-trail-maps"}},
  {"type":"harness/liveSessionChanged","payload":11},
  {"type":"uiPrefs/cockpitShown"},
  {"type":"tabs/tabActivated","payload":"task-cockpit:live"},
  {"type":"uiPrefs/cockpitRailPanelSet","payload":"general"}]'
```

A demo run reports the document as visible and delivers animation frames on a timer (`presentDemoWindow` in `src/demo/install.ts`), because an unpresented window otherwise reports hidden and stalls the Smoke gallery refresh and the frame-batched live-session stream. Wait for the expected selector or text before capturing; no step needs a presented window.

## Scenes and stills

A scene is a committed, reviewable JSON file that describes one shot or a short series; `demo/scenes/` holds the blog shots (01–08), an overlay variant (09) and an empty-base scene (10). One command renders it:

```bash
npm run demo:scene -- --task-path "$PIVAN_TASK_PATH" demo/scenes/01-kanban-board.json
npm run demo:scene -- --out "$OUT" --scratch "$SCRATCH" demo/scenes/*.json   # standalone, chosen folder
npm run demo:scene -- --check demo/scenes/*.json                                # validate only, launch nothing
```

Each scene runs on its own fresh `demo:open` instance that the command starts, uses and stops, also on failure or interrupt. It never attaches to or stops another instance. Without `--out`, stills go to the task scratch `evidence/screenshots/`. An existing output file is never overwritten, and the run refuses before launching when one would be.

```json
{
  "schemaVersion": 1,
  "mock": { "base": "default", "overlays": ["mine.json", { "schema": "pivan.demo-overlay.v1" }] },
  "window": { "width": 1440, "height": 920, "scale": 2 },
  "steps": [
    { "scenePatch": [{ "type": "uiPrefs/cockpitShown" }] },
    { "bridge": "click-selector", "selector": ".kanban-board-pane", "index": 0 },
    { "runScript": "live-session" },
    { "waitForText": "Ready", "selector": ".log", "timeoutMs": 10000 },
    { "capture": "board", "selector": null, "settleMs": 400 }
  ]
}
```

- **Mock:** `base` is `"default"` (the committed base mock) or `null` for an empty base. Overlays are file paths (relative to the scene file; regular files, no symlinks, at most 2 MiB) or inline overlay objects.
- **Window:** logical size and capture scale; the default is 1440×920 at 2x, so a full-viewport still measures 2880×1840 px. The runner resizes the window in physical pixels from the display's pixel ratio and fails when the OS clamps it. A capture step's `method` overrides `window.method`; otherwise the scene uses `native`.
- **Steps** (in order; each failing step stops the run with its index and the bridge error): `scenePatch` (the allowlist above), `runScript`, `bridge` limited to `click-selector`, `scroll-selector` and `set-input-value`, `waitForSelector`, `waitForText` and `capture`. `raw` and `dispatch` are not steps. Wait on a selector or text, never a fixed sleep alone; `settleMs` (default 400) is the runner's own wait before a capture.
- **Output:** `<scene>-<capture>.png`, where the scene name is the file name without `.json`, plus `<scene>-manifest.json` with the scene and overlay SHA-256, source revision, and each still's size, hash and verified `captureMethod`.
- A step that reaches an unmocked command surfaces the `demo mock missing: <command>` error from `demo-status`; add the mock to the base mock (or an overlay) instead of skipping it.

Validation happens before any launch: schema, step allowlist, overlay files, mock composition and unique capture names refuse with `<file>: <JSON path>: <reason>`. The committed scenes are validated by `src/__tests__/demoScenes.repo.test.ts` in the existing Vitest jobs, which also rejects real names and paths. Rendering the same scene twice gives the same file names and sizes; text that derives from the clock, such as the Details tab's last-updated time, differs between runs. Stills are local evidence: never commit or upload them, and read the [curated product-image rule](../dev-bridge.md#curated-product-images) before using one in documentation.
