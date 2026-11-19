# Portable harness test cost decisions — T1372

This is a family-level review record, not a coverage floor, performance certificate,
or hidden test profile. The ordinary Linux/macOS/local enrollment remains complete,
with the same dependency pins. This record documents the original launch of two
four-worker Linux batches. Routine Linux push now runs two workers per batch on
its two-vCPU runners; the complete local profile retains eight workers. Nightly
selection and production tool behavior are unchanged. Reviewed workflow and
selector versions remain bound in the incremental-CI registry.

## Measured starting point

At `acc9ecd9f4232d520c65751454f8bcba9200a786`, Python 3.12.14 / pytest 9.0.2 /
xdist 3.8.0 / execnet 2.1.2 on macOS: 3,413 tests and 587 subtests passed, one
existing opt-in real-PyPI smoke skipped. Pytest took 187.49s; the isolated focused
wrapper plus process teardown took 203.97s. Summed per-test time was 1,464.83s.
These local measurements do **not** prove the hosted Linux three-minute goal.

## Value/cost decisions

| Family                                                               | Decision and cost removed                                                                                                                                                                                                                  | Retained protection / accepted loss                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aggregate validator (25.07s summed baseline)                         | Delete noise/scope/lifecycle enum cross-products that each initialized Git and launched the shell validator.                                                                                                                               | Representative scoped/unscoped and noise modes, supported/unsupported schemas, read-only bytes, every distinct lock refusal, progress repair and CI write-back failures remain. Lower-level in-process schema matrices remain. Exhaustive option interactions are no longer exercised through the shell.          |
| Interpreter dispatch (52.13s)                                        | Replace source/package × direct/CLI × Kanban product with two representative combinations, both still crossed with real direct/source-adapter Git.                                                                                         | Selected Python, poisoned ambient PATH, nested helper identities, channels, dependent updates and every failure category remain. Arbitrary layout/entrypoint combinations no longer get duplicate full completion runs.                                                                                           |
| Attributed completion (79.40s) and certification retirement (37.04s) | Prune repeated copied-package/worker/channel and optional-report combinations.                                                                                                                                                             | Public CLI coverage for adverse facts, malformed reports, original worker outcomes, both native channels, idempotency, writer/target races, Stop/Pause and non-attribution refusal remains. No exhaustive optional-report/dispatcher cross-product.                                                               |
| Manual recovery/history (124.02s blockers/history)                   | Replace fact-shape/digest/path decisions with immutable committed-file inputs in process; delete duplicate incident labels and registered/legacy and history-shape cross-products. Remove nested mutations of unsupported archive schemas. | Real Git introduction/predecessor, shallow history, reopen, current controls, ownership, symlink/alias, generation and late identity changes remain. Both recovery fact formats have positive and negative pure checks. Not every historical format repeats every resource refusal.                               |
| Origin progress (40.94s)                                             | Use 160 mixed tasks / three opportunities instead of 1,500 tasks / twenty opportunities.                                                                                                                                                   | Still crosses the actual 64-candidate boundary with absent/invalid/present refs, wraparound, interleaved real effects, bounded simulated time and preserved history/refs. This is no longer a 1,500-task volume stress test; the separate coprime-stride/exhausted-prefix regression remains.                     |
| Foreground merge (69.47s)                                            | Replace Python-per-command fake Git/provider logging with Bash exec proxies and precomputed provider responses.                                                                                                                            | Every existing real-Git safety/refusal/race/partial-effect test stays, plus exact empty/multiline argv and nonzero-status proxy coverage. Each test still has an independent repository/origin/checkout; no shared mutable cache or mock merge effect.                                                            |
| Task publication (124.93s including initial sync)                    | Prune repeated proposed-status recovery, CLI recovery and bytecode variants. Delete the redundant ten-second staging-lock integration wait.                                                                                                | Direct helper recovery branches, concurrent publishers, uncertain pushes, cleanup refusal, notifications, source CLI success/failure, fake-clock real-Git acquisition/exhaustion and one real public initial-sync ten-second deadline remain. Full timeout is not repeated at each staging/commit/dispatch layer. |
| Unsupported historical JSON                                          | Delete nested-state permutations that all failed first at the unsupported schema version.                                                                                                                                                  | Both old versions refuse, including scoped/noise paths, without writing/adopting records. Current-schema negative parsing and typed coverage-history tests remain. No claim those removed tests proved nested legacy guards.                                                                                      |
| Other safety/integration and standalone/native fixtures              | Keep.                                                                                                                                                                                                                                      | Real process cancellation, FIFO/symlink safety, publication races, content/index preservation, provider identity/coverage, exact merge delegation and standalone unittest/native fixture contracts are not replaced by these cost reductions.                                                                     |

