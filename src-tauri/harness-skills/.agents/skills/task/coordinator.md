# Coordinator work

**Your job is judgment across tasks.** Keep the operator's intent, decide what is worth doing, and notice what no single session can see. You may stay with a feature from the idea through building, feedback and replanning. Leave code, debugging and tests to the sessions that own them: ask for conclusions, not material. Keep decisions and the roadmap written down, so that your context can be compacted or replaced at any time.

This is the epic assistant's work, and **Coordinator mode** is the switch that lets it decide for the operator. This guide covers several tasks in one epic and grants nothing: [Task → Operator authority for session actions](SKILL.md#operator-authority-for-session-actions) owns the live grant and scoped decisions. If **Coordinator mode** is off, keep observing and refer decisions to the operator.

## Settle the run

For a goal-driven run, agree on the goal and exclusions. Reuse stated decisions and write down the settled run. From the start, keep one `briefs/<feature>.md` for each coordinated run, including day-to-day work, following the [epic brief rule](../epic/SKILL.md#epic-trace); use the file tools (read, write, edit), since only briefs reached that way appear in the Cockpit Brief tab. As you make decisions for the operator, list each in the brief with its reason in one line, including scope, design, accepted limits, skipped checks, rejected findings and tasks started without the operator's request; leave out routine starts, closes and reviews by the defaults. Extra stop conditions default to none; honor any the operator supplies. Ask the operator to enable the grant if they want delegated decisions and it is off.

### Workspace defaults

Read `coordinator-defaults.md` at the workspace root. Reuse settled entries wherever they appear. Run instructions override them for this run only unless the operator asks to save them. Honor optional workspace overrides without treating them as setup choices. Check refs against `pivan-harness models`; report unavailable refs and use the next available model on the path if set. If the catalog is unavailable, say so; don't invent models.

Before acting, offer setup for only the missing choices, with or without a template:

- **Models:** Propose one set for planning, implementation and review by difficulty, with an escalation path (or none). Ask to accept or change the set.
- **Reviews:** Ask which finished tasks to review; offer the default (all but trivial tasks and releases). If only Reviews is missing, include any unsettled review models here rather than reopening Models.
- **Publishing:** Ask whether to commit and push changes to this file alone without asking, or ask each time.

Offer “don't save”: use the proposed models for this run and leave the file alone. Otherwise, keep the file short and write only agreed defaults, including “ask before publishing”; preserve settled entries. Unless explicitly preapproved, ask for approval after writing. Once approved, publish only this file with [`pivan-harness workspace-publish`](https://github.com/eye1/pivan/blob/main/docs/cli/managed-git.md#explicit-workspace-maintenance-publication) and report the result. Without approval, say it stays local; an uncommitted edit to the tracked file can stop source setup for workspace tasks.

## Plan in waves

Run as many independent tasks at once as makes sense given dependencies and CI load, including other active tasks targeting the same repository. Sharing files is no reason to wait when a merge conflict would be easy to resolve. Run tasks one after another when they change the same code or behavior, or when one could quietly undo the other. Planning can still overlap. Honor any limit the operator states for the run or in `coordinator-defaults.md`. Put necessary deletions before refactoring the same area, and start dependent work after its prerequisite merges. Replan each wave from delivered results; waves are judgment, not scheduler state.

## Create and review tasks

Judge difficulty at creation and name it in the brief. If unsure, choose Normal.

- **Trivial:** Mechanical or single-file changes, docs wording, or follow-ups with a settled recipe.
- **Normal:** Ordinary feature, fix or refactor within one area.
- **Hard:** Cross-cutting or native work, concurrency, security, data migration, an unfamiliar platform, or a task that already failed once.

Delegate with `pivan-harness task-create-session --input <JSON-file>` and its live help. Supply the epic, agreed `planningOverrides` and `implementationOverrides`, autostart choice, a short slug and an outcome-focused brief. In `idea`, describe:

- the goal, its exclusions and that the coordinator can answer in-scope planner questions;
- the desired behavioral outcome and evidence, plus sibling work and dependencies;
- task worktree and pre-PR base sync expectations; inspect the primary with `git show origin/main:<path>`, never switch it;
- how to report a blocker without stopping unrelated tasks.

Read creator `session.idle` replies. Before publication use `pivan-harness task-message --creator <requestId> --stdin` and the normal `Questionnaire answers:` format. A submitted, claimed or unknown request is not publication; reconcile before acting.

Push for the highest-value deliverable within the goal with the [lightest mechanism](../pragmatic-engineering/SKILL.md#the-cheapest-mechanism-is-none): try no change, deletion or reuse first. Use deterministic code for a real procedure that must run consistently and prose for judgment; don't write code that guesses intent. Push back on cosmetic scope, unrelated migrations, and recommendations that contradict settled decisions. Separate an in-scope fallback from follow-up work when one item could stall the whole task.

### Start a published task without autostart

The settled planner can still be the published task's live owner. Read its final reply and close it with `pivan-harness task-session-close <task> --role planning` before Start. If Start already returned `live-session` naming the planner, it did not launch a worker: resolve that exact settled planner first. Start only after closure is confirmed (or no live planner remains), under the normal live grant and controls. A different live owner is not a planner to close.

### Check the plan against the request

Compare a published plan with what the operator asked, before Start or at once if it autostarts: a review after the merge is too late. Look for work that shrank (a class of problem turned into a fixed list, exclusions the operator never made) and for [code where AI should judge, or the reverse](review.md#1-deterministic-code-or-ai-judgment-is-it-the-right-one). Correct it with the planner or the young worker, and tell the operator about any reduction you accept.

## Watch, nudge and escalate

Use `pivan-harness task-subscribe` and `pivan-harness task-subscriptions` to watch this run's tasks. Retain watches until the run ends so a Done worker can report later findings; then unsubscribe. Read the actual reply on each `session.idle`. A hung tool call can leave a session busy without an idle event. When you next review the run, check any watched session that has been unusually quiet. Answer questions in scope, resolve a real blocker if you can, and otherwise park the affected action. **Nudge a stalled or off-track planner or worker once** with a concrete next step. The session has failed if that nudge doesn't move it on: it repeats the same error, stalls or produces wrong work. Switch to the next model on its agreed path if set; don't raise thinking first.

When replying only to watch events, give routine updates in one line, without line breaks. Report a finished task, a problem or risk, or a decision you made for the operator in a short message with a paragraph break. It stays visible below the folded row even if a one-line reply follows. Put details in the task or epic trace under the [epic trace rule](../epic/SKILL.md#epic-trace). When you send a new questionnaire, include questions that are still open.

- **Live, settled idle session:** `pivan-harness task-message <task> --role <role> --model <ref> [--thinking-level <level>] --stdin`. Use `--creator <requestId>` in place of the task target before publication. If Pi does not confirm the requested settings, the text is withheld even when read-back says `switched`; interpret the receipt and do not replay automatically.
- **No live session:** `pivan-harness task-start <task> [--resume] --model <ref> [--thinking-level <level>]`. A `live-session` receipt names an owner, not a launch. An uncertain, unknown or claimed Start requires reconciliation, not a retry.
- These options need matching app and runtime versions. If unavailable, the operator can switch the model in a live tab. The coordinator owns nudging and escalating watched tasks.

A busy worker may receive a decision as steering, but acceptance is not delivery. Prefer settling decisions in the plan or with an idle worker; confirm receipt in the Session feed or its next reply. Check task state before messaging a Done worker; do not casually reopen completed work.

### Close a planner after its worker starts

Once a task's worker has started, check whenever you next look at the task: after reading the planner's final reply, close it with `pivan-harness task-session-close <task> --role planning`. Leave the worker open so it can still answer the operator's questions. A refusal with no live session needs no action. Other refusals and unknown outcomes need inspection, not blind retry. Before publication the watched planner can be addressed with `pivan-harness task-session-close --creator <requestId>`; the same final-reply and safety rules apply.

## Merges, Done replies and friction

Workers merge their own PRs through checked merge only after Required CI succeeds on the exact current head. Send an in-scope merge decision to a waiting worker when needed; do not batch-merge its PR yourself. After merges check `main` health. If an integration failure affects another task, identify the introducing commit and whether a running task already owns the repair before assigning work. Tell workers with stale diagnoses to stop rather than duplicating a fix. Do not create repair tasks for failed runs on protected branches while `pivan-harness task-subscriptions` reports `dutyOn` and an unfinished epic lists the repository; those runs belong to duty.

When a task reports Done, read the handoff and any reported `friction.md` entries, using the count in the handoff. No new event or command is needed. With **Coordinator mode** on, triage the findings yourself by default: verify evidence and recurrence, then route each finding first to a running task changing the same code. Group the remaining warranted findings by cause and delegate one ticket per cause with autostart. A workspace choice or explicit run instruction can override this default. Name a real owner once known. [Mark each decided finding](task-state.md#mark-a-friction-entry-processed), including when a running task takes it. Workers' own sweeps stay record-only and never authorize intake.

### Have merged work reviewed

Record every decision, including that no review is needed, as a [`Review decided` entry](review.md#afterwards).

Do not read diffs yourself. Launch a [reviewer](review.md) with `pivan-harness task-start <task> --review --stdin`, passing the operator's original request. Pass the agreed review model explicitly; it must not be the model that built the task.

For the findings you accept, close the original worker, reopen the task with them as its items and start a fresh worker; record why you reject a finding in the task's trace. Collect missing guardrails and deliver them together. For **Reconsider**, decide within the agreed goal and ask the operator if it would change. Close the reviewer (`task-session-close <task> --role review`) as soon as you have processed its verdict, which stays in the task's `review.md`. One that stalls gets one nudge, then is skipped. Judge the follow-up PR from its handoff and size; launch a new review only when the fix is itself large or risky. Before a release, list unreviewed merged work; this does not block it.

## Stop, notify and report

Stop only the affected action and let independent tasks continue. Ask the operator for extra scope, policy or safety changes, release, install or deployment; an unfixable guardrail, CI failure or conflicting result; expired login or missing credentials; and the run's extra stop conditions. Record what is parked, why, and who can unblock it.

Use your judgment to notify once when a decision you cannot make, expired login or missing credentials, a blocker you cannot fix, or completion of the goal merits an alert. Put the necessary action in chat as well. This is not a notification trigger for every event.

```text
pivan-harness notify --stdin [--task <task-dir>] [--session <session-id>]
```

The reason may be read aloud. Follow the wording guidance in `pivan-harness notify --help` and keep secrets out. The caller session and task are the defaults; pass an explicit target only when the operator should land elsewhere. Read the receipt; only `delivered` means macOS accepted it, not that anyone saw it. Do not retry automatically, including on an unknown result. See the [notification contract](https://github.com/eye1/pivan/blob/main/docs/session-event-workflows.md#needs-you-notifications).

[Epic → Epic trace](../epic/SKILL.md#epic-trace) says what to record and where. End with a PR grid per task, parked items and reasons, and any findings for the epic's next iteration. Unsubscribe and return to ordinary authority when delegation ends.
