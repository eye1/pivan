# Quality guardrails

← [Development and testing](development-testing.md) · [Source guide](pivan-overview.md)

Every automatic check that can block, fail or refuse a change to Pivan, from
writing code to installing a release. Use it to see what protects this
repository, or to pick ideas for another one: start with the
[pick list](#pick-list-for-another-repository).

This page is an overview. The linked guides own the exact rules, and the linked
config owns limits and versions.

The word in brackets after each name says how well it travels to another repository:

- **Copy:** works elsewhere with little more than new paths.
- **Adapt:** the approach travels; the rules or file lists are Pivan's.
- **Idea:** too tied to Pivan to copy, but the thinking may help.

A **ratchet** accepts today's findings in a reviewed list, rejects new ones and
requires the list to shrink as findings are fixed.

Pivan is a desktop app with a React and TypeScript frontend, a Rust backend and a
Python command-line tool, `pivan-harness`, called the **harness** below.

## What runs when

- **An AI agent uses a tool.** The [tool boundary guard](#ai-agent-and-delivery-controls)
  can refuse the call.
- **Before a push.** The [`.githooks/pre-push`](../.githooks/pre-push) hook runs the fast
  repository checks every time, and language checks only for what the push touches. A
  failure refuses the push. The hook runs only when `core.hooksPath` points to
  `.githooks`; [`scripts/prepare_dev_checkout.sh`](../scripts/prepare_dev_checkout.sh)
  sets it if unset and leaves another value alone. Some missing tools cause a check to
  be skipped with a hint. Git lets anyone bypass a local hook, so CI repeats the checks.
  [Setup](contributor-setup.md#prepare-a-checkout) · [Checks](development-testing.md#pre-push-checks)
- **On request, locally.** `npm run ci:local-fast` and `npm run ci:local-full` run larger
  sets. Not every change needs them. [Details](development-testing.md#validation)
- **Every branch push.** [`ci.yaml`](../.github/workflows/ci.yaml) always runs the
  repository checks, then the frontend, Rust and Python jobs the change needs. `Required CI`
  must pass before a merge to `main`.
- **Push to `main`.** The same workflow covers everything since the last green `main`, or
  reuses a proven identical feature run. A failure marks `main` red; the merge has already
  happened. [Details](ci-infrastructure.md#main-reuse-of-feature-ci)
- **Nightly.** [`nightly-macos-validation.yaml`](../.github/workflows/nightly-macos-validation.yaml)
  builds the macOS app and runs selected native tests. It reports failures and does not
  block merges. [Details](ci-infrastructure.md#nightly-macos)
- **Building, releasing and installing.** [Package checks](#build-release-and-install) stop
  a bad build, release or install.

There is no pre-commit hook and no check on commit messages.

## Pick list for another repository

The order is the author's judgment: value first, then how little work each takes.

**Starter set.** These suit almost any repository:

1. **A protected base branch with one required CI result** that fails when an
   expected job is missing or skipped without a reason. [How](#ci-that-cannot-pass-by-accident)
2. **Formatter, strict types and warnings as errors**, with tool versions pinned
   in the repository. [How](#formatting-types-and-standard-lint)
3. **No skipped or focused tests.** One leftover `.only` can hide a whole suite.
   [How](#tests-that-stay-honest)
4. **Every suppression needs a reason**, and unused ones fail.
   [How](#suppressions-and-ratchets)
5. **Link and path check for docs.** It is one script, and it catches most stale
   documentation. [How](#documentation)
6. **A pre-push hook that runs the cheap CI checks** and reports every failure
   at once. [How](#ci-that-cannot-pass-by-accident)

**Next, when the pain is real:**

7. **Ratchets**, to adopt a strict rule in an old codebase without fixing
   everything first. [How](#suppressions-and-ratchets)
8. **File-size ceiling.** Cheap, language-neutral and useful when AI agents
   write much of the code. [How](#size-and-dead-code)
9. **Dead-code checks that ignore tests**, so code used only by its own tests
   still counts as dead. [How](#size-and-dead-code)
10. **Import boundaries between layers and features.**
    [How](#frontend-architecture)
11. **Every test file is enrolled in CI.** Worth it once tests run from explicit
    lists. [How](#tests-that-stay-honest)
12. **Documentation size budgets**, if AI agents read your docs on every task.
    [How](#documentation)
13. **Checksums for anything downloaded** during a build or install.
    [How](#dependencies-and-supply-chain)

**Only for a matching risk:** the
[locking, atomic-write, unsafe-code and secret checks](#risky-operations) and the
[agent controls](#ai-agent-and-delivery-controls).

## Formatting, types and standard lint

Language checks run in CI when selected and in the matching local profiles.
The pre-push hook covers rustfmt, Clippy and Ruff.

- **Prettier** (Copy). Prevents style differences in `src/` and `scripts/**/*.mjs`. Where: [`.prettierrc`](../.prettierrc), `npm run format:js`.
- **Repository JavaScript lint** (Copy). Catches mistakes in Node scripts without imposing frontend rules. Where: `npm run lint`; see [lint coverage](frontend-lint-enforcement.md).
- **rustfmt** (Copy). Prevents style differences in Rust. Where: `npm run format:rust`.
- **TypeScript `strict`** (Copy). Prevents type errors, unused locals and parameters, `switch` fallthrough. Tests are type-checked too. Where: [`tsconfig.json`](../tsconfig.json), `npm run build`.
- **Rust warnings as errors** (Copy). Prevents any compiler warning in builds and tests. Where: Rust jobs in [`ci.yaml`](../.github/workflows/ci.yaml).
- **Bash syntax check** (Copy). Prevents shell scripts in the harness runtime that do not parse. Where: `Shell syntax` step in [`ci.yaml`](../.github/workflows/ci.yaml).
- **[ShellCheck](ci-infrastructure.md#shellcheck)** (Copy). Catches shell mistakes such as unchecked `cd` on every branch push, including in the pre-push hook and sourced helpers.
- **Pinned Rust, Ruff, Vulture** (Copy). Prevents different results from different tool versions. Where: [`rust-toolchain.toml`](../rust-toolchain.toml), [Ruff pin](../scripts/python-lint-requirements.txt), [Vulture pin](../scripts/python-dead-code-requirements.txt).

The standard lint rules live in [ESLint](../eslint.config.mjs),
[Clippy](../src-tauri/Cargo.toml) and [Ruff](../ruff.toml). By what they catch:

- **Common mistakes.** The recommended ESLint and typescript-eslint sets, plus
  identical expressions and duplicated branches. Clippy defaults, plus casts that lose
  data, ignored results and wildcard matches on enums. In Python: undefined names,
  unused imports, syntax errors and bugbear rules such as loop-closure mistakes.
- **Crashes.** TypeScript: a `switch` that misses a case. Rust: `unwrap`, `expect`,
  `panic`, `todo`, unchecked indexing and string slicing, except in tests.
- **Async code.** TypeScript: promises nobody waits for or handles. Rust: locks held
  across `await`.
- **React.** Broken hook rules, missing effect dependencies and setting state directly
  in an effect.
- **Security.** TypeScript: `new Function`, `javascript:` URLs, `innerHTML`,
  `outerHTML` and hard-coded passwords. Python: `exec` and `eval`, shell commands,
  unsafe archive extraction and deserialization, disabled TLS verification and
  requests without a timeout.
- **Complexity.** Cyclomatic or cognitive complexity in all three languages, and
  function length in Rust.
- **Leftovers.** Unused variables, `dbg!`, printing to stdout and needlessly public Rust
  items.

The complexity limits are deliberately loose: they stop new outliers without
forcing a rewrite. Details: [frontend](frontend-lint-enforcement.md),
[Rust](rust-lint.md), [Python](python-lint.md).

## Suppressions and ratchets

- **Reasons for ESLint disables** (Copy). Prevents `eslint-disable` that nobody can judge later. A [small custom rule](../frontend-tooling/eslint/disable-reason.mjs) requires `-- <reason>` and cannot itself be disabled inline.
- **No unused or blanket suppressions** (Copy). Prevents suppressions that outlive the problem or hide more than intended. ESLint fails on unused directives and on any warning. Ruff rejects unused and blanket `noqa`. Clippy requires a reason on every `allow`.
- **No type-check escapes** (Copy). Prevents hidden type errors. ESLint rejects `@ts-ignore` and `@ts-nocheck`.
- **[Rust lint ratchet](rust-lint.md)** (Adapt). Prevents new findings for rules the code does not fully meet yet. [`check_rust_lint.py`](../scripts/check_rust_lint.py) compares Clippy with [recorded counts](../scripts/rust-lint.json) per file and rule. Source attributes cannot hide a ratcheted finding.
- **[Python lint ratchet](python-lint.md)** (Adapt). Prevents the same for Ruff findings, through [`check_python_lint.py`](../scripts/check_python_lint.py) and [its records](../scripts/python-lint.json). It fails if the tool is missing or the scan is incomplete.

Pivan uses the same ratchet for file sizes, dead code, layers and documentation.
What makes it work:

- **The count is exact.** Fixing something without lowering the record also fails, so the slack cannot be used up by the next change.
- **Every record has its own reason.** Most checks reject an empty one; the frontend decision check also rejects generic and very short reasons.
- **Growth is visible.** Raising a record is a reviewed edit in the PR, not a silent default.

[`guardrail_exceptions.py`](../scripts/guardrail_exceptions.py) reports most of
these records and the inline suppressions in one view. It is a review aid run on
request and [enforces nothing](guardrail-exceptions.md).

## Frontend architecture

ESLint rules in [`eslint.config.mjs`](../eslint.config.mjs), run by
`npm run lint` in CI and the local profiles. Their own tests feed them good and
bad examples, so a rule that stops matching fails. The pre-push hook runs only
the decision check, not ESLint. Owner: [Frontend lint enforcement](frontend-lint-enforcement.md).

- **[Feature boundaries](../frontend-tooling/frontend-boundaries.mjs)** (Adapt). Prevents one feature importing another's private files, or inner layers importing outer ones. TypeScript resolves the imports, so re-exports and type imports count. Every production file needs an [owner](../frontend-tooling/frontend-ownership.json).
- **Pure logic stays pure** (Copy). Prevents React, JSX and globals such as `window`, `fetch`, timers and `Date` in domain and application code, which keeps the logic testable without a browser.
- **[One way to the backend](../frontend-tooling/eslint/architecture.mjs)** (Adapt). Prevents components calling the native backend directly instead of through a typed service.
- **No user actions inside effects** (Adapt). Prevents a React effect pretending the user clicked something, which causes surprise navigation and loops.
- **Background events do not steer the UI** (Adapt). Prevents an incoming event opening tabs or moving focus. Events record facts; the view derives from them.
- **State holds no view handles** (Adapt). Prevents React refs, editor or tree-widget objects in the Redux store.
- **Components export components** (Copy). Prevents business logic parked in, and imported from, a component file.
- **[Decision placement](frontend-feature-boundaries.md#decision-placement)** (Idea). Prevents large rules or workflows growing inside components and hooks. [`check_frontend_decisions.mjs`](../scripts/check_frontend_decisions.mjs) measures them from syntax, with reviewed exceptions.
- **One entry point for the code editor** (Adapt). Prevents a direct Monaco import, which could make its loader fall back to a CDN. The same pattern suits any library with one safe way to load it.
- **Agent extensions stay out of the tests** (Copy). Prevents the bundled AI-runtime extensions importing frontend test code.
- **`App.tsx` has no effects** (Idea). Prevents the root component becoming a dumping ground for lifecycle code.
- **[Import graph test](../src/__tests__/frontendCompositionGraph.repo.test.ts)** (Adapt). Prevents import cycles among browser runtime modules.

## Backend and CLI architecture

The Rust rules run through
[`check-rust-backend-guardrails.py`](../scripts/check-rust-backend-guardrails.py)
in the pre-push hook and CI when a change touches Rust. The Python rules run on
every push. Both read source without running it, so they are fast but can miss
indirect calls. Owners: [Backend enforcement](backend-architecture.md#enforcement-and-validation),
[Harness enforcement](harness-architecture.md#enforcement).

- **Pure Rust core** (Adapt). Prevents file, network, clock, process or `unsafe` access in the domain and application crates, [including their tests](backend-testing.md#core-test-purity). The check also reads the resolved dependency graph, so an innocent-looking crate cannot bring them in.
- **[Declared Rust dependencies](../src-tauri/backend-ownership.json)** (Adapt). Prevents backend modules without an owner, and calls between areas that nobody approved. An approval that is no longer used also fails.
- **Rust layer flags** (Idea). Prevents pure logic piling up in the outer, hard-to-test layer. [Measured from syntax](../scripts/rust_layers.py), with reviewed exceptions.
- **[Composition-only app entry point](backend-architecture.md#final-composition-and-local-reasoning)** (Adapt). Keeps `lib.rs` for wiring: the backend checker allows only named composition functions and rejects command attributes, structs and enums there.
- **Command contract** (Adapt). Prevents an accidental change to the commands, or their argument names, that the frontend calls. A [test](../scripts/tests/test_rust_backend_guardrails.py) compares them with a [saved list](../src-tauri/command-contract.json).
- **[Python harness layers](../scripts/check_harness_layers.py)** (Adapt). Prevents imports in the wrong direction, side effects in domain code, command parsing outside entry points, and modules not assigned to a layer. [Assignments](../tools/pivan-harness/harness-layers.json) include a baseline.
- **[Tests separate from production](../scripts/python_test_separation.py)** (Copy). Prevents Python tests, fixtures or test frameworks inside production modules, and production code that loads test files.
- **Rust test placement** (Adapt). Prevents test code in production files, except through the recognized test-module pattern. Part of the backend check.
- **Forbidden Rust production calls** (Copy). The backend check scans for calls like `unwrap` and `panic!` even in code that required Linux Clippy does not compile, including macOS-only and release-only code. Keep the source pattern alongside Clippy for that coverage.
- **One owner for shared constants** (Copy). Prevents the app-data path or task-file wording copied into other modules.

## Risky operations

Narrow checks for mistakes that pass review easily and hurt in production. The
Rust ones are part of the backend check above. A
[decision record](adr/README.md) explains most of them. The Python lock check runs on
every push, the Python write check with the Python tests, and the demo data check
with the frontend tests.

- **[Bounded file locks](git-workflows.md#locking-boundary-check), Rust and Python** (Adapt). Prevents code that waits forever for a file lock. Locks go through a shared helper with a deadline. Each [exception](../scripts/locking-contract-exceptions.json) names one call and the test that covers it, and expires when the surrounding code changes.
- **[Atomic writes](adr/0014-atomic-writes-and-managed-tools-store.md), Rust and Python** (Adapt). Prevents half-written files after a crash. Direct writes are rejected in favour of a write-then-rename helper. [Rust check](../scripts/rust_atomic_writes.py), [Python check](../tools/pivan-harness/tests/test_atomic_durable_writes.py).
- **[Documented `unsafe` code](adr/0005-unsafe-ffi-invariants.md)** (Adapt). Prevents an `unsafe` call without a written reason why it is sound. The check compares the calls in each file with the list in the decision record, in both directions.
- **[Full program paths](adr/0002-executable-resolution-and-path.md)** (Copy). Prevents starting a program by bare name, so that a different `PATH` runs the wrong one or none at all.
- **No direct `PATH` changes** (Copy). Prevents Rust code or tests that change `PATH` for the whole process and break others running at the same time.
- **[Secrets cannot be printed](adr/0019-provider-secrets-are-borrowed.md)** (Copy). Prevents sign-in request types that carry a secret gaining `Debug` or `Serialize`, which would let the secret reach logs.
- **[Demo data is fictional](../src/__tests__/demoMocks.repo.test.ts)** (Copy). Prevents real names, home paths, email addresses or tokens in committed demo files. A test scans them against a list of patterns. It does not scan the rest of the repository.

## Size and dead code

- **[Production file size](development-testing.md#production-file-sizes)** (Copy). Prevents source files that are hard to read and review. One [byte ceiling](../scripts/check_production_file_sizes.py) for Rust, Python and TypeScript, with a ratchet for files already over it. _When: Every push._
- **Test file length** (Copy). Prevents endless frontend test files, through ESLint `max-lines`. _When: Frontend changes._
- **[Unused TypeScript](dead-code.md)** (Copy). Prevents unused files, exports and dependencies. Knip runs in production mode, so a test does not keep dead code alive. _When: Pre-push and CI, frontend changes._
- **[Unused Python](dead-code.md#python-production-only-ratchet)** (Adapt). Prevents unused Python functions, classes and variables, using Vulture and a [reviewed ratchet](../scripts/python-dead-code.json). [Checker](../scripts/check_python_dead_code.py). _When: Pre-push for Python changes; CI for any source change._
- **Unused Rust dependencies** (Copy). Prevents crates nobody uses, through `cargo-udeps`. _When: Only in `npm run ci:local-full` when Rust is in scope; never in CI._
- **[Unused CSS](../src/__tests__/appCssUnusedClasses.repo.test.ts)** (Adapt). Prevents classes in the main stylesheet that no source file mentions. Names built at runtime are listed with a reason. _When: Frontend tests._
- **[No code comments](adr/0001-no-code-comments.md)** (Idea). Prevents comments that go stale or excuse a workaround. Decisions go to `docs/adr/` instead. Tool directives stay allowed. _When: Pre-push and CI, every push._

The comment ban is a strong choice, made for a codebase written mostly by AI
agents. Its [checker](../scripts/check_no_comments.py) copies easily; decide
first whether you want the rule.

## Tests that stay honest

These protect the test suite, not a feature. The frontend rules run with
`npm run lint`. Script enrollment and test inputs are checked on every push in CI, and
before a push when relevant files changed. The rest run inside the test suites.

- **[No skipped or focused frontend tests](frontend-lint-enforcement.md#a12-frontend-test-enforcement)** (Copy). Prevents `skip`, `only`, `todo`, `fails` and similar in frontend tests. Inline disables do not work in test files. Fix the test or delete it.
- **[Fail on unstable selectors](../src/__tests__/setup.ts)** (Copy). Vitest's shared setup turns Redux selector-stability warnings into errors. A selector returning a fresh object for the same input can no longer warn and pass unnoticed.
- **[Fail on leaked locks](../tools/pivan-harness/tests/conftest.py)** (Copy). The harness pytest controller snapshots untracked task ID reservation locks before the suite and fails an otherwise green run if new ones remain in the source checkout. Adapt the path to catch leftover files your tests must isolate.
- **[Mocks refuse unexpected native calls](../src/__tests__/__mocks__/tauri.ts)** (Copy). Tests using this frontend Tauri mock get an error if no handler was installed. [Settings](../src/__tests__/factories/settingsNative.ts) and [workspace](../src/__tests__/factories/workspaceMocks.ts) fakes also throw for unhandled operations instead of inventing a success.
- **[Prove the fake provider is selected](harness-testing.md#fake-github-for-harness-smoke)** (Adapt). In harness tests that use [`pinned_fake_gh`](../tools/pivan-harness/tests/fixtures/pinned_fake_gh.py), adapter setup fails if the supplied fake is unsafe or `gh` does not resolve to it. This prevents falling back to real `gh`; it does not cover other network transports.
- **[Isolate test `PATH` changes](../src-tauri/src/test_support.rs)** (Copy). The Rust test helper refuses to change `PATH` in the shared test process. Its isolated rerun requires both a successful child exit and a marker proving the named test actually entered the child.
- **[Test types by file name](frontend-testing.md#name-each-new-test-by-its-type)** (Adapt). Prevents slow browser tests for logic that needs no browser. The suffix says what a test proves and where it runs; logic tests may not render. A [ratchet](../scripts/check_frontend_test_types.mjs) keeps older, untyped rendering tests from growing.
- **[Every script test is enrolled](ci-infrastructure.md#script-test-enrollment)** (Adapt). Prevents a test file that no CI job or package command runs. The [exception list](../scripts/script-test-enrollment-exceptions.json) may only shrink. [Checker](../scripts/check_script_test_enrollment.py).
- **[Test inputs are registered](ci-infrastructure.md#test-input-routing)** (Idea). Prevents a change that skips the very test that reads the changed file. Only needed when CI selects jobs by path. [Checker](../scripts/check_doc_test_inputs.py).
- **[Check frontend shard enrollment](../src/__tests__/frontendTestScheduling.repo.test.ts)** (Adapt). The frontend suite fails for stale timing paths or if the real Vitest runner loses or duplicates tests across shards in a fixture checkout. It also checks that empty selections and test failures exit nonzero.
- **[Reject invalid Python batches](../scripts/harness_test_batches.py)** (Adapt). The pytest collection plugin refuses duplicate test identities, invalid timing weights or an empty batch before a hosted harness batch runs. The [local final profile](ci-infrastructure.md#test-suites) refuses missing pytest or xdist rather than falling back to a different interpreter or serial run.
- **No lost Rust tests** (Adapt). Prevents tests that drop out when a suite is split by name. The [runner](../scripts/rust_test_timing.py) fails if anything was filtered out where it should not be.
- **[Nightly tests must run](../scripts/nightly_macos_selection.py)** (Adapt). Prevents a green nightly run that tested nothing. Named tests must execute, and each Rust file with macOS-only code needs an assigned test or a stated reason.
- **[Shared examples across languages](../src/__tests__/checklist-progress-parity.repo.test.ts)** (Copy). Prevents TypeScript, Rust or Python reading the same data differently. The implementations run against one set of examples.
- **[CI workflow contract](../tools/pivan-harness/tests/ci/test_harness_workflow.py)** (Adapt). Prevents a workflow edit that quietly drops a check, a timeout or a safe permission.
- **Guardrails have tests** (Copy). Prevents a checker that stopped catching anything. The repository checkers have examples that must fail; most run in the same CI job as the check.
- **[Upgrade reminder](../src/__tests__/bundledPiToolPromptWording.repo.test.ts)** (Copy). Prevents updating a dependency without reviewing the local change that relies on its exact wording. The test pins the reviewed version.

## Documentation

The first three run on every push, in the pre-push hook and in CI.

- **[Links and paths](ci-infrastructure.md#markdown-links)** (Copy). Prevents broken relative links and heading anchors, and file paths in `code` style that no longer exist. It does not check external sites. [Checker](../scripts/check_markdown_links.py).
- **[Size budgets](ci-infrastructure.md#documentation-byte-budgets)** (Adapt). Prevents guides, prompts and agent skills that grow until nobody, human or AI, reads them properly. Limits apply per file and per section. [Checker](../scripts/check_doc_budgets.py), [exceptions](doc-budgets.json).
- **[Decision records match the code](adr/README.md)** (Copy). Prevents a decision record that points to a file or symbol that no longer exists, or is missing from the index. [Checker](../scripts/check_adr_code_locations.py).
- **[Release notes](release-notes.md#close-time-checklist-for-agents)** (Copy). Prevents malformed release-note fragments. Each change adds its own small file, which avoids merge conflicts. The check runs only when fragments change, and cannot tell that one is missing. [Checker](../scripts/collect_release_note_fragments.py).
- **[Documented commands exist](../tools/pivan-harness/tests/test_reference_docs.py)** (Adapt). Prevents guidance that names a `pivan-harness` command or option that does not exist. The test compares it with the real `--help` output. Runs with the Python tests.
- **[Workspace template is complete](bundled-harness-skills.md#scaffold-ownership-and-drift)** (Adapt). Prevents a file in the shipped workspace template that is missing from its manifest, or listed there but deleted. CI runs it when the template changes. [Checker](../scripts/check_workspace_scaffold_drift.py).

## CI that cannot pass by accident

Owner for CI: [CI infrastructure](ci-infrastructure.md#required-ci).

- **[Protect the base branch](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)** (Copy). GitHub requires changes to `main` to go through a PR and blocks force pushes and deletion. These rules also apply to administrators.
- **[One required result](../scripts/required_ci.py)** (Adapt). Prevents a merge while a job is missing, cancelled, stale or skipped by mistake. `Required CI` always runs and checks that every expected job of this attempt succeeded, and that each skipped one was meant to be skipped. It is the only check `main` requires.
- **[Run only what changed, safely](../scripts/ci_path_classifier.py)** (Adapt). Prevents running every job on every push, without missing one that matters. A path it does not know, or an error, selects everything.
- **Compare with the last green `main`** (Adapt). Prevents a broken change hiding behind a newer push that cancelled its run. `main` checks everything since its last success.
- **[Reuse only proven results](../scripts/ci_feature_reuse.py)** (Idea). Prevents running the same tests again after a merge. Reuse needs an identical file tree and base; changes to CI, dependencies or tools always run again.
- **Time limits and read-only permissions** (Copy). Prevents jobs that hang, and workflow tokens that can change the repository.
- **[Pre-push mirrors CI](../scripts/pre_push_ratchet_scope.py)** (Adapt). Prevents waiting for CI to report something a laptop can find. The hook runs the same commands, picks them from the pushed files and reports all failures together.
- **[Clean local environment](ci-infrastructure.md#local-validation-environment)** (Idea). Prevents local results that depend on the developer's session settings.
- **[One build per checkout](development-testing.md#checkout-local-compiler-reuse-and-admission)** (Adapt). Prevents two builds overwriting each other's output. The second one is refused, not queued.

## Dependencies and supply chain

- **Install from the lockfile** (Copy). Prevents different dependency versions from one run to the next. `npm ci` fails when the lockfile and manifest disagree. _When: CI, local profiles, builds._
- **Exact Python tools** (Copy). Prevents unreviewed Python packages. Versions are pinned, only prebuilt wheels are allowed, and nothing is installed that is not listed. _When: CI, installer._
- **[Checksum for bundled Node.js](../scripts/prepare-bundled-node.sh)** (Copy). Prevents shipping a tampered or wrong Node.js download. _When: App build._
- **[Checksums for a patched dependency](../scripts/patch-bundled-claude-code.mjs)** (Copy). Prevents applying a local patch to code it was not written for. Both the original and the patched file must match a known hash. _When: App build._
- **[Bundled versions match](../scripts/prepare-bundled-pi-cli.sh)** (Adapt). Prevents shipping a different version of the bundled AI runtime than the one that was reviewed. The script also starts its shell parser once. _When: App build._
- **[Licence notices](../scripts/generate-third-party-notices.mjs)** (Adapt). Prevents shipping a dependency without its licence text, or notices that do not match the installed versions. _When: App build._
- **[Compatible Git for isolated fixtures](../scripts/prepare-ci-git.sh)** (Adapt). Prevents Python and Rust test jobs running with a Git older than the runtime minimum. Hosted jobs use the runner's Git if compatible or build from checksummed source, then verify the selected version. The harness's portable fixtures also fail on managed Git selection errors. _When: Hosted test setup and pytest fixture setup, respectively._
- **[Trusted Linux packages](ci-infrastructure.md#routine-linux-dependency-deadlines)** (Idea). Prevents CI hanging on, or silently trusting, a bad package mirror. Only known official sources are used; signature or hash errors never fall back. _When: CI, Rust jobs._

GitHub-owned actions use major version tags. The third-party Rust toolchain action uses a [full commit pin](ci-infrastructure.md#routine-push-topology-and-caches).

## Build, release and install

Owner: [Release runbook](release-notes.md#releaseversion-cut-runbook). Releases
are started by a person; these checks stop a bad one.

- **[Version consistency](../scripts/check-version-consistency.mjs)** (Copy). Prevents different version numbers in the npm, Tauri and Rust manifests. A push that only changes the version gets a stricter check that includes both lockfiles. _When: CI for frontend changes, app build._
- **[No demo code in the app](../scripts/check_no_demo_in_bundle.mjs)** (Copy). Prevents demo data or test helpers in the production bundle. It searches the built files for known markers. _When: Every production frontend build, including CI._
- **[Notices in the app](../scripts/check_notices_in_bundle.mjs)** (Copy). Prevents an app bundle with missing or outdated licence files. _When: App build, including nightly._
- **[Release helper](../scripts/release_full.py)** (Adapt). Prevents publishing from the wrong branch, from a dirty checkout or with a version mismatch. Changes need `--execute`; the default only prints the plan. _When: Release._
- **[Release artifact check](../scripts/verify_release_artifact.py)** (Adapt). Prevents shipping a package with the wrong signature, version, contents or scripts. It opens the package without running it. _When: Release; a runbook step that a person runs._
- **Published file check** (Copy). Prevents a download that differs from the verified build. `verify-published-assets` in the release helper compares GitHub's checksum with the local one. _When: Release; a runbook step that a person runs._
- **[One-line installer](../install.sh)** (Adapt). Prevents installing an incomplete or altered package. It accepts HTTPS only, requires exactly one matching file and verifies its checksum. The checksum comes from the same release, so it does not prove who made it ([decision](adr/0022-one-line-installer-verification.md)). _When: Install._

## AI agent and delivery controls

Pivan is built with AI agents, and it ships these controls to its users. They
refuse actions rather than check code.

- **[Tool boundary guard](tool-boundary-guard.md)** (Adapt). Prevents an agent reading private folders, scanning the whole disk, or switching branches in a shared checkout. It parses each shell command before it runs. It prevents accidents and is not a sandbox; it can be turned off per session.
- **[Checked merge](cli/source.md#foreground-pr-merge-and-primary-sync)** (Adapt). Prevents merging a commit other than the one reviewed, or one whose required checks are pending, skipped, failed or out of date. The caller names the exact commit.
- **[Safe base update](cli/source.md#pre-pr-task-base-sync)** (Idea). Prevents updating a branch with uncommitted work, or from the wrong base. Conflicts are left for review, never resolved automatically.
- **[Separate worktree per task](cli/source.md#source-setup-and-worktree-contracts)** (Adapt). Prevents parallel agents editing the same checkout.
- **[Workspace consistency audit](cli/task.md#workspace-validation-command)** (Adapt). `validate-harness` fails on invalid task IDs, malformed task records or repository catalogs, unsafe skill plugin references, and inconsistent generated summaries. [INDEX audit](cli/task.md#dependency-aware-index-audit-and-repair) distinguishes warnings on active progress drift from blocking errors; repair is explicit and limited to derived summaries.
- **[Creation packet checks](cli/task.md#creation-readiness-and-scoped-diagnostics)** (Adapt). On request before handing off a new task, `task-creation-check` checks the checklist, plan/checklist duplication, Kanban creation configuration and workspace-relative links, including heading anchors. `checklist verify`, `plan-checklist-lint`, `kanban-json-validate` and [repository catalog verification](cli/task.md#repository-catalog-verification) also run independently. A long Goal is a lint warning, not a refusal. [Summary sync](cli/task.md#summary-synchronization-and-guided-handoff) refuses an invalid checklist before writing derived progress.
- **[Start and successor admission](task-successors.md#operator-directed-coding-requests)** (Idea). At launch, task readiness, native consent or scoped delegation, exclusive ownership and Stop/Pause can each refuse a start. The chain validator rejects cyclic declarations; changing a link requires fresh approval of the affected snapshot. A valid packet alone cannot launch a worker.
- **[Safe close and reopen](cli/task.md#finalization-admission-and-recovery)** (Idea). At close, the helper refuses foreign writers, unsafe Git state and proven substantial generated output in the wrong scratch category without an exact recovery justification. It does not certify CI. [Reopen](cli/task.md#reopen-a-done-task) refuses a task with a live worker or an incomplete close.
- **[Exact lock recovery](cli/managed-git.md#explicit-index-lock-inspection-and-recovery)** (Adapt). Recovery refuses a possibly live Git index lock or one whose identity changed after inspection. It requires fresh confirmation bound to the exact checkout and lock.
- **[Safe storage removal](cli/storage.md#storage-cleanup-report-and-removal)** (Adapt). An explicit removal rechecks candidate status, use and path identity before deleting anything. Protected, busy or uncertain targets are kept; a report alone cannot authorize deletion.
- **[Exact-file publishing](cli/managed-git.md#explicit-workspace-maintenance-publication)** (Idea). Prevents an approved small edit carrying unrelated files to `main`.

The workspace validators run when requested or invoked by a managed operation.
The task, publishing and cleanup checks protect the user's Pivan workspace, not
this repository's CI.

## Written but not automatic

These exist and work only when someone runs them. No hook or CI job does.

- **Coverage:** `npm run test:coverage` measures frontend coverage. Nothing enforces a minimum.
- **Tool boundary against the real runtime:** [`smoke-tool-boundary.mjs`](../scripts/smoke-tool-boundary.mjs) and [`check-tool-boundary-roots.mjs`](../scripts/check-tool-boundary-roots.mjs). Unit tests for the guard do run in CI.
- **Bundled runtime smokes:** `npm run smoke:bundled-skills`, `npm run smoke:bundled-pi`, `npm run smoke:tool-log-origin` and [`smoke-claude-code-subscription.mjs`](../scripts/smoke-claude-code-subscription.mjs). They need the bundled runtime prepared first.
- **App smokes:** the [dev bridge recipes](dev-bridge.md#risk-selected-smoke-recipe) drive a real development app.
- **Objective-C compile check:** a [command in the testing guide](development-testing.md#pre-push-checks) for new Apple framework calls.

## What we do not check, and why

Checks that were removed or deliberately left out:

- **Python formatting.** Introducing a formatter now would rewrite nearly every Python file and raise recorded sizes for layout only. Ruff already lints for mistakes. Start new repositories with a formatter.
- **Prettier, ESLint and TypeScript in pre-push.** These run in CI. Adding them to the hook would slow pushes; recent CI failures did not come from Prettier or ESLint.

- **Exact wording of prompts, skills and docs.** Tests that pinned sentences broke on every rewrite without showing that anything was wrong. Links, commands and rendered prompts are checked instead ([#1704](https://github.com/eye1/pivan/pull/1704)).
- **Whether AI follows a changed instruction.** There is no always-on model evaluation for wording changes: answers vary, and each run costs money and review time. Consider one only for a serious failure that keeps coming back ([guidance](development-testing.md#tests-for-prompts-and-guidance)).
- **Rules lost while shortening a document.** A script that compared word lists was unreliable. The reviewer accounts for each removed rule in the diff ([#1908](https://github.com/eye1/pivan/pull/1908)).
- **Source text and CSS declarations as a stand-in for behavior.** A line that exists does not prove it runs. Tests exercise the behavior ([#1709](https://github.com/eye1/pivan/pull/1709)).
- **That removed features stay removed.** Tests guarding against old names only preserved history ([#1675](https://github.com/eye1/pivan/pull/1675), [#1677](https://github.com/eye1/pivan/pull/1677)).
- **Lines per production file in the frontend.** One byte limit for all languages replaced it ([#1495](https://github.com/eye1/pivan/pull/1495)).
- **Full test suites on macOS.** Linux CI already runs them. The nightly macOS run
  covers only what Linux cannot prove
  ([#1038](https://github.com/eye1/pivan/pull/1038)).
