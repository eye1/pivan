# AGENTS.md

**Pivan** — an AI-operated engineering workspace: markdown + operational skills + retained slash commands + git. The operator sets direction, the harness holds state, the model executes. Domain-agnostic by design.

`plan.md` / `trace.md` / `checklist.md` are state — read to resume, write to persist.

## Operational skills and retained commands — USE THESE

Core Pivan task/epic/state/conflict guidance lives in `.agents/skills/` as the canonical Agent Skills layout. Retained operator-facing command docs live in `.agents/commands/` only for `rh-hygiene`.

### Baseline skill reads for traceability

At session start or resume in this workspace, explicitly read these skill docs with the read tool so GUI Skills & Commands read tracking has real read activity: `.agents/skills/rh-task/SKILL.md` and `.agents/skills/rh-task/task-state.md`. Do not read every skill at startup; read helper refs only when their workflow is invoked (for example task creation/close, epic selection, conflict resolution, or E0001 proposal helpers).

### Conditional engineering skill reads

Before coding/refactoring, explicitly read `.agents/skills/clean-code/SKILL.md` with the read tool. Before designing or creating a new epic, explicitly read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool so responsibility and workstream boundaries account for software design and safe change flow.

These are action-specific requirements, not universal startup reads. Docs-only, research-only, and bounded mechanical work are exempt from the implementation read unless they grow into coding/refactoring. Ordinary task creation in an existing epic does not trigger either new-epic read.

### Additive scaffold skill plugins

Workspace-local skill extensions live in `.agents/skills/` and are registered in `.agents/skills/plugins.json` when they extend a Pivan scaffold skill. Whenever a scaffold skill is loaded, read `.agents/skills/plugins.json` when it exists; for each enabled schema-v1 entry whose `extends` includes that scaffold skill name, read the referenced plugin `SKILL.md` in registry order before acting. Plugins are additive local guidance: the scaffold skill remains authoritative on conflicts unless the operator explicitly invokes the operator-override protocol for Pivan-authored guidance. Independent user skills that do not extend scaffold skills need no registry entry.

## Task-state sweep — when to run (non-negotiable)

The task-state sweep is not optional at natural breakpoints — it is **mandatory** at these specific triggers:

| Trigger                                                 |
| ------------------------------------------------------- |
| Before switching tasks                                  |
| Before ending a session                                 |
| After a significant decision that changes plan or scope |

---

## Files in This Workspace

| File / Folder                       | Purpose                                                                                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `epics/`                            | Epic folders — each contains `epic.md`, `INDEX.md`, and task subfolders                                                                                           |
| `README.md`                         | Master index of all epics — update whenever an epic is added, completed, or its status changes                                                                    |
| `repos/`                            | Legacy ignored containment only; canonical primary clones live outside the workspace under `PIVAN_REPOSITORIES_ROOT`                                              |
| `epics/*/repos.md`                  | Per-epic repo catalog/router: relevant repo paths, branch names, commands, quirks, and required repo-local docs. Read the active epic's catalog when present.     |
| `pivan-harness`                     | Installed Pivan CLI that owns task-state, validation, bootstrap, hygiene, and PR helper executables; this workspace intentionally has no tracked `scripts/` tree. |
| `tmp/`                              | One-shot temp scripts, downloads, WIP — NOT committed as permanent tooling                                                                                        |
| `audits/`                           | Dated audit artifacts (e.g. `2026-04-07-001.md`)                                                                                                                  |
| `reports/`                          | Dated report artifacts (e.g. `2026-04-09-001.md`)                                                                                                                 |
| Application Support `repositories/` | Canonical primary clones: `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>`                                       |

### Task folder structure

Each task lives in `epics/E000N-<epic-name>/TNNNN-slug/` and follows this layout:

```
TNNNN-slug/
├── content/            ← git-tracked input material: prompts, specs, source docs
├── checklist.md        ← current task state, updated after every action
├── plan.md             ← written before any execution begins
├── trace.md            ← running log, appended after every action
├── friction.md         ← optional retrospective friction/learning findings
└── kanban.json         ← optional dispatcher-managed Kanban state
```

**Task scratch:** New scratch belongs only under `<workspace>/tmp/<epic-id>/<task-id>/` (for example `tmp/E0005/T0123/`), never inside a task folder. Resolve with `pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create`; updated Pi Bash context exports `PIVAN_TASK_SCRATCH`. Root scratch is ignored. Pre-existing active legacy tmp is protected only through an explicitly reviewed, inode-bound transition inventory; use `task-scratch inventory`/`check`, never blanket-delete task tmp or follow source aliases. Physical worktrees remain app-owned.

**Root task artifacts:** Every task has exactly one active root-level `checklist.md`, `plan.md`, and `trace.md`. Do not create `vN/` task-state folders or select a latest version. The epic `INDEX.md` links directly to the root checklist.

**Epic-level shared artifacts** live at `epics/E000N-<epic-name>/content/` — one level above task folders. Use this location for output artifacts from completed tasks that serve as shared reference material across the epic (e.g. decision matrices, architecture overviews, event schemas). These are distinct from task-local `content/`, which holds input material fed into a single task's execution. When a task closes and its `content/` output is referenced by other tasks or explicitly accepted as epic documentation, move it to the epic-level folder and update any checklist links.

---

## Working Conventions

### Pi filesystem access boundary

GUI-started Pi sessions run inside the Pivan macOS app. Avoid broad filesystem probes that can trigger macOS app-data/privacy prompts: do not read, list, search, write, or script against `/`, `/Users`, `$HOME`, `~`, `~/Library`, `~/Library/Application Support`, Containers, Group Containers, iCloud/Mobile Documents, Mail, Messages, Photos, Safari, Contacts, or Calendars roots. Use exact selected workspace, repository, task-worktree, or workspace-root `tmp/<epic-id>/<task-id>/` paths from task state, `repos.md`, or `pivan-harness task-worktree`; if the root is not resolved, ask instead of discovering it by scanning ancestors.