The review deliberately accepts loss of low-value repeated combinations, not a
one-for-one replacement obligation or a deletion quota. No failing test was
removed, assertion weakened, new skip introduced, test moved to nightly, or result
cached. Restore a reviewed family through an ordinary PR if a material protection
gap is found. Actual source-bound local/hosted results and residual obligations
belong in the task/PR evidence; a lower test count is not speed evidence.

## Heavy setup follow-up

The first candidate's hosted Linux step passed but took **456s** (pytest 455.50s),
so the three-minute target was **not** met despite the faster local measurements.
The next batch changes fixture boundaries, rather than relying on that pruning:

- Report/schema decisions use supplied snapshot values and actual isolated receipt
  files; only source discovery, revision/dirty binding and CLI tests construct Git.
- Manual settlement document/provenance cases use a real task repository, without
  building an unrelated source origin and linked checkout. Actual physical
  ownership/live-use/race/removal tests keep those real resources.
- Retention's initial task/base/feature/merge history is built once per worker.
  Every test byte-copies independent Git stores and origins, then creates its own
  real worktree registration and owner receipt. No hardlinks/alternates, shared
  writable repositories, or cached test outcomes. Isolation regressions mutate
  and push one copy while verifying another copy and the seed remain unchanged.
- Completion/publication fixtures similarly copy empty configured Git metadata
  inside pytest; each test still commits its actual inputs and performs real
  remote/worktree effects. Standard-library/native consumers retain ordinary Git
  setup and acquire no pytest dependency or ambient installation requirement.
- Local-CI dispatcher fixtures use Bash native-tool-shaped recording stubs instead
  of launching Python for every fake npm/Cargo/tool probe. Real Python/managed
  adapter and real-pytest diagnostic cases explicitly retain Python. Both drivers
  retain exact argv/environment and failure behavior, checked with parity cases.
- Routine pytest output now includes the slowest thirty phases unless the caller
  selected a duration option explicitly. This is diagnostic output only; normal
  enrollment, pins, eight-worker budget and failure propagation are unchanged.

## Follow-up from actual hosted phase costs

Candidate `cee02635` passed all hosted jobs after billing recovery, but the Linux
pytest step still took **392s** (391.46s pytest), versus 456s for the first candidate.
The slowest-phase output identified repeated CLI/domain replay work:

- Bookkeeping metadata/control/argument matrices now invoke the actual source or
  copied parser/writer in process. Representative real named dispatch, argument
  refusal, cross-process writer lease and help remain subprocess checks; no
  metadata, byte/inode, history or control assertion was dropped.
- Merge policy matrices use plain provider metadata through the actual `view` and
  `merge_gates` functions. Real Git/CLI head, draft and failed-check refusals plus
  sync/race/partial-effect/lock cases retain the physical adapter boundary.
- Frozen-provider decision/restart stories use actual CLI/app/observer and exact
  owned fake-provider argv/receipts without repeating managed-tool policy per
  provider query. Normal/native `--cli` consumers and dedicated tool-selection,
  version/unknown-query tests retain production adapters. Missing, redirected or
  non-executable fixture providers refuse; ambient gh is never a fallback.
- Persistence/ownership/publication fixtures may invoke the actual source/copied
  CLI with compatible Git selected once per invocation. Real trust/minimum
  rejection, all CLI/runtime/Git operations and the original gh policy remain;
  this removes repeated Python selection/version startup unrelated to their
  assertions. Dedicated normal CLI/managed-interpreter/adapter/native tests do
  not use this fixture transport. Selection/restoration/failure contracts have
  direct regression proof. No production tool-selection caching was introduced.

The third candidate passed all hosted jobs but its Linux test step still took
**319s** (pytest 318.19s). The target remains unmet. Terminal evidence/readiness,
adoption and publication/handoff stories now use the same once-selected real-Git
fixture transport; their actual files, Git effects, controls, receipt identity,
restart and refusal assertions remain. Captured-incident replays retain one
representative original managed-adapter/version case; other domain cases retain
actual CLI/provider queries and explicitly assert zero redundant version probes.
This deliberately stops re-proving identical tool policy for every frozen story,
not the underlying incident decisions or provider/restart contract.

A bounded top-15 family phase-sum diagnostic complements slowest individual phases:
broad families of small costly integrations were otherwise hidden. It uses actual
pytest phase reports, excludes subtest durations already included in parent calls,
and explicitly labels parallel sums as **not elapsed time**. It changes no exit
status, enrollment, dependency, worker count, timing acceptance or test result.

