# AGENTS.md

**Pivan** is a domain-agnostic, AI-operated engineering workspace: markdown, operational skills, retained slash commands and git. The operator directs, the harness holds state, the model executes. Read task state to resume; write it to persist.

## Operational skills and retained commands — USE THESE

Canonical built-in task/epic/state/conflict skills are app-owned and advertised by native Pi. Resolve each built-in by its advertised `SKILL.md` location; helpers are relative to that skill directory. Built-in `.agents/skills/<name>/...` references in older guidance mean this advertised directory, not a competing legacy workspace copy. Optional custom skills and the plugin registry remain in the selected workspace's `.agents/skills/`; `.agents/commands/` retains only `rh-hygiene`.

### Baseline skill reads for traceability

At session start or resume, explicitly read the advertised `rh-task/SKILL.md` and its relative `task-state.md` helper with the read tool. This supplies GUI read tracking. Read helper references only when invoked (creation/close, epic selection, conflicts or E0001 proposals), not every skill at startup.

### Conditional engineering skill reads

Before coding/refactoring, explicitly read the advertised `clean-code/SKILL.md`. Before designing/creating a new epic, explicitly read both that skill and the advertised `delivery-engineering/SKILL.md` so responsibility/workstream boundaries reflect design and safe delivery. Use the read tool. Docs-only, research-only and bounded mechanical work is exempt unless it grows into implementation; ordinary task creation in an existing epic does not trigger new-epic reads.

For validation selection, heavier tests/process or parallel-worktree CI contention, read the advertised `delivery-engineering/SKILL.md`: CI is a development bottleneck; synchronization requires impact review, not automatic full reruns. Explicit task/repo validation and safety gates still bind.

### Additive bundled skill plugins

Whenever loading a bundled skill, read the selected workspace's `.agents/skills/plugins.json` if present. In registry order, read each enabled schema-v1 plugin `SKILL.md` whose `extends` contains that skill name before acting. Resolve plugin paths against the selected workspace's `.agents/skills/`, not the bundled skill directory. Plugins add local guidance; the bundled skill wins conflicts unless the operator invokes the override protocol below. Independent skills need no registry entry.

## Task-state sweep — when to run (non-negotiable)

Run the mandatory sweep in `rh-task/task-state.md` before switching tasks, before ending a session, and after a significant plan/scope decision. It also governs close and lock release.

## Files in This Workspace

| Path                                                                                              | Purpose                                                                                                      |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `epics/`                                                                                          | Epic folders with `epic.md`, `INDEX.md` and task folders                                                     |
| `README.md`                                                                                       | Master epic index; update when an epic is added, completed or changes status                                 |
| `epics/*/repos.md`                                                                                | Active epic's repo router: paths, branches, commands, quirks and required repo-local docs; read when present |
| `repos/`                                                                                          | Legacy ignored containment, not the canonical clone location                                                 |
| `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>` | Canonical primary clones                                                                                     |
| `pivan-harness`                                                                                   | Installed task-state, validation, bootstrap, hygiene and PR CLI; no tracked workspace `scripts/` tree        |
| `tmp/`                                                                                            | Ignored one-shot scripts, downloads and WIP; never permanent committed tooling                               |
| `audits/`, `reports/`                                                                             | Dated artifacts, e.g. `2026-04-09-001.md`                                                                    |

### Task folder structure

Each `epics/E000N-<epic>/TNNNN-slug/` has exactly one active root `checklist.md` (current state), `plan.md` (written before execution), and `trace.md` (running log). Optional `friction.md` records learning and `kanban.json` dispatcher state. `content/` holds tracked task inputs. Never create `vN/` task-state folders or choose a latest version; `INDEX.md` links directly to the root checklist.

**Task scratch:** use only `<workspace>/tmp/<epic-id>/<task-id>/`, resolved with `pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create`; Pi Bash exports `PIVAN_TASK_SCRATCH`. Never create scratch inside task folders. Existing active legacy tmp is protected only by an explicitly reviewed, inode-bound transition inventory: use `task-scratch inventory`/`check`, never blanket-delete task tmp or follow source aliases. Physical worktrees remain app-owned.

**Shared artifacts:** `epics/E000N-<epic>/content/` holds outputs accepted as epic reference material (architectures, decision matrices, event schemas). At close, move accepted/reused task-local outputs there and update checklist links. Task-specific inputs remain local.

## Working Conventions

### Pi filesystem access boundary

GUI-started Pi runs inside the macOS app. Avoid broad probes that trigger privacy prompts: never read/list/search/write/script against `/`, `/Users`, `$HOME`, `~`, `~/Library`, `~/Library/Application Support`, Containers, Group Containers, iCloud/Mobile Documents, Mail, Messages, Photos, Safari, Contacts or Calendars roots. Use exact selected workspace, repository, app-owned worktree or task-scratch roots resolved from task state, `repos.md` or `pivan-harness task-worktree`. Ask if the root is unresolved; do not discover it by scanning ancestors.

### Operator override of Pivan-authored guidance

