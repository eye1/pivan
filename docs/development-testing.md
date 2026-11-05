# Repository development and testing

← [Contributor setup](../SETUP.md#gui-contributor-setup) · [Source guide](pivan-overview.md)

This guide owns repository preparation, validation profiles, CI topology and diagnostics.
It does not require Pivan installation, a control workspace, task IDs or a scheduler.
Use an ordinary feature branch and PR; never push directly to protected/base branches.
Optional managed task/helper contracts live in [the CLI reference](pivan-harness-cli.md).
Workspace/epic approvals apply only to work managed under them, not standalone contributors.

## Prepare a checkout

Follow [SETUP](../SETUP.md#gui-contributor-setup) for clone and host prerequisites.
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
python3 -m pip install --only-binary=:all: --no-deps -r scripts/pivan-python-requirements.txt
```

## Validation

[CI](../.github/workflows/ci.yaml) owns remote guardrails: lightweight docs/fragments; source-impacting Linux Node format/lint/build, three uninstrumented Vitest shards, knip, portable harness, and split Rust guardrails/clippy/build/tests. Routine push has no coverage/macOS proof. CI implementation/cache/toolchain details belong to the conditional [infrastructure reference](#ci-infrastructure-reference).

The default delivery split is **targeted local publication evidence, required hosted success before merge**. Before pushing/opening/updating a PR, run all new/changed tests, relevant affected/adjacent regressions, impact-selected type/lint/build guards and current applicable smoke. Review the whole branch, incoming base, local dirty/untracked/rename/delete inputs and toolchain/environment; record the sufficiency rationale. Hosted checks may still be pending at publication. Unresolved substantive targeted failures and required smoke failures still block publication and route to diagnosis/repair.

Full local CI is exceptional: record a concrete necessity or independently applicable explicit saved requirement before invoking it. Classifier escalation, task type, base sync or a failed broad run alone does not mandate a full local suite/retry. Existing fast/full/focused commands retain their meanings; selecting a targeted set never claims a complete-profile pass.

From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # explicit stronger profile, not a default publication prerequisite
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers classify committed branch changes plus staged, unstaged, and untracked files against `origin/main`. Renames include both removed and added paths so moving a production resource into docs cannot hide assembly risk. Docs, release-note fragments, and committed PR smoke assets are normally exempt/neutral, even when their paths sit under frontend, native scaffold or harness prefixes. Embedded skill/Pi/icon and public resource paths are production inputs even when named Markdown; they are not neutral prose. Frontend-only, Rust-only, and portable-harness-only changes run only the relevant domain profile; docs plus one heavyweight domain stays narrow. Mixed heavyweight domains and dependency/workflow/build/config/unowned-script/asset/unknown changes fail closed to the complete non-coverage profile. Normal local tiers do not run frontend or Rust coverage; nightly macOS validation owns both coverage suites.

Final profiles: frontend = cacheless formatting/lint/build/uninstrumented Vitest/knip/fragments; Rust = format/backend guardrails/clippy/build/serial tests/udeps/fragments; harness = portable pytest/Bash syntax/CLI diagnostics/fragments. Mixed/unknown = complete non-coverage profile + production app build. Missing prerequisites/failed stages block.

Final assembly selection is orthogonal to test domains: `app_build_required` adds exactly one `./build-prod.sh --bundles app` after the selected checks for main Tauri/native integration (`src-tauri/src/`), build/config/dependency/resource inputs, bundled Pi/skills/icons, production frontend entry/Vite/TypeScript config and public resources. Narrow Rust assembly additionally installs checkout npm dependencies, not unrelated frontend/harness test suites. Ordinary frontend source is proved by its existing Vite build; pure Rust crate/test `.rs` files, portable harness-only work and neutral scaffold prose stay cheap. Non-prose native/scaffold inputs and unknown/mixed/discovery-error changes remain conservative. Fast tier never adds app assembly. JSON and text applicability report the same final assembly decision. Applicability selects the profile, not evidence sufficiency; partial/focused success is not its final pass.

Changed `src-tauri/workspace-scaffold/` paths also select a cheap ownership integrity check in both local tiers and hosted CI, including Markdown-only changes. The additive `scaffold_changed` output/payload does not add a heavyweight domain. `python3 scripts/check_workspace_scaffold_drift.py --check-manifest` validates schema, roles and complete embedded-path enrollment without comparing a live workspace or building Tauri. Added/deleted/renamed Markdown must still match the manifest. Manifest JSON, executable/config seeds and actual native/build/runtime source retain Rust coverage; unknown CI/control paths remain fail-closed. Hosted classification also runs the lightweight routing/ownership regression fixtures.

Guidance meaning is reviewed, not sentence-snapshotted. Tests protect machine-observable path/schema/navigation, template rendering/customization and selected safety gates; benign wording, heading, attribution or emphasis changes need no editorial assertion maintenance. This is not an automatic judgment of policy quality.

Docs-only changes use targeted formatting, `git diff --check`, link/anchor/source checks and fragment validation. Record exempt jobs as not applicable, not passed. Before failure/interruption recovery read [Isolated focused checks and failure recovery](#isolated-focused-checks-and-failure-recovery); before CI implementation/toolchain/isolation changes read the next section plus diagnostics and current source/tests.

### Early behavior feedback and stable-head validation

Prefer cheap affected checks plus the necessary build, then early risk-selected
**actual behavior smoke**. Diagnose/fix and repeat affected checks/smoke until stable
before repeating expensive suites. A build, readiness/transport or an empty fixture
is not behavior proof. Follow the [risk-selected recipe](dev-bridge.md#risk-selected-smoke-recipe)
and [sequencing owner](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation).

At the timely final delivery point integrate the current base, review incoming and
whole-branch/local/environment impact, refresh affected checks/current relevant smoke,
then publish/update on sufficient local evidence. Aim for one final expensive hosted
validation on the stable current PR head before checked merge, avoiding repeated
expensive validation after smoke-driven corrections. This is a preference, not a
mandatory stage machine: intentional early PRs/hosted feedback and remote-produced-
artifact smoke after its necessary build are valid tradeoffs. Native/macOS/build/
artifact and explicit stronger saved gates remain binding; no full-local entry toll.

Code changed after smoke/green CI needs fresh affected local checks/smoke and all
applicable required hosted checks successful on the resulting current PR head; old-head
green stays history, never transfers. A same-code launcher/fixture/infrastructure
refusal is diagnosed in its own layer: unrelated valid same-head CI is not automatically
invalidated, but required smoke remains unsatisfied. Neutral integration retains only
demonstrably unaffected source-qualified evidence; adjacent/shared/uncertain inputs
broaden relevant coverage. Later main-tip advancement alone does not demand endless
sync/full-suite/smoke cycles; actual conflict/compatibility, provider up-to-date/
merge-queue and required integration-candidate checks still bind. No check-name shortcut.

### Checkout-local compiler reuse and admission

Supported preparation, non-focused local CI, `launch-dev.sh` and `build-prod.sh`
serialize mutable checkout work with an exclusive, nonblocking `src-tauri`
directory-inode lease. Managed smoke holds it until its supervisor settles owned
processes; a competing writer/run refuses without killing or deleting anything.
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

CI cost multiplies across frequent/parallel worktrees. The advertised [delivery-engineering principle](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#treat-ci-capacity-as-a-development-bottleneck) informs judgment, not runner redesign, test cuts, numeric budgets or mandatory benchmarks.

Review whole branch + incoming main, adjacent/shared consumers, rename/delete, staged/unstaged/untracked inputs, toolchain/environment. Record tested revision, selected checks, sufficiency, retained-input basis and actual local/hosted results. Retain only demonstrated unchanged relevant inputs with original SHA; never claim that SHA passed a new head. Isolate mutable build/test state per worktree. A justified set can suffice; a diagnostic focused pass alone cannot. Explicit full-profile/local-only/platform/build/artifact gates bind.

Examples, not a whitelist:

- **Neutral main:** unrelated docs/fragments with relevant source/tests/config/dependencies/environment unchanged → retain unaffected test evidence, refresh formatting/links/contracts/current smoke. Sync alone does not require full rerun.
- **Relevant main:** changed shared prompts/consumers/fixtures/config/dependencies → fresh affected behavior + adjacent regression/integration. Mixed changes still need affected checks; uncertain integration broadens relevant coverage, not automatically every suite.
- **Local/hosted split:** sufficient targeted local checks/smoke permit PR publication while hosted CI is pending. Before merge, freshly observe nonempty authoritative provider requirements and actual exact-head/current-attempt/check-source success. Repository CI's required completion verdict owns classifier/applicable-job coverage (including all three Vitest shards and both harness batches when selected); installed Pivan does not reconstruct it. Pending/skipped/unavailable/missing/stale required evidence is not green; empty/unknown requirements refuse with the protection owner. Repository conditional N/A stays separate. Retain foreground ownership through useful bounded task-ci-wait observations and checked merge; diagnose stalls/failures/unknown scope, without protection bypass or background fallback. Post-merge main monitoring remains registered asynchronous hygiene.
- **Local-only:** Linux cannot prove macOS/native/artifact/build/toolchain behavior. Refresh required local evidence; changed environment invalidates affected retained results. Unknown impact/missing replacement needs broader local coverage or escalation.
- **Suite growth:** prefer a rendered-prompt fixture when text is the contract; retain integration where it uniquely proves behavior. Consider runtime × frequency × concurrency, without quarantine, weakened assertions, blind retries or a new reporting ritual.

Preserve broad-run failures with command, tested inputs and original logs; diagnose the failing invariant/environment. Later sufficient targeted evidence after a diagnosed contention/environmental failure may permit publication without a mandatory full retry merely to erase red history. Unresolved substantive correctness or required smoke failures still block. Never relabel a failed full profile as passed.

Saved explicit full-profile/local-only/platform/build/artifact/smoke obligations bind until a legitimate owner/operator scoped update is recorded before the affected next action: old/new validation scope, reason, authority/source basis and original failure disposition. A task-specific operator instruction can update Pivan-authored guidance without magic wording, not runtime/provider/failed-guardrail limits. No automatic historical packet rewrite. Failure/smoke/protection/hosted/HITL/review/release/deploy/lifecycle gates remain independent. No blanket skip, pending-as-green or stale-head claims.

### CI infrastructure reference

**Repository completion check.**

The always-run **Required CI** job is the repository-owned completion verdict in
[ci.yaml](../.github/workflows/ci.yaml), implemented by
[required_ci.py](../scripts/required_ci.py). Classification must succeed with explicit
boolean outputs. Each selected dependency must actually succeed; each inactive group
must be skipped with positive classification evidence. Complete attempt-scoped Actions
job discovery additionally checks every concrete Node/Rust matrix member, rather than
trusting a matrix group's aggregate result. Missing, failed, cancelled, neutral,
ambiguous, stale or incomplete evidence fails the verdict. This is a cheap status job,
not another test suite; existing checks and classifier selection remain unchanged.

Making this context required is a separate repository-settings operation: propose
`Required CI` from GitHub Actions (app ID `15368`) for `codexa-bh/pivan:main`, preserving
other protection/review settings. Workflow publication alone does not configure that
contract. CI-definition review still matters; the verdict does not prove that future
workflow changes preserve validation semantics.

Repository CI owns applicability/N/A; Pivan's shared merge/wait observer reads the
nonempty authoritative protection/inherited required-result contract, not workflow
bytes or a packaged classifier. Exact head/current attempt and check/app/workflow
source still bind; empty/unknown requirements identify the repository protection owner.
Independent historical input bindings remain for alarm/coverage interpretation only.
No old-head or old-attempt pass transfers. Older installed helpers may still refuse
changed fingerprints until separately authorized compatible adoption. Never patch
installed bytes, relax checks or use unreviewed PR code to authorize its own merge;
operator bootstrap/installation effects retain their actual authority boundaries.

Caches: setup-node keys npm cache on `package-lock.json`, never `node_modules`; Rust caches `src-tauri`/target with separate routine matrix and nightly macOS keys, never cross-OS/matrix reuse.

Required for runner, classifier, environment isolation, toolchain/preflight or hosted-job changes; ordinary feature work uses the commands and completion contract above. Exact implementation owners are `scripts/local-full-ci.sh`, `scripts/local_full_ci_applicability.py`, `scripts/ci_path_classifier.py`, their tests under `scripts/tests/`, and `.github/workflows/ci.yaml`. Inspect source before changing behavior; code is not authority to waive policy.

Routine release metadata has a **content-proven hosted-only fast path**. The required
`Classify changed paths` job compares immutable Git trees: the whole feature branch
from `merge-base(origin/main, head)`, or main's actual `event.before..head` push range.
Only coherent increasing `x.y.z` app-version edits in the five manifests/lockfiles
plus optional `RELEASE_NOTES.md` / `release-notes/**/*.md` promotion qualify. JSON
comparison masks only owned version fields (rejecting duplicates); validated TOML
masks only the app package's exact version token. All other contents, file modes
and identities remain significant. The same cheap job checks all five version
mirrors, including both locks, without npm installation or Cargo. Invalid candidate
mirrors fail the required lightweight job; substantive or unknown changes retain
normal conservative coverage. The output is `release_metadata_only`, not docs-only.
Existing note/ownership checks stay independently applicable. Path-only callers and
local fast/full profiles gain no metadata exemption.

This content proof executes in repository CI, not current merge admission. The
provider-required completion verdict includes classification and every applicable
result. The observer never reclassifies provider trees or recognizes workflow bytes;
changing a legitimate workflow/classifier requires CI review, not an installed hash
update. Independent historical per-job coverage still uses reviewed versions and
bounded inert blobs; unknown historical inputs refuse there, not as a second current
merge policy. Source/local fixtures do not prove live hosted or installed adoption;
no source delivery installs or restarts the operator app.
For main history, Actions run/commit APIs do **not** expose `event.before`; a single
parent cannot prove a one-commit push. If main metadata N/A would rely on guessing
that range, historical applicability conservatively reports unavailable rather
than certifying skips. Current feature-PR evaluation has an authoritative merge-base
and does not have that limitation. Provider-required checks still bind independently.

Four exact script paths share domain ownership in local fast/final and hosted CI:

| Exact path                                      | Domain / relevant test enrollment                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/check-rust-backend-guardrails.py`      | Rust; guardrail and its unittest run in fast/final Rust and hosted Rust guardrails                                              |
| `scripts/tests/test_rust_backend_guardrails.py` | Rust; same guardrail unittest enrollment                                                                                        |
| `scripts/coverage.sh`                           | Frontend; isolated `coverageScript.test.ts` subprocess fixtures run in normal Vitest without real coverage                      |
| `scripts/task_worktree.sh`                      | Harness; `test_task_worktree_wrapper.py` runs portable safety/compatibility fixtures in final harness and hosted harness pytest |

These are exact-path exceptions, not script prefixes or filename patterns. Same-domain
source and neutral docs/release assets stay narrow. Cross-domain local changes still
select full; hosted recognized changes select the job union (`full_ci=true` still
means source-impacting, not necessarily all jobs). Unknown/similarly named scripts,
classifier/runner changes and discovery failures remain conservative. Fast validation
is still iteration feedback; final harness/frontend suites prove the script fixtures.

Classification scratch is invocation-owned (portable trailing-X template under the existing temp root), isolated across overlapping/nested runs and cleaned on success/failure/catchable interruption. Child `TMPDIR` is unchanged; no relocation is needed. Nonparticipating raw installs/builds in one checkout remain unsafe; supported entry points use the cooperative admission above.

Local validation resolves its checkout before clearing inherited Pi routing: workspace/repository/worktree roots, task/epic/repo identity, GUI/task-created-channel routing, harness Python/runtime/package overrides, and every `PIVAN_SOURCE_*` key. It also removes `BASH_ENV` so nested test shells cannot reload session context. The same child boundary wraps test suites; fixtures may still create their own routing environment. TMPDIR, compiler/cache overrides, unrelated `PIVAN_*` build controls and the caller shell remain unchanged. Before scrubbing, the runner captures `PIVAN_HARNESS_PYTHON` when present and creates an invocation-owned `python3`-only PATH adapter. This preserves the managed venv for probes and nested Python commands without exposing session routing or selecting different Node/Git tools. The adapter is removed on exit/interruption; ordinary contributor invocations retain their original PATH. A Bash startup hook may already have executed before the runner starts; this boundary does not undo arbitrary pre-entry side effects.

Portable test fixtures replace an inherited Pivan Git adapter with a disposable Git-only PATH entry after selecting and validating its compatible backing Git once per pytest session. This avoids repeated Python startup/managed-tool probes across thousands of real fixture Git commands. Direct contributor/hosted Git, other PATH tools, per-test overrides and tests explicitly exercising production adapters remain unchanged. Selection failure fails the suite; production Git/gh selection is not cached or modified.

Portable CI uses Python 3.12 and `scripts/pivan-python-requirements.txt`, matching managed local pins. Linux push runs the complete suite across two standard Linux test VMs, four pytest workers each (eight total), using `-p scripts.harness_test_batches --harness-batch=1` or `--harness-batch=2` with `-n 4 --dist=worksteal`. Deterministic file-cohesive assignment uses historical family cost hints only for balance; new files always enroll and no test results are cached. Both batch jobs must actually succeed; a small status-only coordinator (no pytest workers) preserves `Harness tooling (Linux)` and rejects failed, cancelled, skipped or missing batch results. macOS nightly and local final harness profiles retain the complete `python3 -m pytest tools/pivan-harness/tests -q -n 8 --dist=worksteal` entry point; pytest-xdist 3.8.0 and its pinned execnet 2.1.2 dependency are installed through the existing no-deps/binary-only provisioner. Local final profiles preflight pytest's `--numprocesses` option and report actionable managed-runtime or checkout setup guidance if unavailable; there is no silent serial fallback. No dedicated serial override exists or was added; focused diagnostic invocations remain caller-controlled and may omit `-n 8`. Finalizer tests cover direct/source-owned Git adapters, not old installed wrappers. Source-helper version probes use isolated Python (no caller `PYTHONPATH`/startup hooks); actual children retain requested environments. Ordinary contributors remain supported; reproduce with matching minor/pins. Ubuntu versus macOS differences are intentional. Inspect job result/SHA: aggregate green with skipped harness is not Python-pass evidence.

Harness/full **final** profiles check usable `python3 -m pytest --version` before npm installation, project checks or nightly probes, using the same selected Python as the suite. Pivan invocations use the captured installer-managed interpreter; a missing/broken selected path never silently falls back to ambient Python. Missing or broken pytest fails with interpreter context and installer-repair guidance for managed invocations, or checkout-local setup guidance for ordinary contributors; the runner never installs Python modules. Profiles that do not select pytest do not acquire this prerequisite.

Runner/standalone applicability suppress Python bytecode. Existing untracked `*.pyc`/`*.pyo` are ignored, not deleted; tracked bytecode and non-bytecode `__pycache__` files stay visible. Explicit paths retain fail-closed classification.

Portable harness enrollment imports the original local-CI unittest classes in `tools/pivan-harness/tests/ci/test_local_ci_regressions.py`, exposing independent methods to the eight-total-worker worksteal budget (four per Linux batch, eight locally/nightly) instead of one indivisible subprocess per module. Per-method disposable roots, cleanup, subtests, real child commands and existing skip gates remain intact; standalone `python3 -m unittest scripts.tests.<module>` commands still work. The enrollment contract compares every collected method with the standalone unittest loader, including skipped cases. Vitest's ignored, worktree-local `.vitest-cache` survives `npm ci` for timing/order only: tests always execute, and caches must not be shared between worktrees. [Rationale: PR #440](https://github.com/eye1/pivan/pull/440).

Frontend tests use complementary Vitest projects: `tooling/vitest-node-tests.ts` explicitly selects reviewed browser-free suites for Node; all other/new files automatically enroll in the DOM project. Existing per-file environment annotations still apply. DOM-only matchers, cleanup and canvas setup load only when a document exists; Redux selector-warning failures remain active in both environments. Keep the root `include` unset: Vite concatenates inherited arrays, so root globs would duplicate DOM suites in the Node project. Default forks, workers, file isolation and full local/nightly commands are unchanged. Routine hosted CI executes three standard `ubuntu-latest` members, `Frontend Tests (Vitest 1/3)`, `Frontend Tests (Vitest 2/3)` and `Frontend Tests (Vitest 3/3)`, using `npm test -- --shard=N/3`. Required CI requires all three exact current-attempt members. One additional VM duplicates checkout/npm setup in exchange for a shorter frontend critical path; queue time and Rust can still dominate complete CI latency. Historical per-job coverage retains exact reviewed two-shard workflow versions without transferring those passes to the three-shard topology.

`tooling/vitest-sequencer.ts` greedily balances estimated environment/setup plus exceptional body costs across the requested shards, with deterministic project/relative-path tie breaks. Historical hints affect scheduling only; unknown files always enroll, and tests always execute. Vitest's normal failed/unknown/longest-first sorting and checkout-local timing cache remain. Update a hint only from measured work, not to exclude a slow test. `frontendTestScheduling.test.ts` exercises actual full/shard/failure/skip/empty/cancellation/isolation behavior. In Vitest 5, `list --filesOnly` only globs: use actual executed JSON reports to prove shard enrollment, not repeated copies of that list.

The final frontend profile runs cacheless JS/TS/CSS/MD formatting (`format:js`), ESLint, TypeScript/Vite build, uninstrumented Vitest (default workers/forks/file isolation), dead-code detection (`knip --production`), and release-note validation. The final Rust profile runs rustfmt, backend guardrails, clippy, build, serial tests, `cargo-udeps`, and release-note validation. The final harness profile runs portable harness pytest, Bash syntax, source CLI diagnostics, and release-note validation. The complete fail-closed profile runs all non-coverage domain stages plus the non-interactive Tauri release app build through `./build-prod.sh --bundles app`, proving the release binary and macOS `.app` bundle without generating the raw Tauri DMG or invoking DMG Finder/AppleScript helpers. If local prerequisites such as `pytest`, the udeps toolchain, or `cargo-udeps` are missing, install them and rerun; do not claim the profile passed from partial evidence.

The full final profile runs Rust format and both backend guardrail commands (script and unittest suite) after prerequisites/npm dependencies, before frontend checks and portable tests. A failure stops downstream suites and native builds; successful runs retain every check exactly once. This changes first-failure precedence, not green-run coverage or narrow/fast/focused profile selection.

Rust/full **final** profiles preflight the selected nightly before npm installation or project builds/tests. Local CI resolves Cargo, rustc, and rustdoc with `rustup which --toolchain` rather than ambient `cargo +toolchain`, so Homebrew-first PATH and missing Cargo proxy symlinks are supported. `UDEPS_TOOLCHAIN` retains its `nightly-2026-06-06` default and installed-toolchain override. Only nightly children receive the selected `RUSTUP_TOOLCHAIN`, `RUSTC`, and `RUSTDOC`; conflicting inherited compiler overrides produce a notice and remain untouched for stable stages. Cargo's compiler-cache wrappers/configuration are preserved and tested with a tiny dependency-free offline compile using the nightly flag required by udeps. Incompatible wrappers fail early with their diagnostic; correct their forwarding/configuration rather than bypassing checks.

The preflight never installs tools or rewrites host configuration. An unavailable selected component, broken invocation, non-nightly compiler, missing udeps, or incompatible wrapper gets a distinct diagnostic. Suggested setup (when authorized) does not require Cargo proxy symlinks:

```bash
rustup toolchain install nightly-2026-06-06 -c rust-src
rustup run nightly-2026-06-06 cargo install cargo-udeps --locked --version 0.1.61
```

Use the chosen `UDEPS_TOOLCHAIN` instead of the default in those commands when overriding it. Fast and non-Rust profiles do not probe nightly/udeps. The actual dependency analysis still runs once in its normal final-stage position and any analysis failure remains fatal.

Nightly macOS validation is separate from push CI. The scheduled workflow runs at 02:00 UTC with a Linux change-gate job that skips macOS allocation when `main` already matches the latest successful scheduled validation, retries commits until a scheduled run succeeds, and manual dispatch always runs. The conditional macOS job performs unsigned production app assembly (`./build-prod.sh --bundles app`), frontend/Rust coverage and complete portable harness tests without uploading app/DMG artifacts.

Routine nightly raw Tauri DMG generation is removed: it adds no verified release-package evidence. App-only assembly retains the release binary, macOS native/ObjC/Tauri integration, frontend and bundled-resource construction without DMG/Finder helpers. It is **not** app launch/behavior smoke or signed-release verification. Routine push stays Linux-only. Build defaults and explicit `--bundles app,dmg` remain supported; the [standard PKG and support DMG](../SETUP.md#support-artifacts-and-troubleshooting) are unchanged. Packaging changes retain `src/__tests__/prerequisitePackagingScripts.test.ts` fixtures and the [release runbook's](release-notes.md#releaseversion-cut-runbook) separate source/signature/version/payload/checksum checks. Harness/installer-only payloads are not certified by an app build; no installer execution is part of routine validation. No numeric runtime saving is claimed.

#### Routine Linux dependency deadlines

Routine push jobs have explicit budgets: classification/scaffold/fragments 5 minutes,
Node/harness test batches 20 minutes, status-only harness gate 5 minutes,
Rust Format / Backend Guardrails 10 minutes, and Rust
clippy/build/tests 30 minutes. Compile jobs retain cold-cache headroom; these are
per-job caps, not a workflow-wide cap. Rust setup has a 5-minute step backstop.
Format/backend guardrails use rustfmt and Cargo metadata/tree (no native compilation),
so they do not provision GTK/WebKit development packages.

The CI-only `scripts/prepare-ci-linux-deps.sh` wrapper invokes the standard-library
Python helper as root **only in Linux GitHub Actions**. No arguments or production
path/budget overrides are accepted. Its aggregate budget is 360 seconds, with a
7-minute workflow step backstop. Primary acquisition gets 120 seconds and the one
alternate attempt gets 180 seconds, both capped by remaining aggregate time; 5
seconds are reserved for cleanup (TERM/reap/KILL grace at most 4 seconds). HTTP and
HTTPS requests use 30-second timeouts and one APT internal retry. Budgets cover
update, package download, package mutation and verification, not just connections.

The helper copies recognized Ubuntu `.list`/deb822 `.sources` entries into private
sources/index/archive directories. Original `/etc/apt` files and third-party sources
remain untouched; third-party repositories are not needed or selected for these
Ubuntu packages. Recognized hosts are Azure's archive, the official archive/security
hosts and `<region>.ec2.archive.ubuntu.com` for AWS-hosted runners (for example,
`us-east-2.ec2.archive.ubuntu.com`). The regional prefix must be one ASCII DNS label,
at most 63 characters, matching `[a-z]{2}(?:-[a-z]+)+-[1-9][0-9]*`; this validates
namespace shape, not current region existence or reachability. Nested prefixes,
lookalike suffixes and other Ubuntu subdomains remain excluded or fail closed.
Regional URLs retain HTTP/HTTPS-only, `/ubuntu` path, no credentials/ports/query/
fragment and existing suite/trust restrictions. Suite/component/signing fields
(including multiline `Signed-By`) are preserved. The current runner's `mirror+file:/etc/apt/apt-mirrors.txt` layout
is resolved from that exact local manifest only: all URLs/priorities are validated
and its highest-priority official host becomes the explicit primary URI. This
prevents APT's mirror method from silently adding extra fallback attempts; neither
the original manifest nor signing fields are changed. Unsupported paths/layouts,
unsafe trust overrides and invalid suites fail closed. Production uses fixed
`/usr/bin/apt-get`, `dpkg` and `dpkg-query` paths rather than PATH retry wrappers.
Strict index refresh rejects partial/stale-index success.

Only diagnosed transport errors or whole-acquisition timeouts allow a second
acquisition from official `archive.ubuntu.com` / `security.ubuntu.com` hosts, with
security suites routed separately. Trust/hash/authentication/configuration/missing
package failures never fallback, even if followed by a stall. Both attempts use
fresh indexes and bounded `--download-only` acquisition. APT/dpkg lock probes and
`dpkg --audit` must show safe state before acquisition/continuation. The subsequent
`--no-download` transaction is never retried; required installed package status is
verified. Cancellation terminates the owned process group, never deletes locks,
and exits nonzero. No code/test reruns, signature bypass or ignored failures.

Bounded diagnostics report host, attempt, elapsed/budget and category:
`transport`, `transport-timeout`, `aggregate-deadline`,
`fatal-metadata-or-configuration`, `unsupported-source`/`unsupported-suite`,
`unsafe-source`/`unsafe-package-state`, `package-transaction-*`,
`package-verification`, `cancelled`, or unknown `command-failure`/`configuration`.
Source-format refusals additionally report a bounded `detail` token distinguishing
URI shape, unrecognized official Ubuntu host, mirror reference/manifest/entry/priority,
and deb822 field/URI-shape problems. Only an ASCII official-domain hostname may be
included; raw URLs, credentials, paths and third-party source values are not echoed.
These diagnostics never change acceptance, trust, fallback, deadlines or exit status.
APT output is retained internally only for classification (capped at 1 MiB); raw
URLs/credentials and chatty package logs are not echoed. Failure remains nonzero.
Inspect the category/job log and repair or normally rerun only under the task's
existing authorization—never relax trust or bypass failed checks to recover.
Portable fixture tests run in hosted harness and normal local harness pytest;
new helper/script paths still classify conservatively to all domains/full local CI.
The independent historical incremental-input registry binds exact reviewed
workflow/classifier versions, including prior topology so frozen provider evidence
remains readable; foreground merge/wait admission does not import that registry. Unknown versions/unavailable decoders still refuse; a workflow-version
change itself selects all domains and never inherits a prior pass. Preserve raw
provider captures when maintaining these bindings; validate both version/negative
contracts and complete portable harness under its normal eight-worker profile.

### Local runtime diagnostics

Fast/final/focused runs emit additive stderr lines such as `Local CI timing: stage=Portable harness tests elapsed=212s outcome=passed status=0` and a `total elapsed=...` line. Existing stdout, headings and success semantics remain; redirect `2>&1` to retain timings with command logs. A failed preflight/stage reports its original status; caught HUP/INT/TERM reports `interrupted`, never a pass. Timings use shell-native integer wall-clock seconds (coarse resolution, susceptible to clock adjustments), without starting another interpreter per stage. Initialization and cleanup are included; argument-usage exits before setup are not profiled.

For attribution, use the isolated focused runner below with `python3 -m pytest tools/pivan-harness/tests -q --durations=30`. Compare the same revision/profile, toolchain, host load and cache warmth, and retain an independent whole-run measurement such as `/usr/bin/time -p npm run ci:local-full`. Pytest durations expose setup/call/teardown cost; a nested suite appears as one call, so profile its explicit child test modules when needed. A faster focused suite does not establish sufficient final coverage or whole-run gain by itself; use the [adaptive validation rationale](#adaptive-validation-and-parallel-worktrees), retaining any explicit full-profile gate.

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
invariant, use [hidden-WebView diagnosis and recovery](dev-bridge.md#hidden-webview-diagnosis-and-recovery).
Run the [bounded development rendering observation](dev-bridge.md#bounded-rendering-observation-development-only)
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

Iterate cheap checks/necessary build and actual behavior smoke early under the
[sequencing preference](#early-behavior-feedback-and-stable-head-validation). At the
timely final delivery point, fetch and merge the current base:

```bash
git fetch origin main
git merge origin/main --no-edit
```

Review whole-branch and incoming impact, including deleted/renamed and local inputs.
Select sufficient final checks under [Validation](#validation); synchronization alone
is not a reason to repeat unchanged successful checks. Refresh affected evidence and
current [smoke](dev-bridge.md#smoke-evidence-contract), then commit every reviewed
deliverable and [required fragment](release-notes.md#close-time-checklist-for-agents).
Confirm no intended deliverable remains uncommitted, push the feature branch and open
a PR against main. Aim for one final complete feature CI run on the stable current
head and one post-merge main run; intentional early hosted feedback is valid;
post-push content changes require another feature run, never CI suppression.

Include intent, tested source/commands/results/limits, smoke evidence, fragment decision
and actual CI/check/merge state. For docs/nonvisual work record screenshot N/A plus
link/anchor/source/reading-route evidence. No new image commits/uploads. Failed local
substantive targeted validation or required smoke blocks publication/merge, not diagnosis. Required hosted checks may be pending at publication, but all applicable required checks must actually succeed on the exact current PR head before merge; unknown scope refuses. Never bypass
failed checks, reviews, conflicts or branch protection. Manual deploy/release/install
and operator-app restart are separate actions, not normal contribution validation.

When using optional Pivan task management, follow your workspace AGENTS/advertised
skills and current task/epic/run gates. [Task PR](pivan-harness-cli.md#task-pr-selection-and-remote-ci-outcomes),
[foreground merge](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync),
[monitoring](monitoring-workflows.md#exact-revocable-unattended-merge-t1230),
[completion](terminal-evidence.md#attributed-completion-t1229) and
[resource retention](task-scratch.md#automatic-terminal-task-retention) own their
product contracts. Under [agent completion policy](../src-tauri/harness-skills/.agents/skills/rh-task/SKILL.md#delivery-before-agent-completion),
ordinary agent close requires every agreed delivery PR confirmed merged and remaining
agreed work complete; only explicit operator acceptance permits this particular
unfinished delivery. Keep foreground ownership through useful bounded feature-CI
waits, checked merge and provider confirmation, then normal completion; unattended
merging is retired. A progressing timeout alone is not a session-end gate. Ordinary merge is not installed/released
proof and need not wait for post-merge main CI. CI observation, A3 and Done are not
merge/launch/cleanup authority.
