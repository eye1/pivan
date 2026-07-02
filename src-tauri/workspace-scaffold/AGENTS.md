# AGENTS.md

**km-repohub** — an AI-operated engineering workspace: markdown + operational skills + retained slash commands + git. The operator sets direction, the harness holds state, the model executes. Domain-agnostic by design.

`plan.md` / `trace.md` / `checklist.md` are state — read to resume, write to persist.

## Operational skills and retained commands — USE THESE

Core RepoHub task/epic/state/conflict guidance lives in `.agents/skills/` as the canonical Agent Skills layout. Retained operator-facing command docs live in `.agents/commands/` only for `rh-hygiene` and `rh-research`.

### Baseline skill reads for traceability

At session start or resume in this workspace, explicitly read these skill docs with the read tool so GUI Skills & Commands read tracking has real read activity: `.agents/skills/rh-task/SKILL.md` and `.agents/skills/rh-task/task-state.md`. Do not read every skill at startup; read helper refs only when their workflow is invoked (for example task creation/close, epic selection, conflict resolution, or E0001 proposal helpers).

## Task-state sweep — when to run (non-negotiable)

The task-state sweep is not optional at natural breakpoints — it is **mandatory** at these specific triggers:

| Trigger                                                 |
| ------------------------------------------------------- |
| Before switching tasks                                  |
| Before ending a session                                 |
| After a significant decision that changes plan or scope |

---

## Files in This Workspace

| File / Folder      | Purpose                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `epics/`           | Epic folders — each contains `epic.md`, `INDEX.md`, and task subfolders                                                                                           |
| `README.md`        | Master index of all epics — update whenever an epic is added, completed, or its status changes                                                                    |
| `repos/`           | Local clones of all repos (e.g. `repos/km-payment`)                                                                                                               |
| `epics/*/repos.md` | Per-epic repo catalog/router: relevant repo paths, branch names, commands, quirks, and required repo-local docs. Read the active epic's catalog when present.     |
| `scripts/`         | Permanent workspace tooling organized by audience: `agent/` task-state/lifecycle tools, `ci/` GitHub Actions entrypoints, `bootstrap/`, `hygiene/`, and `tests/`. |
| `.githooks/`       | Optional local git hooks. Hooks are never auto-installed; operators opt in explicitly.                                                                            |
| `tmp/`             | One-shot temp scripts, downloads, WIP — NOT committed as permanent tooling                                                                                        |
| `audits/`          | Dated audit artifacts (e.g. `2026-04-07-001.md`)                                                                                                                  |
| `reports/`         | Dated report artifacts (e.g. `2026-04-09-001.md`)                                                                                                                 |
| `repohub-gui/`     | Pointer to the dedicated RepoHub GUI source repo. Local source clone convention: `repos/repohub-gui`                                                              |

### Task folder structure

Each task lives in `epics/E000N-<epic-name>/TNNN-slug/` and follows this layout:

```
TNNN-slug/
├── content/            ← git-tracked input material: prompts, specs, source docs
├── tmp/                ← local scratch: downloads, converted files, WIP not meant to persist
└── vN/
    ├── checklist.md    ← per-version state, updated after every action (only v<latest> is active)
    ├── plan.md         ← written before any execution begins
    └── trace.md        ← running log, appended after every action
```

**Per-version checklists:** Every task has its active checklist in `vN/checklist.md`. Only the highest-numbered version is active — v2 only exists when v1 is done. No two versions are ever in-flight simultaneously. The epic `INDEX.md` links to each version's checklist directly via its Versions column.

**Epic-level shared artifacts** live at `epics/E000N-<epic-name>/content/` — one level above task folders. Use this location for output artifacts from completed tasks that serve as shared reference material across the epic (e.g. decision matrices, architecture overviews, event schemas). These are distinct from task-local `content/`, which holds input material fed into a single task's execution. When a task closes and its `content/` output is referenced by other tasks or explicitly accepted as epic documentation, move it to the epic-level folder and update any checklist links.

---

## Working Conventions

### Blocked by: format

When a task or phase cannot proceed because it depends on another task completing, declare the dependency with a structured line in `checklist.md`:

```
Blocked by: E000N/TNNN — <reason>
```

**Placement:**

- Task-level block (entire task blocked): place directly under the `## Status:` line
- Phase-level block (one phase blocked, rest can proceed): place under the phase heading

**Multiple blockers:** one line each.

**INDEX.md:** When a task has a `Blocked by:` line, its INDEX.md Status cell must include the blocker reference so status summaries can surface it without reading checklist files:

```
🟡 Phase 4 blocked — ⛔ E0006/T008
```

---

### Fleet-ops epics

Branching flow, PR targeting, private registry, and pre-push verification apply only to epics declaring `**Scope-tag:** fleet-ops` in `epic.md`. On entering a fleet-ops epic, read the active epic's `repos.md` catalog (for example `epics/E0006-fleet-modernization/repos.md`) and let the `rh-gh-git` / `rh-gh-git-fleet` skills auto-load on the first git/PR operation. For all other scopes (AI presentations, spec engineering, skill engineering, harness) these rules do not apply.

### Memory system

