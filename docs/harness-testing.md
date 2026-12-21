# Harness testing

How tests for `tools/pivan-harness/` are written. The goal is protection per byte: each behavior is proven once, at the cheapest level that can prove it, so the suite stays small enough to read and fast enough to run on every change. [Validation](development-testing.md#validation) owns which suites to run; [harness architecture](harness-architecture.md) owns the layers and where code goes; this guide owns how each layer is tested.

## Keep Python tests separate from production

Under `tools/pivan-harness/` and `scripts/`, put tests and support code in `tests/`, `__tests__/`, `test-fixtures/`, `fixtures/` or `test_support/`, or in `conftest.py`, `test_*.py` or `*_test.py`. Top-level `scripts/smoke_*.py` drivers are also test-side; `scripts/dev_smoke_*.py` are production.

Production modules must not import `pytest`, `_pytest` or `unittest`, or subclass a `*TestCase` base. A module with a module-level `pytest_*` hook may import `pytest` but must not define test functions, test classes or pytest fixtures. A function name alone does not make ordinary code a test.

Production must not import a module found only on the test side, add test-side paths to `sys.path`, or load test-side Python files in process. Passing a test path to a child process is allowed. `python3 scripts/check_harness_layers.py` checks imports and statically identifiable load paths without executing source.

## One test level per layer

| Layer       | Test level                                                                                                                 | Must prove                                                                                                                                                             | Must not use                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Domain      | In process, `pytest.mark.parametrize` tables                                                                               | Every accepted and refused case of the rule, with the returned value or refusal type and its structured fields                                                         | Processes, repositories, temp files, real clocks, environment reads                        |
| Application | In process, with fake ports or patched adapter calls that return prepared facts                                            | The order of effects, the choice after each scripted outcome (success, refusal, partial failure, uncertain result) and what is reported                                | Real Git or `gh`, sleeps, a fake that implements a race or lock it cannot actually exhibit |
| Adapter     | Small focused tests against the real mechanism: a real Git repository, real files and descriptors, the recording fake `gh` | Parsing of real output, refusal of malformed or unsafe input, and the mechanism's own safety (no-follow, atomic replace, lock exclusion)                               | Task-state rules; those are domain cases                                                   |
| CLI shell   | A few end-to-end runs of the real script through a real repository                                                         | Argument wiring, one success path per command, exit codes and JSON shape, and every race, lock, partial-effect or recovery behavior that only real processes can prove | Re-proving domain or application cases through the process                                 |

A behavior that a lower level proves is not proven again above it. When a module still mixes layers, test each part at its own level: its rules in tables, its sequencing with prepared facts, and only the rest end to end.

## Domain: tables

Give each row a readable case name and cover the accepted rows as well as the refusals. A table row costs a line and runs in microseconds; prefer adding a row to adding a test. `task_pr_merge_rules.py` (`check_provider_pr`, `merge_gates`, `fetch_receipt`, `exit_code`) and `task_stub_rules.py` (`classify_stub_worktree`, `after_unlanded_push`, `pending_request_issue`) show the shape.

## Application: prepared facts

Pass the facts the step would gather as plain values, or patch the module's own adapter call (for example its `run` or `git` helper) to return a prepared result. Script partial failures by returning a refusal or raising the adapter's error at a chosen step, then assert which effects were requested, in what order, and what the step reported. Inject clocks and sleeps (`FakeClock`) rather than waiting.

A prepared fact replaces a command result, never a race. Never mock `subprocess` or Git in place of a real race, lock or recovery test; those stay at the CLI level. A decision that stays between dependent effects ([effect sequencing](harness-architecture.md#effect-sequencing)) keeps an end-to-end test rather than a table.

## Adapter and CLI: real processes

Each test builds its own repository from the shared seed copies; never share a mutable repository between tests. Assert the exit code, the parsed JSON and the effects (refs, files, recorded `gh` argv), not prose.

Test a command's policy in that command's own test file. A dispatcher test such as `test_cli.py` keeps one public dispatch case per command family, not the family's policy.

Keep end to end, per command:

- argument wiring and one success path;
- each safety, race, lock, partial-effect and recovery behavior that an in-process test cannot reproduce, such as concurrent publishers, an uncertain push, pending reconciliation, a held index lock, a merged-but-unsynced exit 2 or a changed origin.

## Timing-sensitive tests

Hosted CI runs the harness suite with four workers on four vCPUs, so a child process can start seconds later than on an idle laptop. A test that coordinates with another process or thread must wait for the state it asserts, not for a proxy that happens to arrive first when the machine is idle. These rules also apply to Rust tests that start processes or threads.

- **Signal only after the state.** A child prints `ready`, or creates a marker file, only after everything the test then reads is complete. Write files to a temporary name and rename them into place. Otherwise, poll for the asserted content, not for existence.
- **Outer timeouts are hang guards.** A subprocess `timeout=`, `communicate(timeout=...)` or poll deadline around a command protects against hangs; it is not an assertion. Give it generous headroom (60 s is the convention). Assert the command's own budget from its reported result, such as elapsed seconds.
- **No fixed sleep as synchronization.** Wait for the condition with a bounded poll, a pipe read, a barrier or a channel. A sleep is fine only to show that something does not happen, or to age a clock-granular value such as an mtime.

To prove a busy-writer refusal, do not wait out the real writer budget: patch `git_mutation_lock.time` with `FakeClock` in process, or pass `harness_kit.lock_clock_env` to a CLI child and assert `lock_clock_waits`. One public test keeps the real wait.

To prove a race fix, widen the gap with a temporary injected delay in the fixture: the test must fail before the fix and pass after it. [Frontend testing](frontend-testing.md#timing-sensitive-tests) owns asynchronous UI effects.

## Fake GitHub for harness smoke

For source harness CLI or app-operation smoke, putting a fake `gh` on the caller's `PATH` is not enough: `runtime_context.execution_environment()` prepends fresh managed adapters, which take precedence. Run the source entry point in the same Python process as the test-only `pinned_fake_gh` context manager:

```python
import app_interface
from fixtures.pinned_fake_gh import pinned_fake_gh
from harness_kit import fake_gh, recorded_calls

fake = fake_gh(tmp_path / "bin", scripted_replies, log)
with pinned_fake_gh(fake):
    response = app_interface.respond(request, version="test")
assert response["ok"]
assert recorded_calls(log) == expected_argv
```

Use a disposable workspace and an absolute, executable, non-symlink fake that supplies the expected replies; use `cli.main(args)` instead for CLI commands. The helper keeps managed `git` and checks that the new `gh` adapter resolves to the fake before dispatch. Invalid paths or a failed check stop the invocation without trying another `gh`. Assert the recorder's arguments as well as the operation result; see the [`remote-ci.observe` example](../tools/pivan-harness/tests/agent/test_pinned_fake_gh.py).

The patch is local to this process and restored on exit. Don't launch a new harness process or overlap unrelated invocations inside the context. This pins `gh`, not other provider transports; choose a scenario that uses `gh` and cannot make live network calls through another path.

## Assert structure; check wording once

Check operator-facing wording in one `test_operator_wording` table per command, with one row per refusal kind that gives the operator or agent a distinct next action. Other tests assert exit status, typed reasons, parsed fields or effects. A `reason` field is structural only if it carries a stable code, not prose. Fixture data passed through unchanged, protocol records and redaction are behavior, not wording pins.

Do not replace a check for a distinct refusal, a recovery step or a race with a generic nonzero exit. If prose is the only witness and the change is test-only, leave the check in place and record the missing structural witness. For shipped Markdown, follow [Tests for prompts and guidance](development-testing.md#tests-for-prompts-and-guidance); put command and option references in the shared source CLI scan, not in command policy tests.

## Shared kit

Use [`harness_kit`](../tools/pivan-harness/tests/agent/harness_kit.py) for new tests that need real files, Git, a CLI process or a fake GitHub command. Migrate remaining private setup when you touch an existing test, keeping deliberately raw inputs intact. Keep pure rule tests and prepared provider facts in process.

- Use `build_workspace` and `build_task` for ordinary fixtures. The task builder starts from the real stub, validates the checklist and Kanban, and writes the epic's task index. Pass the state the test needs rather than copying the default board. Use `write_raw` or an explicit edit after building when malformed or legacy bytes are the input under test. Catalog tests use `write_repo_catalog` for reviewed setup and raw writes for deliberately invalid setup.
- Use `init_repository` or `init_repo_with_remote` for disposable Git. Use `run`, `git` and `cli` for subprocesses; `cli` also parses JSON stdout. Supply the test's workspace explicitly and use `isolated_env` for deliberate environment overrides, not a copy of the active session environment. Keep real process handles when the test itself observes cancellation or a race.
- Use `fake_gh` and `recorded_calls` for subprocess provider replies and argument assertions. Apply [the pinning recipe](#fake-github-for-harness-smoke) at a source CLI or app boundary, or use `pinned_cli_driver` for a disposable CLI subprocess. Add shared helpers when a second test file needs the same setup.

## Retirement rule

When a module is rewritten or removed, its tests are rewritten or removed in the same PR—do not add one-time tombstone assertions for removed behavior; keep permanent negative tests for genuine ongoing invariants ([clean-code](../src-tauri/harness-skills/.agents/skills/clean-code/SKILL.md#tests-and-feedback)). When code moves to an inner layer, its process tests are replaced by tests at the new level in the same PR, keeping only the cases the CLI level still owns. A regression test for an incident becomes a row in the relevant decision table, or a case in the existing end-to-end test, rather than a new standalone test. Removing a duplicate is fine when another test still owns the protection; say which one in the PR.
