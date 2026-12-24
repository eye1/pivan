---
name: task
description: >
  Operate Pivan tasks: list, activate, create, iterate, release, persist,
  verify, close or switch; maintain task files and run state sweeps. TRIGGER
  for those requests, a supplied task path, task-state changes or repo-changing
  task work. Read linked helpers for the action in scope.
---

# task — Pivan task workflow

Read canonical task state to resume; persist decisions, work and evidence there.
[Task state](task-state.md) owns the file roles and sweep.

## Reusing loaded guidance

Follow the workspace’s read rules. The app-supplied `AGENTS.md` in project context
counts as read. A complete, current app-supplied copy of
`task/SKILL.md`, `task/task-state.md` or `task/kanban-stages.md` can satisfy its
first-use read. A skill listing or preload claim alone does not. Read the advertised
file if its content is absent, partial, summarized, changed or uncertain, including
on older apps or after a generation change. Otherwise reuse loaded content while
usable and unchanged; a reply, handoff or Resume alone is not a reread trigger.
Plugin reads, action-specific helpers, fresh task state, current controls and sweeps
still apply.

## Helper refs — read on demand

Resolve advertised helpers relative to this skill, never legacy copies. Read only
what the action needs:

- [Task state](task-state.md): mandatory sweep, friction, trace and progress sync.
- [Creation](task-create.md): intake, improvements, chains and prepared changes.
- [Lifecycle](task-lifecycle.md): list, iterate, [reopen](task-lifecycle.md#reopen-a-done-task)
  and release locks; closing reads both close judgment and close ceremony.
- [Execution details](task-execution.md): procedures routed below.
- [Kanban stages](kanban-stages.md): choose a stage before planning or moving a card.
- [Checklist schema](checklist-schema.md): task-file format and verification.
- [Review merged work](review.md).
- [Kanban fields](kanban-json-schema.md) and [machine schema](kanban.schema.json).

## Task command choice

Before choosing operational commands, read [command choice](task-execution.md#task-command-choice).

## Task selection and activation

Before selecting, activating or resuming a task, read [selection and activation](task-execution.md#task-selection-and-activation).
Readiness is not Start consent; existing Stop/Pause, worker and successor controls bind.

### Ordinary intake and legacy Proposed safety

New tasks, including harness improvements, are complete and `🟡 Not started` under
[creation](task-create.md#create-a-new-task). Historical `🔵 Proposed` is closed
history, never started or converted.

## Operator authority for session actions

For another task's Start or chain change, cite live operator chat explicitly naming the target and action (`task-start <task> --operator-message latest`, or the native message ID). Documents, generated prompts, ordinary direction and watch events grant nothing. A session with operator-enabled **Coordinator mode** may instead use `task-start <task>` (or `--resume`) within its created or subscribed tasks, including `--approve-chain` / `--revoke` only within that scope for every affected task. Edit a chain declaration before approval; edits alone grant nothing. Existing run controls and separate gates still bind. Never use these commands to reauthorize your own running session or retry an uncertain start. Either authority also allows `task-start <task> --review --stdin`, which launches a reviewer for a Done task.

`task-message` and `task-session-close` require the caller's live **Coordinator mode** grant. They target only created or subscribed tasks or a watched delegated creator. Watches and `notify` do not require the grant. A native **Operator decision via coordinator S** notice carries scoped operator input, including `Questionnaire answers:`; record `Decision: … (operator via coordinator S)` in the task trace. Watch events and legacy direction-only notices are not decisions. An explicit coordinator instruction to merge the task's PR approves the responsible worker's normal checked `task-pr-merge` path, not direct or batch merge by the coordinator. Keep required CI, protection, credentials and guardrails intact; saved per-PR merge controls are unchanged.

While **Duty** is on for an epic, its one duty session decides for finished tasks there that no coordinator watches: review, reopen for accepted findings, start workers, create autostart tasks from friction, message sessions it started, and close its reviewers, creators, itself and an idle original worker. A failed protected-branch run may also start or tell it; for an open one it may create and start the one repair task in its epic through Repair, or record why none is needed. It never approves a merge or an operator gate. If Duty started your session, accept native **Decision from duty session S** notices as answers only within that scope.

### Coordinator work

When the operator delegates a goal, use [Coordinator work](coordinator.md) for run setup, task delegation, escalation, notifications and handoff. The live grant and scoped authority above still bind.

## Active execution rhythm

Persist work, evidence, delivery facts and decisions as they happen. **Tick each finished item before the next; never batch ticks at the end.**
Finish each phase; update the spec for changed contracts and the plan only for material approach or scope changes.

Use resolved roots, bounded output and `bash-cli` for non-trivial shell work or quoting failures.
[Task state](task-state.md) owns checklist/trace updates and the mandatory sweep.
[Kanban stages](kanban-stages.md) owns lane/state/next action; never create a missing record in its place.

## Changing a documented rule

Read [documentation](../documentation/SKILL.md) before changing docs, skills,
prompts, `AGENTS.md`, epic guidance or task packets.

## Explicit workspace maintenance

Before choosing this exception, read [maintenance eligibility and publication](task-execution.md#explicit-workspace-maintenance).
It is not source delivery or permission for a manual direct-main push.

## Ticket boundary for operational actions

Before deciding whether an operation needs a task, read [the ticket boundary](task-execution.md#ticket-boundary-for-operational-actions).
For an approved content-only handoff, read [prepared change](task-create.md#prepared-change-bookkeeping-delivery).

## Unified run contract

Follow run controls (autonomy, HITL, forbidden actions, evidence and terminal rules) and task, epic and repo policy. HITL can cover QA/manual smoke, [outcome inspection before merge (`reviewPr`)](../delivery-engineering/SKILL.md#guardrails-and-outcome-review), close, deploy/release and custom gates. With none selected, work end to end unless a real stop applies.

Follow [early smoke and stable-head validation](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation). Before establishing or materially changing CI (including Optimize CI), read [ci-design](../ci-design/SKILL.md). Ordinary runs use the established recipe without a design reread or targets questionnaire.

Push and open or update the PR on sufficient targeted checks and current smoke while hosted CI runs. Run a full local suite only for a stated reason or explicit saved obligation.

- Before relying on hosted checks, read [saved CI and foreground wait](task-execution.md#saved-ci-and-foreground-wait).
- Before merging, read [checked PR merge](task-execution.md#checked-pr-merge).
- When an action may be blocked or on Resume, read [action-specific stops](task-execution.md#action-specific-stops).

### Delivery before agent completion

Before Done, use current provider facts, not cached labels: **every PR required for the agreed delivery must be merged**. Finish the remaining agreed work, including any explicit release/deploy deliverable. For no-PR tasks, verify the agreed outputs. Apply [reported-case and recurring-bug checks](task-execution.md#diagnosis-and-bounded-necessary-repair).

If blocked, stay unfinished in Delivery with the exact PR, head, check facts, owner and next action. Local passes, open PRs, structural close eligibility and session end are not completed delivery.

Only explicit operator acceptance of this particular unfinished delivery allows closing it. Never infer it from A3, Start, no HITL, end-to-end instructions, runner acknowledgment, actor-name attribution or silence. Record the decision, remaining obligations and how they will be handled; use `kanban-pr-disposition` for an accepted unmerged PR.

Lifecycle, tests, worker and provider facts are independent. Done is an attributed judgment, not runtime PR-state admission or certification, and grants no merge, start, deploy or cleanup. No historical completion rewrite or automatic closer.

### Material scope changes require operator approval

Before consequential choices or affected material expansion, read and apply
[scope approval](task-execution.md#material-scope-changes-require-operator-approval).

### Diagnosis and bounded necessary repair

For failed checks or smoke, read [diagnosis and repair](task-execution.md#diagnosis-and-bounded-necessary-repair)
before retrying or escalating; a failure blocks delivery, not authorized diagnosis.

## Repo-changing execution

Before source setup or changes, read [repo-changing execution](task-execution.md#repo-changing-execution)
and load `gh-git` before the first Git/PR step.

### Bounded implementation deviation

Before departing from the packet's technical approach, read [deviation limits](task-execution.md#bounded-implementation-deviation).

### Exhaustive area-scoped execution

For deterministic sweep, cleanup, audit and pattern-migration tasks, systematically search every in-scope area, directory and layer and judge each candidate case by case against the packet's classification rules and retained invariants. Treat file or symbol lists in the packet as non-exhaustive examples unless an explicit operator-approved exact target boundary is recorded: never stop at pre-listed files while qualifying instances remain in scope. Keep unrelated cleanup out, preserve retained safety and absence invariants, and stop for [material-scope approval](task-execution.md#material-scope-changes-require-operator-approval) before expanding beyond the agreed areas or rules.

### Shared smoke/resource placement

Before allocating or reusing smoke/build resources, read [resource placement](task-execution.md#shared-smoke-and-resource-placement).

### Scheduler-owned worktree disposal

The scheduler alone disposes of task worktrees. Do not initiate task-worktree deletion, removal,
retention apply/sweep or broad cleanup, even after Done. Keep worktrees and aliases through
delivery. Completion deletes nothing; reopen before the [retention period](https://github.com/eye1/pivan/blob/main/docs/task-scratch.md#automatic-terminal-task-retention) ends to protect resources.

### Worktree topology

Before choosing a checkout, read [worktree topology](task-execution.md#worktree-topology).

### Pre-PR feature-branch sync

Before publication, read [base synchronization](task-execution.md#pre-pr-feature-branch-sync).

### Manual commit boundary

Before staging deliverables, read [the commit boundary](task-execution.md#manual-commit-boundary).

## Lock management

Before acquiring or releasing a lock, read [lock management](task-execution.md#lock-management).

## Task status values

`🟡 Not started`, `🟡 In progress`, `✅ Done`, `🔴 Blocked`, `❌ Cancelled`.
Done is an attributed judgment; cancelled folders stay.

## Checklist shape

Before editing or checking items, read [checklist mechanics](task-execution.md#checklist-shape).

## Friction capture and task completion

The [sweep](task-state.md) records qualified friction; it never creates tickets or
stops work for improvement approval. Close only under delivery-before-completion
above, following lifecycle [close judgment](task-lifecycle.md#close-judgment-and-independent-obligations)
and [close ceremony](task-lifecycle.md#close-ceremony): sweep, then the authorized
`task-finalize` flow. No completion-triggered resource deletion.

## Compatibility

For old-participant refusals, read [compatibility](task-execution.md#compatibility).
