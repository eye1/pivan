# Evidence — WebKit lifetime mitigation and native diagnostics

← [WebKit lifetime mitigation and native diagnostics](../session-lifecycle-diagnostics.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Regression and smoke evidence

`src-tauri/src/lifecycle_diagnostics.rs` tests cover bounded private rotation,
redirected-file refusal, fixed safe record shape, cross-boot/v1 retention,
sequence/document progression, closed notification codes and Tauri configuration.
`src-tauri/src/pi_live/tests.rs` retains lost-UI live-owner refusal, transcript/task
aliases, unrelated-worker survival and dead-owner Resume coverage.

On macOS, test the actual Objective-C observer registration on isolated,
process-local notification centers (no host power action):

```bash
clang -fobjc-arc -framework Cocoa -Wall -Wextra -Werror \
  src-tauri/tests/lifecycle_observers.m -o "$PIVAN_TASK_SCRATCH/lifecycle-observer-test"
"$PIVAN_TASK_SCRATCH/lifecycle-observer-test"
cargo test --manifest-path src-tauri/Cargo.toml lifecycle_diagnostics -- --test-threads=1
```

This verifies all eight mappings, center isolation, refusal to forward payloads
and teardown. Linux compilation cannot prove Cocoa registration. Disposable macOS
app smoke separately observes startup/observer identity, native heartbeat and
deliberate document reload with unchanged boot. Simulated notifications/reloads
are explicitly not physical sleep, an overnight reproduction or prevention proof.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/session-lifecycle-diagnostics.md — Bounded local journal (baseline L49)

``````````text
Production-enabled `pivan.lifecycle.v2` observations (T1220) exist so unattended
incidents do not require the operator to remember a reset timestamp:
``````````

### 2. docs/session-lifecycle-diagnostics.md — Reading an unattended incident (baseline L110)

``````````text
**Delivery limitation:** T1220 logging is an investigative increment, not a proven
fix for recurring resets. A merged source PR does not change the running installed
app. A separately authorized release/install is needed before future production
incidents can contain these fields/events. Do not retrospectively attribute an old
incident to a newly published release.
``````````

### 3. docs/session-lifecycle-diagnostics.md — Closed-session derived-cache reduction (T1239) (baseline L118)

``````````text
Closing a session now refreshes the Cockpit's module-level bulk artifact and
hydrated diff results even when the view is hidden/unmounted. See the
[read-model lifetime contract](cockpit-projections.md#bulk-derived-result-lifetime-t1239).
This addresses a demonstrated post-close retention path without altering primary
session cleanup, native worker ownership, recovery or genuine-crash reload fallback.
It does not establish how much the path contributed to production memory growth,
force GC, guarantee physical reclamation or certify overnight reset prevention.
``````````
