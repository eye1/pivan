# AGENTS.md

**Pivan** is a domain-agnostic AI-operated engineering workspace: markdown, skills, retained slash commands and git. Operator directs; harness holds state; model executes. Read task state to resume, write it to persist.

## Operational skills and retained commands — USE THESE

Built-ins are app-owned, advertised by native Pi. Resolve `SKILL.md` at the advertised location and helpers relative to it; historical `.agents/skills/<built-in>/...` references mean that location, **not legacy workspace copies**. Custom skills/plugins remain selected-workspace-owned; any legacy/custom `.agents/commands/` documentation is preserved, not seeded or required.

### Initial harness CLI orientation

At the beginning of each new Pivan LLM working session, including guided creation and task execution, run and inspect `pivan-harness --help` once before selecting operational harness commands. Do not repeat for ordinary turns, task switches or Resume of the same session; compaction alone is not a rerun trigger. Use `<command> --help` later when syntax or behavior is uncertain. Listing grants no execution authority and replaces no required reads or gates. If help fails or is unavailable, retain the error and use existing affected-action blocker routing, not guessed commands or runtime installation/patching.

### Baseline skill reads for traceability

On first use, explicitly read advertised `rh-task/SKILL.md` and its `task-state.md` with the read tool. Discovery alone is not a read. Load other helpers only for invoked subflows (creation/close, epic selection, conflicts, legacy Proposed inspection).

A genuine prior skill/helper read satisfies an applicable preread while its content remains usable and unchanged in current context. Ordinary replies, handoffs, replay and actual Resume do not themselves require rereading. Compaction/restoration proves neither retention nor loss: read required missing, truncated, summary-only, changed or freshness-uncertain guidance before the action that needs it, not every skill. Changed bundled generation or applicable mutable guidance requires renewed reads; no per-turn hash/stat/read preflight or reuse ledger is required. Preserve first-use and conditional safety prerequisites and actual read tracking; never synthesize read events for reuse. This rule covers guidance, not mutable task truth: refresh applicable task/spec/trace and current controls, gates, Stop/Pause and ownership; execute required sweeps.

### Conditional engineering skill reads

Read advertised `clean-code/SKILL.md` before coding/refactoring. Before designing/creating a new epic, also read `delivery-engineering/SKILL.md` for responsibility/workstream boundaries. Use the read tool. Docs/research/bounded mechanical work is exempt until implementation; ordinary task creation in an existing epic does not trigger new-epic reads.

For validation selection, heavy tests/process or parallel CI contention, read advertised delivery-engineering: CI bottlenecks development; sync requires impact review, not automatic full rerun. Explicit validation/safety gates bind.

### Additive bundled skill plugins

On first loading a built-in, explicitly read selected-workspace `.agents/skills/plugins.json` if present, then enabled schema-v1 matching plugin SKILL files in registry order before acting. Reuse requires usable unchanged baseline and ordered plugin guidance with known selected-workspace/registry provenance; read changed or uncertain registry/plugin guidance before acting. Resolve paths against workspace `.agents/skills/`. Plugins add guidance; bundled baseline wins conflicts absent an explicit operator override. Independent skills need no registry entry.

## Task-state sweep — when to run (non-negotiable)

Follow advertised `rh-task/task-state.md` before switching tasks, ending a session, after significant plan/scope decisions, and for close/lock release.

## Files in This Workspace

| Path                                                                                              | Owner/use                                                                                   |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `epics/`                                                                                          | Epic entry/catalog and root task packets                                                    |
| `README.md`                                                                                       | Master epic index; update for added/completed/status-changed epic                           |
| `epics/*/repos.md`                                                                                | Read active epic router when present: repo roots, branches, commands, quirks, required docs |
| `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>` | Canonical primary clones; `repos/` is legacy ignored containment                            |
| `pivan-harness`                                                                                   | Installed state/validation/bootstrap/hygiene/PR CLI; no tracked workspace scripts tree      |
| `tmp/`                                                                                            | Ignored scratch, never permanent committed tooling                                          |
| `audits/`, `reports/`                                                                             | Dated retained artifacts                                                                    |