The operator is final authority for Pivan-authored prompts, skills, commands and workspace process. Identify conflicts; if the override is not already explicit, ask for it. Record relevant overrides in task state, then proceed. This cannot bypass higher-priority model/provider/system/tool constraints, missing credentials/network, protected-branch safety gates, failed guardrails or low-level harness limits.

### Attributed task completion

With matching runtime/guidance, completion is an explicit operator/authorized-session judgment, not a certificate of evidence, successful worker execution or merged PRs. The session still selects sufficient validation, diagnoses failures and reports limitations. Intentionally accepted unfinished delivery needs an explicit disposition; retain failed results, open PRs, unchecked work and monitoring. Done grants no merge, successor/start, deploy or cleanup authority; independent action, target/write/worker and resource-safety controls remain. Follow advertised `rh-task/task-lifecycle.md`; report older installed limitations without patching or bypassing them. Source delivery alone grants no install or historical-task rewrite.

### Blocked by: format

For task dependencies, write one line per blocker:

```text
Blocked by: E000N/TNNNN — <reason>
```

Place task-level blockers directly under `## Status:`; phase blockers under the phase heading. The task's INDEX Status cell must include the reference, e.g. `🟡 Phase 4 blocked — ⛔ E0006/T0008`.

### Fleet-ops epics

Fleet branching/PR targeting, private registry and pre-push verification apply only when `epic.md` declares `**Scope-tag:** fleet-ops`. Read that epic's `repos.md` on entry; load `rh-gh-git` and `rh-gh-git-fleet` on the first git/PR operation. These rules do not apply to other scopes.

### Memory system

`.agents/memory/MEMORY.md` is the always-loaded workspace-wide index. Memory is only for personal developer preferences (`user`), ongoing initiatives/decisions/deadlines (`project`), and external system locations (`reference`). Working conventions belong here in AGENTS.md, not memory; single-task state belongs in plan/trace/checklist.

### Ticket boundary: repository changes and safety-sensitive operations

Use an existing/new task before changing tracked repository content or state, regardless of size: code, docs, config, harness, workflows, scripts, templates, protocols, release artifacts, task state and persistent reports. Existing-task bookkeeping updates never require a second task.

Without tracked changes, bounded mechanical/read-only operations need no new task only if they add no substantive content, release/version/tag state, public-visibility/policy decision, deploy approval, risky production mutation, protected-branch exception, failed-guardrail bypass or durable evidence requirement. Examples: mirror an unchanged accepted document to an authorized unlisted Gist, restart under an existing runbook, rerun validation or inspect read-only. A resulting URL/copied artifact alone does not require a ticket.

New release/version/tag work, manual deploy/production mutation, public-visibility decisions, approval/safety exceptions and durable engineering deliverables require a task and applicable gates. Mechanical release/restart steps already covered by a task/runbook need no separate ticket when they add none of those changes or gates.

### Harness feedback loop

The mandatory `rh-task/task-state.md` Step 0 retrospective captures corrections, retries, wrong approaches and scope discoveries, routing findings to task/epic/harness scope; no inline markers are needed.

**Never implement a harness improvement without an approved task.** Create an E0001 proposed stub and stop for approval, even for trivial improvements. Do not edit skills, AGENTS.md or harness infrastructure inline before approval. The skill owns proposal creation/approval details.

### Task workflow

Use `rh-epic` to enter a scope and `rh-task` to create/manage tasks. Write plan before code; update checklist and trace immediately after each action, not in a session-end batch. Checklist is current state only; history goes in trace. Sweep before close. Stay on the active task; say `rh-task TNNNN` to switch. Do not surface other tasks' state unprompted.

### Git commits

**Never commit or push directly to protected/base/shared branches.** Repo-changing tasks use a task-scoped worktree, feature-branch commits/push and required PR, regardless of primary-clone location. The auto-commit hook persists harness/control operational state after writes/Bash; it does not deliver source changes.

**Primary workspace invariant:** keep `pivan-workspace` on `main` for operational sync. Implement workspace changes in an app-owned worktree created by `pivan-harness task-worktree --repo-path <absolute-primary-workspace-checkout> --branch <branch>`, never `git checkout -b`/`git switch -c` in the primary. Use `--allow-dirty-primary` only for classified operational/task-state dirt; unexplained dirt is a stop.

Do not stop before source commit/push/PR unless task state explicitly says local-only prep, branch/worktree is unsafe, validation/smoke remains failed with no authorized recovery path (see rh-task's Diagnosis and bounded necessary repair), credentials/network are missing, or an explicit approval gate remains (merge, deploy, protected branch or failed-guardrail bypass).

### Harness validation and INDEX.md drift

`pivan-harness index-audit`, `validate-harness` and `scan-open-kanban` accept `--scope <epic-or-task-dir> [...]`; no scope remains strict full-workspace checking. `validate-harness` also honors `CHANGED_EPICS`/`CHANGED_DIRS` for touched-epic CI audits before full task-internal validation.

Close paths auto-heal the closing task's INDEX row from checklist status/progress before lock removal; GUI Done transitions do likewise. Use these paths rather than leaving stale summaries.

### Bash compatibility

Pivan-owned installed shell tooling must stay **bash 3.2 compatible** (macOS default); bash 4+ features can fail silently.