The agent maintains a persistent memory store at `.agents/memory/`. Use it only for things that cannot go in AGENTS.md — personal user preferences, ongoing project initiatives, and external system references.

**Working conventions and rules belong in AGENTS.md, not memory.** Rules in AGENTS.md benefit all developers. Only put things in memory that are personal to a specific developer or too ephemeral/project-specific to be a standing rule.

| Memory type | Use for                                                                       |
| ----------- | ----------------------------------------------------------------------------- |
| `user`      | Developer role, expertise, preferences — personalises responses               |
| `project`   | Ongoing initiatives, decisions, deadlines — context behind current work       |
| `reference` | Where to find things in external systems (Linear, dashboards, Slack channels) |

`MEMORY.md` is the index — always loaded into context. Task files (`plan.md`, `trace.md`, `checklist.md`) are scoped to a single task. Memory is workspace-wide across all sessions.

### Ticket boundary: durable work vs transient operations

Create or use an existing task before making durable repo, docs, config, harness, workflow, script, template, protocol, release-artifact, or task-state changes. This includes edits to `AGENTS.md`, `.agents/skills/`, `scripts/`, scaffold templates, slash-command docs, checklists/plans/traces, and persistent research/report artifacts.

No new ticket is required for short transient operations that leave no durable repo/harness/task-state change and do not introduce a new approval or policy decision. Examples: restart a local/dev/prod server, rebuild an app locally, rerun validation or smoke, inspect current state, or do bounded preread/inspection to decide scope. If the inspection produces a durable report, source/docs change, multi-step implementation research trail, or new follow-up work, create/use a task for that durable work.

Release/restart actions can skip a new ticket only when they are mechanical steps already covered by an existing task or runbook and they do not create new version/artifact/tag changes, deploy approvals, guardrail-bypass decisions, or other durable evidence requirements. New release work or failed-guardrail bypasses require an existing/new task with recorded evidence.

### Harness feedback loop

Friction capture (operator corrections, retries, wrong approaches, scope discoveries) happens through the mandatory task-state retrospective scan — see `.agents/skills/rh-task/task-state.md` Step 0. No inline markers needed. The scan categorizes each finding into task / epic / harness scope and routes accordingly.

> **Never implement a harness improvement without an approved task** — regardless of how the issue was identified. Always create a task in E0001 (the task-state friction scan auto-creates proposed stubs) and stop. Do not edit skill files, AGENTS.md, or any harness infrastructure until the operator approves. "Implement inline" is not a valid shortcut even for trivial fixes.

### Task workflow

Use the `rh-epic` skill workflow to enter a scope, then the `rh-task` skill workflow to create or manage tasks within it. Key rules:

- Write `plan.md` **before** touching code. Write `trace.md` **during/after**.
- Update `checklist.md` and `trace.md` immediately after **each action** — never batch updates to the end of a session.
- `checklist.md` reflects only current state — no version narratives or history. That goes in `trace.md`.
- Run the task-state sweep at natural breakpoints to persist session state before closing.
- Stay focused on the active task. Say `rh-task TNNN` to switch context. Do not surface other tasks' state unprompted.

### Git commits

**Never commit or push directly to protected/base/shared branches in subrepos under `/repos`.** For repo-changing tasks, use a task-scoped worktree, commit source changes on its feature branch, push it, and open/update the required PR when task/epic rules call for PR delivery.

**Primary harness checkout invariant:** the primary `km-repo-tasks` checkout stays on `main` for operational sync. Workspace-repo implementation must also happen in a task-scoped worktree (for example `repos/_worktrees/km-repo-tasks/<branch>/`); do not run `git checkout -b` or `git switch -c` in the primary checkout.

The auto-commit hook persists harness/control workspace state after file writes and Bash calls; it does **not** replace normal source-repo feature-branch commits and PRs.

Only stop before source commit/push/PR when the task files explicitly say local-only prep, the branch/worktree state is unsafe, validation/smoke fails, credentials/network are missing, or an operator approval gate is explicitly required (merge, deploy, protected branch, failed guardrail bypass).

### Harness validation and INDEX.md drift

`scripts/agent/rh-index-audit.py` supports scoped audits with `--scope <epic-or-task-dir> [...]`; without `--scope` it remains a strict full-workspace audit. `scripts/ci/validate-harness.sh` accepts the same `--scope` passthrough and also honors `CHANGED_EPICS` / `CHANGED_DIRS` when CI wants to audit only touched epics before running the full task-internal harness validator. `scripts/ci/scan-open-kanban.sh` follows the same scoping convention for open-Kanban terminal-state scans; explicit no-scope runs remain full-workspace strict checks.

Task close paths auto-heal the closing task's epic `INDEX.md` row from checklist status/progress before lock removal. Kanban Done transitions do the same through the GUI transition helper, so properly closed tasks should not leave stale status/progress rows behind.

Operators who want strict full-workspace INDEX.md enforcement before push can opt in locally:

```bash
ln -s ../../.githooks/pre-push .git/hooks/pre-push
```

Do not auto-install this hook; it is intentionally opt-in.

### Bash compatibility

All `.sh` scripts in `scripts/` must be **bash 3.2 compatible** (macOS ships bash 3.2 — bash 4+ features fail silently).