### Task folder structure

`epics/E000N-<epic>/TNNNN-slug/` has one active root checklist (current state), plan (before execution) and trace (history); optional friction/kanban; content holds tracked inputs. Never create `vN/` state or select a latest version. INDEX links the root checklist.

Scratch belongs only in `<workspace>/tmp/<epic-id>/<task-id>/`: `pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create`; Pi Bash exports `PIVAN_TASK_SCRATCH`. Never task-folder scratch. Active legacy tmp requires an explicitly reviewed inode-bound transition inventory (`task-scratch inventory`/`check`); no blanket deletion or following source aliases. Worktrees are app-owned.

Epic content holds accepted reusable reference outputs. At close, promote accepted/reused task outputs there and update links; task inputs stay local.

## Working Conventions

### Pi filesystem access boundary

Use exact selected workspace/repo/app-owned worktree/scratch roots resolved from task state, repos.md or task-worktree. Ask if unresolved; never discover by scanning ancestors. GUI Pi runs in the macOS app: never read/list/search/write/script against broad `/`, `/Users`, HOME/`~`, Library/Application Support, Containers/Group Containers, iCloud/Mobile Documents, Mail, Messages, Photos, Safari, Contacts or Calendars roots; avoid privacy prompts.

### Operator override of Pivan-authored guidance

Operator is final authority for Pivan-authored prompts/skills/commands/process. Identify conflicts; ask unless override is explicit, record it in task state, proceed. No override bypasses higher-priority model/provider/system/tool constraints, missing credentials/network, protected-branch safety, failed guardrails or low-level harness limits.

### Attributed task completion

With matching runtime/guidance, operator/authorized-session completion is a lifecycle judgment, not test/evidence/worker/merge certification. Before ordinary agent close, confirm every PR required for agreed delivery is merged and finish remaining agreed work. Only explicit operator acceptance of this particular unfinished delivery permits an exception; record the genuine decision/source, remaining work and disposition. Autonomy, Start and attribution are not that acceptance. Keep foreground ownership through useful bounded feature-CI waits and checked merge; a real blocker/interruption leaves the task unfinished with exact facts/next action, not a background merge or automatic close promise. Advertised rh-task's Delivery before agent completion owns details, including legitimate no-PR tasks and asynchronous post-merge CI. Select sufficient validation, diagnose failures, report limits and retain failures/open PRs/unchecked work/monitoring. Done grants no merge/start/successor/deploy/cleanup; independent target/write/worker/resource controls bind. Follow advertised task-lifecycle; report old installed limitations without patching/bypass. Source delivery grants no install or historical rewrite.

### Blocked by: format

One line per dependency: `Blocked by: E000N/TNNNN — <reason>`. Task blockers go directly under `## Status:`, phase blockers under the phase heading. INDEX Status includes the reference, e.g. `🟡 Phase 4 blocked — ⛔ E0006/T0008`.

### Fleet-ops epics

Fleet branches/PR targets/private registry/pre-push rules apply **only** to declared `**Scope-tag:** fleet-ops`. Read repos.md on entry; load rh-gh-git + rh-gh-git-fleet on first git/PR operation.

### Memory system

Always-loaded `.agents/memory/MEMORY.md` indexes user preferences (`user`), initiatives/decisions/deadlines (`project`), external locations (`reference`). Conventions belong here; single-task state belongs in its packet.

### Ticket boundary: repository changes and safety-sensitive operations

Use a task before **any tracked content/state change**, regardless of size; bookkeeping needs no second task. New release/version/tag, manual deploy/production mutation, public-visibility/policy decisions, approvals/safety exceptions and durable deliverables require a task and gates.

