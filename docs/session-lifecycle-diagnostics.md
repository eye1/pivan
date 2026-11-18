# WebKit lifetime mitigation and native diagnostics

Start with [Memory investigation](memory-investigation.md) for the concise tool-selection workflow and known memory incidents, fixes and regression coverage. This page owns native lifecycle evidence and recovery boundaries.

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

## Passive About UI reload count

About shows **UI reloads** beside Commit, sampled when the dialog opens. Native
process-lifetime accounting excludes the first main-document start and counts each
subsequent start once, regardless of cause. Other webviews, page finishes, termination
notifications without a new start, HMR without document replacement and About reopens
do not increment it. Full native relaunch resets it to zero. The saturating,
JavaScript-safe snapshot is independent of journal configuration, locks and writes;
it does not persist to disk, diagnose crashes or authorize reload/recovery actions.
The same successful atomic observation also records sequence/wall-time facts for
[memory chart UI-reload lines](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347),
independent of journal success. Initial startup emits no marker. Native memory caps
markers at the newest 2,048 sequences within an inclusive rolling 24h window;
eviction never changes the cumulative counter. Finish/other-window/HMR-only/About
activity still emits neither increments nor markers. New native process means empty
sample/marker storage and zero count, without journal replay.

## Bounded local journal

`<application-support-root>/diagnostics/lifecycle.jsonl` and
`lifecycle.previous.jsonl` hold at most two 1-MiB generations produced by this
adapter (2 MiB total). Production uses the existing Pivan support root; disposable
dev runs use their isolated HOME. Records are capped at 4 KiB and created owner-only.
Redirected directories, symlink/hard-link logs and oversized records are refused;
logging failures never change app/worker recovery. Files are appended across app
restarts, not cleared at startup. Older `pivan.lifecycle.v1` records remain readable
and coexist until ordinary rotation. Retention duration depends on event volume;
there is no guaranteed number of days or complete crash history.

Production-enabled `pivan.lifecycle.v2` observations (T1220) exist so unattended
incidents do not require the operator to remember a reset timestamp:

| Field                           | Meaning                                                                                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `at`, `boot`, `appPid`, `event` | UTC wall time, native boot identity, native PID and closed event name                                                                                              |
| `sequence`                      | Per-boot ordering of attempted writes, including attempts that fail; gaps are not successful observations                                                          |
| `nativeUptimeMs`                | Monotonic elapsed time since native diagnostic configuration; suspend accounting is platform-dependent, not a power-event detector                                 |
| `documentGeneration`            | Starts at zero per boot, advances on each main-window document-load start, not on focus/wake/heartbeat                                                             |
| `build`                         | Compiled app version, validated Git revision (nullable, optional `-dirty`), development/production mode, OS and architecture, numeric macOS version when available |

No session identity, worker PID, prompts, transcripts, workspace paths, URLs,
commands, tool output, navigation selections, notification payloads or credentials
are logged. There is no diagnostic network endpoint or new frontend command.
Missing/invalid revision is null, never guessed from the latest release. Every
record carries build identity so rotation does not orphan records from their build.
The numeric macOS version is collected once through NSProcessInfo; early records
or non-macOS records may have null `osVersion`.

### Native event sources

- Existing main-window events: `native_startup`, `document_load_started`,
  `document_load_finished`, `window_focused`, `window_unfocused`,
  `window_destroyed`; on macOS/iOS, `webcontent_terminated` and
  `webcontent_reload_failed`.
- macOS NSWorkspace notifications: `system_will_sleep`, `system_did_wake`,
  `displays_did_sleep`, `displays_did_wake`. Display sleep is not system sleep.
- macOS NSApplication notifications: `application_did_become_active`,
  `application_did_resign_active`, `application_did_hide`,
  `application_did_unhide`. Focus/activation is not inferred to be sleep/wake.
  `macos_observers_started` confirms once-only registration; observer tokens are
  retained for the native process lifetime. Other platforms do not emit these
  macOS facts.
- `native_heartbeat_started` records that the observer thread started;
  `native_heartbeat` follows approximately every five minutes. It is independent
  of JavaScript timers, has no catch-up burst, and ends with the native process.
  It observes only native execution—not renderer responsiveness, worker health,
  system sleep, or successful session recovery. A missing heartbeat is ambiguous
  (suspension, scheduling, exit or journal failure); it triggers no action.

### Reading an unattended incident

Retain both files after noticing a reset, including after an intentional app
reopen. An exact operator-observed time is helpful but not required to start
analysis: use recorded UTC times, build identity and boot/document ordering.

- New boot: native process restarted. Correlate with the operator's intentional
  reopen; do not assume every new boot is a crash.
- Same boot, new document generation: document replacement while native survived.
  A preceding `webcontent_terminated` identifies the WebKit termination callback;
  a document load alone does not establish why replacement occurred.
- Sleep/wake facts adjacent to a load establish ordering, not causation.
- No new boot/document observed: same-document UI state loss remains a candidate,
  but missing/rotated logs are also possible. This journal does not sample Redux
  or certify frontend health. Native heartbeat presence cannot rule those out.

The [memory diagnostic export](dev-bridge.md#production-memory-diagnostic-export)
can provide additional renderer/process facts when authorized. Never automate host
sleep or mutate an installed operator session merely to gather evidence. Follow
actual tool-access restrictions; do not use another access route to bypass a denial.

**Delivery limitation:** T1220 logging is an investigative increment, not a proven
fix for recurring resets. A merged source PR does not change the running installed
app. A separately authorized release/install is needed before future production
incidents can contain these fields/events. Do not retrospectively attribute an old
incident to a newly published release.

## Closed-session derived-cache reduction (T1239)

Closing a session now refreshes the Cockpit's module-level bulk artifact and
hydrated diff results even when the view is hidden/unmounted. See the
[read-model lifetime contract](cockpit-projections.md#bulk-derived-result-lifetime-t1239).
This addresses a demonstrated post-close retention path without altering primary
session cleanup, native worker ownership, recovery or genuine-crash reload fallback.
It does not establish how much the path contributed to production memory growth,
force GC, guarantee physical reclamation or certify overnight reset prevention.

## UI callback lexical lifetime (T1239)

Tree sizing, Cockpit tab repacking and the stable Kanban filter toggle create
callbacks in narrow top-level invocation scopes, outside their components' broader
props environments. These callbacks do not need file/selection handlers or workspace
catalogs. An empty dependency array alone does not exclude shared lexical bindings.
Keep observer disconnection, current file/tab actions, focus-preserving layout and
functional filter updates intact; do not substitute latest-state refs or evict data.

The tree, Cockpit tab and Kanban component tests inspect actual callback scopes in
an isolated Node worker and protect adjacent UI behavior. Their original-source
negative controls retain the unwanted bindings; narrow scopes remove those edges.
This complements source-correlated WebKit retainer paths, but is not a whole-heap
collection test, a physical-memory savings measurement or proof that every background
termination is prevented. DOM/Fiber and React state-setter references remain valid
owners of current UI state. No runtime Inspector, forced GC or new monitoring is added.

## Immutable recovery boundary

A lost frontend projection is not worker death. Existing native OS-held RPC,
canonical transcript/inode and task locks refuse competing workers before spawn;
exact-file Resume preserves saved transcript bytes and human gates. Claims last
through owned-child reaping, not tab lifetime or silence. Do not unlink ownership
lock files or treat the journal as permission to start, close or kill a worker.
Explicit Resume can refuse a still-live owner; only real exit/release makes Resume
eligible. Diagnostics do not change navigation persistence, crash fallback or
retained exclusion.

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
