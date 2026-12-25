# CI infrastructure and local-CI diagnostics

← [Development/testing](development-testing.md) · [Source guide](pivan-overview.md)

Read this when changing the CI runner, classifier, environment isolation, toolchain
preflight or hosted jobs, or when attributing local-CI and Rust test time. Ordinary
feature work uses the commands and completion contract in
[Validation](development-testing.md#validation) and does not need this page.

## Owners

[`ci.yaml`](../.github/workflows/ci.yaml), `scripts/local-full-ci.sh`, `scripts/local_full_ci_applicability.py`, `scripts/ci_path_classifier.py`, `scripts/ci_feature_reuse.py`, `scripts/required_ci.py` and their tests under `scripts/tests/`. Inspect source before changing behavior; code is not authority to waive policy.

`tools/pivan-harness/tests/ci/test_harness_workflow.py` pins workflow structure and job steps, the `package.json` test and build scripts, the Vitest include globs in `vitest.config.ts` and the local runner's stages. Hosted CI runs it only in the harness batches. A change limited to frontend paths (`src/`, `vitest.config.ts`) does not select them; a change to `package.json` or the workflow fails closed and selects every job, harness included. Before publishing a change to any of those files, run it with the [focused runner](development-testing.md#isolated-focused-checks-and-failure-recovery).

`tools/pivan-harness/tests/ci/test_local_ci_regressions.py` runs `scripts/local-full-ci.sh` against disposable fixtures and asserts its stage order, stage commands and scratch handling. The fixture stubs execute [`local_ci_probe.sh`](../tools/pivan-harness/tests/fixtures/local_ci_probe.sh), which owns stage failure injection. The Python `DRIVER` in [`test_local_ci_toolchain.py`](../scripts/tests/test_local_ci_toolchain.py) is a recording and toolchain stand-in for the managed-Python, portable-diagnostics and probe parity tests. The workflow contract above does not execute the runner, so it passes when these fixtures break. Before publishing a change that adds, removes, reorders or renames a runner stage, or changes the stage inventory in `scripts/local_full_ci_applicability.py`, run both files with the focused runner and update the fixtures and stage expectations they report:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests/ci/test_harness_workflow.py tools/pivan-harness/tests/ci/test_local_ci_regressions.py -q
```

## Required CI

The always-run `Required CI` job is the repository's completion verdict. `Change scope` must succeed with explicit boolean outputs, and `Repository checks` and `Scoped repository checks` must both succeed on every profile. Every selected domain dependency (including each concrete Node/Rust matrix member, found by attempt-scoped job discovery) must succeed, and every inactive group must be skipped with positive classification evidence. Missing, failed, cancelled, neutral, ambiguous, stale or incomplete evidence fails it. Making it a required context is a separate settings operation (`Required CI` from GitHub Actions app `15368` on `eye1/pivan:main`); the verdict does not prove future workflow edits keep their validation meaning.

A [verified feature run](#main-reuse-of-feature-ci) is a distinct main-only verdict, not docs-only, release metadata or a new pass by skipped jobs. It still requires current success for `Change scope` and both repository checks jobs.

**Job-list reads.** GitHub fills an attempt's job list lazily: after a rerun, carried-over jobs appeared up to about 8 s after `Required CI` started, while `total_count`, page sizes and entries disagreed. The gate therefore decides everything from `CI_NEEDS` first (classification and each dependency result) and refuses at once on any fault there. Only listing-dependent faults (provider or parse errors, envelope, count or pagination defects, duplicate or missing identity, mixed run/attempt/head, a missing or ambiguous applicable job, a job that is not yet successful) re-read the whole listing from scratch: up to 7 reads with 2, 4, 8, 15, 15 and 15 s between them and a 100 s deadline for starting another read, inside the job's 5-minute timeout. A read is never merged with another and is accepted only when it passes every check. A persistent fault, a consistently failed, cancelled, skipped or pending job, or a listing that contradicts `CI_NEEDS` refuses after the window, and the refusal adds a bounded token-free line (reads, `total_count`, entries per page, job ids, names, attempts, status and conclusion) so the next occurrence can be attributed.

Merge admission does not read workflow bytes or classifiers: it uses the [saved repository CI setup](cli/source.md#saved-repository-ci-setup) plus fresh exact-head/current-attempt results. CI=no is hosted N/A, not a pass. No old-head or old-attempt pass transfers, and unreviewed PR code never authorizes its own merge. Historical receipts are not consulted for merge admission.

## Routine push topology and caches

**Topology.** One Node member (version, formatting, ESLint, production knip, TypeScript, Vite build), two Vitest shards (`npm test -- --shard=N/2`), two Linux harness batches verified directly by `Required CI`, one Rust format/guardrails/Clippy member and two parallel, strict-warning Rust test members (each links the normal binary and runs its tests serially). `Change scope` only checks out the tree, classifies it and records the feature proof. `Repository checks` starts independently and runs the [ADR code location and index check](adr/README.md), the [harness layer check](harness-architecture.md#enforcement), [production file-size validation](development-testing.md#production-file-sizes), the [documentation budget check](#documentation-byte-budgets), the [Markdown link check](#markdown-links), [doc test inputs](#doc-test-inputs) and their fixtures on every push. The local fast and final profiles also run these guards for nonempty deltas, including docs-only changes. Hosted `Repository checks` also runs [ShellCheck](#shellcheck). After classification, `Scoped repository checks` runs scaffold, release-fragment and Python analysis checks under their existing flags, in parallel with the selected domain jobs.

**Supersession.** Each branch, `main` included, is one concurrency group with `cancel-in-progress: true`: a newer push cancels that branch's older pending or running CI. A cancelled run is never a pass. Its `always()` job (`Required CI`) can still conclude `failure`; protected-branch monitoring reads the run conclusion, shows it as Unavailable rather than Failed, offers no Repair and lets the newer run replace it ([latest-run verdict](monitoring-workflows.md#current-revision-and-retained-failure)).

**Comparison base.** `Change scope` classifies the Git range `base..head`. A feature branch uses `merge-base(origin/main, head)`, so a docs-only follow-up cannot hide source already on the branch. `main` uses the newest earlier `main` push run of this workflow whose run concluded `success` and whose latest-attempt `Required CI` job succeeded for the same run, attempt and head; its commit must differ from head and be an ancestor of it. Every change since the last green `main` commit is therefore validated together, including changes from cancelled or failed runs. The lookup reads at most 2 pages of 10 successful runs with a read-only `actions: read` token (10 s per request, 60 s in total). If the token, a provider response, the bound or the ancestry check fails, `main` falls back to every domain plus the release-fragment and scaffold checks, and the classification still succeeds. The step summary shows the comparison and its base source (`last-green run <id>`, `merge-base with origin/main` or `fallback: <reason>`).

**Caches.** npm is keyed on `package-lock.json` (never `node_modules`). Both workflows pin `actions-rust-lang/setup-rust-toolchain` to the same full commit, with the version in a comment; update the two pins together, as no automation updates them. Its Rust cache stores `src-tauri/target` with separate routine-matrix and nightly-macOS keys, never cross-OS reuse; `RUSTFLAGS` are declared before cache lookup. A healthy full-match warm run compiles zero third-party crates. A full-match hit followed by third-party compilation and `Cache up-to-date` is the known regression signature: check the printed key, compile lines and save/restore result, not the hit alone. A cache hit never replaces validation.

## ShellCheck

The hosted Ubuntu runner supplies ShellCheck. The step prints its version and
fails if the tool is missing, but does not install it or reject a newer version.
It checks tracked shell scripts by suffix or shell shebang, including the
extensionless pre-push hook. Give sourced Bash files without a shebang a
`# shellcheck shell=bash` directive. Warnings and errors fail; explain any
suppression on the directive line with a trailing `# reason`. ShellCheck is not
part of local CI or the pre-push hook and does not lint embedded YAML shell.
The existing harness Bash syntax checks still run.

## Main reuse of feature CI

On the first attempt of an ordinary `main` push, classification can skip repeated Node, Rust, harness and Python analysis work. The push must add just one GitHub-signed squash commit tied to a unique merged, same-repository PR. The PR source SHA, not the branch name, identifies the candidate after branch deletion. Its Git tree (including modes) must match the main checkout. The push parent must be the last-green `main` base and the comparison base proven by the feature job; this also makes the frontend ratchet baseline equivalent.

An identical tree is still validated fresh when the change touches CI rules, dependencies or toolchain: the workflows, the files that select or judge jobs and tests, dependency manifests, lockfiles and toolchain pins, and CI environment setup. [`full_run_path`](../scripts/ci_feature_reuse.py) owns the list; keep a file on it when in doubt. A dependency change must also run on `main` so that `main` saves caches branches can restore. Other scripts, tests, fixtures and size or ratchet records reuse the feature result, which gives up a second chance for a flaky test to show.

The feature classification job records the tested base and checkout tree in a successful `Feature CI proof` step. Main looks up the unique exact-head feature push run using read-only Actions, Checks, Contents and Pull Requests permissions. It checks the current coherent attempt's concrete job coverage, including both repository checks jobs and the Python analysis steps, and the matching GitHub Actions `Required CI` check, completed before the merge. `Required CI` on main reports reuse with the PR, feature head, run, attempt and tree; it does not report skipped heavyweight jobs as new passes.

Any missing or conflicting evidence keeps normal since-last-green routing, including its all-domain fallback. The classification summary and the `Change scope` job log give the reason, naming the path when one forced a full run. Feature attempts without the current job set and a successful proof step, direct or forced pushes, other merge methods and reruns do not qualify. To reclassify a reused main run, rerun **all** jobs; rerunning just the verdict cannot validate heavyweight jobs that did not run. The merge gate and post-merge monitoring still see the same `Required CI` check.

## Documentation byte budgets

`python3 scripts/check_doc_budgets.py` counts raw on-disk bytes for bundled skills and helpers, shipped prompts, the workspace scaffold's `AGENTS.md`, the repository `README.md` and Markdown under `docs/`. Contract guides are measured both as whole files and per H2 (including its heading and excluding fenced examples from heading detection); the preamble counts as a section. The entry router, dev-bridge runbook and its scenario pages have their own whole-file budgets. The [checker](../scripts/check_doc_budgets.py) applies the bundled [documentation skill's budgets](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md#which-document-owns-what) in KiB, except for the dev-bridge limits in decimal bytes. The check warns without failing when a file with a dedicated named budget has 5% or less headroom. It rejects task IDs in heading and manual anchor routes outside fenced examples. Its fixtures run with the check in hosted and local CI.

The [manifest](doc-budgets.json) names procedure prompts that get the larger prompt budget and records size ceilings and reasons for existing exceptions. Move live detail to its owner to stay within budget. Lower an exception's record when the content shrinks more than 512 bytes below it; remove the record when the content fits the budget or no longer exists. Remove a procedure designation when the prompt fits the default budget or is deleted. Any increase to an exception's recorded size needs review and a new reason.

## Markdown links

The [checker](../scripts/check_markdown_links.py) checks relative links and Markdown anchors in Git-tracked Markdown. In `README.md`, `SETUP.md`, `CONTRIBUTING.md` and `docs/`, it also checks single literal inline-code paths under repository source directories. Use tracked repo-root paths for code pointers; use plain text for former or fictional paths. Commands, globs, templates, fenced examples, and generated outputs are not code pointers. For bundled prompts it maps `.agents/skills/` links and explicit `skill/file.md` → Heading routes to the source bundle. It does not resolve external URLs, non-Markdown fragments or examples into a live workspace. Add new source and target files to Git before running it.

<a id="doc-test-inputs"></a>

## Test input routing

The [registry](../scripts/doc-test-inputs.json) adds the domains of tests that read documentation or tracked inputs owned by another hosted domain. It never replaces a source path's original coverage. The [check](../scripts/check_doc_test_inputs.py) reports missing or stale registrations. Use exact paths for source and fixture inputs; keep prefixes for actual Markdown or documentation corpus reads. Checks that already run on every push do not need extra routing. Unknown paths or invalid registry data still select all domains. Discovery is static: it does not follow fully computed paths or the runtime dependencies of subprocesses.

## Release-metadata fast path

`Change scope` compares the Git trees at the [comparison base](#routine-push-topology-and-caches) and head, so a `main` range spanning several pushes is judged as a whole. Only coherent increasing `x.y.z` edits to the five version manifests/lockfiles plus optional `RELEASE_NOTES.md`/`release-notes/**/*.md` qualify, with all other content, modes and identities significant. The job checks all five version mirrors without npm or Cargo; invalid mirrors fail it, and anything else keeps normal coverage. The output is `release_metadata_only`, not docs-only, and local profiles get no metadata exemption. The `main` all-domain fallback never qualifies.

## Exact-path domain exceptions

The Rust backend checker, its Rust syntax and lock helpers, backend fixtures and `docs/adr/0005-unsafe-ffi-invariants.md` (which that check reads) are Rust-domain. The harness-layer, documentation-budget and Markdown link checkers, their fixtures and the Python lock helper are harness-domain. The shared [locking exception inventory](../scripts/locking-contract-exceptions.json) and its validator select both domains, even on an exception-only edit. The existing repository checks and Rust backend stage enforce the [locking boundary](git-workflows.md#locking-boundary-check); there is no separate job or required context. The [production file-size checker](development-testing.md#production-file-sizes), its manifest and its fixture test are also harness-domain inputs for job selection. These are exact source rules; see [Test input routing](#test-input-routing) for additional readers of those files and documentation. Cross-domain local changes select full; hosted recognized changes select the job union (`full_ci=true` means source-impacting, not all jobs). Unknown scripts, classifier/runner changes and discovery failures stay conservative.

**Rust source also selects harness tests.** Hosted changes under `src-tauri/src/` or `src-tauri/crates/` set `harness_ci` alongside `rust_ci`, because harness tests read that source and mirror text from it. Other `src-tauri/` paths (for example `Cargo.toml`, `tauri.conf.json`) select Rust only. The local Rust profile deliberately stays narrower: local tiers are non-coverage, so hosted CI catches a broken mirror on the PR.

## Local validation environment

The runner resolves its checkout, then clears inherited Pi routing (workspace/repository/worktree roots, task/epic/repo identity, GUI/channel routing, harness Python/runtime/package overrides, every `PIVAN_SOURCE_*`) and `BASH_ENV` for child suites, keeping `TMPDIR`, compiler/cache overrides and unrelated `PIVAN_*` build controls. A captured `PIVAN_HARNESS_PYTHON` is exposed through an invocation-owned `python3`-only PATH adapter. Classification scratch is invocation-owned and cleaned up. Bytecode is suppressed; existing untracked `*.pyc` is ignored, not deleted. A shell startup hook that already ran cannot be undone. Portable test fixtures validate one compatible Git once per pytest session and use a Git-only PATH entry; selection failure fails the suite.

## Test suites

**Routing tests.** `Repository checks` runs the lightweight routing and ownership contracts on every branch push, including `TestLocalFullCiApplicability`. The slower local CI bytecode and shell-runner integration cases run in the existing required Linux harness batches when `harness_ci=true`, not in the routing step. Changes to the runner, its fixture inputs or harness test enrollment select harness coverage; positively unrelated changes can omit it.

**Harness tests.** Portable CI uses Python 3.12 with `installer/pivan-python-requirements.txt` (plus `scripts/python-dead-code-requirements.txt` for scanner fixtures). Linux push runs two batches with four workers each (`-p scripts.harness_test_batches --harness-batch=1|2 -n 4 --dist=worksteal`); assignment is deterministic and file-cohesive, balanced from measured hosted per-file timings ([cost decisions](../tools/pivan-harness/tests/test-cost-decisions.md)); [additional script tests](#script-test-enrollment) run in batch 1. New harness test files always enroll and nothing is cached. Both batches must succeed for `Required CI`. The local final profile also includes the script test list, with `-q -n 8 --dist=worksteal` (pytest-xdist 3.9.0, execnet 2.1.2); final profiles preflight `pytest --version` and `--numprocesses` with the selected Python and fail with setup guidance, never a serial or ambient-Python fallback, and never install modules. `tools/pivan-harness/tests/ci/test_local_ci_regressions.py` exposes the local-CI unittest methods to xdist; the standalone `python3 -m unittest scripts.tests.<module>` commands still work. An aggregate green with skipped harness jobs is not Python-pass evidence.

**Frontend tests.** [Frontend testing](frontend-testing.md#name-each-new-test-by-its-type) owns typed and legacy project assignment. The hosted Node lint member fetches a shallow ratchet baseline: the [comparison merge-base](#routine-push-topology-and-caches) SHA from classification on feature pushes, the checked-out commit's first parent on main pushes. A missing, invalid or unfetchable branch baseline fails the check. This does not change the last-green main comparison used for job selection. The frontend lint command also runs in local fast/final profiles. Keep the root `include` unset (Vite concatenates arrays, duplicating DOM suites). `frontend-tooling/vitest-sequencer.ts` balances shards using per-project overhead and checkout-relative timing hints for slow files. Refresh hints from per-file body times across comparable hosted runs; remove or refresh entries when test files move or disappear (the scheduling contract rejects missing paths). Unknown files always enroll and hints never exclude tests. Both the Node and jsdom projects isolate each test file. The `.vitest-cache` is worktree-local timing data only; never share it between worktrees. In Vitest 5, `list --filesOnly` only globs: prove complete, disjoint shard enrollment from executed JSON reports.

## Script test enrollment

The [enrollment check](../scripts/check_script_test_enrollment.py) requires tracked script tests to have a workflow, portable harness, or `package.json` test entry. Put Python modules not already run by a hosted step or harness shim in the shared [pytest argument file](../scripts/script-tests.txt). The [manual-only list](../scripts/script-test-enrollment-exceptions.json) may shrink; remove an entry as soon as its test is enrolled or removed. The check verifies static enrollment, not whether an enrolled test skips at runtime.

## Final profiles

See the [Rust lint policy](rust-lint.md) for the shared Clippy check and toolchain pin.

- Source-impacting final profiles run [Python production dead code](dead-code.md#python-production-only-ratchet) and [Python correctness lint](python-lint.md) before domain checks. Hosted CI runs both once in `Scoped repository checks` when `full_ci=true`.
- Frontend: cacheless `format:js`, ESLint, TypeScript/Vite build, Vitest, `knip --production`, release-note validation.
- Rust: rustfmt, backend guardrails, Clippy, build, serial tests, `cargo-udeps`, release-note validation.
- Harness: portable pytest, Bash syntax, source CLI diagnostics, release-note validation.
- Full: all non-coverage domain stages (Rust format and both backend guardrail commands first) plus `./build-prod.sh --bundles app`, without DMG generation.

Missing prerequisites fail the profile: install them and rerun, never claim a pass from partial evidence.

Rust/full final profiles preflight the nightly toolchain and exact `cargo-udeps` version before npm or builds. The [shared pins](../scripts/cargo-udeps-pins.sh) also drive the hosted check. Local `UDEPS_TOOLCHAIN` can select an installed nightly for diagnostics. The preflight resolves tools with `rustup which --toolchain` (no Cargo proxy symlinks needed); only nightly children get `RUSTUP_TOOLCHAIN`/`RUSTC`/`RUSTDOC`. Cargo compiler-cache wrappers are tested with a tiny offline compile; fix incompatible wrappers rather than bypass them. The preflight never installs tools. Suggested setup when authorized:

```bash
. scripts/cargo-udeps-pins.sh
rustup toolchain install "$PINNED_UDEPS_TOOLCHAIN" -c rust-src
rustup run "$PINNED_UDEPS_TOOLCHAIN" cargo install cargo-udeps --locked --version "$PINNED_UDEPS_VERSION"
```

## Nightly macOS

[Nightly macOS Validation](../.github/workflows/nightly-macos-validation.yaml) is scheduled at 02:00 UTC, separate from push and not required for merge. `scripts/nightly_macos_gate.py` skips scheduled checks only on positive proof: the newest successful run that actually validated macOS tested the current commit, or an ancestor with no relevant changes since. Registered test inputs and embedded Markdown are relevant, not prose-only changes. Uncertainty runs the checks, and manual dispatch always validates its requested revision. A failed run cannot establish a new baseline.

- **macOS app and runtime evidence.** Assemble the unsigned app (`./build-prod.sh --bundles app`) once, then reuse the prepared runtime for bundled skills, bundled Pi, tool-log origin and synthetic Claude Code smokes. Run the selected Python harness tests and the [Objective-C syntax check](development-testing.md#pre-push-checks) on every tracked `.m` file at both targets.
- **macOS native Rust and unused dependencies.** Prepare bundled Node and Pi without building the app, and install the pinned Python dependencies used by native harness fixtures. Use one Cargo-built test binary for the [tool boundary export and smokes](tool-boundary-guard.md#source-dev-nonvisual-smoke) and the existing risk-selected native tests. The selector still requires named tests to execute and each macOS `cfg` to have an owner. Run `cargo-udeps` afterward on all workspace targets, including macOS-specific dependencies, with the [local profile's pins](#final-profiles) and a checksum-verified executable.
- **Frontend coverage (Linux).** Two parallel Vitest shards run the full suite with V8 coverage and longer coverage-only timeouts. A separate job requires both blob reports from the same run and applies fixed global floors to the merged statements, branches, functions and lines. Ordinary `npm test` and push CI still run without coverage. Only the two blob reports are transferred, with one day of retention.
- **Shipping dependency audits (Linux).** `npm audit` checks both the frontend and bundled Pi npm locks, excluding development-only dependencies and failing on high/critical advisories. `cargo audit` checks the Rust lock against a fresh RustSec advisory database; `pip-audit` checks the exact installer requirements against PyPI without resolving or installing the inspected packages. These two tools fail on known vulnerabilities without a severity cutoff; RustSec notices such as unmaintained crates are warnings. The Rust lock audit includes development and platform-specific entries because it cannot distinguish the shipped graph. Advisory lookup errors fail the check and are reported separately from findings. A skipped nightly does not refresh the advisory data; use manual dispatch for a fresh scan.

Once each check's prerequisites pass, sibling failures do not skip it, but any failing check makes the workflow fail. Other than the coverage blobs, these nonvisual checks do not upload artifacts, launch the app, sign or verify releases. [Installer and release checks](release-notes.md#releaseversion-cut-runbook) are separate.

## Routine Linux dependency deadlines

Per-job caps: Change scope and both repository checks jobs 5 minutes each; Node and harness batches 20; Required CI 5; each Rust matrix member 30; Rust toolchain/cache setup step 5. Native-dependency Rust members start the Linux package provisioner in parallel with Rust toolchain/cache setup and join its result before any build, Clippy or test; Format/guardrails (no native compilation) run before the join. Only the provisioner's real zero exit and a successful Rust action admit Cargo; a lost supervisor/result, foreign state or either failure refuses.

`scripts/prepare-ci-linux-deps.sh` runs only as root in Linux GitHub Actions, with no arguments or overrides: 360-second aggregate budget (7-minute step backstop), 120 s primary and 180 s alternate acquisition, 30 s HTTP timeouts with one APT retry. It copies recognized official Ubuntu sources (Azure archive, archive/security, `<region>.ec2.archive.ubuntu.com`) into private directories without touching `/etc/apt` or the APT sandbox, resolves the runner's mirror manifest to one explicit primary, and fails closed on unsupported or unsafe sources. Only diagnosed transport errors or whole-acquisition timeouts allow one retry from official hosts; trust/hash/authentication/configuration/missing-package failures never fall back. The install transaction is never retried, locks are never deleted, and cancellation exits nonzero. Failures report a bounded category (for example `transport`, `aggregate-deadline`, `unsupported-source`, `package-verification`) without echoing raw URLs or credentials. Inspect the category and job log, then repair or rerun only under existing authorization; never relax trust or bypass checks. A workflow-version change selects all domains and never inherits a prior pass.

## Local runtime diagnostics

Fast/final/focused runs emit additive stderr lines such as `Local CI timing: stage=Portable harness tests elapsed=212s outcome=passed status=0` and a `total elapsed=...` line. Existing stdout, headings and success semantics remain; redirect `2>&1` to retain timings with command logs. A failed preflight/stage reports its original status; caught HUP/INT/TERM reports `interrupted`, never a pass. Timings use shell-native integer wall-clock seconds (coarse resolution, susceptible to clock adjustments), without starting another interpreter per stage. Initialization and cleanup are included; argument-usage exits before setup are not profiled.

For attribution, use the [isolated focused runner](development-testing.md#isolated-focused-checks-and-failure-recovery) with `python3 -m pytest tools/pivan-harness/tests -q --durations=30`. Compare the same revision/profile, toolchain, host load and cache warmth, and retain an independent whole-run measurement such as `/usr/bin/time -p npm run ci:local-full`. Pytest durations expose setup/call/teardown cost; a nested suite appears as one call, so profile its explicit child test modules when needed. A faster focused suite does not establish sufficient final coverage or whole-run gain by itself; use the [adaptive validation rationale](development-testing.md#adaptive-validation-and-parallel-worktrees), retaining any explicit full-profile gate.

### Serial Rust test-cost attribution

Hosted **Rust Tests (1/2)** runs the `pivan_lib` unit tests matching `git_ops::`.
**Rust Tests (2/2)** runs the workspace with the matching `--skip`, including all
other test binaries, doctests and any new tests outside the filter. Libtest matches
substrings: the second member refuses filtered-out tests in any other harness so
a future name collision cannot silently remove coverage. Both members use
`--test-threads=1`, prepare the same native and Git dependencies, build the normal
binary, and use independent matrix cache keys. Required CI requires both when Rust
CI applies.

Each member wraps its serial Cargo test invocation once with
`scripts/rust_test_timing.py`. It streams ordinary stdout/stderr and adds a bounded
slow-window ranking to that job's log and Actions step summary. Stable libtest's
native `--report-time` remains nightly-only; this helper does not enable it, change
capture, rerun individual cases, or change local fast/full/nightly profiles.

For an isolated compiler-writing diagnostic, [admit the checkout](development-testing.md#checkout-local-compiler-reuse-and-admission) first:

```bash
git rev-parse HEAD
git status --short
rustc --version
/bin/bash scripts/local-full-ci.sh --focused -- /bin/bash -ec '
  . scripts/cargo_worktree.sh
  pivan_cargo_admit "$(command -v python3)" "$(pwd -P)"
  RUSTFLAGS="-D warnings -W unreachable-pub" python3 scripts/rust_test_timing.py -- \
    cargo test --workspace --manifest-path src-tauri/Cargo.toml -- --test-threads=1
'
```

Optional `--report <existing-directory>/timing.json` before `--` writes bounded
machine-readable evidence (managed work uses canonical task scratch evidence).
Keep source SHA plus dirty inputs, Rust version, OS/load/cache warmth and suite
selection with the result. Hosted output includes source/run/attempt/platform;
setup logs identify the toolchain. Unknown cache warmth is explicitly unavailable.

**Read the ranking as serial output windows, not native test-body durations.**
Monotonic time between observed completions includes dispatch and pipe/logging
latency. Every nonignored case completed in one read shares that interval: a
buffered cheap+expensive pair is one named family, not a fabricated expensive
cheap test. Up to 20 windows and 8 names per window are shown, with population and
family identity. Same-read work has unavailable duration, never zero. If all output
is buffered together, individual attribution is unavailable. A tiny printed cost
means below displayed resolution, not free work. The parser expects ordinary
serial libtest pretty output; quiet/JSON/custom harnesses are unsupported.

Selected/observed/pass/fail/ignored counts and complete/incomplete state are
separate from costs. Active or unobserved work after interruption has no completed
duration. Cargo's preparation message, observed suite intervals and whole child
elapsed are separate, overlapping boundaries: startup/build/gaps/observer overhead
cannot be exactly partitioned. Queue/setup/other jobs/final-verdict time still
belongs to the provider's complete CI boundary. This adds observability, not a
speedup claim. Compare warm controlled fixtures to estimate perturbation, not
unmatched whole-suite runs.

Child failures retain their status; cancellation forwards to and reaps the owned
process group. A successful child with unknown/mismatched/incomplete output or a
report-write failure exits2, never silently certifying attribution. Raw diagnostics
remain only in normal command/Actions logs; the new report repeats parsed identities
and counts, not captured fixture output or environment dumps. Run direct fixtures
with `python3 -m unittest scripts.tests.test_rust_test_timing`; they are also enrolled
in the ordinary portable harness suite.
