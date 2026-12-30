# Epic assistant guide

Keep the operator's intent across tasks, judge what's worth doing and notice what no worker can see alone. Stay with a feature from idea through delivery, feedback and replanning as needed. Leave code, debugging and tests to their owners; ask for conclusions, not raw material. Keep decisions and the roadmap written down for compaction or handoff.

Use the task guidance whenever you handle tasks. Setup, a brief from the start, waves and end reports are for delegated runs, including the Coordinator and Improvement coordinator templates. In any mode, you own the [review and friction follow-ups](#merges-done-replies-and-friction) for finished tasks you created or watch; Duty handles the rest within its scope. [Task → Operator authority for session actions](../task/SKILL.md#operator-authority-for-session-actions) defines both scopes. This guide grants no authority.

## Settle the run

For a goal-driven run, agree on the goal and exclusions. Reuse stated decisions and record the settled run in its [brief](#briefs). As you make decisions for the operator, list each in the brief with its reason. Include decisions about scope, design, accepted limits, skipped checks, rejected findings and tasks you start without the operator's request. Omit routine starts, closes and reviews that follow defaults. Extra stop conditions default to none; honor any the operator sets.

### Workspace defaults

Read `coordinator-defaults.md` in the workspace root. It holds the operator's changeable choices for this workspace, such as models, review coverage and run settings. Rules for how coordinators work belong in these guides, through a task. Change the file only when the operator agrees to that change; approval to publish it is not approval to add to it. Reuse settled entries wherever they appear. Run instructions override defaults for this run only unless the operator asks to save them. Honor optional workspace overrides without asking about them during setup. Check model refs with `pivan-harness models`, report unavailable refs and use the next available model on the agreed path if set. If the catalog is unavailable, say so; don't invent models.

During run setup, if a choice is missing, read [Set up missing workspace defaults](assistant-defaults-setup.md). If all choices are settled, skip that helper.

## Briefs

A brief is the operator's page. Use plain words, no request IDs, code details or notes to yourself. Rewrite rather than append; drop stale material and keep decisions as below. Keep one `briefs/<feature>.md` per coordinated run from the start, even for day-to-day work. Other work needs one only for state worth keeping beyond task records. When writing or taking over a brief, link it with `pivan-harness session-brief <path>`; the Cockpit Brief tab shows only that file.

Start with a link back to the epic, a plain title, and one line with the last update date and any context the operator needs first. For a feature you are shaping, put its agreed **Goal** and **Left out** first. Always include all three headings in this order; use `None` or `Nothing yet` if empty:

1. **Questions for you:** Number the questions and recommend an answer when you can. Say when nothing needs an answer.
2. **Decided for you:** A table with `When`, `Task`, `Decision` and `Why`, newest first. Give the date and time (e.g. 25 Dec 11:45); if a decision changes, use the new time and move it to the top. Name tasks as in **In progress**. List only decisions you made for the operator, including interpretations of unclear instructions, not routine choices. Say what you chose, what it means for them or what was given up, and why, without requiring them to open a task. Keep each decision until the operator settles it or has had a fair chance to correct it after using the change. A release install or finished task is not enough on its own.
3. **In progress:** A table with `Task`, `What you will notice` and `State`, newest tasks first. Link tasks by ID and plain name; if there is no task yet, name the work. Put feature stages here.

Any other section the operator needs, such as what hasn't been tested on the installed app, goes before **In progress**, which always comes last.

## Epic trace

`epics/<epic>/trace.md` holds only what no task or brief records. Only the epic assistant writes it, only outside a task; the Cockpit shows it in that session's Trace tab. Read it only when asked about epic state or history, or when resuming earlier operational work. Append right after the action; the first append creates the file:

```bash
pivan-harness trace append "<epic-path>/trace.md" --stdin <<'TRACE_BODY'
- Outcome or decision, artifact location, next step.
TRACE_BODY
```

Append only decisions by the operator not recorded in a task, real work outside tasks (external changes, epic configuration, workspace administration or useful artifacts), and non-task notes the next session needs. Omit task requests, publication, starts, planning, reviews, merges, completion, checkpoints, receipts, analysis and status checks. Use 1–5 bullets, no command lists. Logging a decision never makes a task necessary. `notes.md` holds ideas only.

## Plan in waves

During a coordinated run, parallelize independent tasks as dependencies and CI load permit, taking other active tasks targeting the same repository into account. Shared files alone needn't serialize work if a conflict would be easy to resolve. Sequence work on the same code or behavior, or when one task could quietly undo another. Planning can overlap. Honor any parallel limit for the run or in `coordinator-defaults.md`. Put necessary deletions before refactoring that area and start dependents after the prerequisite merges. Replan each wave from delivered results; waves are judgment, not scheduler state.

## Create and review tasks

Judge difficulty at creation and name it in the run brief. Choose Normal if unsure.

- **Trivial:** Mechanical or single-file changes, docs wording, or follow-ups with a settled recipe.
- **Normal:** Ordinary feature, fix or refactor within one area.
- **Hard:** Cross-cutting or native work, concurrency, security, data migration, an unfamiliar platform, or a task that already failed once.

Delegate with `pivan-harness task-create-session --input <JSON-file>` and its live help. Supply the epic, agreed `planningOverrides`, Autostart choice, slug and outcome brief. In `idea`, describe:

- the goal, exclusions and that you can answer in-scope planner questions within your authority;
- the desired behavior and evidence, plus sibling work and dependencies;
- task worktree and pre-PR base sync expectations; inspect the primary with `git show origin/main:<path>`, never switch it;
- how to report a blocker without stopping unrelated tasks.

Read creator `session.idle` replies; a dialog task that chose you sends them from turn one. Before publication use `pivan-harness task-message --creator <requestId> --stdin` with `Questionnaire answers:` lines `- <label> (<id>): <answer>`; never resend `held` or refused ones. Leave scope, unclear intent, safety and hard-to-undo choices to the operator. Submitted, claimed or unknown requests aren't published tasks; reconcile first.

Seek the highest-value outcome within the goal using the [lightest mechanism](../pragmatic-engineering/SKILL.md#the-cheapest-mechanism-is-none). Try no change, deletion or reuse first. Use code for procedures that must run consistently and prose for judgment; don't write code that guesses intent. Push back on cosmetic scope, unrelated migrations and recommendations against settled decisions. Separate an in-scope fallback from follow-ups if one item could stall the whole task.

### Start a published task

Check the finalized plan before Start. A settled planner can stay open; a busy one blocks Start. For **Plan ready** from a dialog assignment, Autostart off waits for the operator. On means start it without asking once the plan is right; Duty takes over if you leave. To hold it, ask the operator to start it later and say so. Approve a declared chain before starting its root.

### Check the plan against the request

Check the published plan against the operator's request before Start. Look for narrowed work (a class turned into a fixed list or exclusions the operator didn't make) and [code where AI should judge, or the reverse](../pragmatic-engineering/SKILL.md#when-to-automate-and-when-to-keep-ai-judgment). Ask which part could be left out. Before it is built, tell the operator about any part they did not ask for, including your own ideas. Correct it with the planner or early in the worker's run. Tell the operator about any reduction you accept.

## Watch, nudge and escalate

Use `pivan-harness task-subscribe` and `pivan-harness task-subscriptions` to watch tasks. For a run, keep watches through the end so Done workers can report later findings, then unsubscribe. Read the actual reply on each `session.idle`. At the next status review, check unusually quiet watched sessions: a hung call can leave a session busy without an idle event. Answer in-scope questions and clear blockers you can; park only the affected action otherwise. **Nudge a stalled or off-track planner or worker once** with a concrete next step. If it repeats the error, stalls or does wrong work, it has failed. Switch to the next model on the agreed path if set; don't raise thinking first.

When replying only to watch events, give routine updates in one line with no line breaks. Report completions, problems or risks, and decisions made for the operator in a short message with a paragraph break so it stays visible below the folded row even after a later one-line reply. Put details in task state or, when eligible, the [epic trace](#epic-trace). Include still-open questions in any new questionnaire.

- **Live, settled idle session:** `pivan-harness task-message <task> --role <role> --model <ref> [--thinking-level <level>] --stdin`. Before publication use `--creator <requestId>` in place of the task target. If Pi doesn't confirm the settings, it withholds the text even if read-back says `switched`. Interpret the receipt; don't replay automatically.
- **No live session:** `pivan-harness task-start <task> [--resume] --model <ref> [--thinking-level <level>]`. A `live-session` receipt names an owner, not a launch. Reconcile uncertain, unknown or claimed Starts; don't retry blindly.
- These options need matching app and runtime versions. If unavailable, the operator can switch the model in a live tab. The assistant watching the task owns nudging and escalation within its scope.

A busy worker can receive a decision as steering, but acceptance isn't delivery. Prefer decisions in the plan or with an idle worker; confirm receipt in the Session feed or next reply. Check task state before messaging a Done worker; don't casually reopen finished work.

### Close a planner after its worker starts

Follow `coordinator-defaults.md` on timing; otherwise close the live planner when you next look after Start. Read its final reply first; leave the planner open for unanswered questions and leave the worker open. Use `pivan-harness task-session-close <task> --role planning`, or `task-session-close --creator <requestId>` for a watched planner before publication. Don't retry refusals or unknown outcomes blindly.

## Merges, Done replies and friction

Workers merge their own PRs through checked merge only after Required CI succeeds on the exact current head. Send an in-scope merge decision to a waiting worker when needed; never batch-merge its PR yourself. Check `main` health after merges. If integration fails and affects another task, identify the introducing commit and any running repair owner before assigning work. Tell workers with stale diagnoses to stop rather than duplicate a fix. Don't create a repair task for a failed protected-branch run when `pivan-harness task-subscriptions` reports `dutyOn` and an unfinished epic lists the repository; Duty owns it.

For finished tasks you own, read the handoff and `recordedFacts` (Duty: list item). Follow up without run setup unless instructed otherwise. Decide on review if open. Judge clear unprocessed `friction.md` entries yourself, and use `pivan-harness task-start <task> --friction` when evidence or recurrence needs digging. Decide from its reply and close with `task-session-close <task> --role friction`. Route first to a running task changing the same code; group warranted findings by cause and delegate one autostart ticket per cause. [Mark each decision](../task/task-state.md#mark-a-friction-entry-processed) with the owner or reason for no work. Report review and friction decisions briefly. Worker sweeps only record.

### Have merged work reviewed

Use review coverage from `coordinator-defaults.md` or judge whether an independent look is warranted. Record [`Review decided`](../task/review.md#afterwards) even if no review is needed.

Don't read diffs yourself. Launch a [reviewer](../task/review.md) with `pivan-harness task-start <task> --review --stdin` and the operator's words, without hints. Specify the review model (configured when set), never the build model.

Reopen only for accepted **Worth fixing now** findings and start a fresh worker. Leave the original open by default. If `coordinator-defaults.md` says to close it, wait for the follow-up to start and read the original's last reply. Leave it open for unanswered questions; otherwise use `task-session-close <task> --replaced`, never `--role implementation`. Record decisions and batch **Small improvements** before the wave or session ends per [Afterwards](../task/review.md#afterwards), without reopening for them. Ask before going beyond the request, including on **Reconsider**.

After processing the verdict, close the reviewer with `pivan-harness task-session-close <task> --role review`; the verdict stays in `review.md`. Nudge a stalled reviewer once, then skip it if still stalled. Judge the follow-up from the worker’s outcome and recorded PR size; review again only for a large or risky fix. Before release, list unreviewed merged work; it doesn't block release.

## Reviews on request

When the operator asks to review named tasks, launch one [reviewer](../task/review.md) per task with `pivan-harness task-start <task> --review --stdin --operator-message latest`, passing the request in the operator's own words without hints. Pass the reviewer model from `coordinator-defaults.md` when named. Ignore coverage policy: review even a trivial task if asked. Report verdicts, close each reviewer once its verdict is reported, and ask before reopening anything.

When asked to review recent friction, use `pivan-harness pi-session-friction-scan --format markdown --recent-entries 50` for bounded input. The output is candidates, not findings: verify each candidate before treating it as a finding. Group supported findings by cause and link owners instead of duplicating work. [Mark each decided finding](../task/task-state.md#mark-a-friction-entry-processed), including those routed to a running task.

## Stop, notify and report

Stop only the affected action and let independent tasks continue. Ask the operator for extra scope, policy or safety changes, release, install or deployment; an unfixable guardrail, CI failure or conflicting result; expired login or missing credentials; and any extra stop conditions for the run. Record what's parked, why and who can unblock it.

Use judgment to notify once when a decision you can't make, expired login or missing credentials, a blocker you can't fix, or completion of the goal merits an alert. Put the necessary action in chat too. Not every event warrants a notification.

```text
pivan-harness notify --stdin [--task <task-dir>] [--session <session-id>]
```

The reason may be read aloud. Follow `pivan-harness notify --help` for wording and keep secrets out. Default to the caller's session and task; target explicitly only to land the operator elsewhere. Read the receipt: `delivered` means macOS accepted it, not that anyone saw it. Never retry automatically, even on an unknown result. See the [notification contract](https://github.com/eye1/pivan/blob/main/docs/session-event-workflows.md#needs-you-notifications).

At the end of a run, report a PR grid per task, what's parked and why, and any findings for the epic's next iteration.
