# Repository development and testing

← [README](../README.md) · [Source guide](pivan-overview.md)

This guide owns repository preparation, validation profiles, CI topology and diagnostics.
It does not require Pivan installation, a control workspace, task IDs or a scheduler.
Use an ordinary feature branch and PR; never push directly to protected/base branches.
Optional managed task/helper contracts live in [the CLI reference](pivan-harness-cli.md).
Workspace/epic approvals apply only to work managed under them, not standalone contributors.

## GUI contributor setup

Use an ordinary clone wherever you keep source. You do not need to install Pivan,
create a control workspace/task packet, use Kanban or run an injected agent session
to develop, test, build or propose a change.

Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools on macOS;
- Python 3.9+ for source helpers; Python 3.12 plus committed test pins for portable harness parity;
- compatible Git/gh for operations that use them (see the [managed Git/gh policy](installer.md#managed-git-and-gh));
- optional Apple Development signing identity for explicitly authorized local production/TCC verification.

```bash
git clone https://github.com/codexa-bh/pivan.git
cd pivan
git switch -c contributor/my-change
npm ci
npm run build
npm test
```

`npm run build` builds the frontend; a macOS desktop app build uses
`./build-prod.sh --bundles app` and needs the native toolchain. Neither installs
Pivan. Follow [Prepare a checkout](#prepare-a-checkout) and [Validation](#validation) for preparation,
Python test pins, change-aware final validation, diagnostics and the normal PR path.

### Optional Pivan-managed source layout

If you already use a control workspace, app-managed clones/worktrees and
`pivan-harness bootstrap --gui-dev --clone-gui --install-gui-deps` are conveniences,
not contribution prerequisites. Managed source clones normally live at
`~/Library/Application Support/com.pivan.app/repositories/pivan`; task worktrees
live under `~/Library/Application Support/com.pivan.app/worktrees/pivan`.
See [helper contracts](pivan-harness-cli.md#source-setup-and-worktree-contracts).

`PIVAN_REPOSITORIES_ROOT` overrides the whole canonical clone root; `PIVAN_GUI_PATH`/`--gui-path` explicitly overrides only the GUI clone. Pivan never discovers `$PIVAN_WORKSPACE_ROOT/repos` implicitly. Existing nested clones are not migrated automatically: first verify dirty and untracked files, unpushed commits, remotes, and `git worktree list --porcelain`; never move a primary clone with linked worktrees. Prefer a fresh external clone, verify it, and retire the old ignored clone only through a separate operator-controlled migration.

### Run the development app

App behavior needs a compatible workspace as runtime **data**, not a requirement
to manage your contribution there. For repeatable smoke without the operator's
workspace, use the [disposable fixture recipe](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures);
it works with an explicitly declared ordinary scratch directory, no installed harness.
The ordinary launch path accepts explicit workspace selection (or inference):

```bash
PIVAN_WORKSPACE_ROOT=/absolute/compatible/workspace ./launch-dev.sh
```

It prepares bundled Pi; wait for bridge/frontend readiness before claiming success.
Ports/labels alone do not isolate HOME or remembered workspace selection.
For explicit dev-instance ports:

```bash
PIVAN_DEV_INSTANCE_ID=t123 \
PIVAN_DEV_PORT=15123 \
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_WORKSPACE_ROOT=~/IdeaProjects/pivan-workspace \
./launch-dev.sh
```

### Explicit local production verification

The following commands **install/restart** a local app; they are not ordinary build,
PR validation or release steps. Use only when separately authorized, never against
the operator app as incidental smoke. Build/install to the stable app path:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
./launch-prod.sh
```

Do not use `build-prod.sh` plus direct target-bundle launch as the normal production path; `install-prod.sh` and `launch-prod.sh` preserve the stable installed-app path used by macOS permissions. If the production app has no remembered workspace, startup setup is the supported way to select, clone, or create one.

## Prepare a checkout

[GUI contributor setup](#gui-contributor-setup) covers the clone and host prerequisites.
Run `scripts/prepare_dev_checkout.sh` in the checkout that will validate; `--check`
is a non-mutating preflight. It checks Python, Node/npm, Rust and smoke helpers and
installs checkout-local ignored npm dependencies only when missing/stale. It does
not create worktrees or provision Python. Ordinary clones may live anywhere.

Without `PIVAN_HARNESS_PYTHON`, helpers accept PATH Python >=3.9. If explicitly set,
that variable must name an absolute executable managed Python 3.12.x, including
paths with spaces; invalid selection fails without ambient fallback before npm/Rust
actions. [Session Python](pivan-harness-cli.md#session-python-defaults-and-project-overrides)
owns managed selection. `PIVAN_PRIMARY_REPO_PATH`, if supplied, must be an absolute
existing Git root, not a logical repository name. Roots/aliases are canonicalized;
using a valid primary warns rather than bans ordinary contributor work.

For portable harness parity use Python 3.12 and the committed pins, optionally in
an ordinary project venv (no installer needed):

```bash
python3.12 -m venv .venv
. .venv/bin/activate
python3 -m pip install --only-binary=:all: --no-deps -r scripts/pivan-python-requirements.txt -r scripts/python-dead-code-requirements.txt
```

The second pin is development-only Vulture for the [Python production-only
ratchet](dead-code.md#python-production-only-ratchet) and its actual-scanner tests;
it is not added to the installer runtime closure. For managed sessions explicitly
select the absolute `.venv/bin/python3` with `PIVAN_HARNESS_PYTHON`. If invoking a
new Bash from a session startup hook that reselects the managed interpreter, use
`env -u BASH_ENV PIVAN_HARNESS_PYTHON="$(pwd)/.venv/bin/python3" /bin/bash scripts/local-full-ci.sh --final`.
This is project interpreter selection, not a live runtime upgrade.

## Validation

[CI](../.github/workflows/ci.yaml) owns actual hosted jobs/applicability; do not reconstruct its matrix from this guide. Routine push proves neither coverage nor macOS behavior. CI implementation/cache/toolchain changes read the conditional [infrastructure reference](#ci-infrastructure-reference).

The default delivery split is **targeted local publication evidence, required hosted success before merge**. Before pushing/opening/updating a PR, run all new/changed tests, relevant affected/adjacent regressions, impact-selected type/lint/build guards and current applicable smoke. Review the whole branch, incoming base, local dirty/untracked/rename/delete inputs and toolchain/environment; record the sufficiency rationale. Hosted checks may still be pending at publication. Unresolved substantive targeted failures and required smoke failures still block publication and route to diagnosis/repair.

Full local CI is exceptional: record a concrete necessity or independently applicable explicit saved requirement before invoking it. Classifier escalation, task type, base sync or a failed broad run alone does not mandate a full local suite/retry. Existing fast/full/focused commands retain their meanings; selecting a targeted set never claims a complete-profile pass.

From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # explicit stronger profile, not a default publication prerequisite
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers include committed + staged/unstaged/untracked changes against `origin/main`, with both rename sides. Neutral docs/fragments do not broaden a single-domain profile; mixed/unknown or failed discovery stays conservative. **Embedded skills/Pi/icons/public resources are production inputs even when named Markdown.** Moving them into docs does not erase assembly risk. Local tiers are non-coverage; nightly macOS owns coverage.

Profile/stage/path inventories have executable owners: [`LocalCiDecision`, `FAST_STAGES`, `FINAL_STAGES`, `is_app_assembly_input`](../scripts/local_full_ci_applicability.py), [path classifier](../scripts/ci_path_classifier.py), [runner](../scripts/local-full-ci.sh) and [decision regression tests](../scripts/tests/test_local_full_ci_applicability.py). Use applicability output for the current decision, not an out-of-date prose whitelist. This selects profiles, **not evidence sufficiency**; partial/focused success never claims a complete profile. Missing prerequisites/failed stages block.

Final `app_build_required` independently adds one `./build-prod.sh --bundles app`, including needed npm dependencies for narrow Rust assembly, not unrelated suites. Fast never adds assembly. Preserve native/build/resource obligations and isolated compiler admission below. Scaffold changes, including Markdown, also require `python3 scripts/check_workspace_scaffold_drift.py --check-manifest`: schema/roles/complete enrollment, no live-workspace comparison or Tauri build. Adds/deletes/renames must match the manifest. This cheap check does not replace applicable Rust/build validation for non-prose/runtime inputs.

Review guidance meaning separately from machine-observable path/schema/navigation, rendering and selected safety tests. Neither prose snapshots nor passing tests certify policy quality.

Docs-only changes use targeted formatting, `git diff --check`, link/anchor/source checks and fragment validation. Record exempt jobs as not applicable, not passed. Before failure/interruption recovery read [Isolated focused checks and failure recovery](#isolated-focused-checks-and-failure-recovery); before CI implementation/toolchain/isolation changes read the next section plus diagnostics and current source/tests.

### Early behavior feedback and stable-head validation

Prefer cheap affected checks/necessary build, then early **actual behavior smoke**
of changed and adjacent risks using the [repository recipe](dev-bridge.md#risk-selected-smoke-recipe).
Diagnose/fix and refresh affected checks/smoke until stable before repeating expensive
suites. Build/readiness/transport/empty fixtures alone prove no behavior.

At final delivery integrate/review current base and whole-branch/local/environment
impact, refresh affected evidence/current smoke, and publish on sufficient local
evidence. Aim for final required hosted validation on the stable PR head. This is a
preference, not a stage machine: early hosted feedback and remote-artifact smoke after
its build are valid. Native/macOS/build/artifact/saved gates bind; no full-local entry toll.

Code changed after smoke/green CI needs fresh affected checks/smoke and required hosted
success on the resulting head; old-head green never transfers. Diagnose same-code
launcher/fixture/infrastructure refusals in their own layer: unrelated valid same-head
CI remains evidence, required smoke remains unsatisfied. [Adaptive validation](#adaptive-validation-and-parallel-worktrees)
owns retained-input limits; main-tip movement alone needs no endless sync/full-suite/smoke
cycle. Actual conflict/compatibility, provider up-to-date/merge-queue and required
integration-candidate checks still bind; no check-name shortcut.
Managed guidance shares this [sequencing owner](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation).

### Checkout-local compiler reuse and admission

Supported preparation, non-focused local CI, `launch-dev.sh` and `build-prod.sh`
serialize mutable checkout work with an exclusive, nonblocking `src-tauri`
directory-inode lease. Managed smoke holds it until its supervisor settles owned
processes; a competing writer/run refuses without killing or deleting anything.
After successful owned-process cleanup, the smoke supervisor releases its lease
before publishing the terminal receipt, so an immediate next launch does not race
interpreter exit. Uncertain cleanup remains failed, never a successful stop.
Nested commands reuse shell fd 9. Classification/exempt checks and `--check`
preparation remain read-only/concurrent. Use a separate source worktree for
simultaneous builds/runs, never a shared mutable Cargo target.

Validation/build and managed smoke share the verified worktree's ordinary
`src-tauri/target`. Cargo still validates current source/dirty/deleted/untracked
native inputs, dependencies/locks, build scripts, features/profile/target/toolchain,
flags and Tauri/resources. Final Rust build and serial tests both use
`-D warnings -W unreachable-pub`, allowing compatible dependencies to be reused
without weakening diagnostics. Clippy and nightly/stable semantics are unchanged;
compatible dependencies can be fresh while mode/flag/config differences
legitimately rebuild. No test or current smoke is replaced by a cache hit. Old
scratch compiler targets are not copied, migrated or removed. Build receipts
separate worktree-owned compiler state from run-owned runtime and evidence.

Focused mode deliberately does not acquire another lease: pure/fixture diagnosis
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
never run them concurrently with an admitted command/smoke. This is bounded
cooperative checkout coordination, not a scheduler or protection against arbitrary
same-user mutation. Standalone explicit-scratch smoke keeps its routing/default
build selection; independent worktrees retain independent runtime/port ownership.

### Adaptive validation and parallel worktrees

CI cost multiplies across frequent/parallel worktrees. The advertised [delivery-engineering principle](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#treat-ci-capacity-as-a-development-bottleneck) informs judgment, not unrelated runner redesign, test cuts, universal numeric budgets or mandatory per-task benchmarks. Operator-set repository targets are supported; [ci-design](../src-tauri/harness-skills/.agents/skills/ci-design/SKILL.md) owns design-time guidance, not ordinary-run prerequisites.

Review whole branch + incoming main, adjacent/shared consumers, rename/delete, staged/unstaged/untracked inputs, toolchain/environment. Record tested revision, selected checks, sufficiency, retained-input basis and actual local/hosted results. Retain only demonstrated unchanged relevant inputs with original SHA; never claim that SHA passed a new head. Isolate mutable build/test state per worktree. A justified set can suffice; a diagnostic focused pass alone cannot. Explicit full-profile/local-only/platform/build/artifact gates bind.

Examples, not a whitelist:

- **Neutral main:** unrelated docs/fragments with relevant source/tests/config/dependencies/environment unchanged → retain unaffected test evidence, refresh formatting/links/contracts/current smoke. Sync alone does not require full rerun.
- **Relevant main:** changed shared prompts/consumers/fixtures/config/dependencies → fresh affected behavior + adjacent regression/integration. Mixed changes still need affected checks; uncertain integration broadens relevant coverage, not automatically every suite.
- **Local/hosted split:** publish on sufficient targeted local evidence with hosted CI pending. Merge uses reviewed epic repos.json saved repository/base CI yes/no and trusted required checks, refreshed only on operator request. CI=yes requires fresh exact-head/current-attempt/trusted-source success without recurring configuration discovery; explicit CI=no is hosted N/A, not a test pass or certified local validation. Repository CI's required completion verdict owns applicable-job coverage, not installed Pivan. Missing/stale/pending/skipped/unavailable is not green; missing/unknown/contradictory saved setup refuses to the setup owner; live contradictions, failed guardrails and real provider/review/protection refusals still bind. Conditional N/A is separate. Managed foreground wait/merge and asynchronous main monitoring follow [rh-task](../src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md#unified-run-contract).
- **Local-only:** Linux cannot prove macOS/native/artifact/build/toolchain behavior. Refresh required local evidence; changed environment invalidates affected retained results. Unknown impact/missing replacement needs broader local coverage or escalation.
- **Suite growth:** prefer a rendered-prompt fixture when text is the contract; retain integration where it uniquely proves behavior. Consider runtime × frequency × concurrency, without quarantine, weakened assertions, blind retries or a new reporting ritual.

Preserve broad-run failures with command, tested inputs and original logs; diagnose the failing invariant/environment. Later sufficient targeted evidence after a diagnosed contention/environmental failure may permit publication without a mandatory full retry merely to erase red history. Unresolved substantive correctness or required smoke failures still block. Never relabel a failed full profile as passed.

Saved explicit full-profile/local-only/platform/build/artifact/smoke obligations bind until a legitimate owner/operator scoped update is recorded before the affected next action: old/new validation scope, reason, authority/source basis and original failure disposition. A task-specific operator instruction can update Pivan-authored guidance without magic wording, not runtime/provider/failed-guardrail limits. No automatic historical packet rewrite. Failure/smoke/protection/hosted/HITL/review/release/deploy/lifecycle gates remain independent. No blanket skip, pending-as-green or stale-head claims.

### CI infrastructure reference

Read this for runner, classifier, environment isolation, toolchain/preflight or hosted-job changes; ordinary feature work uses the commands and completion contract above. Owners: [`ci.yaml`](../.github/workflows/ci.yaml), `scripts/local-full-ci.sh`, `scripts/local_full_ci_applicability.py`, `scripts/ci_path_classifier.py`, `scripts/required_ci.py` and their tests under `scripts/tests/`. Inspect source before changing behavior; code is not authority to waive policy.

**Required CI.** The always-run `Required CI` job is the repository's completion verdict. Classification must succeed with explicit boolean outputs; every selected dependency (including each concrete Node/Rust matrix member, found by attempt-scoped job discovery) must succeed, and every inactive group must be skipped with positive classification evidence. Missing, failed, cancelled, neutral, ambiguous, stale or incomplete evidence fails it. Making it a required context is a separate settings operation (`Required CI` from GitHub Actions app `15368` on `codexa-bh/pivan:main`); the verdict does not prove future workflow edits keep their validation meaning.

Merge admission does not read workflow bytes or classifiers: it uses the [saved repository CI setup](pivan-harness-cli.md#saved-repository-ci-setup) plus fresh exact-head/current-attempt results. CI=no is hosted N/A, not a pass. No old-head or old-attempt pass transfers, and unreviewed PR code never authorizes its own merge. Historical per-job coverage readers keep their own reviewed input bindings.

**Routine push topology.** One Node member (version, formatting, ESLint, production knip, TypeScript, Vite build), three Vitest shards (`npm test -- --shard=N/3`), two Linux harness batches plus a status-only `Harness tooling (Linux)` gate, one Rust format/guardrails/Clippy member and one strict-warning serial Rust tests member (which also links the normal binary). Classification runs scaffold and release-fragment checks under their own flags. Fewer runners does not imply faster CI.

**Caches.** npm is keyed on `package-lock.json` (never `node_modules`). Rust uses `actions-rust-lang/setup-rust-toolchain@v2` (v2.0.1, rust-cache v2.9.3) caching `src-tauri/target` with separate routine-matrix and nightly-macOS keys, never cross-OS reuse; `RUSTFLAGS` are declared before cache lookup. A healthy full-match warm run compiles zero third-party crates. A full-match hit followed by third-party compilation and `Cache up-to-date` is the known regression signature: check the printed key, compile lines and save/restore result, not the hit alone. A cache hit never replaces validation.

**Release-metadata fast path.** `Change scope / Repository checks` compares Git trees (feature branch from `merge-base(origin/main, head)`, or main's `event.before..head`). Only coherent increasing `x.y.z` edits to the five version manifests/lockfiles plus optional `RELEASE_NOTES.md`/`release-notes/**/*.md` qualify, with all other content, modes and identities significant. The job checks all five version mirrors without npm or Cargo; invalid mirrors fail it, and anything else keeps normal coverage. The output is `release_metadata_only`, not docs-only, and local profiles get no metadata exemption. Main-history N/A that would require guessing `event.before` reports unavailable.

**Exact-path domain exceptions.** `scripts/check-rust-backend-guardrails.py` and `scripts/tests/test_rust_backend_guardrails.py` are Rust-domain; `scripts/coverage.sh` is frontend-domain. These are exact paths, not prefixes. Cross-domain local changes select full; hosted recognized changes select the job union (`full_ci=true` means source-impacting, not all jobs). Unknown scripts, classifier/runner changes and discovery failures stay conservative.

**Local validation environment.** The runner resolves its checkout, then clears inherited Pi routing (workspace/repository/worktree roots, task/epic/repo identity, GUI/channel routing, harness Python/runtime/package overrides, every `PIVAN_SOURCE_*`) and `BASH_ENV` for child suites, keeping `TMPDIR`, compiler/cache overrides and unrelated `PIVAN_*` build controls. A captured `PIVAN_HARNESS_PYTHON` is exposed through an invocation-owned `python3`-only PATH adapter. Classification scratch is invocation-owned and cleaned up. Bytecode is suppressed; existing untracked `*.pyc` is ignored, not deleted. A shell startup hook that already ran cannot be undone. Portable test fixtures validate one compatible Git once per pytest session and use a Git-only PATH entry; selection failure fails the suite.

**Harness tests.** Portable CI uses Python 3.12 with `scripts/pivan-python-requirements.txt` (plus `scripts/python-dead-code-requirements.txt` for scanner fixtures). Linux push runs two batches with four workers each (`-p scripts.harness_test_batches --harness-batch=1|2 -n 4 --dist=worksteal`); assignment is deterministic and file-cohesive, new files always enroll and nothing is cached. Both batches must succeed for the gate. The local final profile runs `python3 -m pytest tools/pivan-harness/tests -q -n 8 --dist=worksteal` (pytest-xdist 3.8.0, execnet 2.1.2); final profiles preflight `pytest --version` and `--numprocesses` with the selected Python and fail with setup guidance, never a serial or ambient-Python fallback, and never install modules. `tools/pivan-harness/tests/ci/test_local_ci_regressions.py` exposes the local-CI unittest methods to xdist; the standalone `python3 -m unittest scripts.tests.<module>` commands still work. An aggregate green with skipped harness jobs is not Python-pass evidence.

**Frontend tests.** `tooling/vitest-node-tests.ts` selects reviewed browser-free suites for the Node project; all other files enroll in the DOM project. Keep the root `include` unset (Vite concatenates arrays, duplicating DOM suites). `tooling/vitest-sequencer.ts` balances shards by measured cost hints; unknown files always enroll and hints never exclude tests. The `.vitest-cache` is worktree-local timing data only; never share it between worktrees. In Vitest 5, `list --filesOnly` only globs: prove shard enrollment from executed JSON reports.

**Final profiles.**

- Every source-impacting final profile first runs `python3 scripts/check_python_dead_code.py` (hosted: once in classification when `full_ci=true`); see [dead code](dead-code.md#python-production-only-ratchet).
- Frontend: cacheless `format:js`, ESLint, TypeScript/Vite build, Vitest, `knip --production`, release-note validation.
- Rust: rustfmt, backend guardrails, Clippy, build, serial tests, `cargo-udeps`, release-note validation.
- Harness: portable pytest, Bash syntax, source CLI diagnostics, release-note validation.
- Full: all non-coverage domain stages (Rust format and both backend guardrail commands first) plus `./build-prod.sh --bundles app`, without DMG generation.

Missing prerequisites fail the profile: install them and rerun, never claim a pass from partial evidence.

Rust/full final profiles preflight the nightly toolchain before npm or builds, resolving tools with `rustup which --toolchain` (no Cargo proxy symlinks needed). `UDEPS_TOOLCHAIN` defaults to `nightly-2026-06-06`; only nightly children get `RUSTUP_TOOLCHAIN`/`RUSTC`/`RUSTDOC`. Cargo compiler-cache wrappers are tested with a tiny offline compile; fix incompatible wrappers rather than bypass them. The preflight never installs tools. Suggested setup when authorized:

```bash
rustup toolchain install nightly-2026-06-06 -c rust-src
rustup run nightly-2026-06-06 cargo install cargo-udeps --locked --version 0.1.61
```

**Nightly macOS** (02:00 UTC, separate from push, additional evidence only, no coverage). `scripts/nightly_macos_gate.py` skips only with positive proof that the newest successful macOS baseline is current or an ancestor differing only in documentation prose (embedded Markdown under `src-tauri/` counts as relevant); anything uncertain runs, and manual dispatch always runs. The job assembles the unsigned app (`./build-prod.sh --bundles app`), then `scripts/nightly_macos_selection.py python|rust` runs risk-selected native-behavior tests and fails on an empty selection or missing required cases; every Rust file with macOS `cfg` needs a selection owner. No artifacts are uploaded; this is not launch smoke or release verification. The [standard PKG and support DMG](installer.md#support-artifacts-and-troubleshooting) and [release runbook](release-notes.md#releaseversion-cut-runbook) checks are separate.

#### Routine Linux dependency deadlines

Per-job caps: classification/repository checks 5 minutes; Node and harness batches 20; harness gate 5; Rust checks and tests 30; Rust toolchain/cache setup step 5. Native-dependency Rust members start the Linux package provisioner in parallel with Rust toolchain/cache setup and join its result before any build, Clippy or test; Format/guardrails (no native compilation) run before the join. Only the provisioner's real zero exit and a successful Rust action admit Cargo; a lost supervisor/result, foreign state or either failure refuses.

`scripts/prepare-ci-linux-deps.sh` runs only as root in Linux GitHub Actions, with no arguments or overrides: 360-second aggregate budget (7-minute step backstop), 120 s primary and 180 s alternate acquisition, 30 s HTTP timeouts with one APT retry. It copies recognized official Ubuntu sources (Azure archive, archive/security, `<region>.ec2.archive.ubuntu.com`) into private directories without touching `/etc/apt` or the APT sandbox, resolves the runner's mirror manifest to one explicit primary, and fails closed on unsupported or unsafe sources. Only diagnosed transport errors or whole-acquisition timeouts allow one retry from official hosts; trust/hash/authentication/configuration/missing-package failures never fall back. The install transaction is never retried, locks are never deleted, and cancellation exits nonzero. Failures report a bounded category (for example `transport`, `aggregate-deadline`, `unsupported-source`, `package-verification`) without echoing raw URLs or credentials. Inspect the category and job log, then repair or rerun only under existing authorization; never relax trust or bypass checks. A workflow-version change selects all domains and never inherits a prior pass.

### Local runtime diagnostics

Fast/final/focused runs emit additive stderr lines such as `Local CI timing: stage=Portable harness tests elapsed=212s outcome=passed status=0` and a `total elapsed=...` line. Existing stdout, headings and success semantics remain; redirect `2>&1` to retain timings with command logs. A failed preflight/stage reports its original status; caught HUP/INT/TERM reports `interrupted`, never a pass. Timings use shell-native integer wall-clock seconds (coarse resolution, susceptible to clock adjustments), without starting another interpreter per stage. Initialization and cleanup are included; argument-usage exits before setup are not profiled.

For attribution, use the isolated focused runner below with `python3 -m pytest tools/pivan-harness/tests -q --durations=30`. Compare the same revision/profile, toolchain, host load and cache warmth, and retain an independent whole-run measurement such as `/usr/bin/time -p npm run ci:local-full`. Pytest durations expose setup/call/teardown cost; a nested suite appears as one call, so profile its explicit child test modules when needed. A faster focused suite does not establish sufficient final coverage or whole-run gain by itself; use the [adaptive validation rationale](#adaptive-validation-and-parallel-worktrees), retaining any explicit full-profile gate.

#### Serial Rust test-cost attribution

Routine hosted **Rust Tests** wraps its existing complete, serial Cargo invocation
once with `scripts/rust_test_timing.py`. It streams ordinary stdout/stderr and adds
a bounded slow-window ranking to the log and Actions step summary. Stable libtest's
native `--report-time` remains nightly-only; this helper does not enable it, change
capture, rerun individual cases, or change local fast/full/nightly profiles.

For an isolated compiler-writing diagnostic, admit the checkout first:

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

### Isolated focused checks and failure recovery

Use the canonical runner's focused mode for Vitest/pytest diagnosis, with an explicit argv delimiter:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- npx vitest run src/__tests__/validationCommandDocs.test.ts
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests/ci/test_harness_workflow.py -q
```

This reuses the routing scrub, managed Python adapter and invocation cleanup above, runs from the source checkout, preserves argument boundaries and child status, and performs no classification, dependency installation or builds. Do not copy unset lists or parse shell functions. Focused success is not final-profile evidence or, by itself, proof of sufficient final coverage. An already-executed Bash startup hook cannot be undone; onward nested-shell reinjection is removed.

Portable final pytest uses child-only `-o faulthandler_timeout=120`. Set `PIVAN_LOCAL_CI_STACK_SECONDS` to a finite positive number for shorter diagnostic experiments; this explicit CLI option wins over pytest configuration and `PYTEST_ADDOPTS` diagnostic settings without modifying or evaluating caller options. A stack dump reports a slow test, not failure, cancellation or retry permission. It does not extend assertion timeouts or change pytest's exit status. Keep full stack logs in local scratch (canonical task scratch for managed work), not unbounded chat output.

Failures block delivery, not authorized diagnosis. Retain command/scenario, tested head, original logs and inspected screenshot/DOM evidence when applicable. Isolate surface/environment, form a bounded hypothesis and gather useful diagnostics through focused mode before routine escalation. Unknown root cause (including adjacent surfaces) is not unclear product intent; keep truthful QA/lane/state.

Repair deterministic assertions/build/config rather than rerunning to green. Keep
diagnostics targeted, bounded and non-secret; record the failing source, hypothesis,
regression coverage and revalidation. Never skip/quarantine/weaken tests or expected
behavior merely to pass, suppress failures, evade credentials or bypass guardrails.
Stop unchanged rerun loops. Unresolved substantive targeted failures or required smoke failures block publication/merge until sufficient final-content checks/current smoke after base sync and impact review. A broad failure retains its actual outcome and diagnosis under the adaptive contract above; arbitrary focused success or stack dumps waive nothing.

For managed tasks, advertised rh-task owns bounded necessary repair authorization,
the one evidence-backed same-content transient retry, escalation and lifecycle
procedure. The active packet/epic/run gates remain binding; this technical guide
does not grant repairs outside scope, change human gates or certify completion.
Preserve original adverse facts and unfinished obligations in any handoff.
For smoke recovery, first use the [risk-selected recipe](dev-bridge.md#risk-selected-smoke-recipe):
review changed invariants, incoming impact and source-qualified retained evidence.
Prefer supported quiet assertions and inspected captures when they prove the required
behavior; optional hidden/zero-frame/unavailable telemetry alone does not justify a
blocker, broad repeat smoke, relaunch or presentation question. For a failed required
invariant, use [hidden-WebView diagnosis and recovery](dev-bridge/live-rendering.md#hidden-webview-diagnosis-and-recovery).
Run the [bounded development rendering observation](dev-bridge/live-rendering.md#bounded-rendering-observation-development-only)
against verified receipt/About identity without events only when real frame progress
is required or scheduling is a useful failure hypothesis. Readiness/screenshots do
not prove a live frame clock; nonzero callbacks do not prove scenario success.
Preserve original assertions and inspect changed/adjacent captures. Keep build, transport/identity, DOM reconstruction, live behavior,
synthetic/native interaction and production-artifact limits separate in the
[task/PR summary](dev-bridge.md#taskpr-evidence-summary). No default presentation,
provider starts, permissions or installed-app effects are implied.

Useful targeted local commands from the repo root:

```bash
git diff --check
npm run -s format       # Prettier + rustfmt, quiet npm wrapper
npm run -s format:js    # Cacheless Prettier check for JS/TS/CSS/MD as configured
npm run -s lint
npm run -s build
npm test                # Vitest; do not use Jest-only flags
npx knip --production
python3 scripts/check-rust-backend-guardrails.py
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml task_metadata::tests:: -- --test-threads=1
python3 scripts/collect_release_note_fragments.py --check
```

For docs-only changes, a normal local set is formatting or targeted Prettier, `git diff --check`, Markdown link/anchor/stale-reference checks, and release-note validation when a fragment is added. Record skipped source, local-full-profile, or nightly-only jobs as not applicable, not as passed.

## Propose a change

Apply [Validation](#validation), its [sequencing preference](#early-behavior-feedback-and-stable-head-validation)
and [adaptive impact review](#adaptive-validation-and-parallel-worktrees). At final delivery:

```bash
git fetch origin main
git merge origin/main --no-edit
```

Review incoming/whole-branch/local/environment impact, refresh affected checks/current
[smoke](dev-bridge.md#smoke-evidence-contract), and commit every reviewed deliverable
plus [required fragment](release-notes.md#close-time-checklist-for-agents). Confirm
nothing intended remains uncommitted; push the feature and open a main-targeted PR.
Include intent, tested source/commands/results/limits, smoke, fragment decision and
actual CI/merge state. Nonvisual work uses screenshot N/A + link/source/route proof;
never commit/upload new screenshots. The only exception is the curated
[README product images](dev-bridge.md#curated-product-images).

Publication may precede hosted completion; merge still requires actual exact-head
required success under Validation's contract. Failures route to diagnosis, never
suppression or bypass of checks/reviews/conflicts/protection. Aim for final stable-head
feature CI and asynchronous post-merge main; early hosted feedback is valid, changed
post-push content needs fresh feature CI. Manual deploy/release/install/operator-app
restart are separate actions.

Optional managed work follows workspace/epic/run gates and the source guide's
[managed owner routes](pivan-overview.md#optional-managed-workflows), not a second
procedure here. Merge is neither installed/released proof nor a wait for main CI;
observation, A3 and Done grant no subsequent action.
