# Offline memory analysis

Reusable analysis extracted from T1239, not a replay bundle. Start with the [investigation guide](../../docs/memory-investigation.md). These tools **only read explicitly supplied saved files**: no process attachment, capture, network, GC, app control or installation. Live observations still require the existing runbook and separate authority.

## Run

Prerequisites: macOS or Linux, Python 3.9+, and a current stable Rust toolchain for the heap analyzer. Python uses only the standard library; Cargo dependencies are locked. Build once from the repository root:

```bash
cargo build --locked --release --manifest-path tools/memory-analysis/Cargo.toml
```

The following commands use committed **synthetic** examples and print JSON:

```bash
tools/memory-analysis/target/release/pivan-heap-analyze \
  tools/memory-analysis/examples/heap.json --format graph --select 1,2
python3 tools/memory-analysis/memory_analysis.py allocations tools/memory-analysis/examples/malloc-before.txt
python3 tools/memory-analysis/memory_analysis.py compare tools/memory-analysis/examples/malloc-before.txt tools/memory-analysis/examples/malloc-after.txt
python3 tools/memory-analysis/memory_analysis.py vmmap tools/memory-analysis/examples/vmmap.txt
python3 tools/memory-analysis/memory_analysis.py footprint tools/memory-analysis/examples/footprint.txt
python3 tools/memory-analysis/memory_analysis.py actions tools/memory-analysis/examples/actions.jsonl \
  --since 2026-01-01T00:00:00Z --until 2026-01-01T00:01:00Z
```

For a saved Safari timeline export, omit `--format graph`: `pivan-heap-analyze /absolute/saved-export.json --snapshot 2 --select 123,456`. Snapshot ordinals are one-based among records carrying snapshot data, not all timeline records. Use `--help` for syntax. Input hashes identify the bytes analyzed; open files are checked for replacement/change during reading. Work from immutable copies, not a live producer's file. Errors exit nonzero without a successful JSON report.

JSON goes to stdout; redirect only to a **new private file**, never the input. Reports are not automatically safe to publish: counts, node IDs, stack hashes and action names can correlate private activity. Heap labels are allowlisted/redacted; allocation stack text/addresses, action payloads and session IDs are omitted. No private T1239 capture ships here.

## Pick the evidence you need

