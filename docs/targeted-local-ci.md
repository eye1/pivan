# Reviewed targeted local final CI

The additive runner route makes **fresh targeted local + task-linked hosted full**
operational for reviewed narrow portable changes. `ci:local-full`, fast and arbitrary
focused commands retain their existing meanings. Unknown ownership never becomes
an arbitrary caller-selected final command. This route grants no new merge,
release, installation or failed-check authority.

## Decide, synchronize, execute

Save the exact base **before** fetch/merge so incoming changes cannot disappear
from impact selection. Commit reviewed inputs, stabilize disposable smoke, then:

```bash
sync_from=$(git rev-parse origin/main)
git fetch origin main
git merge origin/main --no-edit
python3 scripts/local_ci_targeted.py --plan --sync-from "$sync_from"
pivan-harness task-evidence run "$PIVAN_TASK_PATH" --repository pivan \
  --kind final-validation --timeout 3600 -- \
  /bin/bash scripts/local-full-ci.sh --targeted-final --sync-from "$sync_from"
```

Use exactly that runner argv for public final evidence. The runner captures the
canonical task/scratch context, acquires the existing checkout lease, then scrubs
session routing before children. No arbitrary argv follows targeted mode. A plan
is read-only selection, **not** synchronization, execution or permission proof.
Execution requires a registered clean source alias, current base containment and
supported task profile. Refusal exits nonzero, prints fallback reasons and the
existing full-profile command; it does not silently start expensive fallback work.

The JSON includes exact revision/base/saved-base, all changed paths, reviewed
owners, adjacent-consumer rationale, exact selected argv, matching hosted check
names and fallback reasons. Selection unions the whole feature delta with the
saved-base-to-current-head integration delta. Every command executes fresh;
neutral incoming docs leave the cheap selection eligible, relevant mapped tests
enter the basis, and unowned/relevant/mixed inputs require stronger validation.
No cross-head receipt cache or zero-rerun promise is added. A later sync requires
fresh applicable evidence and independent smoke on the delivered revision.

## Initial reviewed enrollment

| Owner inputs                                                           | Local touched/adjacent coverage                                                                      | Hosted complete domain                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `src/features/kanban/model/kanbanVelocityChart.ts`, chart/dialog tests | Both chart and dialog suites; version, cacheless format, lint, full type/Vite build, knip            | All four Node jobs including both complete Vitest shards       |
| `src-tauri/crates/pivan-domain/src/task/progress.rs`                   | Complete pure-domain tests, native `task_metadata::tests::` consumer, Rust format and backend guards | Format/guards, clippy, build and complete workspace Rust tests |
| `tools/pivan-harness/runtime/agent/rh-trace.py`, trace tests           | Trace positive/negative tests and public copied-package CLI suite, CLI diagnostics                   | Complete portable harness suite on Linux                       |

The executable table is `scripts/local_ci_targeted.py::OWNERS`; it intentionally
starts small. Other ordinary owners fall back until their actual source/test and
adjacent-consumer closure is reviewed and tested. Test-only edits are eligible
only for mapped suites, not by matching a filename. Deleted/renamed/symlinked
owners, native/macOS markers, dirty/untracked source, discovery failures, absent
hosted enrollment and unknown paths refuse. Dependency/workflow/build/package/
release/signing/CI-runner/toolchain changes, mixed domains, macOS-only semantics,
selected HITL, saved stronger restrictions and unresolved failures remain excluded.
An allowlisted path does not prove semantic independence: inspect behavior and
honor any stronger task/epic/run-contract requirement before choosing this route.
This CI-infrastructure change itself requires the stronger full local profile.

## Evidence and hosted ownership

Diagnostic `focused` success cannot satisfy final validation. The durable source
assessor recognizes only the supported targeted argv, recomputes its reviewed
basis on the exact observed clean revision, and retains existing log, known
environment, alias and current-base/merged containment checks. Independent `smoke`
is still mandatory. Reports remain declarations, not authenticated check proof.
Changed source, dirty inputs, logs/environment, interruption and later diagnostics
cannot borrow old green. See [script-owned evidence](task-recovery.md) and the
[single delivery assessment](task-delivery.md).

At publication the planned matching hosted jobs are reviewable; a task-linked PR
must be created/registered using `task-pr`. Before merge/close, exact task/source-
linked asynchronous requests (or completed coverage) must own **all** selected
hosted check names, even when GitHub rollup is empty/unavailable. Inspect the
registered request's `requiredChecks`/observations; empty or partial registration
is not full-domain ownership. Missing ownership blocks delivery. Pending is not
green and does not create a Pi wait loop. Known failures, explicit hosted/HITL,
review/conflict and protection gates still apply. A pending-only protected merge
refusal remains runner-owned merge pending. No routine macOS hosted job is added.

## First-failure feedback and complete diagnosis

Local portable final pytest now uses `--maxfail=1`, after diagnostic CLI options,
so the first failed test stops avoidable later tests and expensive later stages.
The original failure/log/exit code is retained; unexecuted work is not passed.
Successful profiles still enroll the entire suite. To collect all failures:

```bash
npm run ci:local-full -- --diagnostic-all
```

This explicitly uses `--maxfail=0`; it does not skip assertions, alter timeouts,
turn diagnostics into green or change the full profile. Hosted Linux still runs
the complete applicable suite with unchanged enrollment. Targeted command timing
reports actual starts/statuses and counts later commands not executed. Existing
shell timing/interruption and owned cleanup remain. No tests were removed:
current negative/integration tests did not establish safe redundant candidates.

## Adoption boundary

Source/public disposable fixtures qualify these interfaces, not installation or
live-task migration. A compatible normal app/installer update is needed for the
new source qualification in installed evidence/delivery consumers. Never patch
an installed worker, rewrite old journals or transplant fixture evidence. Preserve
recorded source aliases/logs through terminal verification/finalization.
