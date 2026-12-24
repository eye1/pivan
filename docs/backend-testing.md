# Rust backend testing

Test each behavior at the cheapest level that can prove it. [Test placement](backend-architecture.md#test-placement) owns where test code lives; [Validation](development-testing.md#validation) owns which checks to run.

## One test level per layer

| Layer                             | Test level                                                                                                         | What to prove                                                                                                                                                                                     | Leave out                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `pivan-domain`                    | In-process tables in the owner's `tests.rs`                                                                        | Accepted and refused cases, asserting the returned value or error for each named row                                                                                                              | Effects and adapter fixtures                                            |
| `pivan-application`               | In process with fake ports that return prepared facts                                                              | Effect order, the next decision after success, refusal, partial failure or an uncertain result, and what is reported                                                                              | Real adapters, waits, and fakes that pretend to exercise a race or lock |
| Outer adapters (`src-tauri/src/`) | Small connected tests against real files and descriptors, a fixture Git repository, or the recording `gh` fake     | Real output parsing, refusal of unsafe input, safety of the adapter mechanism (such as no-follow, atomic replacement, lock exclusion or partial-effect recovery), and one wiring path per command | Rules already covered at an inner level                                 |
| Composition and transport         | A few end-to-end tests, such as [`transport/tests.rs`](../src-tauri/src/transport/tests.rs) and `*_story_tests.rs` | Command registration, wire shape and cross-capability stories                                                                                                                                     | Per-rule cases                                                          |

## Mixed outer files and filesystem review

Use [`TaskWorld`](../src-tauri/src/test_support/task_world.rs) for new outer tests
that need an epic/task folder tree. Migrate hand-written task-folder fixtures when
you touch their tests, keeping deliberately raw or malformed inputs literal.

Validation that exercises persisted workspace selection must use an isolated
`HOME` and, when needed, a fixture for the resolved account home. Never write the
developer's real saved selection.

When an outer module mixes pure logic and effects, test the pure functions directly in process in the outer crate, as [`pi_live/measurement/tests.rs`](../src-tauri/src/pi_live/measurement/tests.rs) does. Use real files only to test the mechanism.

In review, check that an outer test using the real filesystem exercises an outer function that performs a filesystem effect. Writing a temporary transcript just to supply facts to a projection does not count: fixture setup is not the mechanism under test. Put that case in process instead.

## Core test purity

Domain and application tests must stay effect-free. The [core-source check (`check_core_sources`)](../scripts/check-rust-backend-guardrails.py) scans external test modules as well as production files for effect markers.

## Retirement rule

When a module or behavior is removed, delete its obsolete tests in the same PR rather than adding one-time tombstone assertions; reserve permanent negative assertions for genuine ongoing invariants ([clean-code](../src-tauri/harness-skills/.agents/skills/clean-code/SKILL.md#tests-and-feedback)).

When code moves inward, replace any outer real-filesystem test that only re-proves the moved rule with a test at the new level in the same PR. Keep the tests for behavior the adapter still owns. For example, after a transcript projection moves inward, the adapter still owns reading the real file, line numbers and handling malformed lines, not each projection branch.

In the PR, name the test that now owns each removed protection. A regression for a domain incident belongs in a row of the owner's test table. Moving a test file without changing what it proves is not retirement.

Use 10–30% of the estimated reduction in test bytes as a planning expectation per slice, not a completion threshold. Bytes moved alone do not complete a slice; the tests must prove the right behavior at the new level.
