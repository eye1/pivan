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
