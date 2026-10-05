# WebKit lifetime mitigation and native diagnostics (T1138)

## Best-effort background policy

The main view uses Tauri's supported `backgroundThrottling: disabled` setting to
reduce discretionary inactive-view suspension/unloading. This costs background
resources; it does not prevent every OS memory-pressure termination or prove the
cause of a sleep/wake incident. The supported source stack is Tauri 2.11.1 / Wry
0.55.1. Tauri/Wry support this policy on macOS 14+ (iOS 17+); it is not a
mitigation for older macOS or Linux/Windows/Android. Qualification ran on macOS
26.6.2. Native compilation and disposable reload smoke qualify the integration;
physical host sleep and universal crash prevention are not certified.

Native hooks record WebContent termination before preserving Tauri's default
reload fallback. There is no periodic reload, wake-triggered worker restart,
automatic reattachment or new task lifecycle framework.

## Bounded local journal

`<application-support-root>/diagnostics/lifecycle.jsonl` and
`lifecycle.previous.jsonl` hold at most two 256-KiB generations produced by this
adapter. Production uses the existing Pivan support root; disposable dev runs use
their isolated HOME. Records contain only schema `pivan.lifecycle.v1`, UTC time,
native boot identity, app PID and a closed event name. No session identity, worker
PID, prompts, transcripts, paths, URLs, commands, tool output or credentials are
logged. Files are owner-only on creation. Redirected directories, symlink/hard-link
logs and oversized records are refused; logging failures never block UI/workers.

Events: `native_startup`, `document_load_started`, `document_load_finished`,
`window_focused`, `window_unfocused`, `window_destroyed`, and on macOS/iOS
`webcontent_terminated` / `webcontent_reload_failed`. Only the main window's events
are recorded. An unchanged boot with new document events means native survival;
a new boot indicates a native restart. Focus alone is not sleep/wake evidence.
There are no host power notifications or frontend history dumps.

Retain both bounded files with operator-observed timing and build/macOS identity
for an authorized investigation. The existing [memory diagnostic export](dev-bridge.md#production-memory-diagnostic-export)
can correlate renderer/process facts. Never automate host sleep or mutate an
installed operator session merely to gather evidence.

## Immutable recovery boundary

A lost frontend projection is not worker death. Existing native OS-held RPC,
canonical transcript/inode and task locks refuse competing workers before spawn;
exact-file Resume preserves saved transcript bytes and human gates. Claims last
through owned-child reaping, not tab lifetime or silence. Do not unlink ownership
lock files or treat the journal as permission to start, close or kill a worker.
Explicit Resume can refuse a still-live owner; only real exit/release makes Resume
eligible. This mitigates UI loss without redesigning retained exclusion.

Regression owners: `src-tauri/src/lifecycle_diagnostics.rs` tests cover bounded
private rotation, redirected-file refusal, fixed record shape and Tauri config
parsing; `src-tauri/src/pi_live/tests.rs` covers lost-UI live-owner refusal,
transcript/task aliases, unrelated-worker survival and dead-owner Resume. The
provider-free disposable UI fixture demonstrates document reload/native survival,
visible refusal and exact-file recovery, not production-provider or physical-sleep
behavior.
