# Harness architecture

Where code in `tools/pivan-harness/` belongs. The harness is organized as layers around its task-state rules, so a rule can be read and tested without Git, `gh`, files or processes, and an effect lives in one place. [Harness testing](harness-testing.md) owns how each layer is tested; [ADR 0023](adr/0023-harness-layers.md) records the decision.

Place new task-state rules in domain and new use cases in application, even when extending an existing command. Keep argument handling in the shell and new external mechanisms in adapters. Pure formatting of plain data may live in domain; the shell chooses the format and writes the output. You do not need to restructure unrelated legacy code first; move it in deliberate [migration slices](#migration-plan).

Keep task-state and workflow logic in `tools/pivan-harness/` under these layer rules. Use `scripts/` only for repository tooling, such as CI guardrails and routing, smoke drivers, and release and build helpers.

## Layers

| Layer           | Holds                                                                                                                                                                                                                                                                                                | Must not use                                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Domain**      | Task-state values and rules: Kanban and checklist parsing and validation, task IDs, merge and CI gates, retention policy, refusal kinds and their structured fields. Plain functions over plain data (`str`, `dict`, `dataclass`, `datetime` values); they return a result or raise a typed refusal. | Any effect: process, file, environment, clock, randomness, network, locks, `print`, `sys.exit`. Imports only other domain modules within the harness.     |
| **Application** | One use case per command or operation: gather facts, call domain decisions, apply effects in a fixed order, report uncertain outcomes. Effects go through adapters it imports or ports it is given.                                                                                                  | argparse, `sys.argv`, exit codes and output formatting. Direct `subprocess`, `fcntl` or `os.environ` access where an adapter already owns that mechanism. |
| **Adapter**     | One external mechanism each: Git and managed tools, `gh` and the provider API, durable files and descriptors, locks and fences, clock, process probes, canonical paths. Translates raw output into plain values.                                                                                     | Task-state policy (when to refuse, what wins, what a record means) beyond parsing its own mechanism's output. Calls into application or shell code.       |
| **CLI shell**   | Process entry: `cli.py`, `app_interface.py` and each command script's `main`. Parses arguments, selects the use case and output format, writes output, maps outcomes to exit codes.                                                                                                                             | Decisions beyond argument shape and outcome-to-exit mapping. In-process loading of another command script.                                                |

Not every operation needs every layer. A read-only command can be a shell over one adapter and a domain function. A rule with one caller can be a function in an existing domain module. Add a port (a parameter or small protocol the application receives instead of importing an adapter) only where a test needs to substitute the effect, not one per dependency. Do not add a separate model where the domain value or wire dictionary already serves.

## Dependency direction

Dependencies point inward: shell → application → domain, shell → adapter, application → adapter, adapter → domain. Domain and application may import their peers; adapters may import other adapters for a lower mechanism (a worktree owner record uses durable writes) but never application or shell code. No layer imports outward.

An edge counts whether it is a static `import`, an in-process load through `importlib.util.spec_from_file_location` or `runpy.run_path`, or an attribute fetched from such a module. Running another command as a child process is not a dependency edge: it shares no code or state, and the child applies its own layers. Prefer a child process when the callee is a command with its own locks and output; prefer importing a domain or adapter module when the caller needs a value.

A command script is a shell. When two commands need the same rule, move that rule to a domain module both import; do not load one `rh-*.py` from another to reach its functions. Only the two entry points, `cli.py` and `app_interface.py`, may load one another. When an entry point selects a command script, it runs that script as a child process rather than loading it in process.

## Shared helpers

Shared helper modules are placed by what they do, not by how many callers they have:

- **Domain:** rule and value modules with no effects, for example `required_hosted_checks`, `remote_ci_attempts`, `checklist_progress`, `kanban_classification`, `task_retention_policy`.
- **Adapter:** mechanism modules, for example `managed_tools` and `git_index_lock` (Git), `branch_health_provider` (`gh`), `atomic_write` and `task_resource_fence` (files and fences), `worktree_paths` and `repository_paths` (canonical paths).
- **Application:** modules that sequence effects for one or more commands, for example `kanban_transition` (the canonical Kanban writer) and the retention planners.

A module that mixes layers is declared at the outermost layer its code needs today. Extract inner code into a module of the appropriate layer rather than relabelling a mixed module. A module with its own `if __name__ == "__main__"` entry keeps that entry as a thin shell around its layer.

## Declaring membership

Layer membership is declared, not inferred from folders, so the flat layout, the dash-named command scripts and every path that packaging, `cli.py` `COMMANDS`, `PIVAN_HARNESS_RUNTIME_ROOT` loading and CI scripts rely on stay as they are. Folder moves, packages or renames are separate decisions; the layer model does not require them.

[`tools/pivan-harness/harness-layers.json`](../tools/pivan-harness/harness-layers.json) is the membership record. It names each family's layer and members by file stem (`rh-task-pr-merge`, `kanban_transition`). Every Python module under `tools/pivan-harness/` outside `tests/` and `__pycache__/` belongs to exactly one family. Declare a new or split module in the same change that adds it. A layer change is reviewed with the code that justifies it.

## Effect sequencing

The order of effects is behavior. Git, `gh` and file effects, lock acquisition and release, and the race windows between them stay in the order they have, whatever layer the code moves to. A migration never reorders effects, never merges two effects into one, never splits a locked section and never turns an observed uncertain outcome into a replayed one ([ADR 0020](adr/0020-uncertain-effects-are-observed-not-replayed.md)).

Extract a decision only when it can run on facts gathered before it without changing when they are gathered. A one-line condition that sits between two dependent effects (check the result of a push, then fetch) stays in the application step; moving it out adds a second place to read for no test gain. A migration slice can leave legacy sequencing in place until its application module is ready.

## Enforcement

[`scripts/check_harness_layers.py`](../scripts/check_harness_layers.py) runs in hosted CI and the nonempty local CI profiles. It checks declarations, dependency direction, in-process loads between shells and direct effect imports and calls in domain code. It reads syntax without executing harness code or tracking effects through calls. A load whose target cannot be resolved from that syntax is a violation; an existing exception for a computed load lists its possible targets, which are checked as ordinary dependencies.

The manifest baseline names existing violations by rule, source and target, with a reason for each. The check fails for a violation not in the baseline or for a baseline row that no longer matches. Fixes remove their rows in the same PR; new code follows the rules rather than expanding the baseline.

The manifest's byte-size records cover every shell module, including the two entry points, and a fixed cohort of application and adapter modules with domain code inside. The check requires a record for each shell (including new commands) and rejects records for removed or uncovered modules. A covered file must match its recorded size on disk exactly. Lower the record in the same PR that shrinks the file; remove it if the file leaves coverage. An application or adapter record can retire when its rule extraction is complete; do not extend that cohort. Any increase requires a reviewed manifest edit and a new reason explaining why the file must grow.

Run `python3 scripts/check_harness_layers.py --report` (add `--json` for machine-readable output) to see each layer's byte share, baseline rows by rule, flagged modules and progress against the dated targets in the manifest. Target misses never fail CI. The report's syntax-based estimates flag:

- **Domain inside:** a non-domain module with at least 3,000 pure function bytes and at least 25% of its function bytes classified as pure.
- **Use case inside:** a non-entry shell module with at least 8,000 effectful function bytes.
- **CLI inside:** a non-shell module whose source contains both `argparse` and `ArgumentParser`.

Function size includes decorators. The report estimates effects using recognizable calls and propagation through simple call chains; the estimates guide migration, not correctness or policy enforcement.

## Migration plan

Follow the slices in order. The manifest owns the milestone limits; the table gives each slice's prerequisites and expected contribution. Shell byte savings and flag changes are estimates. Allow one PR and one hosted CI repair round per slice.

| Order | Slice and modules                                                                                                                   | Needs         | Expected change                                                         |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------- |
| 1     | Start records: `rh-task-start`, `rh-task-ready`, `rh-task-successor`, `rh-task-create-session`, `rh-models`                         | —             | Up to 11 baseline rows and 2 use-case-inside flags cleared              |
| 2     | Friction scan: `rh-pi-session-friction-scan`                                                                                        | —             | ~40 KB out of shell; 1 domain-inside and 1 use-case-inside flag cleared |
| 3     | Task index: `rh-sync-progress`, `rh-index-audit`                                                                                    | —             | 1 baseline row, 1 domain-inside and 2 use-case-inside flags cleared     |
| 4     | Finalize gates: `rh-task-finalize`, `task_completion`                                                                               | Start records | 1 use-case-inside flag cleared                                          |
| 5     | Remote CI records: `rh-kanban-remote-ci`, `rh-task-pr-outcomes`, `remote_ci_observation`                                            | —             | 2 baseline rows, 2 domain-inside and 1 use-case-inside flag cleared     |
| 6     | Remaining task-stub creation: `rh-create-task-stub`, `rh-reserve-task-id`                                                           | Start records | ~75 KB out of shell; 3 baseline rows and 1 use-case-inside flag cleared |
| 7     | CI wait: `rh-task-ci-wait`                                                                                                          | —             | 1 domain-inside flag cleared                                            |
| 8     | Audits: `rh-dev-process-audit`, `rh-worktree-audit`                                                                                 | —             | 1 baseline row and 2 use-case-inside flags cleared                      |
| 9     | Source setup: `rh-task-source-setup`, `task_source_identity`                                                                        | —             | 1 use-case-inside flag cleared                                          |
| 10    | Workspace publishing: `rh-workspace-publish`                                                                                        | —             | 1 use-case-inside flag cleared                                          |
| 11    | Remaining command scripts: `rh-task-reopen`, `rh-create-epic`, `rh-validate-harness`, `rh-task-pr-merge`, `rh-kanban-json-validate` | —             | 1 baseline row, 1 domain-inside and 5 use-case-inside flags cleared     |
| C+    | Direction rows: `local_smoke_evidence`, `repo_catalog`, `task_retention`, `task_retention_compat`, `task_retention_policy`          | —             | Last 5 baseline rows cleared                                            |
| 12    | Storage: `storage_*`, `rh-storage-*`                                                                                                | —             | 2 domain-inside flags cleared                                           |
| 13    | CI use-case rules: `pr_change_size`, `branch_health*`, `repo_ci_expectations`, `repo_catalog`                                       | —             | 6 domain-inside flags cleared                                           |
| 14    | Origin branches: `task_retention_branches`                                                                                          | —             | 1 domain-inside flag cleared                                            |
| D+    | Kanban transition rules and CLI entry: `kanban_transition`                                                                          | —             | 1 domain-inside and 1 CLI-inside flag cleared                           |

Keep the thin CLI entries in `git_index_lock`, `task_source_identity`, `task_worktree_preflight`, `worktree_paths` and `repository_paths`: their paths are contracts for shell scripts, bootstrap or release verification. Scratch categories, worktree retention and Git index lock have no target slices; revisit them when the affected code needs a change.