| Tool                 | Qualified input and useful output                                                                                                                                                                                                             | Do not conclude                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pivan-heap-analyze` | Inspector-v3 uint32 packed node/edge tables, raw or inside a version-1 timeline export. Validates references/schema, computes dominators, disjoint root branches, one root path and a deduplicated union of selected reachable nonroot nodes. | Encoded dominance is **not GC strength**, full native ownership, physical bytes or release savings. Node estimates omit backing/native memory. Ranked subtrees overlap; sum only the explicit union/partition. Top lists/path depth are bounded, not exhaustive. |
| `allocations`        | Saved `malloc_history -allBySize` one-line groups (`N calls for B bytes: frame                                                                                                                                                                | frame`). Reports complete rows, allocation/VM/unknown kinds, JSON/parser origins and GC/marker subsets.                                                                                                                                                          | Saved-file EOF does not prove complete capture. GC backing is not occupied JS cells; marker/GC subsets overlap other groups. Allocation bytes are not physical footprint. |
| `compare`            | Two compatible by-size reports. Compares **exact stack-byte hashes** only where both contain the group; reports omissions as unknown and positive/negative changes.                                                                           | Same stack is an allocation origin, not the same surviving object. ASLR/source/allocator changes can invalidate matching. Missing stacks are never zero; compatibility is not verified by this tool.                                                             |
| `vmmap`              | Saved summary with virtual/resident or allocated/size headers; selected known region rows and numeric columns preserved verbatim.                                                                                                             | Selected rows are not the entire map; rounded columns are not normalized, added or treated as retaining owners.                                                                                                                                                  |
| `footprint`          | Saved `Dirty Clean Reclaimable Regions Category` table; selected category rows with original rounded values/units.                                                                                                                            | Reclaimable is not an amount to subtract or immediately release; tags do not prove JS/graphics ownership. Other layouts are unsupported.                                                                                                                         |
| `actions`            | Pivan action-log JSONL: `ts`, `type`, optional `appSessionId`. Inclusive timezone-aware window, counts and discarded trailing-fragment size; payloads omitted.                                                                                | Dropped/unlogged events remain unknown. Pending-minus-fulfilled is not a leaked-request count; quiet logs do not prove GC/native quiescence.                                                                                                                     |

Resource limits are independent of curation/tool count. Heap input: 128 MiB, 2.5M nodes, 5M edges, 64 selected nodes, 8 MiB aggregate graph strings; displayed top dominators/root branches/path lengths: 32/24/32. Python input: 32 MiB per file, 256 KiB lines, 20K allocation/selected OS rows, 100K action/text lines, 4 MiB JSON output. Allocation comparisons display the 20 largest absolute common-stack changes; aggregates cover all accepted rows. These are parser/output bounds, **not a guaranteed peak RSS or wall-clock ceiling**. Larger/different inputs need an explicitly reviewed analysis plan, not a silent limit bypass. Unterminated allocation/action lines are excluded and counted; capture completeness remains unknown or partial.

## Experimental methods worth reusing

- **Owner/release A/B:** same inputs and allocator, hold the original callback, then release only that owner; require a repaired negative control and actual unmount/cleanup. [Existing callback-capture helper](../../src/__tests__/callbackCapture.ts) is the maintained starting point; run its Inspector-backed tests sequentially. Preserve render-sampled launch behavior.
- **Matched lifecycle:** baseline → completed-open → ordinary close → stated idle checkpoints; fix build, document/cohort, catalog and workload. Reuse the [lifecycle profiler](../../scripts/session_lifecycle_memory_profile.mjs) and [manual diagnostic runbook](../../docs/dev-bridge.md#operator-driven-manual-diagnostic-instance). Disabled jobs do not imply watcher/focus/catalog quiescence.
- **Development controls:** compare production React with DEV User Timing under identical workload; separately compare normal and logging/lite allocators. Never transfer instrumented byte deltas to ordinary production.
- **Ingestion isolation:** replay the same saved action/history fixture, then compare a frozen catalog parsed once versus repeated identical refreshes and a native/loopback control. Fixtures must be purpose-built and private; independent effects are nonadditive.
- **Graph interpretation:** inspect actual array-storage edges (including backing/immutable storage) before inferring catalog size. A selected path is not exclusive ownership; full encoded dominance still cannot supply missing weak/ephemeron strength, cell addresses or block occupancy.
- **Native attribution:** pair matched footprint/VM/allocation observations with source-backed hypotheses; allocation-class buckets and overlapping JSON/GC stacks are not a bridge to live-cell occupancy. Respect Instruments/SIP refusals rather than weakening protection.

## Curation disposition

Selection is based on reuse and maintenance value, **not a fixed number of scripts**.

| Original family                                                                                                                                               | Disposition and reason                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust saved-heap dominators; small Python owner-graph implementation                                                                                           | Rust core promoted, including independent removal-oracle tests. General node selections/union replace historical catalog shapes and repair ranks; one maintained graph engine avoids duplicate implementations.                                                                     |
| Allocation prefix projector, exact-stack comparison and action census                                                                                         | Promoted as explicit offline commands; removed fixed phases, 512-group assumptions, incident paths and receipts. Added strict errors, omission semantics and synthetic CLI coverage.                                                                                                |
| Native VM/footprint summary projectors                                                                                                                        | Only pure saved-text projections promoted; observation/permission/process machinery stays out. Earlier incorrect footprint-layout assumptions are not supported.                                                                                                                    |
| Streaming numeric counts/frontier queries; catalog/array-storage and named-owner queries                                                                      | Methods/archive. They relied on export field order/escaped-text scans or specific object shapes, and did not validate the full graph. The strict bounded graph reader covers ordinary reusable analysis; specialized oversized-input work remains a separately designed experiment. |
| Callback scope, weak-reference, DOM/native A/B, DEV timing, replay/catalog controls                                                                           | Maintained regression helpers reused where already shipped; experiment methods above retained. Fixture-specific bundles/builders are not a second general test framework.                                                                                                           |
| Capture/export, lifecycle profiling, passive counters and diagnostic job controls                                                                             | Already maintained in source; use the investigation guide's existing runbook links, not copied wrappers.                                                                                                                                                                            |
| Launch/readiness/allocator/Instruments observers, budget supervisors, cleanup, build/smoke and terminal bookkeeping scripts; duplicate attempts/copied source | Archived, not promoted. They encode historical targets, grants, paths or native qualification assumptions. Do not replay populated runs. This curation neither publishes the deferred snapshot-readiness changes nor certifies their native cleanup.                                |

## Tests and maintenance

```bash
bash tools/memory-analysis/check.sh
```

These checks are separate from the app's local CI profiles: run `check.sh` for toolkit changes. The same command runs in the dedicated [CI workflow](../../.github/workflows/memory-analysis.yaml): rustfmt, clippy, Rust unit/removal-oracle tests, build and Python parser/CLI tests using temporary synthetic files. It never opens an app or reads a historical capture. It honors `PIVAN_HARNESS_PYTHON` when explicitly supplied and keeps Cargo output worktree-local unless `CARGO_TARGET_DIR` is explicitly overridden. Keep mutable build directories isolated across worktrees.

Add format support only with representative synthetic success/failure cases and explicit accounting semantics. Keep the fast offline checks current; requalifying live tools, increasing profiling budgets or changing target lifetime is a separate decision.
