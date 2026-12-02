# 0009. Demo mode enters only through the native transport seam

Related guide: [demo mode](../dev-bridge/demo-mode.md).

## Context

Scripted screenshots need canned native responses, but the demo must not change ordinary behavior or ship in release bundles.

## Decision

- `nativeTransport` is the single frontend seam for native invoke, listen and emit. Services and adapters import from it and never from `@tauri-apps/api/core` or `event` directly.
- Ordinary runs call Tauri with the caller's exact arguments. Only a development build started with the explicit demo signal loads the scripted transport. `import.meta.env.DEV` is statically false in production builds, so the demo module and its mocks are not in the release bundle.
- A mock maps native command names to canned responses, declares the event channels the app may subscribe to and names event scripts. Overlays apply in order: an entry replaces the same-named entry, `null` removes it and `"base": null` starts empty. The result is validated again, so a script never targets a channel an overlay removed, and the error names the offending overlay. A committed base may be a typed TS module so `tsc` checks it against service types.
- Calls without a mock reject and are recorded. Only a named passthrough allowlist reaches the real backend. Window and plugin calls use Tauri directly and are outside the seam by design.
- Every demo-only bridge command refuses unless the transport is the demo adapter. A scene replays existing user-intent actions from an explicit allowlist and is not a generic state setter.
- An unpresented development window reports `document.hidden` and delivers no animation frames, which would starve visibility-gated refreshes and frame-batched streams. A demo run therefore reports visible and schedules frames on a timer. This module loads only through the demo-gated dynamic import.
- The scene runner is orchestration only: every effect is injected, so steps, window fit, size checks and the manifest are tested without an app. It refuses unless the app reports demo mode, stops at the first failing step and verifies the window size because the OS may clamp it. Capture takes an explicit scale once fonts are ready and uses no in-app timer, which can stall in a hidden window.
- A scene or mock error names the file and JSON path and exits before anything launches.

## Consequences

- New native calls reach demo mode only by being mocked or added to the passthrough allowlist.

## Code location

- `src/services/nativeTransport.ts`
- `src/demo/demoTransport.ts`
- `src/demo/install.ts`
- `src/demo/mockFormat.ts`
- `src/demo/sceneFormat.ts`
- `src/demo/sceneRunner.ts`
- `src/app/devBridgeDemo.ts`
- `scripts/demo_mock_compose.mjs`
- `scripts/demo_scene.mjs`
