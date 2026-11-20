# Evidence — Pivan harness CLI and command manifest

← [Pivan harness CLI and command manifest](../pivan-harness-cli.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Caller and dependency cutover

Current live callers are workspace `AGENTS.md`, `.agents/skills/**`, retained hygiene command docs, `.githooks/pre-push`, setup/schema/hygiene docs, Pivan startup readiness/local Check Rust callers, scaffold drift logic, and the workspace script-test workflow. They migrate to `pivan-harness`; historical task evidence remains untouched.

Workspace-bound runtime helpers may read/write only the selected workspace.
`smoke-evidence` (formerly `pr-smoke-assets`, still accepted as an alias) is explicitly source-worktree-bound as documented above. Sibling helper invocation resolves through `PIVAN_HARNESS_RUNTIME_ROOT`, never through `<workspace>/scripts`. Workspace validity is `AGENTS.md` + `README.md` + `epics/`; a scripts directory is not a marker.

`task-source-setup` is the preferred model-facing setup path for task source work. It resolves a single epic source repo from `repos.json` or an explicit `--repo`, calls `task-worktree`, creates/reuses the workspace-root `tmp/<epic-id>/<task-id>/source-worktree` alias, upserts canonical Kanban repository metadata, appends trace evidence, and prints a short copy-safe `git -C "$PIVAN_TASK_SCRATCH/source-worktree" ...` command.

`task-scratch path <task-path> [--create] [--category evidence|disposable]` resolves canonical root scratch and `task-scratch hygiene <task-path>` reports it read-only; the legacy migration subcommands and `preserve` were removed in T1743 (see [task scratch](../task-scratch.md)).

The internal worktree helper (reached through `task-source-setup`) is the sole creator contract for all repositories. It defaults to `~/Library/Application Support/com.pivan.app/worktrees/<normalized-repo>/<normalized-task-or-branch>`, honors `PIVAN_WORKTREE_ROOT`/`--root`, creates root and repository `.metadata_never_index` markers before descendant content. The legacy direct-parent override and leftover deletion were removed in T1743 (read-only `--list-leftovers` remains internal; disposal is scheduler-owned). The worktree audit requires a local `.git` marker and canonical Git registration, reports ignored/upstream/ahead/size facts, and is read-only (removal and migration-plan options were removed in T1743); it never treats parent-repository discovery as proof that an unregistered directory is a worktree.
