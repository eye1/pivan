# T1426: native memory retention — findings and profiling lessons

← [Memory investigation: start here](memory-investigation.md)

Investigation: **2026-10-26–30**. Public research was reviewed on October 28–29.
**Unresolved:** no causal retaining-owner repair or current-production memory-recovery
regression was delivered. The operator closed the investigation pending a possible
future reopen. This repository note preserves the useful evidence and process
lessons; it does not reopen profiling or grant app, permission or process controls.

## Latest findings and their scope

| Evidence                                                | Observation                                                                                                                                                                                                                                                                                                              | What it does not establish                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installed Pivan 0.2.29 (`602b474e`)                     | After ordinary operator close, known sessions/owners were zero while WebContent stayed about **3.75 GiB** across two observations 65.7 seconds apart. A native report classified about **3.41 GiB / 91% of its dirty total** as Graphics; a separate Memory-only Inspector capture reported about 283 MiB of JavaScript. | These are different accounting categories/checkpoints, not quantities to subtract or exclusive retained-byte attribution.                                                                                        |
| Separately owned 0.2.30-source diagnostics (`db0c528b`) | Repeated synthetic session rendering/normal close left growing scanner-reported WK layer/KVO/surface populations. One no-live-inspection control ended at **92 / 8 / 62**, versus **1 / 0 / 1** at baseline, after three closes and 30 seconds idle.                                                                     | A growing native population, not a fixed per-session slope, complete ownership proof or reproduction of all original multi-GiB graphics charge.                                                                  |
| Native relationship inspection                          | Selected reported layers retained contents and belonged to detached model-layer fragments; retired-peer associations differed from live controls. The enumerated parent/mask graph did not establish a containment cycle.                                                                                                | Not an exclusive external retainer, universal absence of other holders or certified strong semantics for every scanner edge.                                                                                     |
| Operator reports on production 0.2.33                   | Memory initially stayed low for a long period and reached about **2.4 GB** after hours. A later report was about **3.5 GB with three sessions open, two idle**, with the issue still considered excessive.                                                                                                               | Attributed reports, not agent-measured matched checkpoints. Metric/process aggregation, workload and loaded WebKit identity were not requalified. Earlier apparent improvement is not proof of a stable plateau. |

The synthetic transport executed no real model/provider/tool workload. These were
real-workspace diagnostic cohorts, **not an immutable sandbox**: catalog, watcher,
viewport, focus, timing, packaging and document differences remained confounders.
Fresh HOME/history did not certify complete WebKit cache isolation.

Controls that did **not** justify a fix:

- Tiny/body capture, About and readonly Markdown cases did not reproduce the same
  growing population; some native resources retired after delay. This does not
  exclude different content or historical workloads.
- Empty/Running-only session controls were negative; text/tool rendering was more
  relevant. Generic close/status animation alone was not an adequate explanation.
- Scrollbar variants, animation disabling and a redundant-scroll-write guard did
  not eliminate native retention. Experimental changes were rejected/restored.
- The no-live-inspection control reproduced growth: intermediate heap/debugger
  observation was not necessary, although timing/amplification remained possible.
- Inner-follow disabling and later fresh A/B/A preparation never produced a qualified
  comparison because foreground/workload gates failed. They are **not negative
  results about the hypothesis**. No production assertion was weakened to pass them.

## Known bugs and comparable reports

### Leading unfinished lead: WebKit scrolling-layer ownership

