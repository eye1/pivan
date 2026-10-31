# Memory investigation: start here

Use the smallest observation that can change the next decision. Check applicable
upstream fixes before building a profiler experiment. This guide covers both the
installed app and an owned diagnostic build; it does not authorize app restarts,
Inspector changes, workloads or permission changes.

## Before profiling: versions and known fixes

1. **Describe the symptom.** Distinguish growing JavaScript, native graphics/layers,
   allocator capacity, whole-window lifetime and WebContent termination. For a past
   termination, start with the [lifecycle journal](session-lifecycle-diagnostics.md#reading-an-unattended-incident).
2. **Record the actual environment.** Keep running Pivan version/SHA, current main,
   diagnostic checkout, lockfiles and installed OS/framework versions separate.
   A frozen worktree is not evidence that current Pivan needs another upgrade.
3. **Search primary issues and releases.** Match the observed class and lifecycle
   against WebKit/Apple, Tauri/runtime-wry, Wry, Tao and native bindings such as
   `objc2`. Record affected version, fix commit and a release that actually carries
   it—not just “latest.” Check ownership/API migrations as well as version numbers.
4. **Prefer a relevant update and recheck over bespoke profiling.** Preserve a small
   authorized pre-update baseline first if a restart would destroy evidence. Change
   one layer at a time when possible; upgrade only with the required approval.
   Continue profiling if the symptom persists or no applicable shipped fix is known.

Tauri/Wry/Rust bindings and Apple's **system WebKit are different update layers**.
A Tauri upgrade does not replace WKWebView's engine. A normal Safari/macOS update
can update it; Safari Technology Preview alone does not replace Pivan's engine.
Check the resulting framework build rather than relying on the Safari label.
These commands read **on-disk metadata**, not a running process's loaded image:

```bash
sw_vers
/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' \
  /System/Library/Frameworks/WebKit.framework/Versions/A/Resources/Info.plist
```

Map that build to published source/release metadata; platform prefixes can differ
between macOS versions. An upstream merge is not proof of installed coverage, and
installed coverage is not proof that this bug caused the incident. See the
[WebKit/objc2 case study](memory-investigation-t1426.md).

## Set up production or development observation

**Use the same approved workspace for a production/development comparison.** It is
real shared state, not a sandbox: edits, task state and catalog/watcher activity
remain visible to both apps. Never execute the same task concurrently. Separate
app identity, ports, profile/HOME and session history; do not copy credentials.

| Target                      | Setup                                                                                                                                                                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Running production app      | Preserve the process and sessions. Resolve its exact PID/birth and owned loopback port; use the existing capture-only bridge. Do not enable full smoke control or restart merely to collect diagnostics.                                                                                                 |
| Development build           | Prepare a feature checkout, then follow the [manual diagnostic instance recipe](dev-bridge.md#operator-driven-manual-diagnostic-instance). Use a distinct instance and Vite/HMR/bridge ports, fresh HOME/XDG/profile/history, explicit selection of the same workspace and that profile's auto-sync off. |
| Production-like owned build | Use a reviewed release artifact and a separate profile/bundle identity. Do not install over or stop the operator app. Qualify its workspace selection and capture-only bridge before observing.                                                                                                          |

The [manual launch recipe](dev-bridge.md#operator-driven-manual-diagnostic-instance)
owns the complete profile, toolchain, port and DEV-only job/cleanup environment;
confirm persisted workspace selection before collection. Disabled jobs do not stop watchers,
manual actions or work already admitted by another app. DEV React User Timing and
HMR can retain data/change the document: use a release artifact for production
memory parity, or label these confounders. Restore temporary diagnostic config
before delivery once its bound readers are finished.

A [disposable synthetic workspace](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures)
is useful for tool/fixture acceptance, but does not reproduce the common real
workspace's catalog or workload. Do not bypass that launcher's scratch-only guard
to point it at the real workspace; use the ordinary manual-diagnostic launch path.

## Shortest useful investigation

1. **Take a bounded baseline.** Resolve the target and port; do not assume the
   default port belongs to it. With a fresh private output directory and the
   admitted port, use the [memory export](dev-bridge.md#production-memory-diagnostic-export):
   ```bash
   PIVAN_DEV_BRIDGE_PORT="$PORT" scripts/dev_bridge.sh health
   PIVAN_DEV_BRIDGE_PORT="$PORT" scripts/dev_bridge.sh memory-diagnostic-export 15 > "$OUT/memory.json"
   ```
   Production capture-only mode supports the export, not general `get-state` or
   `get-memory`. Require verified attribution, complete WebContent coverage and
   fresh distinct samples; unavailable/stale values are not zero.
2. **Match lifecycle checkpoints.** Record idle baseline → completed-open → normal
   close → stated idle interval, then repeat the same counted workload. Keep source,
   cohort/document, catalog, geometry/focus and allocator comparable. Capture timing,
   real provider work and observation overhead can change the result.
3. **Classify before attaching.** Separate app/WebContent from GPU/network/Pi
   children, JS from native graphics, physical footprint from virtual/allocated
   size, and live objects from capacity. Zero known session/RPC/diff owners is a
   useful discriminator, not a complete heap census.
4. **Choose one discriminating tool below.** Set finite time, reader-memory,
   output/disk and pressure limits first. Validate actual data/coverage, not just
   an attach/start/export acknowledgement. A failed qualification is not a negative
   result about the suspected leak.
5. **Validate a correction.** Require original-fail/repaired-pass owner or lifecycle
   evidence plus active-session/adjacent behavior. A source-backed, exercised
   retain/release imbalance can explain survival without a discoverable root.
   Allocation origin alone cannot. Low memory after a cold restart is not a cure.

## Tools that helped—and their limits

| Tool                                                         | Use it for                                                                                 | Main limitation                                                                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Memory export / passive owner counters                       | Process footprint, identities, sessions/RPC/editor/diff and weak-lifetime observations.    | Counts and UTF-16 slots are not bytes; weak noncollection is inconclusive.                                                                              |
| Safari Memory timeline                                       | Coarse JS/page/layer categories; start with Memory only.                                   | Categories/capacity do not reconcile directly to process footprint; recording itself costs memory.                                                      |
| Inspector heap snapshots                                     | Surviving JS objects and encoded retaining paths.                                          | Expensive and possibly GC-triggering; can destabilize a large renderer. Encoded edges/dominators are not complete strong/native ownership.              |
| `footprint`, `vmmap`, `heap`                                 | Native graphics/VM accounting and allocated-class populations.                             | Dirty, swapped, reclaimable, virtual and wrapper bytes overlap or describe different things; never add them indiscriminately.                           |
| `leaks`, Xcode Memory Graph / admitted debugger              | Native reference relationships and selected object/VM-region investigation.                | Scanner edges are not automatically strong ownership; a selected graph is not an exclusive cross-process owner. Verify run-state after debugger detach. |
| `malloc_history`                                             | Allocation origins when stack logging was enabled before the relevant allocations.         | Missing historical logs cannot be reconstructed; logging/lite allocators perturb behavior. Creation stack ≠ retaining owner.                            |
| Instruments / `xctrace`                                      | Native allocation generations and retain/release history.                                  | Actual target attachment/coverage must succeed. T1426 attachment failed despite debugger access; do not change protections to force it.                 |
| [Offline analysis tools](../tools/memory-analysis/README.md) | Validate saved graphs, selected paths/dominators, allocation/OS reports and action counts. | Strict format/resource bounds; missing fields or partial prefixes cannot supply absent ownership information.                                           |

**Automation compatibility:** the [Safari CLI](web-inspector-cli.md#prerequisites-and-authority)
is qualified for English Safari/macOS **26.6.2**, not automatically for newer
versions such as 27.2. Requalify its adapter separately; never bypass its version,
focus, identity or resource guards. For manual opt-in/capture use the
[Inspector setup guide](web-inspector-memory-capture.md). For native tool setup,
use the installed SDK manuals and Apple's [memory guidance](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use)
and [native reference-tracing examples](https://developer.apple.com/videos/play/wwdc2018/416/);
local attach failure does not mean those tools do not exist.

Keep raw heaps, stacks, transcripts, screenshots and process metadata private.
Share reviewed numeric/static summaries only. A timeout/cancel acknowledgement
is not proof that in-target work stopped; never blindly repeat an expensive capture.

## Confirmed findings, fixes and regression coverage

These are examples of useful fixes, not a claim that every incident has the same
cause or that their byte savings add up. Test links identify rerunnable source
coverage, not proof of an installed build or overnight prevention.

| Example                                                | Delivered correction / evidence                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Failed RPC setup retained handlers                     | [PR #488](https://github.com/codexa-bh/pivan/pull/488); [subscription regressions](../src/__tests__/piRpcEventsService.test.ts).                                                                                                                                                                                                                                                                                                        |
| Selector caches retained closed-session artifacts      | [PR #555](https://github.com/codexa-bh/pivan/pull/555); [lifetime and active-session controls](../src/__tests__/cockpitReadModelLifetime.test.ts).                                                                                                                                                                                                                                                                                      |
| Stable callbacks shared catalog-bearing lexical scopes | [PRs #566](https://github.com/codexa-bh/pivan/pull/566), [#582](https://github.com/codexa-bh/pivan/pull/582), [#599](https://github.com/codexa-bh/pivan/pull/599); [session](../src/__tests__/PiSessionCallbackCapture.test.tsx), [surface](../src/__tests__/CatalogCallbackCapture.test.tsx) and [editor](../src/__tests__/EditorPiSessionLaunchLifetime.test.tsx) regressions. Empty dependency arrays alone do not exclude captures. |
| Ordinary history caused unnecessary JSON parsing       | [PR #506](https://github.com/codexa-bh/pivan/pull/506); [protocol parsing tests](../src/__tests__/questionnaire.test.ts). Allocation churn, not demonstrated retention.                                                                                                                                                                                                                                                                 |
| Native WebKit scrolling layers survived close          | [T1426](memory-investigation-t1426.md): upstream missing-release fix, verified updated engine source and operator-reported major improvement; no matched local causal regression.                                                                                                                                                                                                                                                       |

A quiet action log is not native quiescence, and pending-minus-fulfilled events
are not leaked requests. Keep adverse/negative experiments with the incident;
use current tool runbooks rather than historical scripts with embedded targets.
