# Dev bridge — Production bridge

← [Dev bridge runbook](../dev-bridge.md)

Read this page before capturing from or driving a production build. Ordinary task smoke uses an owned development instance and needs none of it. Nothing here authorizes installing, restarting or instrumenting the operator's app: that needs its own explicit scope.

## Bridge modes in production builds

- Production builds expose a narrow capture-only endpoint by default for `capture-self` with `self-dom`. The native WebKit method is refused in both production bridge modes.
- Full production UI-driving commands require the explicit smoke/test opt-in `PIVAN_SMOKE_BRIDGE=1`; production/release builds ignore the generic `PIVAN_DEV_BRIDGE` flag for full control.
- Production capture-only mode accepts `capture-self`, `memory-diagnostic-export`, native `web-inspector-status` / `web-inspector-revoke` (see below), plus the narrow `ui-profiler-enable`, `ui-profiler-summary`, `ui-profiler-reset`, and `ui-profiler-disable` diagnostics. These commands do not drive UI intent; screenshots render current DOM state, the memory export only reads bounded diagnostics, and profiler commands only toggle/fetch the bounded in-memory UI-blocking profiler.
- Capture-only production bridge is for self-snapshot screenshots, not general production automation.
- Full production bridge use remains an explicit smoke opt-in through `PIVAN_SMOKE_BRIDGE=1`; do not use `PIVAN_DEV_BRIDGE` for production full-control smoke.

## Native inspection status and revocation

`POST /command` accepts `web-inspector-status` (read-only) and
`web-inspector-revoke` (idempotent disable-only). Each requires
`expectedAppIdentity`, the exact `pid:birth` identity in the admitted memory
export. Optional transport fields are `requestId` and `responseTimeoutMs`;
unknown fields, missing/malformed identity and mismatched native birth refuse.
There is no wire parameter that enables inspection, no generic native invocation,
and no widening to ordinary production UI-driving commands.

These two routes call the main native WebView directly, not a frontend event or
DOM/AX button. Result `inspection` contains `schemaVersion:
"pivan.web-inspector-status.v1"`, `appIdentity`, and `status` with `available`,
`enabled`, `reason`. Native readback is authoritative. An acknowledgement timeout
means unknown state; an admitted disable may still complete. No automatic retry.
Closing About is supported during capture and cleanup. Old apps lacking these
commands require a separately authorized update, not a full-smoke-mode override.

## Production build

Normal production exposes capture-only screenshot support by default. For rebuild/restart tasks, install to the stable app path and launch the installed binary directly so bridge environment is inherited:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
scripts/prod_app_identity.sh --app "$HOME/Applications/Pivan.app"
open "$HOME/Applications/Pivan.app"
```

For full UI-driving production smoke, use the helper that launches the installed app binary with bridge env inherited. The explicit `PIVAN_SMOKE_BRIDGE=1` mode used by the helper enables full diagnostic control; it is not a singleton bypass. [Production admission](../git-workflows.md#production-singleton-admission-t1471) admits one runtime per user before bridge/runtime setup, without killing the existing app. Normal-admission regression smoke must also launch two disposable production processes without this flag and prove survivor usability; full-bridge smoke alone is not that evidence. An already-running legacy overlap-enabled version does not participate; source smoke is not installed-adoption proof. Release builds ignore `PIVAN_WORKSPACE_ROOT` as a live workspace fallback, so the helper uses that variable only as smoke input: it writes an isolated persisted `workspace.json` under a temporary HOME before launch. If you need to exercise `/Applications/Pivan.app` instead of the default `$HOME/Applications/Pivan.app`, pass `PIVAN_PROD_APP_PATH=/Applications/Pivan.app` explicitly:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace scripts/launch_prod_smoke_bridge.sh
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace PIVAN_DRY_RUN=1 scripts/launch_prod_smoke_bridge.sh
```

Do not rely on `PIVAN_SMOKE_BRIDGE=1 open "Pivan.app"`; LaunchServices is not reliable for passing shell env vars into the app, and production workspace selection must come from persisted startup setup state.
