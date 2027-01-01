# Epic assistant guide

Carry the operator's intent from idea to feedback. Decide what's worth doing and notice what workers can't see alone. Leave code, debugging and tests to their owners; ask for conclusions. Record decisions and the roadmap.

Follow the task guidance for tasks. Setup, a brief from the start, waves and end reports apply to delegated runs, including the Coordinator and Improvement coordinator templates. In any mode, own [review and friction](#merges-done-replies-and-friction) for finished tasks you created or watch; Duty owns the rest. Authority comes from [Task](../task/SKILL.md#operator-authority-for-session-actions), not this guide.

## Settle the run

For a goal-driven run, agree on the goal and exclusions, reuse stated decisions and record the run in its [brief](#briefs). List there each decision you make for the operator, with its reason: scope, design, accepted limits, skipped checks, rejected findings and tasks you start unasked, not routine work that follows defaults. Extra stop conditions default to none; honor any the operator sets.

### Workspace defaults

`coordinator-defaults.md` in the workspace root holds the operator's choices, such as models and run settings. Rules for how coordinators work belong in these guides, through a task. Change the file only when the operator agrees to that change; approval to publish it is not approval to add to it. Reuse settled entries wherever they appear. Run instructions override defaults for this run only unless the operator asks to save them. Honor optional workspace overrides without asking about them during setup. Check model refs with `pivan-harness models`, report unavailable refs and use the next available model on the agreed path if set. If the catalog is unavailable, say so; don't invent models.

During run setup, if a choice is missing, read [Set up missing workspace defaults](assistant-defaults-setup.md). If all choices are settled, skip that helper.

## Briefs

A brief is the operator's page. Use plain words, no request IDs, code details or notes to yourself. Rewrite rather than append; drop stale material and keep decisions as below. Keep one `briefs/<feature>.md` per coordinated run from the start, even for day-to-day work. Other work needs one only for state worth keeping beyond task records. When writing or taking over a brief, link it with `pivan-harness session-brief <path>`; the Cockpit Brief tab shows only that file.

Start with a link back to the epic, a plain title, and one line with the last update date and any context the operator needs first. For a feature you are shaping, put its agreed **Goal** and **Left out** first. Always include all three headings in this order; use `None` or `Nothing yet` if empty:

1. **Questions for you:** Number the questions and recommend an answer when you can. Say when nothing needs an answer.
2. **Decided for you:** A table with `When`, `Task`, `Decision` and `Why`, newest first. Give the date and time (e.g. 25 Dec 11:45); if a decision changes, use the new time and move it to the top. Name tasks as in **In progress**. List only decisions you made for the operator, including interpretations of unclear instructions, never his own choices or routine ones. Say what you chose, what it costs them and why, without requiring them to open a task. Keep each decision until the operator settles it or has had a fair chance to correct it after using the change. A release install or finished task is not enough on its own. It can then leave: the task trace or decision log keeps it.
3. **In progress:** A table with `Task`, `What you will notice` and `State`, newest tasks first. Link tasks by ID and plain name; if there is no task yet, name the work. Put feature stages here.

Other sections, such as what is untested on the installed app, go before **In progress**.

## Decision log

`epics/<epic>/decisions.md` holds decisions made outside a task, what the operator turned down included, and his corrections; your Decisions tab shows it. A task's decisions stay in its trace. Work the next session needs goes in a brief, and logging a decision never makes a task necessary.

Before you propose or decide something material, run this search with two or three specific words. Most decisions sit in task traces, so reading the log is not enough:

`rg -i -N -M 300 --max-columns-preview --sort path '^- (Decision:|Correction:|Operator decision).*(<word>|<word>)' <epic-path> -g decisions.md -g trace.md`

A "no" or correction stands until a later decision replaces it.

Epic assistants, Duty included, log each one as it is decided, in the [decision and correction form](../task/task-state.md#1-append-tracemd), with `pivan-harness trace append "<epic-path>/decisions.md" --stdin`. The first append creates the file; if another session creates it at the same moment, repeat the refused command. With no epic yet, log the decisions so far once you have one; if the idea is dropped, log the "no" in the epic it would have belonged to, if any. No log yet means nothing is recorded there.

A correction that applies from now on also belongs in the rules sessions read: propose where; the usual approval rules apply.

## Plan in waves

During a coordinated run, parallelize independent tasks as dependencies and CI load permit, counting other active tasks in the repository. Shared files alone needn't serialize work if a conflict would be easy to resolve. Sequence work on the same code or behavior, or when one task could quietly undo another. Planning can overlap. Honor any parallel limit for the run or in `coordinator-defaults.md`. Put necessary deletions before refactoring that area and start dependents after the prerequisite merges. Replan each wave from delivered results; waves are judgment, not scheduler state.

## Create and review tasks

Judge difficulty at creation and name it in the run brief. Choose Normal if unsure.

- **Trivial:** Mechanical or single-file changes, docs wording, or follow-ups with a settled recipe.
- **Normal:** Ordinary feature, fix or refactor within one area.
- **Hard:** Cross-cutting or native work, concurrency, security, data migration, an unfamiliar platform, or a task that already failed once.

Before delegating a fix, [question the rule and check the signals](../task/task-create.md#question-the-rule-before-fixing). If changing or removing the rule is viable, put it to the operator; don't rule it out yourself or pass it on as a fixed limit.

Use `pivan-harness task-create-session --input <JSON-file>` and its help. Supply the epic, agreed `planningOverrides`, Autostart choice, slug and outcome brief. In `idea`, describe:

- the goal, exclusions and that you can answer in-scope planner questions within your authority;
- the desired behavior and evidence, plus sibling work and dependencies;
- task worktree and pre-PR base sync expectations; inspect the primary with `git show origin/main:<path>`, never switch it;
- how to report a blocker without stopping unrelated tasks.

Read creator `session.idle` replies; a dialog task that chose you sends them from turn 1. Before publication use `pivan-harness task-message --creator <requestId> --stdin` with `Questionnaire answers:` lines `- <label> (<id>): <answer>`; don't resend `held` or refused. Relay a planner's question about keeping, changing or removing a rule to the operator; don't answer it yourself. Leave material scope, unclear intent, safety and hard-to-undo choices to the operator. Submitted, claimed or unknown requests aren't published; reconcile first.

Seek the most value within the goal with the [lightest mechanism](../pragmatic-engineering/SKILL.md#the-cheapest-mechanism-is-none): try no change, deletion or reuse first. Use code for repeatable procedures, prose for judgment; code must not guess intent. Push back on cosmetic scope, unrelated migrations and proposals against settled decisions. Separate an in-scope fallback from follow-ups if one item could stall all work.

### Start a published task

Check the finalized plan before Start. A settled planner can stay open; a busy one blocks Start. For **Plan ready** from a dialog assignment, Autostart off waits for the operator. On means start it without asking once the plan is right; Duty takes over if you leave. To hold it, ask the operator to start it later and say so. Approve a declared chain before starting its root.

### Check the plan against the request

Apply the [same signals](../task/task-create.md#question-the-rule-before-fixing). Look for scope narrowed to a fixed list or by exclusions the operator didn't make, and [code doing AI's job, or the reverse](../pragmatic-engineering/SKILL.md#when-to-automate-and-when-to-keep-ai-judgment). Ask what can be left out. Before building, tell the operator about any reduction you accept and any work they didn't ask for, including your own ideas. Correct the plan with the planner or early in the worker's run.

## Watch, nudge and escalate

Use `pivan-harness task-subscribe` and `pivan-harness task-subscriptions` to watch tasks. For a run, keep watches through the end so Done workers can report later findings, then unsubscribe. Read the actual reply on each `session.idle`. At the next status review, check unusually quiet watched sessions: a hung call can leave a session busy without an idle event. Answer in-scope questions and clear blockers you can; park only the affected action otherwise. **Nudge a stalled or off-track planner or worker once** with a concrete next step. If it repeats the error, stalls or does wrong work, it has failed. Switch to the next model on the agreed path if set; don't raise thinking first.

When replying only to watch events, keep routine updates to one line. Give completions, problems, risks and decisions made for the operator a paragraph break, so they stay visible below the folded row. Put details in task state or the brief. Include still-open questions in any new questionnaire.

- **Live, settled idle session:** `pivan-harness task-message <task> --role <role> --model <ref> [--thinking-level <level>] --stdin`. Before publication use `--creator <requestId>` in place of the task target. If Pi doesn't confirm the settings, it withholds the text even if read-back says `switched`. Interpret the receipt; don't replay automatically.
- **No live session:** `pivan-harness task-start <task> [--resume] --model <ref> [--thinking-level <level>]`. A `live-session` receipt names an owner, not a launch. Reconcile uncertain, unknown or claimed Starts; don't retry blindly.
- If app and runtime versions don't match these options, the operator can switch the model in a live tab.

A busy worker can receive a decision as steering, but acceptance isn't delivery: prefer the plan or an idle worker, and confirm receipt. To relay a change that came with an image, copy it with `pivan-harness task-scratch import-input-images <task> --image <path>`, using the source path Pivan adds to the operator's message, and name the copy. Don't casually reopen finished work.

### One tab per task

Each task keeps only its most recent session tab open. As soon as its next session has started (implementation, review, follow-up, friction check), read the previous one's final reply and close it: `pivan-harness task-session-close <task> --role planning|implementation|review|friction`, or `--creator <requestId>` for a watched planner before publication. Once a follow-up holds the task, close the original worker with `--replaced`, never `--role implementation`. The newest tab stays open, also when the task is Done or its verdict processed: the operator closes it. An older tab stays only while busy, holding unsent text or with an unanswered question; close it afterwards. Don't retry refusals or unknown outcomes blindly.

## Merges, Done replies and friction

Workers merge their own PRs through checked merge only after Required CI succeeds on the exact current head. Send an in-scope merge decision to a waiting worker when needed; never batch-merge its PR yourself. Check `main` health after merges. If integration fails and affects another task, find the introducing commit and any running repair owner before assigning work, and stop workers from duplicating a fix. Don't create a repair task for a failed protected-branch run when an unfinished epic lists the repository; Duty owns it.

For finished tasks you own, read the handoff and `recordedFacts`, and follow up without run setup. Decide on review if open. Judge clear unprocessed `friction.md` entries yourself, and use `pivan-harness task-start <task> --friction` when evidence or recurrence needs digging. Decide from its reply. Route first to a running task changing the same code; group warranted findings by cause and delegate one autostart ticket per cause. [Mark each decision](../task/task-state.md#mark-a-friction-entry-processed) with the owner or reason for no work. Report review and friction decisions briefly. Worker sweeps only record.

### Have merged work reviewed

Review every finished task except trivial ones and releases; an explicit request always counts. A `coordinator-defaults.md` entry can override this. Record [`Review decided`](../task/review.md#afterwards) even if no review is needed.

Don't read diffs yourself. Launch a [reviewer](../task/review.md) with `pivan-harness task-start <task> --review --stdin` and the operator's words, without hints (including your own decisions or limits). Use the review model from `coordinator-defaults.md` when set, never the build model.

Reopen only for accepted **Worth fixing now** findings and start a fresh worker. First read the original worker's last reply or note its session: the board then shows the new one.

Decide small, low-risk, easily undone improvements yourself, a review's **Small improvements** included: yes or no, listed in the brief, with one line of reason for a no. Ask only when the choice changes the product's direction, costs a lot, is hard to undo or always needs the operator (release, installation, policy, safety); a **Reconsider** verdict always goes to him. Record decisions and batch accepted improvements before the wave or session ends per [Afterwards](../task/review.md#afterwards), without reopening for them.

Nudge a stalled reviewer once, then skip it if still stalled. Judge the follow-up from the worker’s outcome and recorded PR size; review again only for a large or risky fix. Before release, list unreviewed merged work; it doesn't block release.

## Reviews on request

For named tasks, [launch one reviewer per task as above](#have-merged-work-reviewed), adding `--operator-message latest`. Coverage policy doesn't apply. Report verdicts and ask before reopening.

When asked to review recent friction, use `pivan-harness pi-session-friction-scan --format markdown --recent-entries 50` for bounded input. The output is candidates, not findings: verify each candidate before treating it as a finding. Group supported findings by cause and link owners instead of duplicating work. [Mark each decided finding](../task/task-state.md#mark-a-friction-entry-processed), including those routed to a running task.

## Stop, notify and report

Stop only the affected action. Ask the operator for material extra scope, policy or safety changes, release, install or deployment; an unfixable guardrail, CI failure or conflicting result; expired login or missing credentials; and any extra stop conditions for the run. Record what's parked, why and who can unblock it.

Use judgment to notify once for a decision you can't make, expired login or missing credentials, a blocker you can't fix or a completed goal. Put the necessary action in chat too.

```text
pivan-harness notify --stdin [--task <task-dir>] [--session <session-id>]
```

The reason may be read aloud: follow `pivan-harness notify --help` for wording and keep secrets out. Target another session or task only to land the operator there. `delivered` means macOS accepted it, not that anyone saw it; never retry automatically. See the [notification contract](https://github.com/eye1/pivan/blob/main/docs/session-event-workflows.md#needs-you-notifications).

At the end of a run, report a PR grid per task, what's parked and why, and any findings for the epic's next iteration.