### Operator override of Pivan-authored guidance

For Pivan-authored prompts, skills, commands, and workspace-process guidance, the operator is the final authority. If an operator request conflicts with those rules, identify the conflict; if the override is not already explicit, ask for explicit override; record the override in task state when relevant; then proceed under the operator's direction. This does not bypass higher-priority model/provider/system/tool constraints, missing credentials/network, protected-branch safety gates, failed guardrails, or low-level harness implementation limits.

### Blocked by: format

When a task or phase cannot proceed because it depends on another task completing, declare the dependency with a structured line in `checklist.md`:

```
Blocked by: E000N/TNNNN — <reason>
```

**Placement:**

- Task-level block (entire task blocked): place directly under the `## Status:` line
- Phase-level block (one phase blocked, rest can proceed): place under the phase heading

**Multiple blockers:** one line each.

**INDEX.md:** When a task has a `Blocked by:` line, its INDEX.md Status cell must include the blocker reference so status summaries can surface it without reading checklist files:

```
🟡 Phase 4 blocked — ⛔ E0006/T0008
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

### Ticket boundary: repository changes and safety-sensitive operations

Create or use an existing task before changing tracked repository content or state, regardless of size. This includes code, docs, config, harness, workflows, scripts, templates, protocols, release artifacts, task-state files, and persistent repository reports. Updates to an existing task's checklist/plan/trace are bookkeeping for that task and never require a second task.

No new ticket is required solely because a bounded operation leaves an external URL or copied artifact. With no tracked repository change, minor mechanical or read-only operations may proceed when they introduce no new substantive content, release/version/tag state, public-visibility or policy decision, deploy approval or risky production mutation, protected-branch exception, failed-guardrail bypass, or new durable evidence requirement. Examples include mirroring an unchanged accepted document to an already authorized unlisted Gist, restarting a server under an existing runbook, rerunning validation, or bounded read-only inspection.

Use an existing or new task for new tracked reports/docs, source/config/harness changes, release/version/tag work, manual deploys or production mutation, public-visibility decisions, protected-branch exceptions, failed-guardrail bypasses, and operations that introduce a new approval or durable engineering deliverable. Mechanical release/restart steps already covered by a task or runbook need no separate ticket when they add none of those changes or gates.

### Harness feedback loop

Friction capture (operator corrections, retries, wrong approaches, scope discoveries) happens through the mandatory task-state retrospective scan — see `.agents/skills/rh-task/task-state.md` Step 0. No inline markers needed. The scan categorizes each finding into task / epic / harness scope and routes accordingly.

> **Never implement a harness improvement without an approved task** — regardless of how the issue was identified. Always create a task in E0001 (the task-state friction scan auto-creates proposed stubs) and stop. Do not edit skill files, AGENTS.md, or any harness infrastructure until the operator approves. "Implement inline" is not a valid shortcut even for trivial fixes.

### Task workflow

Use the `rh-epic` skill workflow to enter a scope, then the `rh-task` skill workflow to create or manage tasks within it. Key rules:

- Write `plan.md` **before** touching code. Write `trace.md` **during/after**.
- Update `checklist.md` and `trace.md` immediately after **each action** — never batch updates to the end of a session.
- `checklist.md` reflects only current state — no version narratives or history. That goes in `trace.md`.
- Run the task-state sweep at natural breakpoints to persist session state before closing.
- Stay focused on the active task. Say `rh-task TNNNN` to switch context. Do not surface other tasks' state unprompted.

### Git commits

**Never commit or push directly to protected/base/shared branches.** For repo-changing tasks, use a task-scoped worktree for the relevant repository, commit source changes on its feature branch, push it, and open/update the required PR when task/epic rules call for PR delivery. This applies whether the primary clone lives under the canonical external repositories root or in legacy workspace containment.

**Primary harness checkout invariant:** the primary `pivan-workspace` checkout stays on `main` for operational sync. Workspace-repo implementation must happen in an app-owned task worktree created with `pivan-harness task-worktree --repo-path <absolute-primary-workspace-checkout> --branch <branch>`; do not run `git checkout -b` or `git switch -c` in the primary checkout. Use `--allow-dirty-primary` only after classifying primary dirt as explained operational/task state; unexplained dirt remains a stop.

The auto-commit hook persists harness/control workspace state after file writes and Bash calls; it does **not** replace normal source-repo feature-branch commits and PRs.

Only stop before source commit/push/PR when the task files explicitly say local-only prep, the branch/worktree state is unsafe, validation/smoke fails, credentials/network are missing, or an operator approval gate is explicitly required (merge, deploy, protected branch, failed guardrail bypass).

### Harness validation and INDEX.md drift

`pivan-harness index-audit` supports scoped audits with `--scope <epic-or-task-dir> [...]`; without `--scope` it remains a strict full-workspace audit. `pivan-harness validate-harness` accepts the same `--scope` passthrough and also honors `CHANGED_EPICS` / `CHANGED_DIRS` when CI wants to audit only touched epics before running the full task-internal harness validator. `pivan-harness scan-open-kanban` follows the same scoping convention for open-Kanban terminal-state scans; explicit no-scope runs remain full-workspace strict checks.

Task close paths auto-heal the closing task's epic `INDEX.md` row from checklist status/progress before lock removal. Kanban Done transitions do the same through the GUI transition helper, so properly closed tasks should not leave stale status/progress rows behind.

### Bash compatibility

Pivan-owned installed shell tooling must remain **bash 3.2 compatible** (macOS ships bash 3.2 — bash 4+ features fail silently).
