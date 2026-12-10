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

Read required guidance genuinely on first use. Reuse it while unchanged and usable
in current context; replies, handoffs and Resume alone do not require rereading.
Read again when missing, truncated, summarized, changed or uncertain, including a
changed bundled generation. Reuse never replaces fresh task state, current controls
or required sweeps.

## Helper refs — read on demand

Resolve helpers relative to this advertised skill, never legacy workspace copies.
Read only the section for the action you are taking:

- [Task state](task-state.md): mandatory sweep, friction, trace and progress sync.
- [Lifecycle](task-lifecycle.md): list, create, iterate, [reopen a Done task](task-lifecycle.md#reopen-a-done-task),
  release lock and prepared change; closing reads both close judgment and close ceremony.
- [Execution details](task-execution.md): action-specific procedures routed below.
- [Kanban stages](kanban-stages.md): stage selection before planning or moving a card.
- [Checklist schema](checklist-schema.md): task-file format and structural verification.
- [Kanban fields](kanban-json-schema.md) and [machine schema](kanban.schema.json).

## Task command choice

Before choosing operational commands, read [command choice](task-execution.md#task-command-choice)
for session orientation, canonical writers and refusal/recovery handling.

## Clean-code preread before implementation

Read [clean-code](../clean-code/SKILL.md) before editing source, tests, scripts,
schemas, build/config or packaged behavior. Docs, research and bounded mechanical
work are exempt until they become implementation.

## Task selection and activation

Before selecting, activating or resuming a task, read [selection and activation](task-execution.md#task-selection-and-activation).
Readiness is not Start consent; existing Stop/Pause, worker and successor controls bind.

### Ordinary intake and legacy Proposed safety

New tasks, including harness improvements, are complete and `🟡 Not started` under
[creation](task-lifecycle.md#create-a-new-task). Historical `🔵 Proposed` is closed
history, never started or converted.

## Active execution rhythm

Persist changes to work, evidence, delivery facts, scope and operator decisions as
they happen. **Tick each finished item before the next; never batch ticks at the end.**
Finish a phase before moving on; update its spec for changed technical contracts,
and its plan only for material approach/scope changes.

Use only resolved roots and bounded output; load `bash-cli` for non-trivial shell
work or quoting failures. [Task state](task-state.md) owns checklist/trace persistence;
[Kanban stages](kanban-stages.md) owns current lane/state/next action. Do not create
missing Kanban records as a fallback.

Run the [task-state sweep](task-state.md) before switching, ending a session or
releasing a lock, after significant plan/scope decisions, and first when closing.

## Changing a documented rule

Read [documentation](../documentation/SKILL.md) before changing docs, skills,
prompts, `AGENTS.md`, epic guidance or task packets. It owns placement, current-rule
writing, history, size and publication review.

## Explicit workspace maintenance

Before choosing this exception, read [maintenance eligibility and publication](task-execution.md#explicit-workspace-maintenance).
It is not source delivery or permission for a manual direct-main push.

## Ticket boundary for operational actions

Before deciding whether an operation needs a task, read [the ticket boundary](task-execution.md#ticket-boundary-for-operational-actions).
For an approved content-only handoff, read [prepared change](task-lifecycle.md#prepared-change-bookkeeping-delivery).

## Unified run contract

The run contract (autonomy, selected HITL gates, forbidden actions, evidence and terminal rules) plus task, epic and repo policy controls execution. HITL gates can cover QA/manual smoke, review before merge, close, deploy/release and custom gates. With none selected, work end to end and stop only for real blockers or gates.

**Validation sequence:** follow [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation). Before establishing or materially changing CI (including Optimize CI), read [ci-design](../ci-design/SKILL.md); ordinary runs use their established repository recipe, not a full-design reread or new targets questionnaire.

**Publication:** sufficient targeted local checks plus current smoke permit pushing and opening or updating the PR while hosted CI runs. A full local suite is needed only for a stated reason or an explicit saved obligation.

**CI setup:** the reviewed epic `repos.json` saves, per repository and base, whether hosted CI is expected (`yes`/`no`) and, for `yes`, the required checks and their trusted producer. Refresh it only on operator request, using the [saved CI setup contract](https://github.com/eye1/pivan/blob/main/docs/pivan-harness-cli.md#saved-repository-ci-setup). Use the committed primary/main catalog, never one from a feature branch. Missing, unknown or contradictory setup is a gate for its owner.

**Waiting for CI:** you own it in the foreground. Read and use [gh-git's foreground wait procedure](../gh-git/SKILL.md#waiting-for-ci). A timeout while checks are still progressing means run it again; it is not an approval or session-end gate. Diagnose failures, stalls and auth or provider errors instead of looping.

**Merge:** under A3, with no applicable Review/PR or deploy HITL gate, no explicit no-deploy policy and no task or repo prohibition, merge a clean non-draft PR with `pivan-harness task-pr-merge` (its repository-configured push-triggered CI/CD may then run; that is not a manual deployment) once every required check has succeeded for the **exact current head**. Pending, skipped or neutral is not success. `CI=no` means hosted CI is not expected; it does not mean tests passed. A changed head or base needs fresh results; the base merely moving ahead does not. Real provider, review and protection refusals bind. Post-merge main CI is monitored asynchronously and is not a close wait.

**Stops apply to the affected action only:** selected HITL gates; an explicit no-deploy policy; out-of-scope manual deploys, reruns or releases, production changes, or fleet rollout/reprovision; known failed required checks or guardrails; unregistered hosted failures or pending evidence; protected-branch bypass or direct-push requests; conflicts; unsafe branch state; missing credentials or network; decisions needing operator scope or safety input; unclear scope. A failed test, an open PR or a past worker failure does not block authorized analysis, repair or Resume. Never clear metadata or claim success to get past a stop; say which action is blocked, why, what is still safe and how to resolve it.

Lifecycle judgment, test results, worker outcome and provider facts are independent. On Resume, re-read current controls; operator changes apply from then on without rewriting earlier observations.

### Delivery before agent completion

Before closing a task as Done:

1. Confirm from current provider facts (not cached Kanban labels) that **every PR required for the agreed delivery is merged**, and that the rest of the agreed work is finished. One merged PR does not finish a multi-PR task; local passes, an open PR or a structural "close-eligible" result are not merged delivery. Apply [reported-case and recurring-bug checks](task-execution.md#diagnosis-and-bounded-necessary-repair).
2. If something blocks delivery, leave the task unfinished in its delivery stage with the exact PR, head, check facts, owner and next action. A session ending is not completion, and a progressing CI timeout is not a reason to stop.
3. **Only the operator may explicitly accept completion with this particular unfinished delivery.** Record their decision, the remaining obligations and how they will be handled; `pivan-harness kanban-pr-disposition <task> --repo <name> --pr-number <n> --reason "..."` records an accepted unmerged PR. You cannot self-accept, and acceptance is never inferred from A3, Start, absent HITL gates, end-to-end instructions, runner acknowledgment, actor-name attribution or silence.

No-PR tasks (docs, research, operational) check their agreed outputs instead; explicit release or deploy deliverables still bind. An ordinary merge needs neither install proof nor post-merge main CI.

This is agent policy, not runtime PR-state admission or a report certificate. Done certifies no test, worker or provider result and grants no merge, start, deploy or cleanup. There is no historical completion rewrite or automatic closer.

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

### Shared smoke/resource placement

Before allocating or reusing smoke/build resources, read [resource placement](task-execution.md#shared-smoke-and-resource-placement).

### Scheduler-owned worktree disposal

Pivan's scheduler exclusively owns automatic task-worktree disposal.
Do not initiate task-worktree deletion, worktree removal, retention apply/sweep
or broad cleanup, including after Done.
Keep worktrees and aliases through delivery. Completion deletes nothing; reopen
before the configured disposal period expires to protect resources. See [retention](https://github.com/eye1/pivan/blob/main/docs/task-scratch.md#automatic-terminal-task-retention).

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