Untracked bounded mechanical/read-only work needs no new task only when it adds none of those changes, risky mutation, protection/failed-guardrail bypass or durable evidence requirement. Examples: unchanged accepted document mirrored to an authorized unlisted Gist, existing-runbook restart, validation rerun/read-only inspection. URL/copy alone needs no ticket. Already covered mechanical release/restart steps need no separate ticket absent new changes/gates.

### Harness feedback loop

Task-state Step 0 qualifies evidenced avoidable process drag and records it only in task-local `friction.md`; no automatic ticket, epic mutation or improvement-approval stop, regardless of severity/recurrence. Existing owner references may be recorded without changing that owner. Continue authorized task work/repairs; capture grants no unrelated improvement authority. Operator-invoked wrench/friction-scan intake separately uses normal complete Not started creation, ownership and safety gates. Advertised task-lifecycle owns qualitative layer/cost guidance; historical Proposed records retain their saved gates. Never implement unapproved harness improvements inline.

### Task workflow

Use rh-epic for scope and rh-task for tasks. Plan before code; update checklist/trace immediately after actions, not a session-end batch. Checklist is current state, trace history. Sweep before close. Stay on active task; `rh-task TNNNN` switches. Do not surface unrelated task state unprompted.

### Git commits

**Never commit/push directly to protected/base/shared branches.** Repo changes require task worktree, feature commits/push and PR. Auto-commit persists operational harness/control state, not source delivery.

Keep primary pivan-workspace on **main**. Workspace implementation uses `pivan-harness task-worktree --repo-path <absolute-primary> --branch <branch>`; never create/switch feature branches in primary. `--allow-dirty-primary` only for classified operational/task-state dirt; unexplained dirt stops.

Sufficient targeted local checks/current smoke permit feature push and PR publication while hosted CI is pending; no default full-local or completed-hosted publication barrier. Run all new/changed tests, relevant affected/adjacent regressions and selected type/lint/build guards after branch/base/local/environment impact review. Full local needs concrete recorded necessity or an explicit saved obligation. Preserve original broad-run failures; diagnose substantive failures, never require a full retry merely to erase red history. Before merge, follow advertised rh-task's provider-required result contract: actual exact-current-head/current-attempt success and trusted sources under nonempty authoritative protection/inherited requirements. Repository CI owns applicability/N/A; empty or unknown requirements and skipped required results refuse. Retain foreground ownership through useful bounded task-ci-wait observations, checked merge and provider confirmation, then normal completion; unattended merging is retired. Progressing pending timeout alone is not a session-end or approval gate; diagnose stalls/failures/provider/unknown-scope errors. Post-merge main monitoring remains asynchronous. Advertised rh-task owns saved-contract scoped updates and failure routing; no automatic historical packet migration or hard-guardrail waiver.

Prefer cheap affected checks/necessary build → early iterative actual behavior smoke → timely final base integration/impact review and affected refresh → PR publication → final required hosted success on the stable current head → checked merge. Advertised delivery-engineering's Early smoke and stable-head validation owns this cost/feedback preference and legitimate early-hosted/artifact exceptions, not a stage machine, full-local smoke entry toll or endless main-tip chase. Preserve source-qualified retained-input limits, layer-specific refusals and all native/platform/artifact/saved gates.

Do not stop before source commit/push/PR except explicit local-only prep, unsafe branch/worktree, unresolved substantive targeted validation/required smoke with no authorized recovery (rh-task bounded diagnosis/repair), missing credentials/network or an applicable publication safety gate. A merge-only gate does not block otherwise sufficient PR publication.

### Harness validation and INDEX.md drift

Index-audit, validate-harness, scan-open-kanban accept `--scope <epic-or-task-dir> [...]`; no scope means strict full-workspace. Validate-harness also honors CHANGED_EPICS/CHANGED_DIRS for touched-epic CI audits before full task-internal validation.

Close and GUI Done auto-heal closing task INDEX status/progress before lock removal; use these paths, not stale summaries.

### Bash compatibility

Installed Pivan shell tooling stays **bash 3.2 compatible** (macOS default); bash 4+ features can fail silently.
