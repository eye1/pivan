# Pivan WebView origin identity

Pivan uses explicit, supported WebView origins so macOS WebKit activity can be attributed to the app without renaming Apple helper executables or patching Tauri/Wry.

| Mode | Origin | Delivery |
| --- | --- | --- |
| Development | `http://pivan.localhost:<isolated-port>` | Vite loopback server and websocket HMR |
| Production | `pivan://localhost` | Tauri `Builder::register_uri_scheme_protocol` and the public bundled-asset resolver |

`pivan.localhost` resolves through the reserved `.localhost` loopback namespace. `launch-dev.sh` keeps its existing per-worktree port allocation and writes both `build.devUrl` and the main window URL with that host. Vite remains bound to loopback; no remote host or permission is added.

The production `pivan` protocol is registered through Tauri's public custom-protocol API. Release builds navigate the configured main WebView to `pivan://localhost` during supported Tauri setup; development builds retain their configured Vite URL. The protocol handler resolves only bundled app assets, returns an exact `Access-Control-Allow-Origin: pivan://localhost`, preserves Tauri's generated asset CSP header, and fails closed with `404` for missing assets. Tauri classifies a registered custom protocol as local for invoke, plugin, and capability authority, so `src-tauri/capabilities/default.json` does not need a remote-origin grant.

The development bridge `get-state` result includes `webview.href`, `webview.origin`, `webview.mode`, and `webview.pivanIdentifiable`. Use that result in dev and production smoke to prove the loaded origin alongside invoke/plugin and process-coalition evidence.

This boundary intentionally does not promise an arbitrary Activity Monitor process label. Apple owns the `com.apple.WebKit.*` executable names, and Tauri/Wry exposes no supported process-renaming API. The accepted identity is the Pivan-specific origin plus the existing Pivan-attributed WebKit coalition/display names.
