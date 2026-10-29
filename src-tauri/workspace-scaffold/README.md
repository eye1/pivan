# Pivan Workspace

This workspace was scaffolded by Pivan. It contains file-backed task state, operational skills, a seeded harness-improvements epic, and local git history. Pivan startup owns workspace selection, clone, and scaffold creation after explicit operator review/confirmation; this workspace does not carry a separate setup guide.

## Start here

- Read `AGENTS.md` for agent operating rules and safety gates.
- Use advertised app-owned operational skills for epic/task workflows; custom skills/plugins remain workspace-owned. Any legacy/custom `.agents/commands/` documentation is preserved, not seeded or required.
- Use the installed `pivan-harness` CLI for validation, task-state sync, worktree helpers, and PR helpers.
- Keep each task's canonical state at the task root: `checklist.md`, `plan.md`, `trace.md`, optional `tech-spec.md`, optional `friction.md`, and optional `kanban.json`.
- Use `epics/E0001-harness-improvements/` for future harness-improvement tasks.
- Put canonical primary source clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`; keep task worktrees under the separate app-owned worktrees root.

## Setup and product docs

For installation, contributor setup, release, and app-startup guidance, use the product repository's canonical setup guide (`repohub-gui/SETUP.md`) or Pivan's startup setup flow. Do not add a workspace-local `SETUP.md` duplicate.

## Ongoing

| Epic                                                                    | Notes                               | Status              |
| ----------------------------------------------------------------------- | ----------------------------------- | ------------------- |
| [E0001-harness-improvements](epics/E0001-harness-improvements/INDEX.md) | Seeded harness-improvement backlog. | 🔵 Active — ongoing |
