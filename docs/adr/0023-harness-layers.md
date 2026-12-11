# 0023. The Python harness is layered around its task-state rules

Related guides: [harness architecture](../harness-architecture.md), [harness testing](../harness-testing.md).

## Context

`tools/pivan-harness/` is organized by command: one script per command plus flat shared helpers. Most modules mix argument handling, task-state rules and Git, `gh` and file effects, so a rule can usually be tested only by running the command against a real repository. The suite has grown to about 1.7 test bytes per production byte, much of it real-process tests of rules that need no process. The command layout itself cannot change cheaply: packaging, `cli.py` `COMMANDS`, `PIVAN_HARNESS_RUNTIME_ROOT` loading and CI scripts rely on the paths, and the dash-named command scripts are loaded by file path rather than imported.

## Decision

- The harness has four layers: domain, application, adapter and CLI shell. Dependencies point inward, and running a command as a child process is not a dependency.
- Layer membership is declared, not expressed in folders. Existing paths stay; a module is declared at the outermost layer its current code needs, and inner code is extracted into new modules rather than relabelling old ones.
- Each layer has one test level, so each behavior is proven once at the cheapest level that can prove it.
- Effect order, lock scope and race windows never change during a migration. A decision is extracted only when it can run on facts gathered before it; a condition between dependent effects stays in the application step.
- Not every operation needs every layer, a port or its own model.
- The dependency check is lexical and baseline-ratcheted, because in-process `spec_from_file_location` and `runpy` loads and dash-named scripts are invisible to package-based import linters. A separate byte-size ratchet forces growth in covered modules to be made explicit in review. Architecture targets measure progress without gating CI.
- Rejected: one merged architecture-and-testing guide (the two change for different reasons); a harness section in the Rust backend guide (that guide owns the Rust crates and keeps harness policy out); moving files into layer folders first (breaks the path contracts above for no behavior gain).

## Consequences

- The [placement rules](../harness-architecture.md) apply even when extending a legacy command. Existing modules move in [deliberate slices](../harness-architecture.md#migration-plan), each paired with its test rewrite.
- The [layer check](../harness-architecture.md#enforcement) enforces membership, dependency and exact-size constraints in CI. The same check has an advisory report for progress against the migration targets.

## Code location

- `tools/pivan-harness/harness-layers.json`
- `scripts/check_harness_layers.py`
- `tools/pivan-harness/runtime/agent/rh-task-pr-merge.py` — `check_provider_pr`, `merge_gates`, `fetch_receipt`, `exit_code`
- `tools/pivan-harness/runtime/agent/rh-create-task-stub.py` — `classify_stub_worktree`, `after_unlanded_push`, `pending_request_issue`
- `tools/pivan-harness/runtime/agent/required_hosted_checks.py`
- `tools/pivan-harness/runtime/agent/task_retention_policy.py` — `terminal_generation`, `current_closure`
- `tools/pivan-harness/runtime/agent/kanban_schema.py` — `validate`
- `tools/pivan-harness/runtime/agent/terminal_gate_facts.py` — `owner`