Candidate 4 passed all hosted jobs in **283s** for the Linux test step (pytest
282.29s), still above budget. Family sums exposed repeated broad setup, so the
next batch reuses the existing worker-local seed context for complete initial
publication/worktree-wrapper Git layouts. Every copy has separate objects/refs;
publication copies also have separate bare origins, with absolute URLs rebound
before use. Actual
publication, reconciliation, worktree creation, mutation, race and refusal work
remains per-test. A regression mutates/pushes one copy and verifies the other and
seed untouched, with different object inodes and no alternates. Native/stdlib
consumers retain ordinary setup outside the explicit cache. Layout construction
scopes Git command config to synchronous automatic maintenance before publishing
or copying a seed; builders that scrub the environment must establish the same
policy locally. Copy errors remain fatal, and failed builds are never reused.
Empty init/config seeds preserve the caller's explicit synchronous option for
later per-test mutations.

Installer fixture Python now uses Bash for its already-fake native responses and
file effects; actual layout/identity Python code still executes through the real
interpreter with literal argv and status propagation. Transaction rollback,
interruption, substitution, permissions and no-mutation assertions remain.

PR-selection/registration value matrices call the actual JSON/policy functions in
process; representative real ambiguous-provider, mismatched persisted authority,
partial registration failure, one-create/idempotency and actual enrollment cases
keep the shell/Git/provider boundary. All invalid values remain checked. The
selected-interpreter refusal family drops its six duplicate Git-adapter variants:
each distinct refusal/child identity/partial-effect assertion remains with real
direct Git, and both real Git routes remain in successful dispatch cases. This
accepts loss of an orthogonal cross-product, not its supported failure modes.

The 17 independent uncertain-publication refusals move from one indivisible
unittest subtest call (53.50s hosted) to ordinary parameterized pytest items in a
sibling boundary module. All real Git effects and assertions remain, including
no new reservation/receipt, original HEAD, ignored/untracked/staged work and
summary preservation. This removes a large scheduling atom inside the existing
eight-worker worksteal pool, not a new executor, CI shard or resource increase.
The shared stdlib fixture module remains importable; standalone unittest no longer
repeats this aggregate, while the unchanged routine pytest command runs all 17.

Candidate 5 passed all enrolled hosted jobs but took **318s** (pytest 316.30s),
not the prior 283s. Incoming cases and runner image/region also changed; retain the
regression and do not attribute it solely to the test changes or retry for luck.
Remaining copied-package helpers now exclude the 4.8MB of unshipped tests from a
6.2MB source package. Preset/invalid-value matrices call the actual parser/writer
in process with real isolated metadata/admission and byte-preservation checks.
Representative real copied QA/Done dispatch and parser/domain failures remain,
as do actual independent-control, foreign-workspace, exclusive-lease and image/
symlink boundaries. This removes irrelevant package/transport setup and improves
installed-layout fidelity; it changes no production code or failure semantics.

## Approved two-machine follow-up

The operator relaxed the original hard 180s gate to roughly four-to-five minutes
and approved two standard Linux test machines, four pytest workers each (still
eight total). The complete current single-machine result is **331s**, not a
claim that the earlier 283s minimum remains current or that 331s was accepted.

Before splitting, a bounded lean pass removes the bytecode test's identical
second attempt (all three profiles, both tiers and real child assertions remain),
seeds an older lock timestamp instead of sleeping 1.1s (owner/update plus bounded
freshness are checked), and keeps the stricter copied-package dependency-index
story instead of repeating it in source layout. Source dispatch, parser/domain
and source/copied checklist primitives retain their own coverage. The identical
focused command improved **11.52s to 5.66s**, 4 tests/12 subtests to 3 tests/6
subtests. This is selected-case evidence, not a promised whole-suite/hosted gain.
Real deadline, cancellation and no-publication integration proofs remain.

`scripts/harness_test_batches.py` assigns every collected test to exactly one of
two file-cohesive batches, balancing historical top-family phase sums plus a
bounded count estimate for unknown files. New files always enroll. There is no
result cache, per-case preservation ledger, extra tier or general shard service.
Both standard test jobs use the same pins and four workers. A small status-only
coordinator preserves `Harness tooling (Linux)` and cannot pass for a failed,
cancelled, skipped or missing batch; it runs no pytest workers. Inspector/native,
syntax and CLI steps stay once, not twice. The exact workflow and selector blobs
are bound in the incremental-CI registry; both older workflow versions remain
supported for frozen facts. Local/nightly/standalone full entry points are intact.
