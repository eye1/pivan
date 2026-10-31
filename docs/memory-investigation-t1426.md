# T1426: native graphics retention and the WebKit update

← [Memory investigation](memory-investigation.md)

Investigation: **2026-10-26–31**. After updating macOS/Safari, the operator reports
confidence that **at least the major leak is gone**. The installed engine's matching
published source contains the identified WebKit fix. There is no matched
post-update memory capture or local original-fail/repaired-pass regression, so
this is **observed improvement with a strong upstream lead**, not exclusive causal proof.

## Evidence and outcome

Before the update, Pivan **0.2.34** had zero known session/RPC/activity/diff owners
while app + WebContent physical footprint was **7.61 GiB** (WebContent **7.47 GiB**).
The same cohort remained around **7.60 GiB ten minutes later**. A separate native
report classified **7.16 GiB / 95.8% of its dirty total** as Graphics. Large WK-layer
and surface populations remained alongside one renderer backing.

Earlier controlled session-render/close experiments also left growing native layer
populations, including without live Inspector sampling. Selected relationships and
allocation histories did not establish an exclusive retaining owner. Scrollbar,
animation and redundant-scroll-write experiments did not provide a repair; failed
foreground/attachment trials were unqualified, not negative hypothesis results.

The operator chose a full macOS update. Static metadata then verified:

| Before                           | After                            |
| -------------------------------- | -------------------------------- |
| macOS/Safari **26.6.2**          | macOS/Safari **27.2**            |
| System WebKit **21624.5.1.11.3** | System WebKit **22625.2.8.11.9** |

The after-build maps to published **625.2.8.11.9** source with the macOS 27 prefix.
It contains fix **312950@main**, and its scrolling representation matches the
verified fixed implementation. This is installed-metadata/source coverage, not a
running Pivan image inspection. A whole OS update also changes graphics/runtime
conditions; it is not an engine-only A/B. Cold-start low memory is not a cure test.

## Known fixes: useful examples, not interchangeable diagnoses

- **WebKit layer ownership:** [bug 314358](https://bugs.webkit.org/show_bug.cgi?id=314358),
  [PR #64511](https://github.com/WebKit/WebKit/pull/64511),
  [312950@main](https://commits.webkit.org/312950@main) fixes an overwritten owning
  platform-layer pointer without releasing the old layer during subscroller/layer
  changes. The old [624.5.1.11.3 source](https://github.com/WebKit/WebKit/blob/WebKit-7624.5.1.11.3/Source/WebCore/page/scrolling/ScrollingStateNode.h)
  had the faulty assignment; the updated [625.2.8.11.9 source](https://github.com/WebKit/WebKit/blob/WebKit-7625.2.8.11.9/Source/WebCore/page/scrolling/ScrollingStateNode.h)
  uses an owning variant. An unmatched retain can survive after its pointer is
  lost: a discoverable root chain is not the only possible causal proof model.
- **objc2 native bindings:** [issue #861](https://github.com/madsmtm/objc2/issues/861)
  / [fix #862](https://github.com/madsmtm/objc2/pull/862), released in **0.6.5**, fixes
  release-build autorelease/retain miscompilation on Apple Silicon, including the
  investigated macOS version. The operator separately updated it for a subsequent
  Pivan release; no isolated effect on this incident was measured. Check transitive
  bindings even when top-level Tauri is current.
- **Tauri/Tao ownership migrations:** [Pivan PR #686](https://github.com/codexa-bh/pivan/pull/686)
  had already delivered the newer stack. [Tauri #15224](https://github.com/tauri-apps/tauri/pull/15224)
  changes native handles to scoped borrows; Pivan's Inspector adapter was already
  migrated. [Tao #1368](https://github.com/tauri-apps/tao/pull/1368)/0.37.2 fixes a
  native-window retain/deallocation issue. These do not establish the same cause
  as ordinary session-panel retention; do not reapply old ownership compensation.

A comparable [Koushi report](https://github.com/shinaoka/koushi-matrix/issues/1616)
independently identified the WebKit lead, but its simple synthetic scroller did not
reproduce the issue and some growth plateaued. Similar symptoms are research leads,
not a ready-made reproducer or a transferable fix.

## Reusable lessons

1. Check **running build → lockfiles/current main → known-fixed source → shipping
   installer/engine** before extending custom tooling. Frozen diagnostics caused an
   avoidable recommendation to repeat an already-delivered Tauri upgrade.
2. Safari marketing version alone is insufficient. Apple's Tahoe Safari 27.2
   [installer metadata](https://swdist.apple.com/content/downloads/14/49/142-16640-A_B623FVIVLD/mwbcxl3x7nkpbgimg96zowomk9sxlo1dcs/142-16640.English.dist)
   targeted **21625.2.8.18.4**; the full macOS 27.2 update installed a different
   point build, **22625.2.8.11.9**. Its own source was verified rather than rejected
   for failing a literal version-string comparison.
3. Classify JS versus native graphics first. Allocation origin, wrapper size and
   scanner edges do not explain external pixel charge or why it survives.
4. Stop failed methods, not all investigation. Instruments reported **“Failed to
   attach to target process”** despite debugger access. Tool acknowledgements did
   not establish foreground, coverage or resumed execution. No protection bypass
   or generalized claim that native ownership tools do not exist was justified.
5. Keep the [practical runbook](memory-investigation.md) separate from incident
   receipts. Raw graphs, stacks, transcripts, process identities and scratch
   controllers remain private; historical target-bound scripts are not reusable tools.