[WebKit bug 314358](https://bugs.webkit.org/show_bug.cgi?id=314358) /
[PR #64511](https://github.com/WebKit/WebKit/pull/64511), merged May 9, 2026 as
[312950@main](https://commits.webkit.org/312950@main), describes
**WKCompositingLayer leaks from subscrollers and layer-configuration changes**.
`LayerRepresentation::operator=` overwrote an old platform-layer pointer without
releasing it. The correction retains the incoming layer before releasing the old
one, including alias/self-assignment considerations.

During this investigation, passive on-disk framework metadata was
`21624.5.1.11.3`; the corresponding public version-suffix tag
[WebKit-7624.5.1.11.3](https://github.com/WebKit/WebKit/blob/WebKit-7624.5.1.11.3/Source/WebCore/page/scrolling/ScrollingStateNode.h#L117-L128)
still contained the faulty assignment. This is a **strong source-level candidate**,
not proof of the original or current production process's loaded binary, patch
inclusion, exercised Pivan path or graphics-byte ownership. Later 625-family public
source uses a variant-based representation; the exact shipping Apple fix/build was
not established by this work. Absence of a bug number from release notes does not
prove absence of the fix.

**Important proof-model correction:** an unmatched retain can keep an object alive
after its owning pointer has been overwritten. There may be no surviving root
pointer to discover. A source-backed retain/release imbalance with an exercised
path and original-fail/fixed-pass evidence is a valid causal route; an exclusive
currently reachable root chain is not the only one.

Untackled: confirm the loaded engine/fix level, map the actual Pivan scrolling
lifecycle to this assignment path, and obtain a qualified affected-versus-fixed
comparison. No private layer-release hook, forced reload or speculative React
cleanup is justified by the source match alone.

### Similar symptoms are leads, not interchangeable diagnoses

- [Koushi #1616](https://github.com/shinaoka/koushi-matrix/issues/1616) reported
  `WebKit LayerBacking` surfaces surviving removal of a conversation from view.
  Its [follow-up](https://github.com/shinaoka/koushi-matrix/issues/1616#issuecomment-6397271659)
  independently names bug 314358 and old tagged source. However, a standalone
  100-change synthetic WKWebView case **did not reproduce** its layer cycles, and
  some repeated-history growth plateaued. We did not derive a working Pivan
  reproducer from that report or prove that all retained graphics were leaked.
- [cmux #5953](https://github.com/manaflow-ai/cmux/issues/5953) mentions WebKit layer
  cycles and large IOSurface accounting, but primarily studies a **different
  SwiftUI context-menu cycle**. Its separate IOSurface investigation was not followed
  far enough here to establish a shared cause; its mitigation is not a Pivan fix.
- [Wry #536](https://github.com/tauri-apps/wry/issues/536) and its
  [2022 fix #587](https://github.com/tauri-apps/wry/pull/587) concern whole WebViews
  surviving native-window close, not ordinary session panels inside one WebView.

### Dependency fixes already delivered — do not repeat the upgrade

The frozen original/diagnostic source used Tauri/runtime-wry 2.11.1, Wry 0.55.1
and Tao 0.35.2. **That was not current product main.**
[PR #686](https://github.com/codexa-bh/pivan/pull/686) already delivered the coordinated
upgrade present in 0.2.32/0.2.33 source:

- Tauri **2.12.5**, runtime-wry **2.12.3**, Wry **0.57.1**, Tao **0.37.2**;
  JavaScript API/CLI **2.12.4**.
- [Tauri #15224](https://github.com/tauri-apps/tauri/pull/15224) changes
  `WithWebview` from transferred +1 handles to callback-scoped borrowed pointers.
  Pivan's matching [`__bridge` adapter](../src-tauri/src/web_inspector.m) and
  [exact-runtime ownership regression](../src-tauri/src/web_inspector_ops.rs) were
  already migrated. Reapplying the old `__bridge_transfer` compensation to the new
  runtime would risk over-release/use-after-free.
- [Tao #1368](https://github.com/tauri-apps/tao/pull/1368), published in 0.37.2,
  repairs an extra native-window retain and missing superclass deallocation.
  The old 0.35.2 source contained the extra retain. Native-window churn is still a
  different lifecycle from the observed session-panel symptom.
- [Wry 0.57.1 notes](https://github.com/tauri-apps/wry/releases/tag/wry-v0.57.1)
  include opener-shared script/IPC lifetime and activation fixes. Applicability to
  Pivan's specific retention was not demonstrated.

These are existing dependency-task deliveries, not a T1426 repair or proof of
installed memory recovery. Tauri does not bundle a replacement macOS WebKit engine;
installing Safari Technology Preview alone does not update an app's system
WKWebView. See [Tauri's WebView version guide](https://v2.tauri.app/reference/webview-versions/).

## Start with research and current-version checks

**Do this before extending bespoke profiling or proposing another patch:**

1. Name the symptom precisely: native layer/surface retention, JS reachability,
   allocator capacity and whole-window lifetime are different questions.
2. Search primary WebKit/Apple/Tauri/Wry/Tao issues, commits and release notes using
   the observed class names and lifecycle. Retain URLs, dates, fix commits, affected
   versions and failed/negative reproductions; search snippets alone are not evidence.
3. Compare **running build**, **current main**, **frozen diagnostic checkout**,
   committed lockfiles and OS/framework identity separately. A preserved old worktree
   is not proof the current application needs an upgrade. Check existing merged
   delivery before recommending duplicate work.
4. Inspect platform coverage and ownership/API changes, not only version numbers.
   A fix merged upstream is not necessarily in the installed binary; a source
   upgrade is not installation. Qualify the loaded target before a runtime claim.
5. State the missing discriminator and competing explanations. If no permitted
   experiment can distinguish them, retain that limit rather than ship an optimization
   as a memory repair.

This upstream triage came too late in T1426. It should have prioritized the concrete
missing-release hypothesis before more custom control work and unsupported
conclusions about the profiling-tool market. It does not establish that every
previous measurement was unnecessary or that the upstream fix explains Pivan.

## What helped and what did not

- **Classify graphics versus JS first.** Memory-only Inspector categories plus native
  `footprint`/`vmmap` reports redirected the investigation toward backing resources.
  Shared mappings, virtual size, dirty/compressed accounting, reclaimable storage,
  wrapper malloc bytes and physical charge are not interchangeable or additive.
- **Use native populations and controls, not footprint alone.** Native `heap`/`leaks`
  censuses, model-layer relationships and ordinary release controls supplied useful
  evidence even when scalar memory varied. Scanner cycles/references do not by
  themselves certify strong ownership or correlate every wrapper with its pixels.
- **Use documented native reference tools.** Apple's
  [Memory Graph guidance](https://developer.apple.com/documentation/xcode/gathering-information-about-memory-use)
  and [WWDC 2018 session 416](https://developer.apple.com/videos/play/wwdc2018/416/)
  document native graphs and `leaks -traceTree`, including incoming references to a
  VM region. Allocation generations and retain/release event history are useful
  methods, not guaranteed complete cross-process ownership maps.
- **Creation is not retention.** Logged `malloc_history` samples identified ordinary
  RemoteLayerTree model-layer creation, not the missing release/retainer. Missing
  stack logs on an existing target cannot be retroactively recovered by parsing.
- **Qualify actual tool effects.** Debugger authorization/attach success did not prove
  Instruments-agent access. The native reference-event recording ended with
  `Failed to attach to target process`; no qualified retain/release history was
  obtained. A recorder-start notification is not target-data coverage. Local setup
  failure is not evidence that ownership tools do not exist generally.
- **Keep UI experiment gates real.** Activation/Accessibility success acknowledgments
  did not establish sustained foreground or an owned pointer target. A normal app
  bundle did not solve the control problem. Those methods were stopped; no blind
  click, forced activation policy or permission workaround was justified.
- **Separate resource limits from access refusal.** Choose finite reader/output/time/
  artifact budgets before collection. Process file-size caps can also truncate
  compiler/export caches, not only logs. Preserve actual errors and incomplete data;
  do not parse partial prefixes as complete ownership evidence or silently enlarge
  budgets. Timeout/reader exit does not prove in-target work stopped.
- **Verify lifecycle after debugger/tool cleanup.** A detach acknowledgment did not
  always mean the target resumed. Independently check exact-owned run-state before
  interpreting an unresponsive bridge as a product hang; any recovery action needs
  its own authority and identity qualification.
- **Clean up diagnostic source deliberately.** Record temporary config patches and
  loaded-source differences, retire or verify absence of bound readers, then restore
  exact owned changes and verify a clean diff. T1426's temporary production-React/HMR
  Vite profile was not a product fix and must not be published as one. Use maintained
  [offline analysis tools](../tools/memory-analysis/README.md), not old task scripts
  with stale PIDs, ports, private paths or experimental assumptions.

## If the investigation is reopened

First qualify the current production/source/engine identity and the meaning of the
reported memory metric, without changing the operator app. Then choose one permitted,
fixed-dose lifecycle comparison with explicit baseline, normal close and stated
settled checkpoints. Keep catalog/document/geometry/focus/timing and allocator
confounders visible. A new build does not authorize replaying failed UI/profiler
methods. Prefer a narrow test of the WebKit ownership hypothesis if a genuinely
usable affected/fixed environment exists; do not assume a generic scroller is a
reproducer. Preserve active-session behavior and require causal regression evidence
before claiming a repair. Do not replace that work with periodic reloads, forced
GC/pressure, cache deletion, arbitrary upgrades or premature closure-as-success.

Raw transcripts, heap graphs, stacks, addresses, screenshots and private process
metadata are intentionally not published here. The durable summary preserves both
positive observations and the proof gaps; raw scratch is not promised indefinite
retention.
