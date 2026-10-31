# Offline memory analysis

Start with the [investigation guide](../../docs/memory-investigation.md) for version
triage and live setup. These tools read **explicitly supplied saved files only**:
no attachment, capture, network, GC, app control or installation.

## Run

Requires Python 3.9+ and a current stable Rust toolchain on macOS or Linux. Python
uses the standard library; Cargo dependencies are locked. From the repository root:

```bash
cargo build --locked --release --manifest-path tools/memory-analysis/Cargo.toml

# Committed synthetic examples; all commands print JSON.
tools/memory-analysis/target/release/pivan-heap-analyze \
  tools/memory-analysis/examples/heap.json --format graph --select 1,2
python3 tools/memory-analysis/memory_analysis.py allocations tools/memory-analysis/examples/malloc-before.txt
python3 tools/memory-analysis/memory_analysis.py compare tools/memory-analysis/examples/malloc-before.txt tools/memory-analysis/examples/malloc-after.txt
python3 tools/memory-analysis/memory_analysis.py vmmap tools/memory-analysis/examples/vmmap.txt
python3 tools/memory-analysis/memory_analysis.py footprint tools/memory-analysis/examples/footprint.txt
python3 tools/memory-analysis/memory_analysis.py actions tools/memory-analysis/examples/actions.jsonl \
  --since 2026-01-01T00:00:00Z --until 2026-01-01T00:01:00Z
```

For a saved Safari export, omit `--format graph`:
`pivan-heap-analyze /absolute/saved-export.json --snapshot 2 --select 123,456`.
Snapshot ordinals count records containing snapshots, not all timeline records.
Use `--help` for exact options. Analyze immutable copies, never a live producer's
file; replacement/change during reading is checked. Redirect JSON only to a new
private file, never the input. Errors exit nonzero without a successful report.

## Pick the evidence you need

| Command              | Supported input / useful output                                                                                                                                     | Interpretation limit                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pivan-heap-analyze` | Inspector-v3 uint32 packed graph, raw or in a version-1 timeline. Validates references; computes dominators, root branches, selected paths and deduplicated unions. | Encoded dominance is not GC strength or native/physical ownership. Ranked subtrees overlap; sum only explicit unions/partitions. |
| `allocations`        | Saved `malloc_history -allBySize` one-line groups; allocation/VM/unknown and selected parser/GC-origin groups.                                                      | EOF does not prove capture completeness. Creation stacks and GC backing do not identify live cells or retainers.                 |
| `compare`            | Two by-size reports; exact stack-byte-hash matches, changes and omissions.                                                                                          | Missing groups are unknown, not zero. ASLR/source/allocator compatibility must be established separately.                        |
| `vmmap`              | Supported saved summary headers and selected region rows, original numeric columns preserved.                                                                       | Not the full map; columns are not normalized or added into owner totals.                                                         |
| `footprint`          | Saved `Dirty Clean Reclaimable Regions Category` layout; selected values/units preserved.                                                                           | Other layouts are unsupported. Reclaimable is not immediate savings; categories do not prove ownership.                          |
| `actions`            | JSONL `ts`/`type`/optional `appSessionId`; time-window counts and discarded trailing-fragment size.                                                                 | No payloads. Dropped/unlogged events remain unknown; pending-minus-fulfilled is not leaked requests.                             |

Input hashes identify analyzed bytes, not anonymized evidence. Reports omit heap
labels outside an allowlist, stack text/addresses and action payloads/session IDs,
but counts, IDs and hashes may still correlate private activity. Review summaries
before sharing; no private incident capture is shipped here.

## Bounds

- Heap: **128 MiB**, 2.5M nodes, 5M edges, 64 selected nodes, 8 MiB aggregate graph
  strings; top dominators/root branches/path lengths bounded to 32/24/32.
- Python: **32 MiB/file**, 256 KiB lines, 20K allocation/selected OS rows, 100K
  action/text lines, 4 MiB JSON output. Comparisons display the top 20 absolute
  common-stack changes; aggregates cover all accepted rows.
- Unterminated allocation/action lines are excluded and counted. Parser bounds are
  **not hard peak-RSS/wall-clock caps** or permission to increase a capture budget.
  Larger/different inputs need an explicit analysis plan, not a silent bypass.

## Experimental methods worth reusing

- Match baseline → completed-open → ordinary close → stated idle, with the same
  source/cohort, catalog, workload and allocator. [Lifecycle profiler](../../scripts/session_lifecycle_memory_profile.mjs).
- Hold/release the suspected owner with original-fail/repaired-pass and active
  behavior controls. Reuse [callback capture tests](../../src/__tests__/callbackCapture.ts) sequentially.
- Separate DEV User Timing/production React and normal/logging allocators; do not
  transfer instrumented byte deltas to production.
- Inspect array-storage and edge semantics before inferring size/ownership. A
  selected path cannot recover missing weak strength, cell addresses or occupancy.

## Curation disposition

The maintained Rust graph engine and Python report commands replace duplicate
incident analyzers. Target-bound launch/capture/debugger/budget controllers remain
archived—not a second framework or replay bundle. Use current live-tool runbooks;
do not copy old PID/port/path/grant assumptions or regex-prefix owner queries.

## Tests and maintenance

Run `bash tools/memory-analysis/check.sh` **when changing the toolkit**. Its dedicated
[CI workflow](../../.github/workflows/memory-analysis.yaml) covers Rust format/clippy,
unit/removal-oracle tests, build and synthetic Python parser/CLI cases, not app
capture. Add representative success/failure fixtures for new formats. Keep mutable
Cargo output worktree-local; an explicit `CARGO_TARGET_DIR` override is not isolation.
