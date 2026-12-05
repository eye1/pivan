# Dev bridge — Production bridge

← [Dev bridge runbook](../dev-bridge.md)

Read this page before capturing from a production build. Ordinary task smoke uses an owned development instance and needs none of it. Nothing here authorizes installing, restarting or instrumenting the operator's app: that needs its own explicit scope.

## Bridge modes in production builds

- Production builds expose capture-only mode by default. Set `PIVAN_CAPTURE_BRIDGE=0` before launch to disable it.
- Capture-only mode admits only `capture-self` with `self-dom` and the [read-only, bounded memory export](diagnostics.md#production-memory-diagnostic-export). It does not admit native WebKit snapshots or general UI driving. `PIVAN_DEV_BRIDGE` does not select a mode in release builds.

## Production build

For an explicitly authorized production rebuild or restart, [install at the stable app path](../development-testing.md#explicit-local-production-verification) and use `./launch-prod.sh` so the app inherits capture environment settings. The normal [production singleton admission](../git-workflows.md#production-singleton-admission-t1471) applies; the launcher does not stop any existing instance. Production workspace selection comes from persisted startup setup, not `PIVAN_WORKSPACE_ROOT`.

Verify the installed identity and capture from the already-running instance on its [capture port](../dev-bridge.md#screenshot-capture):

```bash
scripts/prod_app_identity.sh --app "$HOME/Applications/Pivan.app"
scripts/capture_app_window.sh /path/to/screenshot.png
```

Use the actual installed bundle path if it differs from the default. App-owned DOM capture does not require Screen Recording.
