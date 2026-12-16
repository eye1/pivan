# Repository development and testing

← [README](../README.md) · [Source guide](pivan-overview.md)

This guide owns repository preparation, validation and the contributor PR path. CI
internals and local-CI diagnostics live in [CI infrastructure](ci-infrastructure.md).
Nothing here requires Pivan installation, a control workspace, task IDs or a scheduler.
For contributions, see [CONTRIBUTING.md](../CONTRIBUTING.md) before opening a PR. Use an ordinary feature branch; never push directly to protected/base branches.
Optional managed task/helper contracts live in [the CLI reference](pivan-harness-cli.md).
Workspace/epic approvals apply only to work managed under them, not standalone contributors.

## GUI contributor setup

Use an ordinary clone wherever you keep source. Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools on macOS;
- Python 3.9+ for source helpers; Python 3.12 plus committed test pins for portable harness parity;
- compatible Git/gh for operations that use them (see the [managed Git/gh policy](installer.md#managed-git-and-gh));
- optional Apple Development signing identity for explicitly authorized local production/TCC verification.

```bash
git clone https://github.com/eye1/pivan.git
cd pivan
git switch -c contributor/my-change
npm ci
npm run build
npm test
```

`npm run build` builds the frontend; a macOS desktop app build uses
`./build-prod.sh --bundles app` and needs the native toolchain. Neither installs
Pivan. Continue with [Prepare a checkout](#prepare-a-checkout) and [Validation](#validation).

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
A direct launch watches `src-tauri` and rebuilds and restarts on Rust changes. Set
`PIVAN_DEV_NO_WATCH=1` to add `--no-watch` instead, so the app keeps running until you
relaunch it (`0` or unset keeps the watch; any other value exits 2). Frontend hot reload
is unaffected.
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

Run `scripts/prepare_dev_checkout.sh` in the checkout that will validate; `--check`
is a non-mutating preflight. It checks Python, Node/npm, Rust and smoke helpers,
warns when the selected Python cannot import the development-only Vulture pin, and
installs checkout-local ignored npm dependencies only when missing/stale. It does
not create worktrees or provision Python. Ordinary clones may live anywhere.

Preparation also enables the repository's pre-push hook when `core.hooksPath` is
unset. The setting is shared by the clone and its linked worktrees. `--check` only
reports the setting; preparation warns and preserves any different value. If the
setting is unset and you only want the hook, run this once from the clone or a linked worktree:

```bash
git config --local core.hooksPath .githooks
```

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
python3 -m pip install --only-binary=:all: --no-deps -r installer/pivan-python-requirements.txt -r scripts/python-dead-code-requirements.txt -r scripts/python-lint-requirements.txt
```

The Vulture and Ruff pins are development-only tools for the [Python production-only
dead-code check](dead-code.md#python-production-only-ratchet) and the
[Python correctness lint](python-lint.md); neither ships in the installer runtime.
For managed sessions set `PIVAN_HARNESS_PYTHON` to the absolute `.venv/bin/python3`
path. If a session startup hook reselects the managed interpreter in a new Bash, use
`env -u BASH_ENV PIVAN_HARNESS_PYTHON="$(pwd)/.venv/bin/python3" /bin/bash scripts/local-full-ci.sh --final`.
This is project interpreter selection, not a live runtime upgrade.

## Validation

This core applies to every repository change. Also read
[sequencing](#early-behavior-feedback-and-stable-head-validation) and
[adaptive evidence selection](#adaptive-validation-and-parallel-worktrees) for delivery.
[Compiler reuse/admission](#checkout-local-compiler-reuse-and-admission) applies when
preparing, building or running compiler-writing checks; [focused recovery](#isolated-focused-checks-and-failure-recovery)
applies to diagnosis. CI tooling changes additionally read the complete
[CI infrastructure](ci-infrastructure.md) reference. Docs-only work keeps the core,
sequencing, adaptive and [PR](#propose-a-change) obligations without unrelated compiler internals.

[CI](../.github/workflows/ci.yaml) owns actual hosted jobs and applicability; do not reconstruct its matrix from this guide. Routine push proves neither coverage nor macOS behavior.

The default delivery split is **targeted local evidence for publication, required hosted success before merge**:

- **Before pushing, opening or updating a PR**, run all new and changed tests, the affected and adjacent regressions, the impact-selected type/lint/build guards, the current applicable smoke, `python3 scripts/check_no_comments.py` (covered types `.ts .tsx .js .jsx .mjs .cjs .rs .py .sh .css .m`, tests included) and `python3 scripts/check_doc_budgets.py`. The enabled pre-push hook runs both guards with `python3` from `PATH` over the whole current worktree, including non-ignored untracked files. It names each offending file and line or doc section and refuses the push; pushes that only delete refs are exempt. Review the whole branch, the incoming base, local dirty/untracked/renamed/deleted inputs and the toolchain/environment, and record why the selected set is sufficient. Hosted checks may still be pending at publication.
- **Unresolved substantive targeted failures and required smoke failures block publication** and route to diagnosis and repair.
- **Full local CI is exceptional.** Record a concrete necessity, or an independently applicable explicit saved requirement, before invoking it. Classifier escalation, task type, base sync or a failed broad run alone does not mandate a full local suite or retry. Selecting a targeted set never claims a complete-profile pass.

From the repo root:

```bash
npm run ci:local-fast                  # cheap iteration feedback; not final pre-PR evidence
npm run ci:local-full                  # explicit stronger profile, not a default publication prerequisite
npm run ci:local-full:applicability    # diff origin/main...HEAD plus local changes and print the decision
```

Both tiers include committed, staged, unstaged and untracked changes against `origin/main`, with both rename sides. Neutral docs/fragments do not broaden a single-domain profile; mixed, unknown or failed discovery stays conservative. **Embedded skills, Pi, icons and public resources are production inputs even when named Markdown**; moving them into docs does not erase assembly risk. Local tiers are non-coverage; missing prerequisites and failed stages block.

Profile, stage and path inventories have executable owners: [`LocalCiDecision`, `FAST_STAGES`, `FINAL_STAGES`, `is_app_assembly_input`](../scripts/local_full_ci_applicability.py), the [path classifier](../scripts/ci_path_classifier.py), the [runner](../scripts/local-full-ci.sh) and the [decision regression tests](../scripts/tests/test_local_full_ci_applicability.py). Use the applicability output for the current decision, not a prose whitelist. It selects profiles, **not evidence sufficiency**.

Two additions apply on top of the selected profile:

- Final `app_build_required` adds one `./build-prod.sh --bundles app`, including the npm dependencies a narrow Rust assembly needs, not unrelated suites. Fast never adds assembly.
- Scaffold changes, including Markdown, also require `python3 scripts/check_workspace_scaffold_drift.py --check-manifest`: schema, roles and complete enrollment, with no live-workspace comparison or Tauri build. Adds, deletes and renames must match the manifest. This cheap check does not replace applicable Rust/build validation for non-prose/runtime inputs.

Review guidance meaning separately from machine-observable path/schema/navigation, rendering and selected safety tests. Neither prose snapshots nor passing tests certify policy quality.

**Docs-only changes** use formatting or targeted Prettier, `git diff --check`, Markdown link/anchor/stale-reference checks, and release-note validation when a fragment is added. Record skipped source, local-full-profile and nightly-only jobs as not applicable, not as passed.

[Frontend testing](frontend-testing.md) owns placement, fixtures, assertions and manifest checks. Run full Vitest locally; see [shard enrollment](ci-infrastructure.md#test-suites) for hosted CI.

Useful targeted commands from the repo root:

```bash
git diff --check
npm run -s format       # Prettier + rustfmt, quiet npm wrapper
npm run -s format:js    # Cacheless Prettier check for JS/TS/CSS/MD as configured
npm run -s lint
python3 scripts/check_no_comments.py   # No code comments; decisions go to docs/adr/README.md
python3 scripts/check_adr_code_locations.py  # ADR paths, symbols and index
python3 scripts/check_harness_layers.py  # Harness layer gates and byte-size ratchet
python3 scripts/check_harness_layers.py --report  # Layer shares, baseline rows and flags (informational)
python3 scripts/check-rust-backend-guardrails.py  # Backend boundaries, layer flags and byte-size ratchet
python3 scripts/check-rust-backend-guardrails.py --report  # Informational; add --json for structured output
npm run -s build
npm test                # Vitest; do not use Jest-only flags
npx knip --production
python3 -m unittest scripts.tests.test_rust_backend_guardrails  # Includes the Tauri command contract check
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml task_metadata::tests:: -- --test-threads=1
python3 scripts/collect_release_note_fragments.py --check
```

### Production file sizes

`python3 scripts/check_production_file_sizes.py` caps production `.rs`, `.py`,
`.ts`, `.tsx` and `.mjs` files at **32,768 bytes on disk**. The check covers
tracked and non-ignored untracked source in hosted repository checks and nonempty
local CI profiles. Test and fixture paths, TypeScript declarations, generated or
vendored roots, and Python modules already covered by the [harness byte ratchet](harness-architecture.md#enforcement)
are excluded by rule.

The [exception manifest](../scripts/production-file-sizes.json) records existing
oversized files at their exact size with a reason. Split or shrink an oversized
file rather than raising its record. When a recorded file shrinks, lower its
record; remove the record when the file reaches the ceiling or leaves scope.

### Time disposable Git-heavy tests without the managed adapter

For disposable test workloads where managed operation records are not needed,
run `pivan-harness doctor --json` and read `gitTools.git.path` and `gitTools.git.version`.
Use that freshly selected backing executable, not an arbitrary system Git. In Bash,
replace the example path and test command below. Check that the absolute executable's
`--version` output agrees with the reported tool and version before timing.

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

## Guardrail exception report

`python3 scripts/guardrail_exceptions.py` shows, in one read-only report, every
row in the guardrail exception registries named in its `REGISTRIES` table
(harness layers, [Rust layers](backend-architecture.md#enforcement-and-validation),
[frontend decision allowances and sizes](frontend-feature-boundaries.md#decision-placement),
doc budgets, production file sizes, Python dead code, Python lint and
[Rust lint](rust-lint.md)), with a count per list. It also flags rows whose reason is missing,
generic, very short or shared by many rows, lists the oldest rows by the date
of the commit that added them, and counts inline suppressions (`eslint-disable`,
`@ts-ignore`, `@ts-expect-error`, `noqa`, `type: ignore`, `pragma: no cover` and
Rust `allow` or `expect`) by type and file. A footer names exception sources it
does not read, such as rule overrides in `eslint.config.mjs`.

```bash
python3 scripts/guardrail_exceptions.py                  # current tree
python3 scripts/guardrail_exceptions.py --since v0.5.18  # rows and suppressions added, removed or changed
python3 scripts/guardrail_exceptions.py --json --oldest 20
```

The report enforces nothing: the checks above own each registry's rules, and
the flags are advice for review. The [locking boundary check](git-workflows.md#locking-boundary-check)
validates its own exception inventory independently of this report. It exits nonzero only when a registry, the ref
or the checkout cannot be read. A registry file or list missing at the `--since`
ref counts all its current rows as added. For a page that answers whether
exceptions are under control, use the [review page](#guardrail-exception-review-page).

## Guardrail exception review page

The review page answers one question: are guardrail exceptions under control?
The script measures; the verdict and advice need judgment, so an AI session or
a person writes them in a separate analysis file. Build it in three steps, with
both output paths outside the checkout:

```bash
python3 scripts/guardrail_exceptions.py --facts /tmp/guardrail/facts.json
python3 scripts/guardrail_exceptions.py --html /tmp/guardrail/report.html --analysis /tmp/guardrail/analysis.json
```

1. **Measure.** `--facts` writes the measurements: limits raised and lowered
   since each registry started (from Git history, linking each change), files
   over the production size cap, docs over budget, inline lint exceptions in
   production code by language with their reasons, recorded Python lint
   findings, accepted-by-design counts and the config files to review. Every
   item has an `id`, and the file has a `factsId`.
2. **Analyse.** Read the facts, the linked changes and the config files named
   in `configSources`, then write `analysis.json`:

   ```json
   {
     "schemaVersion": 1,
     "factsId": "<copied from facts>",
     "author": "<model or person>",
     "verdict": { "status": "ok|watch|act", "headline": "≤80 chars", "summary": "≤400 chars" },
     "takeaways": [{ "action": "≤80 chars", "detail": "≤300 chars", "refs": ["<fact id>"] }],
     "notes": { "<fact id>": { "status": "ok|watch|act", "text": "≤240 chars" } },
     "configRelaxations": [
       {
         "language": "TypeScript|Rust|Python",
         "source": "<file>",
         "scope": "<files affected>",
         "relaxed": "<what>",
         "why": "<reason>"
       }
     ]
   }
   ```

   Lead with the decision the reader needs: whether exceptions are growing,
   which items to fix first, and what can be ignored. Use one to seven
   takeaways, most important first, each an action with its evidence. Add
   notes only where an item needs a judgment; unmarked items need none. List
   every rule turned off, downgraded or narrowed in `configSources`, and add
   a row saying nothing is relaxed when a language has none. Facts marked
   `inactive` are annotations that suppress nothing.

3. **Render.** `--html` with `--analysis` draws the page. Without an
   analysis, or when its `factsId` no longer matches the measurements, the
   page shows a banner and the script reports it on stderr. A malformed
   analysis, an unknown fact id or a text over its limit fails with the field
   to fix.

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
- **Local/hosted split:** publish on sufficient targeted local evidence with hosted CI pending. Merge needs fresh exact-head, current-attempt success of every required check from its trusted producer, as saved for the repository and base in the reviewed epic `repos.json` ([saved CI setup](pivan-harness-cli.md#saved-repository-ci-setup)) and refreshed only on operator request. The repository's [Required CI](ci-infrastructure.md#required-ci) verdict owns applicable-job coverage. Missing, stale, pending or skipped is not green; explicit CI=no is hosted N/A, not a test pass. Missing or contradictory saved setup refuses to its owner, and real provider, review and protection refusals still bind. Managed foreground wait and merge follow [task](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).
- **Local-only:** Linux cannot prove macOS/native/artifact/build/toolchain behavior. Refresh the required local evidence; a changed environment invalidates affected retained results. Unknown impact or a missing replacement needs broader local coverage or escalation.
- **Suite growth:** prefer a rendered-prompt fixture when text is the contract; keep integration where it uniquely proves behavior. Weigh runtime × frequency × concurrency, without quarantine, weakened assertions, blind retries or a new reporting ritual.

**Broad-run failures.** Preserve the command, tested inputs and original logs, and diagnose the failing invariant or environment. After a diagnosed contention or environmental failure, later sufficient targeted evidence may permit publication without a full retry merely to erase red history. Unresolved substantive correctness or required smoke failures still block. Never relabel a failed full profile as passed.

**Saved obligations.** Explicit full-profile, local-only, platform, build, artifact and smoke obligations bind until a legitimate owner or the operator records a scoped update before the affected next action: old and new validation scope, reason, authority/source basis and the original failure's disposition. A task-specific operator instruction can update Pivan-authored guidance without magic wording, but not runtime, provider or failed-guardrail limits. Historical packets are not rewritten. Failure, smoke, protection, hosted, HITL, review, release, deploy and lifecycle gates remain independent: no blanket skip, pending-as-green or stale-head claims.

## CI infrastructure reference

Runner, classifier, environment-isolation, toolchain/preflight and hosted-job changes read the complete [CI infrastructure](ci-infrastructure.md) page, which also owns local timing diagnostics and serial Rust test-cost attribution. Inspect current source and tests before changing behavior; code is not authority to waive policy.

## Isolated focused checks and failure recovery

Use the canonical runner's focused mode for Vitest/pytest diagnosis, with an explicit argv delimiter:

```bash
/bin/bash scripts/local-full-ci.sh --focused -- npx vitest run src/__tests__/validationCommandDocs.repo.test.ts
/bin/bash scripts/local-full-ci.sh --focused -- python3 -m pytest tools/pivan-harness/tests/ci/test_harness_workflow.py -q
```

Focused mode reuses the runner's [routing scrub, managed Python adapter and invocation cleanup](ci-infrastructure.md#local-validation-environment), runs from the source checkout, preserves argument boundaries and child status, and performs no classification, dependency installation or builds. Do not copy unset lists or parse shell functions. Focused success is not final-profile evidence or, by itself, proof of sufficient final coverage. An already-executed Bash startup hook cannot be undone; onward nested-shell reinjection is removed.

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
work, use the [task base-sync command](pivan-harness-cli.md#pre-pr-task-base-sync).

Review incoming/whole-branch/local/environment impact, refresh affected checks/current
[smoke](dev-bridge.md#smoke-evidence-contract), and commit every reviewed deliverable
plus [required fragment](release-notes.md#close-time-checklist-for-agents). Confirm
nothing intended remains uncommitted; push the feature and open a main-targeted PR.
Include intent, tested source/commands/results/limits, smoke, fragment decision and
actual CI/merge state. Nonvisual work uses screenshot N/A + link/source/route proof;
never commit/upload new screenshots. The only exception is the curated
[README product images](dev-bridge.md#curated-product-images).

Apply [Validation's hosted-merge contract](#adaptive-validation-and-parallel-worktrees)
and [focused failure recovery](#isolated-focused-checks-and-failure-recovery).
For manual deploy/release/install/operator-app effects, follow the [action-specific
source-guide routes](pivan-overview.md#guardrails-before-action).

Optional managed work follows the source guide's [managed owner routes](pivan-overview.md#optional-managed-workflows),
not a second procedure here. [Runtime delivery](components-overview.md#runtime-dependencies-and-delivery)
separates source evidence from installed capability.
