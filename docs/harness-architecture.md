# Harness architecture

Where code in `tools/pivan-harness/` belongs. The harness is organized as layers around its task-state rules, so a rule can be read and tested without Git, `gh`, files or processes, and an effect lives in one place. [Harness testing](harness-testing.md) owns how each layer is tested; [ADR 0023](adr/0023-harness-layers.md) records the decision.

The model applies to new code and to code a change already touches. Existing modules move only in deliberate migration slices; a change that adds to a module does not have to restructure it first.

## Layers

| Layer           | Holds                                                                                                                                                                                                                                                                                                | Must not use                                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Domain**      | Task-state values and rules: Kanban and checklist parsing and validation, task IDs, merge and CI gates, retention policy, refusal kinds and their structured fields. Plain functions over plain data (`str`, `dict`, `dataclass`, `datetime` values); they return a result or raise a typed refusal. | Any effect: process, file, environment, clock, randomness, network, locks, `print`, `sys.exit`. No import from another layer.                             |
| **Application** | One use case per command or operation: gather facts, call domain decisions, apply effects in a fixed order, report uncertain outcomes. Effects go through adapters it imports or ports it is given.                                                                                                  | argparse, `sys.argv`, exit codes and output formatting. Direct `subprocess`, `fcntl` or `os.environ` access where an adapter already owns that mechanism. |
| **Adapter**     | One external mechanism each: Git and managed tools, `gh` and the provider API, durable files and descriptors, locks and fences, clock, process probes, canonical paths. Translates raw output into plain values.                                                                                     | Task-state policy (when to refuse, what wins, what a record means) beyond parsing its own mechanism's output. Calls into application or shell code.       |
| **CLI shell**   | Process entry: `cli.py`, `app_interface.py` and each command script's `main`. Parses arguments, selects the use case, renders JSON or text, maps outcomes to exit codes.                                                                                                                             | Decisions beyond argument shape and outcome-to-exit mapping. In-process loading of another command script.                                                |

Not every operation needs every layer. A read-only command can be a shell over one adapter and a domain function; a rule with one caller can stay a function in its caller's file until a second caller needs it. Add a port (a parameter or small protocol the application receives instead of importing an adapter) only where a test needs to substitute the effect, not one per dependency. Do not add a separate model where the domain value or wire dictionary already serves.

## Dependency direction

Dependencies point inward: shell → application → domain, shell → adapter, application → adapter, adapter → domain. Domain imports nothing from the harness. Adapters may import other adapters for a lower mechanism (a worktree owner record uses durable writes) but never application or shell code. No layer imports outward.

An edge counts whether it is a static `import`, an in-process load through `importlib.util.spec_from_file_location` or `runpy.run_path`, or an attribute fetched from such a module. Running another command as a child process is not a dependency edge: it shares no code or state, and the child applies its own layers. Prefer a child process when the callee is a command with its own locks and output; prefer importing a domain or adapter module when the caller needs a value.

A command script is a shell. When two commands need the same rule, move that rule to a domain module both import; do not load one `rh-*.py` from another to reach its functions. The two entry points, `cli.py` and `app_interface.py`, may load each other and select command scripts; that selection is their job.

## Shared helpers

Shared helper modules are placed by what they do, not by how many callers they have:

- **Domain:** rule and value modules with no effects, for example `required_hosted_checks`, `remote_ci_attempts`, `checklist_progress`, `kanban_classification`, `task_retention_policy`.
- **Adapter:** mechanism modules, for example `managed_tools` and `git_index_lock` (Git), `branch_health_provider` (`gh`), `atomic_write` and `task_resource_fence` (files and fences), `worktree_paths` and `repository_paths` (canonical paths).
- **Application:** modules that sequence effects for more than one command, for example `kanban_transition` (the canonical Kanban writer) and the retention planners.

A module that mixes layers is declared at the outermost layer its code needs today. Its inner code is extracted into a new module of the inner layer when a change needs it; the existing module is not relabelled. A module with its own `if __name__ == "__main__"` entry keeps that entry as a thin shell around its layer.

## Declaring membership

Layer membership is declared, not inferred from folders, so the flat layout, the dash-named command scripts and every path that packaging, `cli.py` `COMMANDS`, `PIVAN_HARNESS_RUNTIME_ROOT` loading and CI scripts rely on stay as they are. Folder moves, packages or renames are separate decisions; the layer model does not require them.

A module's layer is decided by the placement rules above. Until the layer check below exists, a change that adds or splits a module names the module's layer in its PR description. The check adds the single declaration: one reviewed JSON manifest in which each entry names a family, its layer and its modules by file stem (`rh-task-pr-merge`, `kanban_transition`), and every production Python module under `tools/pivan-harness/` belongs to exactly one family. From then on a new module joins the manifest in the change that adds it, and moving a module between layers is a manifest edit reviewed with the code that justifies it.

## Effect sequencing

The order of effects is behavior. Git, `gh` and file effects, lock acquisition and release, and the race windows between them stay in the order they have, whatever layer the code moves to. A migration never reorders effects, never merges two effects into one, never splits a locked section and never turns an observed uncertain outcome into a replayed one ([ADR 0020](adr/0020-uncertain-effects-are-observed-not-replayed.md)).

Extract a decision only when it can run on facts gathered before it without changing when they are gathered. A one-line condition that sits between two dependent effects (check the result of a push, then fetch) stays in the application step; moving it out adds a second place to read for no test gain. Sequencing itself is application code and may stay in the command script until a slice gives it its own module.

## Enforcement

Review enforces these rules; there is no mechanical layer check yet. A layer check added for them must be lexical and baseline-ratcheted: it reads the manifest and every production module's imports and in-process loads, and fails on an outward edge, a load between command scripts, or an effect import or call in a domain module, unless that violation is in its baseline. The baseline names each existing violation by module pair; a slice that fixes one removes its entry, and a new entry needs the same review as a manifest move. It runs with the other repository guardrails in hosted CI and `scripts/local-full-ci.sh`.
