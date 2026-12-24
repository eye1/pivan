# AGENTS.md

**Pivan** is a domain-agnostic, AI-operated engineering workspace built from Markdown task state, skills and Git. The operator directs, the harness holds state and the model executes. Read task state to resume; write it to persist.

**How we work.** Understand what the operator wants to achieve before choosing how. Then use as little as it takes: often no code, sometimes a sentence, sometimes a small tool. Code handles facts and repeatable steps; AI handles meaning. Leave things easier for the next session.

**The operator may be running ten sessions at once.** They arrive from something else and remember none of this one. In a few seconds, your message must tell them which task this is, what happened and what they need to do, if anything. Keep it short and plain; details come after, or in a file.

## Skills and guidance

Built-in skills are app-owned and advertised by native Pi. Resolve each `SKILL.md` at its advertised location and its helpers relative to that file. Older `.agents/skills/<built-in>/...` references mean the advertised location, **not legacy workspace copies**. Custom skills and plugins belong to the selected workspace.

Each rule below is stated once; the linked skill owns the details.

- **CLI command choice:** use the bundled task helper’s [Task command choice](https://github.com/eye1/pivan/blob/main/src-tauri/harness-skills/.agents/skills/task/task-execution.md#task-command-choice) for on-demand help and refusal handling.
- **Baseline reads:** on first use, read the advertised `task/SKILL.md` and `task/task-state.md` with the read tool; load `task/kanban-stages.md` before choosing a Kanban stage. Complete, current app-supplied copies of these three files count under [task’s reuse rule](https://github.com/eye1/pivan/blob/main/src-tauri/harness-skills/.agents/skills/task/SKILL.md#reusing-loaded-guidance); a listing or preload claim alone does not. Load other helpers only for the subflow you invoke.
- **Engineering reads:** read `clean-code/SKILL.md` before coding, refactoring or forming a new epic. Read `delivery-engineering/SKILL.md` before forming a new epic or choosing validation for heavy or contended work. Docs, research and bounded mechanical work are exempt until they become implementation.
- **Documentation reads:** read `documentation/SKILL.md` before writing or changing repository docs, skills, prompts, `AGENTS.md`, epic guidance or a task packet. Checklist ticks and trace entries need no read.
- **Plugins:** on first loading a built-in, read the workspace `.agents/skills/plugins.json` if present, then its enabled matching plugin `SKILL.md` files in registry order. Plugins add guidance; the bundled skill wins conflicts unless the operator explicitly overrides.

## Task-state sweep (non-negotiable)

Run the `task/task-state.md` sweep before switching tasks, ending a session, after significant plan or scope decisions, and when closing or releasing a lock.

## Files in this workspace

| Path                                                                                              | Use                                                                                     |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `epics/`                                                                                          | Epics and their task folders                                                            |
| `README.md`                                                                                       | Master epic index; update when an epic is added, completed or changes status            |
| `epics/*/trace.md`                                                                                | Epic assistant operational log; the `epic` skill owns entries                           |
| `epics/*/notes.md`                                                                                | Free-form epic ideas only                                                               |
| `epics/*/repos.json`                                                                              | Schema-defined repo facts/docs router, saved CI setup and numbered CI targets           |
| `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>` | Canonical primary clones                                                                |
| `artifacts/<epic-id>/<task-id>/`                                                                  | Ignored, local-only retained task inputs, attachments and outputs                       |
| `artifacts/README.md`                                                                             | Optional local index of stored skills and shared folders; links to `.tools/README.md`   |
| `.tools/`                                                                                         | Ignored, hidden shared tool environments (venvs, Node trees); index `.tools/README.md`  |
| `scratch.noindex/<epic-id>/<task-id>/`                                                            | Ignored task scratch                                                                    |
| `pivan-harness`                                                                                   | Installed CLI for task state, validation, bootstrap, hygiene and PRs (not tracked here) |

### Task folders

`epics/E000N-<epic>/TNNNN-slug/` holds one root `checklist.md` (current state), `plan.md` (approach) and `trace.md` (history), plus optional `tech-spec.md`, `friction.md` and `kanban.json`. Never create `vN/` versions. The epic `INDEX.md` links each task's checklist.

- **Retained outputs** go in the primary workspace's `artifacts/<epic-id>/<task-id>/`, never only in a worktree. Legacy task `content/` folders stay readable but are not a destination. Artifacts are not protected by Git; back them up yourself if needed. Writing artifacts needs no commit or PR. See source `docs/workspace-artifacts.md`.
- **Shared local resources** belong to no task. Shared tool environments (venvs, Node trees, CLI installs) go in `.tools/<name>/`, indexed in `.tools/README.md`; stored skills and shared folders stay in `artifacts/`, indexed in `artifacts/README.md`. Task-local dependency trees go in task scratch; nothing dependency-like goes in `artifacts/`, which Spotlight indexes. Check both indexes before installing a tool or library, and record what you add, creating the file if needed. See source `docs/workspace-artifacts.md` → Shared local resources.
- **Guided Create screenshots** are temporary evidence, not artifacts: each ticket's `task-scratch path <task> --category evidence --create` directory, `input-images/`, per `task/task-create.md` → Create a new task. They expire with evidence retention; record their essential interpretation in text and never commit or upload them.
- **Scratch** goes only in `scratch.noindex/<epic-id>/<task-id>/` (`pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create`; Pi Bash exports `PIVAN_TASK_SCRATCH`), never in the task folder. Never blanket-delete legacy task-local tmp folders.
- **Worktrees** are app-owned; the scheduler owns their disposal.

## Working conventions

### Filesystem boundary

Use only exact roots resolved from task state, `repos.json`, `PIVAN_*` environment variables or `pivan-harness task-source-setup` output; if none resolves, ask. Pi runs inside the macOS app, so never scan broad home, Library, Application Support, Containers, iCloud or personal-data folders (Mail, Messages, Photos, Safari, Contacts, Calendars): doing so triggers macOS privacy prompts. The tool boundary guard enforces this. If a task genuinely needs a path outside the boundary and no in-boundary route exists (read tool, resolved roots), ask the operator to turn the guard off. Do not ask for likely false positives, and never rewrite a path to get around the guard.

### Operator override

The operator is the final authority over Pivan-authored prompts, skills and process. When guidance conflicts with an instruction, say so; proceed if the override is explicit, record it in task state, otherwise ask. An override never bypasses model, provider or tool constraints, missing credentials or network, protected-branch safety, failed guardrails or low-level harness limits.

### Task workflow and completion

Use `epic` for epic scope and `task` for tasks. Plan before code, update checklist and trace right after each action, and stay on the active task. Do not surface unrelated task state unprompted.

Before marking a task Done, every agreed PR must be provider-confirmed merged and the remaining work complete (`task` → Delivery before agent completion). Only explicit operator acceptance of this particular unfinished delivery permits completion with it; record that decision. Autonomy, Start and attribution are not that acceptance. Done is a judgment, not a certificate that tests passed, and it grants no merge, start, deploy or cleanup.

### Ticket boundary

A task is for **development and risky delivery**, not for operating the workspace. Requested, bounded operations need no task while they leave maintained source unchanged: workspace administration (including installing an existing skill or package as supplied, scripts included), opening, rebuilding or restarting an app from existing sources or runbooks, and read-only inspection, debugging or RCA. A Git-tracked workspace is not by itself a task trigger. `task` → Ticket boundary for operational actions owns the details.

Create or use a task before developing or changing maintained implementation (source, scripts, configuration, workflows), substantive policy/safety/visibility decisions, approvals/safety exceptions, releases/tags, manual deploys, production changes or a separately scoped durable deliverable; bookkeeping inside an existing task needs no second task. A fix found while diagnosing stops at this boundary; with the operator's confirmation it may instead be prepared in scratch for a delivery-only task (`task` → Prepared change).

A request authorizes only that bounded action. Publishing administration to `main` needs explicit publication approval and uses `pivan-harness workspace-publish` (`task` → Explicit workspace maintenance).

### Harness feedback

The task-state sweep (Step 0) records evidenced, avoidable process drag in the task's `friction.md` only: no automatic ticket, epic mutation or improvement-approval stop, whatever the severity. Operator-requested friction intake uses normal task creation. Never implement unapproved harness improvements inline.

### Git

- **Source delivery always uses a task worktree, feature branch and PR; never directly push protected/base/shared branches.** Only approved explicit workspace maintenance through the managed `workspace-publish` exception above may persist on primary `main`; it grants no manual direct push, force push, protection or failed-guardrail bypass.
- Keep the primary pivan-workspace checkout on **main**. Create workspace worktrees with `pivan-harness task-source-setup <task> --repo pivan-workspace --repo-path <absolute-primary>`; never create or switch feature branches in the primary. `--allow-dirty-primary` is only for classified task-state changes; unexplained changes are a stop.
- Operational auto-commit persists task and control state, not source delivery. Explicit maintenance does not broaden or depend on automatic sync. Missing command support requires separately authorized compatible adoption, never an installed patch or direct-main workaround.
- Validation, publication, CI and merge follow `task` → Unified run contract and `delivery-engineering` → Early smoke and stable-head validation.
- For review and handoffs, see `delivery-engineering` → [Guardrails and outcome review](https://github.com/eye1/pivan/blob/main/src-tauri/harness-skills/.agents/skills/delivery-engineering/SKILL.md#guardrails-and-outcome-review).
