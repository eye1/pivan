# Pivan — Agent Task Workflow

Use the sections selected by [`pivan-overview.md`](pivan-overview.md#required-delivery-sections) when a task changes Pivan source, docs, scripts, workflow config, or release artifacts. It is the repo-local checklist for safe worktree → validation → smoke → PR delivery, not an unconditional whole-file preread. CI infrastructure internals are conditional; validation completion and failure gates are not.

## Policy ownership

Workspace AGENTS and advertised operational skills own shared process; the active epic owns its gates/approved exceptions; this repository owns commands and shipped contracts. E0005's [policy reference](https://github.com/eye1/pivan-workspace/blob/main/epics/E0005-pivan/content/development-workflow.md) is not authority for other workspaces/contributors. Use the catalog's local policy when available. Source delivery does not prove installed adoption or authorize install/restart/release.

## Routine release exception

Version/notes-only releases **must follow the [four-step release runbook](release-notes.md#releaseversion-cut-runbook)** instead of implementation CI/app smoke: exact source provenance, ordinary checked PR, production build, pinned **Codexa Pivan** app signature in an **unsigned, non-notarized PKG**, and artifact-only verification. No local-suite rerun, unsigned-app fallback, app launch/quit/restart/install or installer opening. Hosted CI is registered asynchronous hygiene; pending-only protection refusals route to runner-owned merge pending, never bypass or completion.

Implementation changes cannot use this exception. Worktree/PR/protection/publication, known-failure and explicit human gates remain. Evidence-backed lifecycle close follows the active full-release authorization and canonical finalizer without an invented extra question; task close never means closing the app. The runbook owns exact commands, pins and recovery.

## Mandatory task path

The task packet and active run contract authorize work; this runbook supplies mechanics. Creation publishes plan/checklist/trace, not a certificate. No terminal report/selector/handshake is required for creation, Start, Resume or attributed completion; actual operation owners still check supported formats/target/write safety. Preserve historical reports. [Compatibility owner](terminal-evidence.md#future-task-defaults-and-explicit-adoption-t1207).

1. Create/resolve the source alias and record repo/base/branch/worktree before edits:
   ```bash
   pivan-harness task-source-setup "$PIVAN_TASK_PATH"
   git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
   ```
   [Worktree guardrails](#worktree-guardrails) owns setup, source selection and preparation.
2. Inspect applicable [hosted jobs](../.github/workflows/ci.yaml); implement reviewed deliverables on the task branch, primary on main.
3. Follow [single-publish ordering](#single-publish-pr-handoff): sync/review impact → sufficient final validation → current smoke → commit/push/PR. No full-parity claim without equivalent checks. [Validation](#validation) owns check selection; [smoke](#dev-app-and-smoke-evidence) owns evidence.
4. Before close, record [fragment decision](#release-note-decision), [PR/provider/lifecycle facts](#pr-and-close-readiness) and [resource disposition](#cleanup-pointers). Explicitly persist current-task `content/` using [task-content commit](pivan-harness-cli.md#explicit-local-task-content-commits) when dirty; canonical close checks local Git durability, never commits or requires a push. Unrelated task content/staging does not block it.

## Scaffold-owned workspace files

Built-in skills are [app-owned native Pi resources](bundled-harness-skills.md), not scaffold-owned workspace copies. Fixed built-in GUI prompts are compiled from `src-tauri/harness-prompts/`, with no workspace override or runtime filesystem fallback. New workspaces receive no built-in prompt seeds. Legacy/custom `.agents/prompts` files remain untouched and are informational extras, not required scaffold drift; custom Pi discovery remains unchanged. The optional skill registry remains a mutable seed; other owned drift protection remains.
The immutable working-session resource package ships skills but no prompts;
`/rh-hygiene` is retired from that package. Fresh scaffolds/validation do not require
`.agents/commands`; legacy/custom command bytes remain untouched. See
[retired prompt and shared cleanup compatibility](bundled-harness-skills.md#retired-hygiene-prompt).
Shared workspace guidance alignment remains a separately authorized change.

Confirmed **Create new workspace** also creates an empty, Git-ignored
`tmp/.metadata_never_index` using exclusive, no-follow scratch materialization.
This is a best-effort macOS Spotlight hint, not a guarantee of exclusion on modern
macOS or reduced CPU use; scratch scanning as the cause of CPU activity is unproven.
It is not an embedded owned asset or a workspace-root marker. Unsafe tmp paths,
marker collisions and I/O failures return a creation error and retain earlier
scaffold artifacts. Clone/open/select do not backfill or repair this marker;
existing workspaces require a separately authorized addition.

Prompt edits ship only after rebuilding/updating Pivan. No on-disk migration occurs. Rollback requires a reviewed source revert and rebuilt older runtime; prompt-free workspaces may need that older runtime's matching scaffold restored before using its editable-prompt behavior. Never automatically restore, overwrite or delete legacy files.

Tasks that touch `src-tauri/workspace-scaffold/**`, the embedded scaffold manifest, or startup/About scaffold-drift behavior use a source-first sequence. The selected maintained workspace for this flow is the configured Pivan workspace; do not generalize the task into multi-workspace synchronization.

1. **Audit first from the GUI task worktree.** Run `python3 scripts/check_workspace_scaffold_drift.py --workspace-root "$PIVAN_WORKSPACE_ROOT" --scaffold-root src-tauri/workspace-scaffold` before editing, and record whether required drift is zero or classified.
2. **Fix the `pivan` source baseline first.** Update scaffold/runtime source, docs, tests, and release-note fragments on the GUI task branch and PR. Do not patch the selected workspace as the source of truth before the GUI scaffold/source change is reviewed.
3. **Update the selected workspace second only when needed.** If the audited change requires the configured Pivan workspace to align with the new scaffold or policy, use a separate workspace task worktree, branch, commit, and PR. The workspace PR body must point back to the GUI source PR and say why workspace alignment is required.
4. **Rerun drift after source/workspace changes.** Record the final drift-script output. Required drift must be zero or explicitly classified; workspace-only extras and seeded fixture variance remain informational.
5. **Handoff install/rebuild guidance explicitly.** A released unified installer/reinstall is required when normal operators need installer-managed runtime/scripts, launcher behavior, packaged harness behavior, or a new embedded scaffold baseline. For local verification of source/app scaffold changes without a release, use the repo-local `install-prod.sh`/`launch-prod.sh` rebuild/relaunch flow. Docs-only or workspace-only policy changes require no install action.

## Worktree guardrails

The [mandatory setup](#mandatory-task-path) resolves catalog/`--repo` source, delegates worktrees, upserts `kanban.json.repositories[]`, appends trace and prints the next command. Aliases are `tmp/<epic-id>/<task-id>/source-worktree` (first/one repo) and `source-worktrees/<repo>` (explicit selection). Pass `--repo <name>` for ambiguous catalogs. Use quoted `$PIVAN_SOURCE_WORKTREE` when set; otherwise select and name a concrete indexed `PIVAN_SOURCE_REPO_<N>_NAME`/`_WORKTREE`, never guess an unset default.

For an explicitly authorized primary outside the application clone catalog, pass both the logical name and absolute primary path:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan-workspace --repo-path /authorized/selected/workspace
```

`--repo-path` requires explicit nonempty `--repo`; it does not infer identity from the path or parse additional catalog formats. The canonical worktree helper validates the primary and retains all safety refusals, without falling back to a same-named application clone. Setup retains existing ownership, aliases and repository metadata behavior; a conflicting named alias is never repointed. Missing/non-Git primaries and empty/relative paths fail. Name-only/default setup is unchanged. A compatible installed helper is required; source delivery alone is not adoption.

`task-worktree` creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, creates `.metadata_never_index` at root/repo parent before content, supports `PIVAN_WORKTREE_ROOT`/`--root`, and prints branch/base/path. `scripts/task_worktree.sh` is the GUI compatibility wrapper. Legacy-root scans are bounded migration/cleanup only.

Primary dirt is classified without staging, cleanup or content inheritance. Unrelated untracked files (including task inputs/outputs) proceed automatically; exact root checklist/plan/trace/tech-spec/friction/Kanban/lock files under existing committed task packets and generated-only README/epic INDEX rows or epic status changes also proceed. Both staged and unstaged summary boundaries must be generated-only; human prose, deletes/renames and arbitrary tracked source/config/docs remain explicit classification gates. Diagnostics show category counts and at most ten escaped, width-bounded path entries; source setup preserves these diagnostics, including on success. The feature checkout starts from the requested committed base, never primary dirt.

`--allow-dirty-primary` remains an explicit, policy-bound acceptance of explained unrelated tracked changes, not automatic recovery. It cannot bypass unmerged indexes, ongoing merge/rebase/cherry-pick/revert operations, wrong/detached primary branches, missing bases, repository/branch/target collisions, ownership or canonical write-root/marker safety. Overrides resolving inside the primary are refused before marker/worktree allocation, including symlink aliases. Existing dirty feature content remains untouched on reuse; `--check` still requires a clean existing feature checkout and never fetches/allocates. `--dry-run` remains non-mutating. Packaged-source delivery requires a separately authorized compatible app/helper update before installed consumers gain this behavior.

Git worktree lifecycle belongs exclusively to Pivan's generic helper. The repository-owned `scripts/prepare_dev_checkout.sh` performs a separate Pivan development-preparation step: it installs checkout-local ignored dependencies when needed, checks Node/npm/Rust and smoke helpers, and prints isolated dev-smoke commands; `--check` is a non-mutating preflight.

Preparation, dev launch, bridge JSON, capture and smoke Python calls share one explicit interpreter selector. Pivan sessions default only `python3` to managed Python; normal project activation/absolute interpreters remain available, but owned helpers ignore project PATH precedence. Missing or unusable managed Python fails with installer repair guidance, never ambient fallback; non-Python Continue anyway remains available. See [session Python defaults](pivan-harness-cli.md#session-python-defaults-and-project-overrides) for precedence and upgrade delivery.

Preparation honors `PIVAN_HARNESS_PYTHON` as an exact absolute executable path to managed Python 3.12.x, including paths with spaces; invalid selections fail without ambient fallback. Without that variable, contributors need a working `python3` in PATH at the source CLI minimum, Python 3.9 or newer. No Python installation is performed. If supplied, `PIVAN_PRIMARY_REPO_PATH` must be an absolute existing Git repository root, not the repository name (for example, `PIVAN_SOURCE_REPO` is a name, not a path). Roots and aliases are canonicalized before comparison; a valid primary checkout still produces a warning, not a ban. Interpreter and explicit-root errors stop before npm/Rust dependency actions.

Commit only source/docs/script deliverables from the task branch. Do not manually commit Pivan task-state files from the harness repo into a feature PR. The separate explicit `task-content commit` command is a narrowly scoped operational local-workspace commit category on `main`, only for the canonical current task's `content/`; it is not generic direct-main source delivery or automatic sync.

## Validation

[CI](../.github/workflows/ci.yaml) owns remote guardrails: lightweight docs/fragments; source-impacting Linux Node format/lint/build, two uninstrumented Vitest shards, knip, portable harness, and split Rust guardrails/clippy/build/tests. Routine push has no coverage/macOS proof. CI implementation/cache/toolchain details belong to the conditional [infrastructure reference](#ci-infrastructure-reference).

From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # supported stronger change-aware final profile
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers classify committed branch changes plus staged, unstaged, and untracked files against `origin/main`. Docs, release-note fragments, and committed PR smoke assets are exempt/neutral, even when their paths sit under frontend, native scaffold or harness prefixes. Frontend-only, Rust-only, and portable-harness-only changes run only the relevant domain profile; docs plus one heavyweight domain stays narrow. Mixed heavyweight domains and dependency/workflow/build/config/unowned-script/asset/unknown changes fail closed to the complete non-coverage profile. Normal local tiers do not run frontend or Rust coverage; nightly macOS validation owns both coverage suites.

Final profiles: frontend = cacheless formatting/lint/build/uninstrumented Vitest/knip/fragments; Rust = format/backend guardrails/clippy/build/serial tests/udeps/fragments; harness = portable pytest/Bash syntax/CLI diagnostics/fragments. Mixed/unknown = complete non-coverage profile + production app build. Missing prerequisites/failed stages block. Applicability selects the profile, not evidence sufficiency; partial/focused success is not its final pass.

Changed `src-tauri/workspace-scaffold/` paths also select a cheap ownership integrity check in both local tiers and hosted CI, including Markdown-only changes. The additive `scaffold_changed` output/payload does not add a heavyweight domain. `python3 scripts/check_workspace_scaffold_drift.py --check-manifest` validates schema, roles and complete embedded-path enrollment without comparing a live workspace or building Tauri. Added/deleted/renamed Markdown must still match the manifest. Manifest JSON, executable/config seeds and actual native/build/runtime source retain Rust coverage; unknown CI/control paths remain fail-closed. Hosted classification also runs the lightweight routing/ownership regression fixtures.

Guidance meaning is reviewed, not sentence-snapshotted. Tests protect machine-observable path/schema/navigation, template rendering/customization and selected safety gates; benign wording, heading, attribution or emphasis changes need no editorial assertion maintenance. This is not an automatic judgment of policy quality.

Docs-only changes use targeted formatting, `git diff --check`, link/anchor/source checks and fragment validation. Record exempt jobs as not applicable, not passed. Before failure/interruption recovery read [Isolated focused checks and failure recovery](#isolated-focused-checks-and-failure-recovery); before CI implementation/toolchain/isolation changes read the next section plus diagnostics and current source/tests.

### Adaptive validation and parallel worktrees

CI cost multiplies across frequent/parallel worktrees. The advertised [delivery-engineering principle](../src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#treat-ci-capacity-as-a-development-bottleneck) informs judgment, not runner redesign, test cuts, numeric budgets or mandatory benchmarks.

Review whole branch + incoming main, adjacent/shared consumers, rename/delete, staged/unstaged/untracked inputs, toolchain/environment. Record tested revision, selected checks, sufficiency, retained-input basis and actual local/hosted results. Retain only demonstrated unchanged relevant inputs with original SHA; never claim that SHA passed a new head. Isolate mutable build/test state per worktree. A justified set can suffice; a diagnostic focused pass alone cannot. Explicit full-profile/local-only/platform/build/artifact gates bind.

Examples, not a whitelist:

- **Neutral main:** unrelated docs/fragments with relevant source/tests/config/dependencies/environment unchanged → retain unaffected test evidence, refresh formatting/links/contracts/current smoke. Sync alone does not require full rerun.
- **Relevant main:** changed shared prompts/consumers/fixtures/config/dependencies → fresh affected behavior + adjacent regression/integration. Mixed changes still need affected checks; uncertain impact expands coverage, normally supported change-aware/full.
- **Local/hosted split:** local syntax/type/lint + selected behavior may combine with **actually enrolled, passed** source-relevant Linux jobs, including both Vitest shards when used. Inspect whole classification/job scope/revision, not aggregate green or anticipated CI. Required replacement coverage pending/skipped/unavailable is not green; failure blocks. Missing capacity/credentials/provenance needs sufficient local alternatives or truthful pending/blocker routing, never Pi polling. Incidental async hygiene is distinct.
- **Local-only:** Linux cannot prove macOS/native/artifact/build/toolchain behavior. Refresh required local evidence; changed environment invalidates affected retained results. Unknown impact/missing replacement needs broader local coverage or escalation.
- **Suite growth:** prefer a rendered-prompt fixture when text is the contract; retain integration where it uniquely proves behavior. Consider runtime × frequency × concurrency, without quarantine, weakened assertions, blind retries or a new reporting ritual.

Failure/smoke/protection/hosted/HITL/review/release/deploy/lifecycle gates remain independent. No blanket skip, pending-as-green or stale-head claims.

### CI infrastructure reference

Caches: setup-node keys npm cache on `package-lock.json`, never `node_modules`; Rust caches `src-tauri`/target with separate routine matrix and nightly macOS keys, never cross-OS/matrix reuse.

Required for runner, classifier, environment isolation, toolchain/preflight or hosted-job changes; ordinary feature work uses the commands and completion contract above. Exact implementation owners are `scripts/local-full-ci.sh`, `scripts/local_full_ci_applicability.py`, `scripts/ci_path_classifier.py`, their tests under `scripts/tests/`, and `.github/workflows/ci.yaml`. Inspect source before changing behavior; code is not authority to waive policy.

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

Classification scratch is invocation-owned (portable trailing-X template under the existing temp root), isolated across overlapping/nested runs and cleaned on success/failure/catchable interruption. Child `TMPDIR` is unchanged; no relocation is needed. Concurrent installs/builds in one checkout remain unsafe.

Local validation resolves its checkout before clearing inherited Pi routing: workspace/repository/worktree roots, task/epic/repo identity, GUI/task-created-channel routing, harness Python/runtime/package overrides, and every `PIVAN_SOURCE_*` key. It also removes `BASH_ENV` so nested test shells cannot reload session context. The same child boundary wraps test suites; fixtures may still create their own routing environment. TMPDIR, compiler/cache overrides, unrelated `PIVAN_*` build controls and the caller shell remain unchanged. Before scrubbing, the runner captures `PIVAN_HARNESS_PYTHON` when present and creates an invocation-owned `python3`-only PATH adapter. This preserves the managed venv for probes and nested Python commands without exposing session routing or selecting different Node/Git tools. The adapter is removed on exit/interruption; ordinary contributor invocations retain their original PATH. A Bash startup hook may already have executed before the runner starts; this boundary does not undo arbitrary pre-entry side effects.

Portable test fixtures replace an inherited Pivan Git adapter with a disposable Git-only PATH entry after selecting and validating its compatible backing Git once per pytest session. This avoids repeated Python startup/managed-tool probes across thousands of real fixture Git commands. Direct contributor/hosted Git, other PATH tools, per-test overrides and tests explicitly exercising production adapters remain unchanged. Selection failure fails the suite; production Git/gh selection is not cached or modified.

Portable CI uses Python 3.12 and `scripts/pivan-python-requirements.txt`, matching managed local pins. Linux push runs the complete suite across two standard Linux test VMs, four pytest workers each (eight total), using `-p scripts.harness_test_batches --harness-batch=1` or `--harness-batch=2` with `-n 4 --dist=worksteal`. Deterministic file-cohesive assignment uses historical family cost hints only for balance; new files always enroll and no test results are cached. Both batch jobs must actually succeed; a small status-only coordinator (no pytest workers) preserves `Harness tooling (Linux)` and rejects failed, cancelled, skipped or missing batch results. macOS nightly and local final harness profiles retain the complete `python3 -m pytest tools/pivan-harness/tests -q -n 8 --dist=worksteal` entry point; pytest-xdist 3.8.0 and its pinned execnet 2.1.2 dependency are installed through the existing no-deps/binary-only provisioner. Local final profiles preflight pytest's `--numprocesses` option and report actionable managed-runtime or checkout setup guidance if unavailable; there is no silent serial fallback. No dedicated serial override exists or was added; focused diagnostic invocations remain caller-controlled and may omit `-n 8`. Finalizer tests cover direct/source-owned Git adapters, not old installed wrappers. Source-helper version probes use isolated Python (no caller `PYTHONPATH`/startup hooks); actual children retain requested environments. Ordinary contributors remain supported; reproduce with matching minor/pins. Ubuntu versus macOS differences are intentional. Inspect job result/SHA: aggregate green with skipped harness is not Python-pass evidence.

Harness/full **final** profiles check usable `python3 -m pytest --version` before npm installation, project checks or nightly probes, using the same selected Python as the suite. Pivan invocations use the captured installer-managed interpreter; a missing/broken selected path never silently falls back to ambient Python. Missing or broken pytest fails with interpreter context and installer-repair guidance for managed invocations, or checkout-local setup guidance for ordinary contributors; the runner never installs Python modules. Profiles that do not select pytest do not acquire this prerequisite.

Runner/standalone applicability suppress Python bytecode. Existing untracked `*.pyc`/`*.pyo` are ignored, not deleted; tracked bytecode and non-bytecode `__pycache__` files stay visible. Explicit paths retain fail-closed classification.

Portable harness enrollment imports the original local-CI unittest classes in `tools/pivan-harness/tests/ci/test_local_ci_regressions.py`, exposing independent methods to the eight-total-worker worksteal budget (four per Linux batch, eight locally/nightly) instead of one indivisible subprocess per module. Per-method disposable roots, cleanup, subtests, real child commands and existing skip gates remain intact; standalone `python3 -m unittest scripts.tests.<module>` commands still work. The enrollment contract compares every collected method with the standalone unittest loader, including skipped cases. Vitest's ignored, worktree-local `.vitest-cache` survives `npm ci` for timing/order only: tests always execute, and caches must not be shared between worktrees. [Rationale: PR #440](https://github.com/eye1/pivan/pull/440).

Frontend tests use complementary Vitest projects: `tooling/vitest-node-tests.ts` explicitly selects reviewed browser-free suites for Node; all other/new files automatically enroll in the DOM project. Existing per-file environment annotations still apply. DOM-only matchers, cleanup and canvas setup load only when a document exists; Redux selector-warning failures remain active in both environments. Keep the root `include` unset: Vite concatenates inherited arrays, so root globs would duplicate DOM suites in the Node project. Default forks, workers, file isolation, full local `npm test` and both existing hosted check names/commands are unchanged.

`tooling/vitest-sequencer.ts` greedily balances estimated environment/setup plus exceptional body costs across the requested shards, with deterministic project/relative-path tie breaks. Historical hints affect scheduling only; unknown files always enroll, and tests always execute. Vitest's normal failed/unknown/longest-first sorting and checkout-local timing cache remain. Update a hint only from measured work, not to exclude a slow test. `frontendTestScheduling.test.ts` exercises actual full/shard/failure/skip/empty/cancellation/isolation behavior. In Vitest4, `list --filesOnly` only globs: use actual executed JSON reports to prove shard enrollment, not two copies of that list.

The final frontend profile runs cacheless JS/TS/CSS/MD formatting (`format:js`), ESLint, TypeScript/Vite build, uninstrumented Vitest (default workers/forks/file isolation), dead-code detection (`knip --production`), and release-note validation. The final Rust profile runs rustfmt, backend guardrails, clippy, build, serial tests, `cargo-udeps`, and release-note validation. The final harness profile runs portable harness pytest, Bash syntax, source CLI diagnostics, and release-note validation. The complete fail-closed profile runs all non-coverage domain stages plus the non-interactive Tauri release app build through `./build-prod.sh --bundles app`, proving the release binary and macOS `.app` bundle without generating the raw Tauri DMG or invoking DMG Finder/AppleScript helpers. If local prerequisites such as `pytest`, the udeps toolchain, or `cargo-udeps` are missing, install them and rerun; do not claim the profile passed from partial evidence.

The full final profile runs Rust format and both backend guardrail commands (script and unittest suite) after prerequisites/npm dependencies, before frontend checks and portable tests. A failure stops downstream suites and native builds; successful runs retain every check exactly once. This changes first-failure precedence, not green-run coverage or narrow/fast/focused profile selection.

Rust/full **final** profiles preflight the selected nightly before npm installation or project builds/tests. Local CI resolves Cargo, rustc, and rustdoc with `rustup which --toolchain` rather than ambient `cargo +toolchain`, so Homebrew-first PATH and missing Cargo proxy symlinks are supported. `UDEPS_TOOLCHAIN` retains its `nightly-2026-06-06` default and installed-toolchain override. Only nightly children receive the selected `RUSTUP_TOOLCHAIN`, `RUSTC`, and `RUSTDOC`; conflicting inherited compiler overrides produce a notice and remain untouched for stable stages. Cargo's compiler-cache wrappers/configuration are preserved and tested with a tiny dependency-free offline compile using the nightly flag required by udeps. Incompatible wrappers fail early with their diagnostic; correct their forwarding/configuration rather than bypassing checks.

The preflight never installs tools or rewrites host configuration. An unavailable selected component, broken invocation, non-nightly compiler, missing udeps, or incompatible wrapper gets a distinct diagnostic. Suggested setup (when authorized) does not require Cargo proxy symlinks:

```bash
rustup toolchain install nightly-2026-06-06 -c rust-src
rustup run nightly-2026-06-06 cargo install cargo-udeps --locked --version 0.1.61
```

Use the chosen `UDEPS_TOOLCHAIN` instead of the default in those commands when overriding it. Fast and non-Rust profiles do not probe nightly/udeps. The actual dependency analysis still runs once in its normal final-stage position and any analysis failure remains fatal.

Nightly macOS validation is separate from push CI. The scheduled workflow runs at 02:00 UTC with a Linux change-gate job that skips macOS allocation when `main` already matches the latest successful scheduled validation, retries commits until a scheduled run succeeds, and manual dispatch always runs. The conditional macOS job performs full unsigned Tauri build plus frontend and Rust coverage without uploading app/DMG artifacts.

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
Ubuntu packages. Suite/component/signing fields (including multiline `Signed-By`)
are preserved. The current runner's `mirror+file:/etc/apt/apt-mirrors.txt` layout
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
APT output is retained internally only for classification (capped at 1 MiB); raw
URLs/credentials and chatty package logs are not echoed. Failure remains nonzero.
Inspect the category/job log and repair or normally rerun only under the task's
existing authorization—never relax trust or bypass failed checks to recover.
Portable fixture tests run in hosted harness and normal local harness pytest;
new helper/script paths still classify conservatively to all domains/full local CI.
The packaged incremental-input registry binds exact reviewed workflow/classifier
versions, including the prior routine topology so frozen provider evidence remains
readable. Unknown versions/unavailable decoders still refuse; a workflow-version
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

Portable final pytest uses child-only `-o faulthandler_timeout=120`. Set `PIVAN_LOCAL_CI_STACK_SECONDS` to a finite positive number for shorter diagnostic experiments; this explicit CLI option wins over pytest configuration and `PYTEST_ADDOPTS` diagnostic settings without modifying or evaluating caller options. A stack dump reports a slow test, not failure, cancellation or retry permission. It does not extend assertion timeouts or change pytest's exit status. Full stack logs belong in task scratch, not unbounded chat output.

Failures block delivery, not authorized diagnosis. Retain command/scenario, tested head, original logs and inspected screenshot/DOM evidence when applicable. Isolate surface/environment, form a bounded hypothesis and gather useful diagnostics through focused mode before routine escalation. Unknown root cause (including adjacent surfaces) is not unclear product intent; keep truthful QA/lane/state.

An authorized standalone/chain task may make small localized reviewable repairs directly necessary to implement/reliably validate approved behavior, including adjacent pre-existing bugs or deterministic fixture flakiness, if intent is clear and goal/acceptance/safety are preserved. Outside the original file list alone is no gate; unrelated cleanup is not authorized. Record diagnosis, necessity, bounded impact, regression coverage/revalidation. Keep logging targeted/bounded/non-secret; remove incidental instrumentation or justify retention.

Only **one same-content retry**, with evidence of transient timing/infrastructure and recorded diagnosis/count/result. Repair deterministic assertions/build/config instead. New hypotheses/useful diagnostics/changed-content repairs are not unchanged retries. Continue while useful evidence and a safe hypothesis remain, retaining technical timeouts/explicit limits, not a task-wide attempt budget. Stop unchanged loops; escalate when no useful safe path remains or a real gate intervenes. Ask before ambiguous intent, public/API redesign or material growth. No-touch/human gates win. Never skip/quarantine/weaken tests or expectations merely to pass, suppress failures, evade credentials, use unsafe branches or bypass guardrails.

Failed/incomplete validation or required smoke blocks publication/merge until sufficient final-content checks/current smoke after main sync/impact review. Focused success/stack dumps waive nothing. Separately accepted completion is not test/merge certification: retain original adverse facts and unfinished obligations. A genuine handoff states diagnosis/evidence, remaining failure, exact gate and next action, not a request to begin routine debugging.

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

## Single-publish PR handoff

Target one complete feature CI run and one post-merge main run on the normal successful path:

1. Finish implementation; make local source commits if needed for clean synchronization.
2. `git fetch origin main` then `git merge origin/main --no-edit`.
3. Review whole-branch **and incoming** impact. Complete the supported final profile or justified check set under [Validation](#validation)/[adaptive judgment](#adaptive-validation-and-parallel-worktrees). Retain only demonstrated unaffected inputs with original SHAs; refresh changed content/environment. Avoid pre-sync final runs and redundant reruns. Failures use [recovery](#isolated-focused-checks-and-failure-recovery).
4. Run current applicable smoke; visual evidence needs [inspection/helper records](#visual-changes) before publication. Never commit/upload new images; historical cleanup needs explicit scope.
5. Commit every reviewed deliverable/fragment, confirm none remains uncommitted, push once, open/update PR with [required evidence](#pr-and-close-readiness).

[PR readiness](#pr-and-close-readiness) owns local versus hosted gates and pending-merge routing. Post-push content changes require another feature CI run, never CI suppression. Record bounded deviations: source-first follow-up repo, genuinely PR-dependent smoke, conflict/review changes or repairs impossible to validate before publication.

## Dev app and smoke evidence

For repeatable dev smoke, use a compatible disposable fixture inside task scratch,
not the live operator workspace. The [disposable launch recipe](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures)
isolates HOME/persisted selection and rejects wrong-workspace readiness:

```bash
SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
# Create the task-owned compatible fixture at "$SCRATCH/fixture" first.
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$SCRATCH" --workspace "$SCRATCH/fixture" --instance t0123smoke \
  --port 15123 --bridge-port 18123
# Capture/assert via explicit port 18123, then clean only this run:
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir "$SCRATCH/t0123smoke"
```

Ordinary `launch-dev.sh` remains available for normal contributor launches; its
port/app identity does not isolate HOME, and it still requires `wait-health`.

Bundled Pi preparation resolves the physical package directory even when launched through a task source alias. Cold preparation consumes the committed lock with `npm ci` without rewriting it; missing-lock bootstrap uses `npm install`. A verified warm runtime is reused. No caller-side `cd -P` or lockfile restoration is needed.

Do not launch `src-tauri/target/debug/Pivan` directly; without Vite the webview can be blank. Use [`dev-bridge.md`](dev-bridge.md) and the scripts for exact current bridge/screenshot syntax.

### Visual changes

Use the current repo-local dev/prod flow; exercise changed behavior and adjacent surfaces. Capture unique completed images under canonical task scratch `screenshots/`, inspect them and record visible state plus pass/fail rationale in task state. The capture helper with no output argument derives full task/workspace context, not source CWD. After inspection, run:

```bash
pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE" --task T0123 --task-path "$PIVAN_TASK_PATH" --label "Scenario label" --screenshot "$SCREENSHOT" --analysis "Actual visible state and pass/fail rationale"
```

The source-worktree option must identify the explicit absolute Git root; for a
multi-repo task choose the concrete indexed worktree variable. Screenshot paths
should be absolute (relative paths resolve in that source worktree). Use
`pivan-harness kanban-transition <task-path> --phase <phase> --next-action "..." --evidence "..."`
for task phase/lane updates; it does not finalize or launch a task. Both helpers
require a compatible app/runtime upgrade; see [CLI commands](pivan-harness-cli.md#gui-prompt-helper-commands).

The historical helper name now retains local images only and prints `Local smoke evidence: {...}` records. Copy those records verbatim into durable task/PR text: task identity, scenario, source revision, screenshot reference, capture success, actual visual inspection, timestamp/hash/size. Explain that images expire with existing scratch cleanup and are not remotely viewable; no screenshot commits/uploads or fake durable links. Historical assets remain untouched. See [helper contract](pivan-harness-cli.md#gui-prompt-helper-commands).

### Non-visual or docs-only changes

Screenshots can be omitted only when they would not prove the changed behavior better than text evidence. Record `Screenshot: not applicable — <reason>` plus alternate evidence such as link checks, grep/stale-reference output, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

Repeated screenshot failure is not completion evidence unless an explicit operator-approved blocker/fallback records helper diagnostics. See [`dev-bridge.md#smoke-evidence-contract`](dev-bridge.md#smoke-evidence-contract).

## Release-note decision

Before close read [Close-time checklist](release-notes.md#close-time-checklist-for-agents) + [fragment format](../release-notes/README.md). Add a task-prefixed `release-notes/unreleased/T0123-short-slug.md` for operator/user/repo-operation/install/build/workflow/public-docs/diagnostic impact, or record `Release notes: not required — <reason>`.

Routine release-only bookkeeping is excluded; genuine tooling/packaging/policy changes are not. Version/sign/package/publish work additionally reads the complete [release runbook](release-notes.md#releaseversion-cut-runbook), including post-cut removal of the generated release-ticket bullet.

```bash
python3 scripts/collect_release_note_fragments.py --check
```

## PR and close readiness

Follow [single-publish ordering](#single-publish-pr-handoff), including `git fetch origin main && git merge origin/main --no-edit` before final validation. From the harness checkout use the explicit source worktree and a body file in task scratch:

```bash
pivan-harness task-pr --repo "$PIVAN_SOURCE_WORKTREE" --task "$PIVAN_TASK_PATH" --title "T0123 — Short task title" --body-file "$PIVAN_TASK_SCRATCH/pr-body.md"
```

The PR body should include:

- Pivan task backlink section;
- changed-file summary and intent;
- validation commands/results;
- smoke evidence with inspected local records and explicit temporary/not-remotely-viewable explanation, or justified not-applicable rationale;
- release-note fragment or not-required rationale;
- CI/check state and unresolved gates.

Do not bypass protected branch rules, failed checks/guardrails, deployment/release gates, conflict resolution, or ambiguous scope decisions without operator approval. For eligible tasks that already have canonical `kanban.json`, PR handoff/finalization must register task-linked feature/base remote-CI requests by passing `--task` or by including the canonical PR backlink body. Registered pending remote CI remains asynchronous after sufficient local validation/smoke independent of hosted results; local validation/build is the default LLM gate unless structured task/epic policy explicitly opts into hosted-CI gating or the justified validation plan relies on hosted coverage for required behavior. Pending or unavailable hosted checks alone are app/runner-owned async hygiene only when sufficient local coverage does not rely on them, rather than a Pi/operator wait gate. Failed required checks before merge, explicit hosted/replacement-coverage failures, independent guardrails, selected HITL gates, review/conflict/protection refusals that are not merely pending required checks, unregistered pending/failed evidence, and all other gates remain blocking. Registered hosted failures/history after an ordinary checked merge are asynchronous obligations when independent local evidence suffices: preserve red facts and enrollment; attributed completion preserves actual scheduler failures and independent monitoring history without synthesizing success. Before claiming close readiness, task state must include branch/base/worktree, commit SHA(s), PR URL/number, validation, smoke evidence, release-note decision, CI/check state, merge state, registered remote hygiene state when applicable, and cleanup status.

For proven cancellation-only replacement, [the monitoring contract](monitoring-workflows.md#proven-pending-replacement-t1164)
keeps the registered replacement pending and preserves raw cancellation history.
Only provider-verified newer coverage can prevent the stale cancellation gate;
registration, an expected rerun or a pending badge alone is insufficient. This
never waives local validation, explicit hosted-CI/HITL gates or Stop/Pause. The
registered async-failure contract in the monitoring guide preserves observations
through attributed completion; no notification grants retrospective repair, reopen
or session-resume authority.

### Foreground merge with primary reconciliation

After sufficient local validation/current smoke and the applicable checked-merge
policy, a compatible harness can package the foreground merge and immediate safe
primary sync:

```bash
pivan-harness task-pr-merge --repo "$PIVAN_SOURCE_WORKTREE" --pr <number> \
  --head <validated-pr-head-sha> --base main --squash
# Add --skip-main-sync only when intentionally leaving the primary unchanged.
```

See [arguments, independent outcomes and recovery](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync).
Record remote merge and local sync separately; a confirmed merge plus refused sync
is partial success, not a failed/rolled-back remote merge. Do not retry an uncertain
merge blindly. A confirmed already-merged target can reconcile sync without another
remote mutation. Dirty/ahead/diverged/off-base primaries remain untouched for
explicit repair. For a pending-required-check-only refusal, the current live delivery session may
explicitly hand off the exact delayed merge through [task-merge handoff](monitoring-workflows.md#exact-revocable-unattended-merge-t1230),
without another operator approval. Acknowledgment transfers ownership, not success;
old installed participants can refuse, leaving delivery unfinished. The foreground
command itself does not create that handoff,
register CI, close tasks, synchronize the workspace or dispose worktrees. Existing
monitoring and independent lifecycle/resource controls still apply. Until a
compatible installation exists, use the existing repo-qualified checked merge and
verified clean-primary fetch/fast-forward sequence; source delivery is not adoption.

## Optional chains and session starts

An already-started worker executes under its current run contract; do not invoke `task-ready` or default creator `task-start` as self-reauthorization. Default `task-ready` is a legacy guided-creator launch handoff, while explicit `--verify-only WORKSPACE` inspects a target read-only and may reject locks; neither certifies worker authority. A missing creator-origin refusal affects that operation, not by itself the existing session's authority. Preserve it and reconcile the exact session/current controls; never fabricate channel records, clear claims, relaunch or bypass real Stop/Pause, target/write/worker exclusions or human gates.

Declare one workspace-relative `successor` per task in canonical Kanban metadata. Manual Start approves the displayed chain once or starts only the initial task; opted-in planner `task-start` approves its declared snapshot automatically. Coding sessions may use `task-start <target> --operator-message latest` only when explicit operator chat authorizes that target. The model interprets natural language; native code binds the request to its session/message and preserves all execution gates. Changed running links require renewed approval; revocation remains available. Completion registration is automatic behind the successful canonical finalizer plus native settlement—do not add manual registration items. See [task chains and shared starts](task-successors.md) for exact APIs, compatibility and recovery. Never infer permission from blockers, copy channel records or restart a completed predecessor.

## Cleanup pointers

Automatic task-worktree disposal belongs exclusively to Pivan's scheduler, not model task-close execution. Do not invoke worktree removal, retention apply/sweep or broad filesystem deletion to clean task worktrees, including after Done. Report resource/source/CI facts and independent process keep/stop decisions; preserve recorded source worktrees/aliases while validation/delivery remains. See [automatic resource expiry](task-scratch.md#automatic-terminal-task-retention) for six-hour latest-terminal worktree eligibility and seven-day latest-actual-closure canonical scratch expiry. Both scheduled paths ignore activity; scratch can delete tracked/dirty/nested-repository contents and aliases beneath live sessions, open files/cwd, shared leases, locks or unresolved CI. Reopen before deletion to protect it; reclosure restarts its seven-day clock. Missing actual scratch closure evidence is diagnostic, never first-observed grace. Manual/legacy protections and fresh canonical target/ownership boundaries remain independent. Scheduled physical cleanup is activity-independent and may delete overdue closed-task worktrees beneath live processes; reopen before disposal to protect them. The separate confirmed operator manual-removal UI remains independent. The same scheduler independently considers canonical Done/Cancelled task origin feature refs after seven full days of current tip committer age, only with fresh exclusive ownership, GitHub protection/open-PR/delivery and local-work proofs plus exact-SHA conditional deletion. Worktree disposal itself still preserves refs; branch removal never deletes local heads/tracking refs or rewrites task/CI history. Unknown effects are reconciled before retry. Model sessions do not invoke this policy against live resources; implementation smoke uses disposable origins.

For independently authorized owned dev-process work and read-only leftover inventory, use the repo helpers instead of broad process/file deletion:

```bash
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM only

# Canonical + residual-legacy audit:
pivan-harness worktree-audit
pivan-harness worktree-audit --commands

# Read-only migration plan for a residual legacy root:
pivan-harness worktree-audit --migration-plan

# Repo-local direct-child leftovers remain explicit:
"${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan/scripts/task_worktree.sh" --list-leftovers
```

Cleanup preserves registered git worktrees and any child containing `.git`.
