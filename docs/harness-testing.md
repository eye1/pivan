# Harness testing

How tests for `tools/pivan-harness/` are written. The goal is protection per byte: each behavior is proven once, at the cheapest level that can prove it, so the suite stays small enough to read and fast enough to run on every change. [Validation](development-testing.md#validation) owns which suites to run; this guide owns how harness tests are shaped.

## 1. Separate decisions from effects

A harness command gathers facts (Git, `gh`, files), decides, then applies effects. Keep the decision in a plain function that takes plain data and returns a plain result or raises a typed refusal. The command shell gathers the facts, calls the decision and applies the effects in the existing order.

- Extract a decision only when doing so leaves the order of Git, `gh` and file effects unchanged. A race window is part of the behavior.
- If a decision cannot be separated without reordering effects, leave it in the shell and keep an end-to-end test for it.

`rh-task-pr-merge.py` (`check_provider_pr`, `merge_gates`, `fetch_receipt`, `exit_code`) and `rh-create-task-stub.py` (`classify_stub_worktree`, `after_unlanded_push`, `pending_request_issue`) show the shape.

## 2. Test decisions in process, in tables

Test each decision with `pytest.mark.parametrize` rows on plain dicts or tuples. Give each row a readable case name, cover the accepted rows as well as the refusals, and assert the returned value or refusal type and its structured fields. A table row costs a line and runs in microseconds; prefer adding a row to adding a test.

Inject clocks and sleeps (`FakeClock`) rather than waiting. Patch the module's own `run` only to supply a command result; never mock `subprocess` or Git in place of a real race, lock or recovery test.

## 3. Keep a few real end-to-end tests per command

Run the real script through a real Git repository and the recording fake `gh` for:

- argument wiring and one success path;
- every safety, race, lock, partial-effect and recovery behavior that an in-process test cannot reproduce, such as concurrent publishers, an uncertain push, pending reconciliation, a held index lock, a merged-but-unsynced exit 2 or a changed origin.

Each test builds its own repository from the shared seed copies; never share a mutable repository between tests. Assert the exit code, the parsed JSON and the effects (refs, files, recorded `gh` argv), not prose.

Test a command's policy in that command's own test file. A dispatcher test such as `test_cli.py` keeps one public dispatch case per command family, not the family's policy.

## 4. Assert structure; check wording once

Operator-facing text is checked in one `test_operator_wording` table per command, with one row per refusal kind that an operator or agent acts on. No other test matches stderr or message text. When wording changes, one row changes.

## Shared kit

`tests/agent/harness_kit.py` provides the repository factory (`init_repo_with_remote`, built on `fixture_git` seeds), the Bash exec-proxy recorder (`recording_proxy`, `recorded_calls`), the CLI runner (`cli`, which parses JSON output) and the race and contention environments. Use it instead of copying `git`, `run` and `setUp` helpers into a new file; add a helper to the kit when a second test file needs it.

## Retirement rule

When a module is rewritten or removed, its tests are rewritten or removed in the same PR. A regression test for an incident becomes a row in the relevant decision table, or a case in the existing end-to-end test, rather than a new standalone test. Removing a duplicate is fine when another test still owns the protection; say which one in the PR.
