# Pivan — Repository Task Runbook

Use the sections selected by [`pivan-overview.md`](pivan-overview.md#required-delivery-sections) when a task changes Pivan source, docs, scripts, workflow config, or release artifacts. This repository owns worktree → validation → smoke → PR commands and shipped product contracts, not workspace-specific development permissions. It is not an unconditional whole-file preread. CI infrastructure internals are conditional; validation completion and failure gates are not.

## Policy ownership

- **Shared process:** the selected workspace's `AGENTS.md`, baseline skills and active run contract own generic task state, topology and lifecycle authority. This runbook's safety reminders do not replace them.
- **Epic development policy:** enter through the selected workspace's `epics/<epic>/epic.md` and follow its maintained policy reference. For E0005, that entry owns safe-auto-merge conditions, the approved task-owned conflict exception, routine-release authorization and maintained-workspace scope. Do not infer those permissions from a command here or apply them to other workspaces.
- **Repository mechanics and product contracts:** this guide and its linked source guides own commands, validation/recovery interfaces, smoke tooling, publication mechanics and shipped harness behavior. They remain versioned with their implementation.

Standalone contributors start with [GUI contributor setup](../SETUP.md#gui-contributor-setup), then use the technical sections here under their applicable task/repository authority. No particular workspace checkout or network lookup of epic policy is required to use these commands. Workspace agents must still read their selected epic policy; missing authority is not permission to proceed. Existing explicit task-packet reads and the stable headings below remain supported.

## Routine release exception

This compatibility heading routes authorized version/notes-only releases to the complete [four-step release runbook](release-notes.md#releaseversion-cut-runbook), including its asynchronous-CI/lifecycle and signing contracts. The selected epic's [development policy](#policy-ownership) owns permission to use the exception, not this pointer. Implementation changes cannot use it.

The release runbook retains exact-main provenance, ordinary checked PR, production build, pinned **Codexa Pivan** app signing, **unsigned, non-notarized PKG** and artifact-only verification. No app launch/quit/restart/install or installer opening is authorized. Worktree/PR/protection/publication, known-failure and explicit human gates remain; task close never means closing the app.

## Mandatory task path

1. **Create the task source alias with installed Pivan tooling** and record the printed facts before edits:
   ```bash
   pivan-harness task-source-setup /path/to/pivan-workspace/epics/E0007-task/T0123-task-slug
   git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
   ```
   Use `--repo <name>` for an ambiguous catalog. Use `--repo-path <absolute-primary-checkout>` for an explicit non-catalog primary checkout such as workspace-repository work; pair it with `--repo <name>` when the path basename is not the intended `task-evidence --repository <name>` identifier, and add `--allow-dirty-primary` only after classifying primary dirt as explained and unrelated.
   The helper creates or reuses the canonical app-owned worktree through `task-worktree`, updates task/Kanban source metadata, and creates root task-scratch aliases. Later Pi RPC Bash calls receive `PIVAN_SOURCE_WORKTREE` for one-repo tasks; multi-repo tasks receive indexed `PIVAN_SOURCE_REPO_<N>_WORKTREE` variables and no ambiguous default.
2. **Confirm CI scope** from [`.github/workflows/ci.yaml`](../.github/workflows/ci.yaml). Mirror relevant jobs locally where practical; do not claim full CI parity unless you ran equivalent checks.
3. **Implement only reviewed repo deliverables** on the task branch. During focused iteration, rehearse relevant smoke in a disposable fixture to expose source or smoke-driver repairs before the expensive final pass; never use the live operator workspace. Follow [smoke tooling](#dev-app-and-smoke-evidence) or the [nonvisual evidence route](#non-visual-or-docs-only-changes). Diagnose early failures under existing recovery rules, then stabilize source and smoke drivers. Rehearsal is diagnostic, not final evidence. Keep the primary checkout under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan` on `main`.
4. **Validate for the changed files after syncing with current `origin/main`**, including `git diff --check`, the synchronized route from the validation matrix below (targeted local plus task-linked hosted CI when eligible, otherwise the final change-aware local-full profile), and release-note fragment validation when fragments change. Do not spend final local validation before synchronization unless branch content must intentionally change again afterward.
5. **Run final smoke evidence before the first planned branch publication.** Visual changes need a targeted screenshot path and pre-PR asset promotion when applicable; docs-only/non-visual changes need `Screenshot: not applicable — <reason>` plus alternate evidence.
6. **Commit, push once on the normal successful path, and open/update the PR** with the task backlink, summary, validation, smoke evidence, release-note decision, CI/check state, and remaining gates.

## Scaffold-owned workspace files

The repository owns `src-tauri/workspace-scaffold/**`, the embedded manifest and startup/About drift implementation. The selected epic's [development policy](#policy-ownership) owns which workspace is maintained and the source-first/workspace-second approval sequence; this runbook does not authorize multi-workspace synchronization.

From the GUI task worktree, audit before edits and rerun after authorized source/workspace alignment:

```bash
python3 scripts/check_workspace_scaffold_drift.py --workspace-root "$PIVAN_WORKSPACE_ROOT" --scaffold-root src-tauri/workspace-scaffold
```

Record required drift as zero or explicitly classified; workspace-only extras and seeded fixture variance remain informational. Fix and review the source baseline before workspace alignment, never the reverse. If alignment is needed, use a separate workspace worktree/branch/commit/PR linked to the source PR with its alignment rationale.

For delivery, installer-managed runtime/scripts, launcher/packaged behavior or embedded scaffold changes need a released installer/reinstall for normal operators. Local source verification uses `install-prod.sh`/`launch-prod.sh` only with explicit install/restart authority. Docs-only or workspace-only policy changes require no install action; these commands grant no lifecycle authority.

## Worktree guardrails

The [mandatory setup](#mandatory-task-path) resolves catalog/`--repo` source, delegates worktrees, upserts `kanban.json.repositories[]`, appends trace and prints the next command. Aliases are `tmp/<epic-id>/<task-id>/source-worktree` (first/one repo) and `source-worktrees/<repo>` (explicit selection). Pass `--repo <name>` for ambiguous catalogs. Use quoted `$PIVAN_SOURCE_WORKTREE` when set; otherwise select and name a concrete indexed `PIVAN_SOURCE_REPO_<N>_NAME`/`_WORKTREE`, never guess an unset default.

`task-worktree` creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, creates `.metadata_never_index` at root/repo parent before content, supports `PIVAN_WORKTREE_ROOT`/`--root`, and prints branch/base/path. `scripts/task_worktree.sh` is the GUI compatibility wrapper. Legacy-root scans are bounded migration/cleanup only.

Git worktree lifecycle belongs exclusively to Pivan's generic helper. The repository-owned `scripts/prepare_dev_checkout.sh` performs a separate Pivan development-preparation step: it installs checkout-local ignored dependencies when needed, checks Node/npm/Rust and smoke helpers, and prints isolated dev-smoke commands; `--check` is a non-mutating preflight. For new absent Rust targets only, explicit `--rust-seed-cache /absolute/private/cache` can clone a compatible debug-dependency seed without sharing writable files or changing debug/incremental settings. Seed production is a separate explicit command; ordinary preparation remains unchanged. See [Rust worktree seeds](rust-worktree-cache.md) for capability, compatibility, bounded lifecycle, cold fallback and measured storage evidence.

Preparation, dev launch, bridge JSON, capture and smoke Python calls share one explicit interpreter selector. Pivan sessions default only `python3` to managed Python; normal project activation/absolute interpreters remain available, but owned helpers ignore project PATH precedence. Missing or unusable managed Python fails with installer repair guidance, never ambient fallback; non-Python Continue anyway remains available. See [session Python defaults](pivan-harness-cli.md#session-python-defaults-and-project-overrides) for precedence and upgrade delivery.

Preparation honors `PIVAN_HARNESS_PYTHON` as an exact absolute executable path to managed Python 3.12.x, including paths with spaces; invalid selections fail without ambient fallback. Without that variable, contributors need a working `python3` in PATH at the source CLI minimum, Python 3.9 or newer. No Python installation is performed. If supplied, `PIVAN_PRIMARY_REPO_PATH` must be an absolute existing Git repository root, not the repository name (for example, `PIVAN_SOURCE_REPO` is a name, not a path). Roots and aliases are canonicalized before comparison; a valid primary checkout still produces a warning, not a ban. Interpreter and explicit-root errors stop before npm/Rust dependency actions.

Commit only source/docs/script deliverables from the task branch. Do not manually commit Pivan task-state files from the harness repo into a feature PR.

## Validation

CI is the source of truth for routine remote guardrails. It classifies changed paths, keeps docs/release-note-only pushes lightweight, and runs source-impacting push checks on Linux only: Node format/lint/TypeScript/Vite build, uninstrumented Vitest split into `1/2` and `2/2` shards, knip, portable harness tooling checks, and split Rust format/backend guardrails, clippy, build, and test jobs. Routine push CI intentionally omits coverage and macOS runners.

Caches: `actions/setup-node` npm cache keys on `package-lock.json`; never cache `node_modules`. The adopted Rust setup action caches `src-tauri` including target artifacts, with routine matrix-specific and separate nightly macOS keys—no cross-OS/matrix reuse.

Local validation has two change-aware tiers plus a routing helper. From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # final affected-domain/full profile when the matrix requires it
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers classify committed branch changes plus staged, unstaged, and untracked files against `origin/main`. Docs, release-note fragments, and committed PR smoke assets are exempt/neutral. Frontend-only, Rust-only, and portable-harness-only changes run only the relevant domain profile; docs plus one heavyweight domain stays narrow. Mixed heavyweight domains and dependency/workflow/build/config/unowned-script/asset/unknown changes fail closed to the complete non-coverage profile. Normal local tiers do not run frontend or Rust coverage; nightly macOS validation owns both coverage suites.

### Synchronized validation routing matrix

For the supported executable targeted-final selector, saved pre-sync impact basis,
reviewed source/test/adjacent owners and exact public evidence argv, follow
[Reviewed targeted local final CI](targeted-local-ci.md). Unsupported ownership
refuses with stronger-profile guidance; arbitrary focused commands remain diagnostic.

After syncing with `origin/main`, choose one route and record the decision, command evidence, changed-file basis and PR/hosted-CI state in task state and the PR body:

- **Targeted local + task-linked hosted CI eligible:** ordinary narrow frontend, Rust or portable-harness source/docs changes where changed files are clear; targeted local commands exercise the touched behavior and cheap local-only checks; a task-linked PR will run the matching hosted Linux jobs; smoke and release-note obligations are handled separately; and no explicit task/epic/run-contract gate requires stronger local evidence. Record hosted CI as pending/available/failed truthfully; pending/unavailable is never green.
- **Local full still mandatory:** workflow, dependency, package, build, release/signing, app packaging/artifact-smoke, local CI runner/classifier/toolchain, mixed heavyweight-domain, unknown/ambiguous, macOS-only, missing hosted-CI registration, missing credentials/network, failed/interrupted targeted local checks, known failed hosted checks, selected HITL gates or any explicit task/epic/run-contract exclusion. Use `npm run ci:local-full` on the synchronized head with an appropriate outer deadline.
- **Pending hosted CI handling:** after local evidence and smoke, register/open/update the PR and capture bounded one-shot PR/check metadata. Do not wait, sleep, watch or poll solely for hosted checks. If an ordinary checked merge is refused solely because required hosted checks are pending, route to runner-owned merge pending with concrete protection evidence. Known failures, review/conflict/protection refusals other than pending-only, absent task-linked coverage and selected human gates remain blockers.
- **Final evidence:** targeted local success does not waive local-full-required exclusions, smoke, release-note decisions, task-linked PR provenance, known hosted failures, terminal verifier/finalizer truth, or branch protection. Record skipped source, local-full-profile, hosted jobs or nightly-only jobs as not applicable, not passed.

The final frontend profile runs cacheless formatting, lint, build, uninstrumented Vitest, knip and release-note validation. Rust runs format/backend guardrails, clippy, build, serial tests, udeps and fragment validation; harness runs portable pytest, Bash syntax, CLI diagnostics and fragments. Mixed/unknown changes run the complete non-coverage profile plus the production app build. Missing prerequisites or failed stages block: partial/focused evidence is not a final pass.

Supported task-scoped final runs can reuse input-equivalent ESLint, TypeScript/Vite build and knip successes; every test suite still executes. Use `npm run ci:local-full -- --force-fresh` for a fresh control. See [Local CI stage evidence](local-ci-stage-evidence.md) for input boundaries, current-run reporting, storage and failure behavior. These stage records do not replace task evidence. Historical journal1 is read-only,
not native check/recovery authority. Fresh schema3/journal2 uses the
[script-owned evidence contract](task-recovery.md#durable-script-owned-evidence--explicit-schema-v3-journal2)
with distinct report/helper provenance, required final/smoke purposes and independent
source/delivery gates. Source support does not migrate this task or upgrade its
installed profile.

Docs-only changes use targeted formatting, `git diff --check`, link/anchor/source checks and fragment validation. Record exempt jobs as not applicable, not passed. Before failure/interruption recovery read [Isolated focused checks and failure recovery](#isolated-focused-checks-and-failure-recovery); before CI implementation/toolchain/isolation changes read the next section plus diagnostics and current source/tests.

### CI infrastructure reference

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

Portable CI uses Python 3.12 and `scripts/pivan-python-requirements.txt`, matching managed local pins. Linux push and macOS nightly both run complete portable pytest with two pinned pytest-xdist workers (`-n 2 --dist=load --max-worker-restart=0 --durations=30`); finalizer tests cover direct/source-owned Git adapters, not old installed wrappers. Source-helper version probes use isolated Python (no caller `PYTHONPATH`/startup hooks); actual children retain requested environments. Ordinary contributors remain supported; reproduce with matching minor/pins. Ubuntu versus macOS differences are intentional. Inspect job result/SHA: aggregate green with skipped harness is not Python-pass evidence.

Harness/full **final** profiles check usable `python3 -m pytest --version` before npm installation, project checks or nightly probes, using the same selected Python as the suite. Pivan invocations use the captured installer-managed interpreter; a missing/broken selected path never silently falls back to ambient Python. Missing or broken pytest fails with interpreter context and installer-repair guidance for managed invocations, or checkout-local setup guidance for ordinary contributors; the runner never installs Python modules. Profiles that do not select pytest do not acquire this prerequisite.

Runner/standalone applicability suppress Python bytecode. Existing untracked `*.pyc`/`*.pyo` are ignored, not deleted; tracked bytecode and non-bytecode `__pycache__` files stay visible. Explicit paths retain fail-closed classification.

The final frontend profile runs cacheless JS/TS/CSS/MD formatting (`format:js`), ESLint, TypeScript/Vite build, uninstrumented Vitest, dead-code detection (`knip --production`), and release-note validation. The final Rust profile runs rustfmt, backend guardrails, clippy, build, serial tests, `cargo-udeps`, and release-note validation. The final harness profile runs portable harness pytest, Bash syntax, source CLI diagnostics, and release-note validation. The complete fail-closed profile runs all non-coverage domain stages plus the non-interactive Tauri release app build through `./build-prod.sh --bundles app`, proving the release binary and macOS `.app` bundle without generating the raw Tauri DMG or invoking DMG Finder/AppleScript helpers. If local prerequisites such as `pytest`, the udeps toolchain, or `cargo-udeps` are missing, install them and rerun; do not claim the profile passed from partial evidence.

The full final profile runs Rust format and both backend guardrail commands (script and unittest suite) after prerequisites/npm dependencies, before frontend checks and portable tests. A failure stops downstream suites and native builds; successful runs retain every check exactly once. This changes first-failure precedence, not green-run coverage or narrow/fast/focused profile selection.

Rust/full **final** profiles preflight the selected nightly before npm installation or project builds/tests. Local CI resolves Cargo, rustc, and rustdoc with `rustup which --toolchain` rather than ambient `cargo +toolchain`, so Homebrew-first PATH and missing Cargo proxy symlinks are supported. `UDEPS_TOOLCHAIN` retains its `nightly-2026-06-06` default and installed-toolchain override. Only nightly children receive the selected `RUSTUP_TOOLCHAIN`, `RUSTC`, and `RUSTDOC`; conflicting inherited compiler overrides produce a notice and remain untouched for stable stages. Cargo's compiler-cache wrappers/configuration are preserved and tested with a tiny dependency-free offline compile using the nightly flag required by udeps. Incompatible wrappers fail early with their diagnostic; correct their forwarding/configuration rather than bypassing checks.

The preflight never installs tools or rewrites host configuration. An unavailable selected component, broken invocation, non-nightly compiler, missing udeps, or incompatible wrapper gets a distinct diagnostic. Suggested setup (when authorized) does not require Cargo proxy symlinks:

```bash
rustup toolchain install nightly-2026-06-06 -c rust-src
rustup run nightly-2026-06-06 cargo install cargo-udeps --locked --version 0.1.61
```

Use the chosen `UDEPS_TOOLCHAIN` instead of the default in those commands when overriding it. Fast and non-Rust profiles do not probe nightly/udeps. The actual dependency analysis still runs once in its normal final-stage position and any analysis failure remains fatal.

Nightly macOS validation is separate from push CI. The scheduled workflow runs at 02:00 UTC with a Linux change-gate job that skips macOS allocation when `main` already matches the latest successful scheduled validation, retries commits until a scheduled run succeeds, and manual dispatch always runs. The conditional macOS job performs full unsigned Tauri build plus frontend and Rust coverage without uploading app/DMG artifacts.

### Local runtime diagnostics

Fast/final/focused runs emit additive stderr lines such as `Local CI timing: stage=Portable harness tests elapsed=212s outcome=passed status=0` and a `total elapsed=...` line. Existing stdout, headings and success semantics remain; redirect `2>&1` to retain timings with command logs. A failed preflight/stage reports its original status; caught HUP/INT/TERM reports `interrupted`, never a pass. Timings use shell-native integer wall-clock seconds (coarse resolution, susceptible to clock adjustments), without starting another interpreter per stage. Initialization and cleanup are included; argument-usage exits before setup are not profiled.

Complete portable final checks default to **two** workers. `PIVAN_HARNESS_WORKERS=1 npm run ci:local-full` is the explicit serial control; the supported local bound is integers1–4, never `auto`. Invalid settings and unavailable pytest-xdist/execnet fail in portable preflight before npm/builds; validation never installs packages. Source contributors provision the complete pins from `scripts/pivan-python-requirements.txt` in a checkout-local venv. A source PR does not upgrade the installed managed runtime: installer adoption is separate; until then explicitly use serial or an authorized disposable pinned interpreter. Do not add independent worker flags through pytest configuration/PYTEST_ADDOPTS; the runner owns scheduling.

The existing15 script regression modules run as independently scheduled isolated subprocesses, not a duplicated direct suite. Session Git selection is per worker; mutable repos/homes/targets/logs stay fixture-owned. No unsafe serial-only test group is currently identified. Do not run installs/builds concurrently in one checkout; separate task checkouts still compete for host resources. Qualify two workers first; four needs measured headroom, not a universal recommendation. Worker crashes are failures without replacement/retry. First-failure parallel runs may finish already-running items and pytest-xdist may return exit2; retain that original failed status, never normalize it to success. Cancellation must target only the owned invocation group (the task-evidence helper owns this for recorded checks).

Final portable logs include effective scheduling and the slowest30 setup/call/teardown entries, including individual nested modules. Those durations are worker time, not summed wall-clock savings. Use the serial control and same-source two-worker measurements under comparable load/cache conditions; no flaky timing threshold or test-result cache is introduced. Coverage statistics remain nightly-only.

For attribution, use the isolated focused runner below with `python3 -m pytest tools/pivan-harness/tests -q --durations=30`. Compare the same revision/profile, toolchain, host load and cache warmth, and retain an independent whole-run measurement such as `/usr/bin/time -p npm run ci:local-full`. Pytest durations expose setup/call/teardown cost; a nested suite appears as one call, so profile its explicit child test modules when needed. A faster focused suite does not replace the complete synchronized final profile or establish the whole-run gain by itself.

### Isolated focused checks and failure recovery

Use the canonical runner's focused mode for Vitest/pytest diagnosis, with an explicit argv delimiter:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- npx vitest run src/__tests__/validationCommandDocs.test.ts
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests/ci/test_harness_workflow.py -q
```

This reuses the routing scrub, managed Python adapter and invocation cleanup above, runs from the source checkout, preserves argument boundaries and child status, and performs no classification, dependency installation or builds. Do not copy unset lists or parse shell functions. Focused success is not final-profile evidence. An already-executed Bash startup hook cannot be undone; onward nested-shell reinjection is removed.

Portable final pytest stops at the first failure with `--maxfail=1`; successful
profiles still run the complete suite. `npm run ci:local-full -- --diagnostic-all`
collects all failures with `--maxfail=0`, retaining the same assertions/profile and
exit semantics. Hosted complete suite enrollment is unchanged.

Portable final pytest uses child-only `-o faulthandler_timeout=120`. Set `PIVAN_LOCAL_CI_STACK_SECONDS` to a finite positive number for shorter diagnostic experiments; this explicit CLI option wins over pytest configuration and `PYTEST_ADDOPTS` diagnostic settings without modifying or evaluating caller options. A stack dump reports a slow test, not failure, cancellation or retry permission. It does not extend assertion timeouts or change pytest's exit status. Full stack logs belong in task scratch, not unbounded chat output.

After failed/interrupted validation, retain the original command (argv), repo/head/profile and log. Diagnose with the isolated focused path before proposing another attempt. **Local failure blocks delivery, not authorized bounded diagnosis/repair.** Prior failure count alone does not prohibit a distinct diagnosed safe correction. Explicit narrower task restrictions and human/safety gates still win; this prospective guidance does not retroactively grant repair authority to restricted tickets.

A recovery episode starts at the original failure. **3 corrective attempts or 3600 seconds are advisory reassessment checkpoints**, not automatic stops for new progress-aware episodes. Count each corrective rerun (including failed/incomplete final runs) and retain all history. At either checkpoint and before every subsequent continuation, reassess retained original/current evidence, observable progress, necessity/bounded impact and the finite next command. A fourth distinct necessary repair or an older progressing episode may continue under existing task authority without another HITL turn. Explicit hard limits and legacy saved budgets remain binding; never silently relabel them as advisory. A new failure, changed head, renamed diagnosis or resumed session does not reset the episode. Before every attempt record diagnosis/failure fingerprint, changed condition or necessary repair, attempt/checkpoint/explicit-limit status, command/head/profile/log and outcome afterward. Repeating a fingerprint with the same condition is **no progress** and stops; renaming text or adding unrelated failures is not progress. Evidence-backed deadline/resource adjustments may use unchanged source, but there is no automatic rerun-until-green loop. Stop for exhausted explicit hard limits, no progress, no credible bounded next action, genuinely stuck work, ambiguous cause, unsafe/out-of-scope action or an explicit gate, with the exact next action.

For progressing final profiles use an outer Bash tool deadline of **3600 seconds**, or a supported observable long-running invocation, not the observed undersized 120-second caller limit. A documented portable stage alone took 212 seconds. This is an invocation allowance, not a test/assertion timeout change or guaranteed completion duration. A killed command is incomplete. Keep a finite appropriate per-command deadline and owned-process cleanup; do not shrink a progressing command to the advisory episode checkpoint's remaining time. An advisory checkpoint never kills a progressing final profile. If an explicit hard time limit applies, the command must still fit within that remaining limit; escalate rather than extend it. When diagnostics establish contention, the locked Vitest 4.1.x supports `VITEST_MAX_WORKERS=2 npm run ci:local-full`; use a positive integer and retain the same selected tests/assertions. This environment control passes through the isolated runner and changes concurrency only; do not change global defaults or pad test timeouts.

Repair deterministic assertion/build/config failures instead of retrying them unchanged. Within task authority, small necessary localized source/test/fixture corrections directly required for validation need no additional permission solely because unplanned, including a pre-existing bug with clear intended behavior. Record diagnosis, necessity, bounded impact, failing regression/control and complete revalidation. Never skip/quarantine tests, weaken assertions, change expected output merely to pass, perform unrelated cleanup or modify another member's work. Ambiguous expectations, public/API redesign, material scope growth, destructive resource cleanup, credentials/security/production decisions and selected human gates require escalation.

Use `python3 scripts/local_validation_recovery.py <task-scratch>/recovery.json` to check the evidence ledger before an attempt. It is a **read-only record checker**, not an execution wrapper, native consent source, automated retry engine or validation pass. Exit 0 means the supplied record supports continued diagnosis only; 1 is a policy stop; 2 is invalid evidence. The agent must verify the recorded facts/authority, append attempts honestly and preserve the ledger/logs. No arbitrary Kanban keys or scheduler-running writes are involved. JSON schema v2 (new episodes only):

- `schemaVersion: 2`, `startedAt`: original failure's Unix timestamp, `gates`: array of actual blocking reasons (empty only if none), `repairAuthorized`: boolean reflecting the task contract. Unknown top-level fields are invalid, not silently ignored limits.
- Optional `maxAttempts` (integer 1–3) and `maxSeconds` (integer 1–3600) are **explicit hard limits**, never advisory. Omission in v2 means no cumulative hard default. Legacy `schemaVersion: 1` retains its implicit 3/3600 hard limits and existing evidence shape; do not migrate a saved episode by changing its version, deleting limits/history or resetting its start. Existing task/operator restrictions must be preserved or explicitly resolved with their owner, not overridden by this checker.
- `original`: `repo`, `head`, `profile`, `log` (nonempty strings), `command` (argv array), `outcome` (`failed` or `incomplete`), `failures` (unique stable check/failure identities observed in that log). Logs stay in task scratch; avoid secrets. Identities refer to actual failing checks/conditions, not a new arbitrary name per run.
- `next`: `fingerprint`, `diagnosis`, `changedCondition` (nonempty strings), `classification` (`transient`, `deterministic`, `ambiguous`, `unsafe`), `action` (`supported-adjustment`, `localized-repair`, `escalate`), `command` (argv), `timeoutSeconds` (positive finite integer per-command deadline). Repairs also require `necessity`, `impact`, `regression` strings. Put actual prohibitions in `gates`; text cannot grant permission.
- `attempts`: complete chronological array, initially empty; each completed attempt combines those proposal fields with command/repo/head/profile/log, actual `outcome` (`passed`, `failed`, `incomplete`) and observed `failures` (empty only for passed). From a failing observation, the next result must eliminate at least one observed failure; adding unrelated failures alone is not progress. Eliminated identities remain in retained history: any returning identity stops, including a subset mixed with new failures. After verified repair success, a different validation command may expose new final-profile or smoke failures without falsely comparing an empty set for elimination. Repeated empty success sets are not recurring failures. Repeating a command already passed since the latest failure stops, even across intervening passes or with renamed profiles/HEADs, unless read-only Git verification proves a distinct committed source tree in the same explicitly selected repository (see below). Empty commits, symbolic/unresolvable heads and returning to a previously validated tree still stop; unchanged fingerprint/condition pairs still stop independently. All observations count toward limits/checkpoints; no stage transition resets history.
- **Coverage verification:** a supplied pass must actually exercise the preceding failed checks before claiming them repaired. An unrelated narrower pass cannot establish that; retain unresolved failures and diagnose rather than inventing a passed corrective outcome. The checker rejects returning identities but cannot authenticate logs, infer coverage from argv/profile names, detect arbitrarily renamed failure identities or verify repair authority. Different commands alone are not proof of repair or permission. The agent must verify the supplied identities, coverage, necessity and task authority. A focused pass remains diagnostic, never final validation.
- `reassessment`: required at three completed attempts or 3600 elapsed seconds and for every continuation thereafter. Exact fields: `afterAttempt` (completed count), `originalLog`, `latestLog`, `nextCommand` (exact proposed argv), plus nonempty `progress`, `necessity`, `boundedImpact` explanations. Missing/stale receipt stops; malformed receipt is invalid. An aged episode without an observed corrective outcome cannot assert progress. Rebind/review after each attempt; never renew counters. The receipt does not waive no-progress, explicit limits, authority or safety gates.

Output retains `decision`, `reason`, `attempt`, `remainingAttempts`, `remainingSeconds`, `finalValidation` and adds `checkpoint` (`not-due`, `required`, `reviewed`, or `legacy-hard-limits`). Remaining capacity is `null` without that explicit v2 hard limit; it is not a command deadline. Exit 0 still means continued diagnosis only, never a pass, native permission or delivery authorization. Older installed checkers reject v2: use the verified compatible source checker for authorized source work or await normal installer adoption, never patch installed runtime or infer consent.

#### Required revalidation after source integration

Identical validation argv can be necessary after actual source changes. Opt in with `--repository 'pivan=/absolute/source/worktree'` (repeatable for uniquely named repositories matching evidence `repo`). The checker reads only full commit IDs from those explicit roots; it never selects a path or executes a command from ledger text. Both recorded commits must resolve locally to different Git tree objects. Verification has finite deadlines, ignores ambient Git routing/replacement variables and fails closed when proof is unavailable. This works with retained v2 history without migration, omitted attempts or reset counters; legacy v1 hard limits are unchanged.

Different trees establish different validation inputs, not necessity, coverage, execution truth or authority. Verify that the retained logs really ran on those clean source revisions, that revalidation is required, and that the proposed next action remains bounded. Arbitrary changed files/labels cannot waive an actual failure or grant permission to repeat actions. Existing failure-recurrence, fingerprint, receipt, budget, Stop/Pause, HITL and delivery gates all still apply. The default without explicit repository bindings remains conservative.

Use the same fail-closed control flow when supplying a repository binding, for example from the selected source worktree:

```bash
if python3 scripts/local_validation_recovery.py "$PIVAN_TASK_SCRATCH/recovery.json" \
  --repository "pivan=$PIVAN_SOURCE_WORKTREE"; then
  /bin/bash scripts/local-full-ci.sh --focused -- python3 -m unittest scripts.tests.test_local_validation_recovery_sources
else
  exit "$?"
fi
```

#### Fail-closed checker invocation

Independently verify the ledger, log coverage, proposed argv, finite command deadline and task authority first. The checker is not consent. Save this explicit Bash-3.2-compatible guard as a task-scratch script (for example `recovery-guard.sh`). Run only the exact independently reviewed proposed command; do not execute ledger text with `eval`. Exit 1 (stop) or 2 (invalid) prevents the child from running; an allowed child's nonzero status stays nonzero. This control flow works with or without `set -e`; a newline/semicolon after an unguarded checker is **not** a gate.

<!-- recovery-guard:start -->

```bash
#!/bin/bash
checker=$1
ledger=$2
shift 2
if python3 "$checker" "$ledger"; then
  if "$@"; then
    exit 0
  else
    exit "$?"
  fi
else
  exit "$?"
fi
```

<!-- recovery-guard:end -->

For example, from the source worktree, with an appropriate finite outer tool deadline and the exact command recorded in `next.command`:

```bash
/bin/bash "$PIVAN_TASK_SCRATCH/recovery-guard.sh" \
  "$PIVAN_SOURCE_WORKTREE/scripts/local_validation_recovery.py" \
  "$PIVAN_TASK_SCRATCH/recovery.json" \
  /bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest scripts/tests/test_local_validation_recovery.py -q
```

This is documented caller control flow, not an executing checker API or an automatic retry service. Record the child's actual result and preserve evidence before proposing another action. A successful checker exit is never a child/final-profile pass, native recovery receipt or resolution of an explicit operator gate.

Failure/interruption stays failed/incomplete until the required synchronized validation route passes on the final synchronized head; local-full-required cases still require the complete affected-domain/full profile, unless a supported [operator override record](operator-overrides.md) accepts the exact Pivan-owned local-validation environment exception. Content changes require fresh final evidence; focused success, lower coverage, stale passes, retry exhaustion and modified expectations are never substitutes. A stack dump alone never classifies the failure. Known failed hosted checks/guardrails still block merge/close; local recovery adds no hosted rerun, deploy, release or lifecycle authority. After a valid override is recorded, continue to the next delivery gate without re-asking that same question; otherwise report the invalid or impossible override reason.

A narrow structured exception exists only for deterministic source-unrelated validation-environment/tooling failures after explicit operator approval to avoid another full rerun. The exception must cite the failed/incomplete final-validation observation, the same clean repository revision, focused repeat evidence covering the failed checks, tool-selection proof, approval provenance and its allowed scope (`publication` and/or `merge-close`). Helpers may then report final validation as operator-approved excepted/waived for that scope, never passed; all smoke, PR, hosted-failure, protection, deploy/release, source-cleanliness and human gates remain. After recording a valid exception, do not keep asking the same full-rerun-versus-stop question; continue to the next supported delivery step or report the exact remaining non-validation blocker.

Useful targeted local commands from the repo root (select the commands that cover the touched behavior; these are evidence for the eligible targeted route, not a way to bypass a local-full-required case):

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

### Local check evidence is not worker settlement

Fresh compatible tasks use schema3/journal2 and the
[task-state snapshot/checkpoint contract](task-state.md): phase/condition recording
is independent of worker outcome and preserves existing evidence/gates. Reads
refuse incomplete pairs; reconcile handles only exact inode-bound interrupted writes.
Historical profiles remain readable, but the old tuple/recovery/check/close engines
are removed; no automatic live adoption or replacement worker is required.

Use [script-owned checks/reports](task-recovery.md) to bind final/focused/smoke
observations to task, command and source. Local failure does not stop authorized
repair or truthful checkpoints. Reports remain declarations, not authenticated
execution. [Shared delivery assessment](task-delivery.md) composes current local,
source, PR, CI and approval facts. Ordinary finalization closes directly without a
succeeded/Done-evidence ritual; notification and successor authority remain separate.
Existing repair limits, genuine guards and full final-profile requirements above
are unchanged. Source delivery never patches/restarts an installed worker or migrates
its running task; its installed-profile gates remain binding.

## Single-publish PR handoff

Target one complete feature and one complete post-merge `main` CI run normally; no exactly-one-run promise. Before publication:

1. Finish focused iteration and disposable smoke rehearsal; diagnose early failures. Stabilize implementation and smoke drivers and commit as needed for a clean sync.
2. Fetch and merge current `origin/main`.
3. Run required post-sync validation: targeted local commands plus task-linked hosted CI for eligible narrow changes, otherwise required local full. Read the [routing matrix](#synchronized-validation-routing-matrix) for eligibility, exclusions and final evidence; failed/interrupted checks use [bounded recovery](#isolated-focused-checks-and-failure-recovery).
4. Run final applicable smoke on synchronized source. Early rehearsal never replaces this gate. A final smoke failure still blocks delivery; source repairs repeat the required final validation and final smoke.
5. Promote inspected visual assets with `scripts/pr_smoke_assets.sh` before push; [Visual changes](#visual-changes) owns durable links and 30-day retention. Retention cleanup requires explicit task scope, never automatic deletion.
6. Commit every reviewed deliverable, confirm none remains uncommitted, push the feature branch once and open/update its task-linked PR.
7. Follow the routing matrix's local-default/async-hosted policy, saved gates and pending-only protection routing; never wait in Pi or bypass refusal.

Avoid pre-sync final runs and repeating successful unchanged-input checks, but unchanged HEAD alone is insufficient: dirty/untracked content, environment, validation inputs and saved native requirements matter. Integration or failed/interrupted checks need applicable fresh evidence. Missing native receipts or explicit rerun requirements cannot be replaced by prose; no result cache is introduced.

Post-push content changes require another feature CI run. Source-first follow-up repos, genuinely PR-dependent smoke, conflict/review repairs and fixes impossible before publication are bounded ordering exceptions: record why, never suppress changed-content CI.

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

When testing changed source harness behavior, opt in with disposable `start
--source-harness`; see the [source selection and evidence contract](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures).
The receipt's source probe is not native-invocation proof; retain a correlated app
response and dispatch marker. Omission preserves installed/ambient selection.

Ordinary `launch-dev.sh` remains available for normal contributor launches; its
port/app identity does not isolate HOME, and it still requires `wait-health`.

Bundled Pi preparation resolves the physical package directory even when launched through a task source alias. Cold preparation consumes the committed lock with `npm ci` without rewriting it; missing-lock bootstrap uses `npm install`. A verified warm runtime is reused. No caller-side `cd -P` or lockfile restoration is needed.

Do not launch `src-tauri/target/debug/Pivan` directly; without Vite the webview can be blank. Use [`dev-bridge.md`](dev-bridge.md) and the scripts for exact current bridge/screenshot syntax.

### Visual changes

Use the current repo-local dev/prod flow; exercise changed behavior and adjacent surfaces. Save a task-ID/timestamp app-window screenshot under `tmp/screenshots/`, inspect it, and record its exact path and visual analysis in task state. For automatic captures, run:

```bash
scripts/pr_smoke_assets.sh --task T0123 --label "Scenario label" --screenshot "$SCREENSHOT"
```

Commit the generated `.github/pr-assets/<task-id>/` files and include the printed durable GitHub links in the PR body/comment. These tracked assets are retained for current review rather than permanent archival. `python3 scripts/pr_smoke_assets_retention.py --days 30` lists tracked assets older than 30 days by last Git commit date; add `--execute` only when the task explicitly includes cleanup.

### Non-visual or docs-only changes

Screenshots can be omitted only when they would not prove the changed behavior better than text evidence. Record `Screenshot: not applicable — <reason>` plus alternate evidence such as link checks, grep/stale-reference output, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

Repeated screenshot failure is not completion evidence unless an explicit operator-approved blocker/fallback records helper diagnostics. See [`dev-bridge.md#smoke-evidence-contract`](dev-bridge.md#smoke-evidence-contract).

## Release-note decision

Before close, read only the [fragment decision checklist](release-notes.md#close-time-checklist-for-agents) and decide whether the task affects operators, users, repo operation, install/build behavior, workflow behavior, public docs, or app-visible diagnostics. Version/sign/package/publish work additionally requires the complete [release runbook](release-notes.md#releaseversion-cut-runbook), not ordinary feature work.

If yes, add a task-prefixed fragment under `release-notes/unreleased/` using the format in [`../release-notes/README.md`](../release-notes/README.md). Exception: routine release-only tickets do not become product release-note entries; follow the [release runbook's post-cut exclusion check](release-notes.md#releaseversion-cut-runbook), including removal of the helper-generated release-ticket bullet. Genuine changes to release tooling, packaging behavior or policy still need notes.

Example fragment path:

```text
release-notes/unreleased/T0123-short-slug.md
```

If no release note is required, record the reason in task state, for example `Release notes: not required — test-only refactor with no operator-facing behavior change.`

Validate fragments with:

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
- validation commands/results, using explicit `operator-approved final validation exception` wording when a scoped local-validation exception is used and never calling that failed final run passed;
- smoke evidence and screenshot/asset links or not-applicable rationale;
- release-note fragment or not-required rationale;
- CI/check state and unresolved gates.

Preserve protection/failed-check/deploy/release/conflict/scope and human gates; the [routing matrix](#synchronized-validation-routing-matrix) owns local-default/async-hosted and pending-only refusal handling. Eligible canonical Kanban tasks register feature/base remote CI through `--task` or canonical PR backlinks; unregistered pending evidence blocks delivery, never false green.

Before publication/merge/close read [structured delivery](task-delivery.md#public-contract): all recorded PRs need exact provider proof and applicable source/local/smoke/release facts. [Cleanup pointers](#cleanup-pointers) owns retention through verifier/finalizer, then safe cleanup. Task state records branch/base/worktree/SHAs, PR URL/number/check/merge truth, validation, inspected smoke, release decision, registered remote hygiene and retention/cleanup status. Narrative or a worker outcome cannot replace these facts.

## Optional chains and session starts

Declare one workspace-relative `successor` per task in canonical Kanban metadata. Manual Start approves the displayed chain once or starts only the initial task; opted-in planner `task-start` approves its declared snapshot automatically. Coding sessions may use `task-start <target> --operator-message latest` only when explicit operator chat authorizes that target. The model interprets natural language; native code binds the request to its session/message and preserves all execution gates. Changed running links require renewed approval; revocation remains available. Completion registration is automatic behind the successful canonical finalizer plus native settlement—do not add manual registration items. See [task chains and shared starts](task-successors.md) for exact APIs, compatibility and recovery. Never infer permission from blockers, copy channel records or restart a completed predecessor.

## Cleanup pointers

For stale dev processes or leftover worktree directories, prefer the repo helpers instead of broad process/file deletion:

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

For source-changing Kanban tasks with recorded source/local-validation evidence, cleanup is intentionally after terminal verification/finalization: preserve the recorded source worktree and task-scratch source alias until the terminal verifier and finalizer succeed, then remove the source worktree/branch through approved helpers. If close is gated or refused, leave the recorded source evidence inspectable or record the concrete keep reason in task state. This sequencing applies only to recorded source repositories/local evidence, including repository docs changes. Genuinely no-source tasks do not retain nonexistent worktrees.
