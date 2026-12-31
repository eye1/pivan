# Repository development and testing

← [README](../README.md) · [Source guide](pivan-overview.md)

This guide owns repository validation and the contributor PR path. CI
internals and local-CI diagnostics live in [CI infrastructure](ci-infrastructure.md).
Nothing here requires Pivan installation, a control workspace, task IDs or a scheduler.
For contributions, see [CONTRIBUTING.md](../CONTRIBUTING.md) before opening a PR. Use an ordinary feature branch; never push directly to protected/base branches.
Optional managed task/helper contracts live in [the CLI reference](pivan-harness-cli.md).
Workspace/epic approvals apply only to work managed under them, not standalone contributors.

## Checkout and build setup

<a id="gui-contributor-setup"></a>
<a id="optional-pivan-managed-source-layout"></a>
<a id="run-the-development-app"></a>
<a id="explicit-local-production-verification"></a>
<a id="prepare-a-checkout"></a>

Use [contributor setup](contributor-setup.md#gui-contributor-setup) to clone, build
and run the app, then [prepare your checkout](contributor-setup.md#prepare-a-checkout)
before validation.

## Validation

Every repository change follows this core, [sequencing](#early-behavior-feedback-and-stable-head-validation),
[adaptive evidence selection](#adaptive-validation-and-parallel-worktrees) and [PR guidance](#propose-a-change).
Read [compiler reuse/admission](#checkout-local-compiler-reuse-and-admission) when preparing, building or running compiler-writing checks,
[focused recovery](#isolated-focused-checks-and-failure-recovery) for diagnosis, and the complete
[CI infrastructure](ci-infrastructure.md) reference for CI tooling changes. Docs-only work does not need unrelated compiler internals.

[CI](../.github/workflows/ci.yaml) owns actual hosted jobs and applicability; do not reconstruct its matrix from this guide. Routine push proves neither coverage nor macOS behavior.

Default: **targeted local evidence for publication, required hosted success before merge**:

- **Before pushing, opening or updating a PR**, run new and changed tests, affected and adjacent regressions, impact-selected type/lint/build guards and current smoke. Review the whole branch, incoming base, local changes (including untracked, renamed and deleted files), and toolchain/environment; record why the checks suffice. Hosted checks may still be pending at publication.
  - Run the [pre-push guards](#pre-push-checks).
- **Unresolved substantive targeted failures and required smoke failures block publication** and route to diagnosis and repair.
- **Full local CI is exceptional.** Record a concrete necessity, or an independently applicable explicit saved requirement, before invoking it. Classifier escalation, task type, base sync or a failed broad run alone does not mandate a full local suite or retry. Selecting a targeted set never claims a complete-profile pass.

From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # explicit stronger profile, not a default publication prerequisite
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers include committed, staged, unstaged and untracked changes against `origin/main`, including both rename sides. Neutral docs/fragments do not broaden a single-domain profile; mixed, unknown or failed discovery stays conservative. **Embedded skills, Pi, icons and public resources remain production inputs**, even as Markdown or under docs. Local tiers are non-coverage; missing prerequisites and failed stages block.

Two additions apply on top of the selected profile:

- Final `app_build_required` adds one `./build-prod.sh --bundles app`, including the npm dependencies a narrow Rust assembly needs, not unrelated suites. Fast never adds assembly.
- Scaffold changes, including Markdown, also require `python3 scripts/check_workspace_scaffold_drift.py --check-manifest`: schema, roles and complete enrollment, with no live-workspace comparison or Tauri build. Adds, deletes and renames must match the manifest. This cheap check does not replace applicable Rust/build validation for non-prose/runtime inputs.

Review meaning separately from path/schema/navigation, rendering and safety checks. Snapshots and passing tests do not certify policy quality.

**Docs-only changes** use formatting or targeted Prettier, `git diff --check`, `python3 scripts/check_markdown_links.py` ([scope](ci-infrastructure.md#markdown-links)), and release-note validation when a fragment is added. Record skipped source, local-full-profile and nightly-only jobs as not applicable, not as passed.

[Frontend testing](frontend-testing.md) owns placement, fixtures, assertions and manifest checks. Run full Vitest locally; see [shard enrollment](ci-infrastructure.md#test-suites) for hosted CI.

When running the full frontend suite on a busy workstation, you can cap Vitest workers for that invocation with `npm test -- --maxWorkers=4`. Four is a starting point, not a default. The cap changes concurrency only; it does not skip tests, relax timeouts, or replace a required full local CI profile or hosted check.

Targeted commands from the repo root:

Script tests clear inherited session routing when run as a package or through full discovery: run `python3 -m unittest scripts.tests.test_kanban_session_transition` or `python3 -m unittest discover -s scripts/tests` directly. Running a test file directly or discovering only one file does not necessarily clear session routing. For other targeted tests that need isolation from a Pivan session, use [focused mode](#isolated-focused-checks-and-failure-recovery). Use [checkout admission](#checkout-local-compiler-reuse-and-admission) for compiler-writing Rust tests.

```bash
git diff --check
npm run -s format       # Prettier + rustfmt, quiet npm wrapper
npm run -s format:js    # Cacheless Prettier check for JS/TS/CSS/MD as configured
npm run -s lint
python3 scripts/check_no_comments.py   # No code comments; decisions go to docs/adr/README.md
python3 scripts/check_adr_code_locations.py  # ADR paths, symbols and index
python3 scripts/check_harness_layers.py  # Harness layer gates and byte-size ratchet
python3 scripts/check_harness_layers.py --report  # Layer shares, baseline rows and flags (informational)
python3 scripts/check-rust-backend-guardrails.py  # Backend boundaries, command contract, layer flags and byte-size ratchet
python3 scripts/check-rust-backend-guardrails.py --report  # Informational; add --json for structured output
npm run -s build
npm test                # Vitest; do not use Jest-only flags
npx knip --production
python3 -m unittest scripts.tests.test_rust_backend_guardrails  # Backend guard fixture and regression tests
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml task_metadata::tests:: -- --test-threads=1
python3 scripts/collect_release_note_fragments.py --check
```

## Pre-push checks

[`scripts/merge_checks.py`](../scripts/merge_checks.py) lists the whole-tree checks that need no compile and runs them in parallel. The hook passes it the pushed-path selection; [`.pivan/merge-checks`](../.pivan/merge-checks) runs them on a merged result, except Python lint and dead code (hook and CI only, so the merge needs no Ruff or Vulture), before [`task-pr-merge`](cli/source.md#merged-result-check) merges a moved PR. Add such a check there; Clippy stays in the hook.

With the hook enabled and commits ready to push, run `git push --dry-run origin HEAD:refs/heads/<feature-branch>` to run the guards without updating the remote; an up-to-date ref runs no checks.

- Always on: code comments, ADR locations, harness layers, production file sizes, doc budgets, Markdown links (tracked files only) and Python lint.
- Pushed ranges select release-note fragments, script-test enrollment, the test-input registry and hosted language ratchets (`python3 scripts/check_rust_lint.py`, `python3 scripts/check_python_dead_code.py`, `npx knip --production`). Frontend pushes also run the size records (`node scripts/check_frontend_decisions.mjs` and `node scripts/check_frontend_test_types.mjs`), with or without Knip. Docs-only pushes may select fragment or registry checks but no language ratchets.
- Rust pushes also run `cargo fmt --all --manifest-path src-tauri/Cargo.toml -- --check` and `python3 scripts/check-rust-backend-guardrails.py`. Rust files under `src-tauri/src` or `src-tauri/crates` and changes to the nightly owner list or its test also select the hosted macOS `cfg` owner assertion. It scans tracked working-tree files, including newly staged files but not untracked ones.
- New refs compare from their merge-base with local `origin/main`. Unknown scope selects all checks; ref deletions alone skip the hook.
- The hook checks the current checkout with PATH Python and reports all failures before refusing. Missing Rust/rustfmt refuses a Rust push with a setup hint; unavailable optional tools or missing main history for enrollment are reported as skipped. See [pinned setup](contributor-setup.md#prepare-a-checkout).

**New Apple framework calls in Objective-C:** Before assembly or smoke, set `file` to the changed `.m` file and run `xcrun --sdk macosx clang -fsyntax-only -fobjc-arc -Wall -Wextra -Werror -Wunguarded-availability -mmacos-version-min="$target" "$file"` for each `target`: the production bundle's Tauri minimum (default `10.13`) and the native dev target (`MACOSX_DEPLOYMENT_TARGET` if set, otherwise `xcrun --show-sdk-version --sdk macosx`). The [nightly macOS app job](ci-infrastructure.md#nightly-macos) runs this check on all tracked `.m` files; the hook does not run it.

## Production file sizes

`python3 scripts/check_production_file_sizes.py` caps production `.rs`, `.py`,
`.ts`, `.tsx` and `.mjs` files at **32,768 bytes on disk**. The check covers
tracked and non-ignored untracked source in hosted repository checks and nonempty
local CI profiles. Test and fixture paths, TypeScript declarations, generated or
vendored roots, and Python modules already covered by the [harness byte ratchet](harness-architecture.md#enforcement)
are excluded by rule.

The [exception manifest](../scripts/production-file-sizes.json) records existing
oversized files with a byte limit and a reason. Split or shrink an oversized
file rather than raising its record. Follow the [shrink allowance](quality-guardrails.md#suppressions-and-ratchets);
remove the record when the file reaches the ceiling or leaves scope.

## Time disposable Git-heavy tests without the managed adapter

For disposable test workloads where managed operation records are not needed,
run `pivan-harness doctor --json` and read `gitTools.git.path` and `gitTools.git.version`.
Use that freshly selected backing executable, not an arbitrary system Git. In Bash,
replace the example path and test command below. Check that the absolute executable's
`--version` output agrees with the reported tool and version before timing.

For signal-sensitive tests, run one sample at a time with a timeout sized for that
sample. `nohup` ignores `SIGHUP`; the local CI signal-cleanup test restores it for
its child processes, but other signal-sensitive tests may still be affected. Unless
running script tests as a package or through full discovery, also avoid background
launches (`&`), which can pass an ignored `SIGINT`. Record elapsed time, output, and exit status for each
sample. Keep failed samples for diagnosis, but exclude them from passing baselines.

```bash
(
  set -eu
  git_binary='/absolute/path/from/gitTools.git.path'
  "$git_binary" --version
  plain_git="$(mktemp -d "${TMPDIR:-/tmp}/pivan-plain-git.XXXXXXXX")"
  trap 'unlink "$plain_git/git"; rmdir "$plain_git"' EXIT
  ln -s "$git_binary" "$plain_git/git"
  /usr/bin/env -u BASH_ENV PATH="$plain_git:$PATH" /bin/sh -ec '
    test "$(command -v git)" = "$1/git"
    shift
    git --version
    time "$@"
  ' sh "$plain_git" python3 -m pytest /absolute/path/to/disposable-test.py -q
)
```

Only `git` is staged; the rest of `PATH` and the parent shell are unchanged.
The child omits the Pivan Bash startup hook so nested Bash does not put the
adapter back first. The child verifies the temporary link wins and prints the
Git version. Use managed Git for delivery, index-lock diagnosis and any
operation where provenance matters. Report which route was timed; compare the
same workload and Git executable when measuring adapter overhead.

## Guardrail catalogue

[Quality guardrails](quality-guardrails.md) lists every automatic check, when it runs and what it prevents. A change that adds, removes or materially changes a guardrail updates that page in the same PR.

## Reviewing guardrail exceptions

<a id="guardrail-exception-report"></a>
<a id="guardrail-exception-review-page"></a>

Use the [read-only report](guardrail-exceptions.md#guardrail-exception-report) to
inspect existing exceptions, or build the [review page](guardrail-exceptions.md#guardrail-exception-review-page)
for a judgment with evidence.

## Early behavior feedback and stable-head validation

Use the [delivery-engineering sequence](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation)
for cheap feedback, early actual behavior smoke, bounded correction and stable-head
publication/hosted validation. It includes early-hosted/artifact exceptions and
changed-head, launcher-refusal and advancing-base limits. This is shared guidance,
not a requirement to install Pivan or manage a contribution as a task.

Pivan's [risk-selected smoke recipe](dev-bridge.md#risk-selected-smoke-recipe) owns
actual app assertions and evidence; [adaptive validation](#adaptive-validation-and-parallel-worktrees)
owns repository impact/retained-evidence selection. Provider up-to-date/merge-queue
rules and required integration-candidate checks still bind; no check-name shortcut.

## Checkout-local compiler reuse and admission

Supported preparation, non-focused local CI, `launch-dev.sh` and `build-prod.sh`
serialize mutable checkout work with an exclusive, nonblocking `src-tauri`
directory-inode lease. A competing writer or run refuses without killing or deleting
anything. Managed smoke holds the lease until its supervisor settles owned processes,
then releases it before publishing the terminal receipt, so an immediate next launch
does not race interpreter exit; uncertain cleanup remains failed, never a successful
stop. Nested commands reuse shell fd 9. Classification, exempt checks and `--check`
preparation remain read-only and concurrent. Use a separate source worktree for
simultaneous builds/runs, never a shared mutable Cargo target.

Validation, build and managed smoke share the verified worktree's ordinary
`src-tauri/target`. Cargo still validates current source (dirty, deleted and untracked
native inputs included), dependencies/locks, build scripts, features, profile, target,
toolchain, flags and Tauri resources. The final Rust build and serial tests both use
`-D warnings -W unreachable-pub`, so compatible dependencies are reused without
weakening diagnostics; mode, flag or config differences legitimately rebuild. No test
or current smoke is replaced by a cache hit. Old scratch compiler targets are not
copied, migrated or removed. Build receipts separate worktree-owned compiler state
from run-owned runtime and evidence.

Focused mode deliberately does not acquire another lease, so pure/fixture diagnosis
can run under the final profile without deadlocking its owner. For an isolated
compiler-writing diagnostic, explicitly admit the command before writing:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- /bin/bash -ec '
  . scripts/cargo_worktree.sh
  pivan_cargo_admit "$(command -v python3)" "$(pwd -P)"
  cargo test --manifest-path src-tauri/Cargo.toml chosen_test -- --test-threads=1
'
```

Admission also detects an existing raw Cargo debug/release writer through its
output lock. Arbitrary later raw Cargo/npm/source writers are nonparticipants:
never run them concurrently with an admitted command or smoke. This is bounded
cooperative checkout coordination, not a scheduler or protection against arbitrary
same-user mutation. Standalone explicit-scratch smoke keeps its routing and default
build selection; independent worktrees keep independent runtime/port ownership.

## Adaptive validation and parallel worktrees

CI cost multiplies across frequent and parallel worktrees. The [delivery-engineering principle](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#treat-ci-capacity-as-a-development-bottleneck) informs judgment; it does not call for runner redesign, test cuts, universal numeric budgets or per-task benchmarks. Operator-set repository targets are supported; [ci-design](../src-tauri/harness-skills/.agents/skills/ci-design/SKILL.md) owns design-time guidance, not ordinary-run prerequisites.

Choose evidence for the whole branch plus incoming main: adjacent/shared consumers, renames/deletes, staged/unstaged/untracked inputs, toolchain and environment. Record the tested revision, selected checks, why they suffice, the basis for any retained evidence and the actual local/hosted results. Retain earlier evidence only for demonstrably unchanged relevant inputs, with its original SHA; never claim that SHA passed a new head. Isolate mutable build/test state per worktree. A justified set can suffice; a diagnostic focused pass alone cannot.

Examples, not a whitelist:

- **Neutral main:** unrelated docs/fragments arrive while relevant source, tests, config, dependencies and environment are unchanged. Retain unaffected test evidence and refresh formatting, links, contracts and current smoke. A sync alone does not require a full rerun.
- **Relevant main:** shared prompts, consumers, fixtures, config or dependencies changed. Run fresh affected behavior plus adjacent regression/integration. Mixed changes still need the affected checks; uncertain integration broadens the relevant coverage, not automatically every suite.
- **Local/hosted split:** publish on sufficient targeted local evidence with hosted CI pending. Merge needs fresh exact-head, current-attempt success of every required check from its trusted producer, as saved for the repository and base in the reviewed epic `repos.json` ([saved CI setup](cli/source.md#saved-repository-ci-setup)) and refreshed only on operator request. The repository's [Required CI](ci-infrastructure.md#required-ci) verdict owns applicable-job coverage. Missing, stale, pending or skipped is not green; explicit CI=no is hosted N/A, not a test pass. Missing or contradictory saved setup refuses to its owner, and real provider, review and protection refusals still bind. Managed foreground wait and merge follow [task](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).
- **Local-only:** Linux cannot prove macOS/native/artifact/build/toolchain behavior. Refresh the required local evidence; a changed environment invalidates affected retained results. Unknown impact or a missing replacement needs broader local coverage or escalation.
- **Suite growth:** keep integration where it uniquely proves behavior. Weigh runtime × frequency × concurrency, without quarantine, weakened assertions, blind retries or a new reporting ritual.

### Tests for prompts and guidance

Follow the [text-test criteria](../src-tauri/harness-skills/.agents/skills/clean-code/SKILL.md#tests-and-feedback). Prefer [generic link and anchor checks](ci-infrastructure.md#markdown-links), [source CLI reference checks](../tools/pivan-harness/tests/test_reference_docs.py) and real rendered-prompt fixtures to phrase lists. Render with fixture facts (exact paths, run IDs and selected gates) and parse embedded protocol examples with their consumer. Put the remaining text invariants in one named table per owner; use a stable identifier, anchor or flag and name the code path or operator-visible safety property that fails without it. Rewording guidance alone must not require test edits.

Apply the same criteria to scripts, configs and stylesheets: run the script with fixture tools or dry-run output, assert parsed values, or check the style the consumer applies. A line merely appearing in source does not prove that it runs, is read, or wins the cascade.

Rendering and reference checks cannot establish whether a model follows an instruction. Use scripted scenarios and observable outcomes for that: an eval is worthwhile for a recurring, consequential failure not covered by deterministic code tests. For routine copy edits, review the new wording rather than paying for repeated model runs and adjudicating variable answers.

**Broad-run failures.** Preserve the command, tested inputs and original logs, and diagnose the failing invariant or environment. After a diagnosed contention or environmental failure, later sufficient targeted evidence may permit publication without a full retry merely to erase red history. Unresolved substantive correctness or required smoke failures still block. Never relabel a failed full profile as passed.

**Saved obligations.** Explicit full-profile, local-only, platform, build, artifact and smoke obligations bind until a legitimate owner or the operator records a scoped update before the affected next action: old and new validation scope, reason, authority/source basis and the original failure's disposition. A task-specific operator instruction can update Pivan-authored guidance without magic wording, but not runtime, provider or failed-guardrail limits. Historical packets are not rewritten. Failure, smoke, protection, hosted, HITL, review, release, deploy and lifecycle gates remain independent: no blanket skip, pending-as-green or stale-head claims.

## CI infrastructure reference

Runner, classifier, environment-isolation, toolchain/preflight and hosted-job changes read the complete [CI infrastructure](ci-infrastructure.md) page, which also owns local timing diagnostics and serial Rust test-cost attribution. Inspect current source and tests before changing behavior; code is not authority to waive policy.

Profile, stage and path inventories live in [`LocalCiDecision`, `FAST_STAGES`, `FINAL_STAGES`, `is_app_assembly_input`](../scripts/local_full_ci_applicability.py), the [classifier](../scripts/ci_path_classifier.py), [runner](../scripts/local-full-ci.sh) and [regression tests](../scripts/tests/test_local_full_ci_applicability.py). Use applicability output, not a prose whitelist: it selects profiles, **not evidence sufficiency**.

## Isolated focused checks and failure recovery

Use the canonical runner's focused mode for Vitest/pytest diagnosis, with an explicit argv delimiter:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- npx vitest run src/__tests__/validationCommandDocs.repo.test.ts
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests/ci/test_harness_workflow.py -q
```

Use focused mode for targeted tests from a Pivan session when inherited session routing or managed Git adapters would contaminate results. It removes the documented routing variables, `BASH_ENV` and managed Git adapter entries from `PATH`, while retaining other `PIVAN_*` controls and the managed Python adapter. It runs from the source checkout, preserves argument boundaries and child status, and performs no classification, dependency installation or builds. See [local validation environment](ci-infrastructure.md#local-validation-environment) for the shared scrub and cleanup; do not copy unset lists or parse shell functions. Focused success is not final-profile evidence or, by itself, proof of sufficient final coverage. An already-executed Bash startup hook cannot be undone; onward nested-shell reinjection is removed. Focused mode has no time limit; if a Rust test stops producing output for a few minutes, sample the process for a likely deadlock instead of waiting indefinitely.

Portable final pytest uses child-only `-o faulthandler_timeout=120`. Set `PIVAN_LOCAL_CI_STACK_SECONDS` to a finite positive number for shorter diagnostic experiments; this explicit option wins over pytest configuration and `PYTEST_ADDOPTS` without modifying or evaluating caller options. A stack dump reports a slow test, not failure, cancellation or retry permission; it does not extend assertion timeouts or change pytest's exit status. Keep full stack logs in local scratch (canonical task scratch for managed work), not unbounded chat output.

**Failures block delivery, not authorized diagnosis.**

- Retain the command or scenario, the tested head, the original logs and any inspected screenshot/DOM evidence. Isolate the surface or environment, form a bounded hypothesis and gather diagnostics through focused mode before routine escalation. An unknown root cause, including one in an adjacent surface, is not unclear product intent. Keep QA, lane and state truthful.
- Repair deterministic assertion, build and config failures rather than rerunning to green. Keep diagnostics targeted, bounded and non-secret; record the failing source, hypothesis, regression coverage and revalidation. Stop unchanged rerun loops.
- Never skip, quarantine or weaken tests or expected behavior merely to pass, suppress failures, evade credentials or bypass guardrails.
- Apply the [Validation publication gates](#validation) after final-content checks,
  current smoke and base-impact review; focused success or a stack dump waives nothing.

For managed tasks, the advertised [task skill](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#diagnosis-and-bounded-necessary-repair) owns bounded necessary repair authorization, the one evidence-backed same-content transient retry, escalation and lifecycle procedure. The active packet/epic/run gates remain binding; this guide grants no repair outside scope, changes no human gate and certifies no completion. Preserve original adverse facts and unfinished obligations in any handoff.

**Smoke recovery.** First apply the [risk-selected recipe](dev-bridge.md#risk-selected-smoke-recipe): review changed invariants, incoming impact and source-qualified retained evidence. Prefer supported quiet assertions and inspected captures when they prove the required behavior; optional hidden, zero-frame or unavailable telemetry alone does not justify a blocker, a broad repeat smoke, a relaunch or a presentation question. For a failed required invariant, use [hidden-WebView diagnosis and recovery](dev-bridge/live-rendering.md#hidden-webview-diagnosis-and-recovery); its [bounded rendering observation](dev-bridge/live-rendering.md#bounded-rendering-observation-development-only) applies only when real frame progress is required or scheduling is a useful failure hypothesis. Readiness and screenshots do not prove a live frame clock, and nonzero callbacks do not prove scenario success. Preserve the original assertions and inspect changed and adjacent captures. Keep build, transport/identity, DOM reconstruction, live behavior, synthetic/native interaction and production-artifact limits separate in the [task/PR summary](dev-bridge.md#taskpr-evidence-summary). Smoke recovery implies no default presentation, provider start, permission or installed-app effect.

## Propose a change

Before opening a PR, see the contribution policy in [CONTRIBUTING.md](../CONTRIBUTING.md).

Apply [Validation](#validation), its [sequencing preference](#early-behavior-feedback-and-stable-head-validation)
and [adaptive impact review](#adaptive-validation-and-parallel-worktrees). At final
delivery, integrate the current upstream `main` into your feature branch. For Pivan-managed
work, use the [task base-sync command](cli/source.md#pre-pr-task-base-sync).

Review incoming/whole-branch/local/environment impact, refresh affected checks/current
[smoke](dev-bridge/screenshots.md#smoke-evidence-contract), and commit every reviewed deliverable
plus [required fragment](release-notes.md#close-time-checklist-for-agents). Confirm
nothing intended remains uncommitted; push the feature and open a main-targeted PR.
Follow [guardrails and outcome review](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#guardrails-and-outcome-review)
for the PR summary. Record tested source, commands, results, limits, smoke, fragment
decision and actual CI/merge state in task state, or in the PR for standalone
contributions. Nonvisual work uses screenshot N/A + link/source/route proof;
never commit/upload new screenshots. The only exception is the curated
[README product images](dev-bridge/screenshots.md#curated-product-images).

Apply [Validation's hosted-merge contract](#adaptive-validation-and-parallel-worktrees)
and [focused failure recovery](#isolated-focused-checks-and-failure-recovery).
For manual deploy/release/install/operator-app effects, follow the [action-specific
source-guide routes](pivan-overview.md#guardrails-before-action).

Optional managed work follows the source guide's [managed owner routes](pivan-overview.md#optional-managed-workflows),
not a second procedure here. [Runtime delivery](components-overview.md#runtime-dependencies-and-delivery)
separates source evidence from installed capability.
