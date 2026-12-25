# Epic assistant guide

## Epic trace

`epics/<epic>/trace.md` holds only what no task or brief records. Only the epic assistant writes it, only outside a task; the cockpit shows it in that session's Trace tab. Read it only when asked about the epic's state or history, or when resuming earlier operational work. Append right after the action; the first append creates the file:

```bash
pivan-harness trace append "<epic-path>/trace.md" --stdin <<'TRACE_BODY'
- Outcome or decision, artifact location, next step.
TRACE_BODY
```

Append only:

- every **operator decision** not recorded in a task;
- **real work done outside a task:** a change in an external system, epic configuration, workspace administration or an artifact someone will use;
- working notes the next session needs, excluding task records.

Nothing about a task being requested, published, started, planned, reviewed, merged or done, and no checkpoints, receipts, analysis or status checks. Keep an entry to 1–5 bullets with no command lists. A logged decision never makes a task necessary. `notes.md` holds ideas only.

## Briefs

A brief is the operator's page. Use plain words, without request IDs, code details or notes to yourself. Rewrite it rather than append, and drop what no longer matters to the operator, keeping decisions as described below. A coordinator's run has a brief; other work gets a brief only when there is state worth keeping, and routine work its tasks record needs none. When you write or take over a brief, link it with `pivan-harness session-brief <path>`; your Cockpit Brief tab shows only that file.

Start with a link back to the epic, a plain-words title, and one line with the last update date and any context the operator needs first. Always include these three headings in this order; write `None` or `Nothing yet` under an empty heading:

1. **In progress:** A table with `Task`, `What you will notice` and `State`, newest tasks first. Link each task by its ID and plain name; if there is no task yet, name the work.
2. **Questions for you:** A numbered list of questions for the operator, with a recommendation when you have one. Say when nothing needs an answer.
3. **Decided for you:** A table with `When`, `Task`, `Decision` and `Why`, newest decisions first. Give the date and time of the decision (e.g. 25 Dec 11:45); if it changes, use the new time and move it to the top. Label tasks as in **In progress**. List only decisions you made for the operator, including how you interpreted an unclear instruction. Write each decision so the operator can judge it without opening the task: what was chosen, what it means for them or what was given up, and why. Leave out routine choices. Keep each decision until the operator settles it or has had a fair chance to correct it after using the change. Installing a release or finishing the task does not, by itself, remove a decision.

For a feature you are shaping, show its agreed scope in **Goal** and **Left out** before **In progress**. Put stages under **In progress**, open questions under **Questions for you**, and your decisions under **Decided for you**. Put any other sections the operator needs after these three, for example what has not yet been tested on the installed app.

## Reviews on request

When the operator asks for a review of named tasks, launch one [reviewer](../task/review.md) per task with `pivan-harness task-start <task> --review --stdin --operator-message latest`, passing the task's original request. Pass the reviewer model from the workspace `coordinator-defaults.md` when it names one. No coverage policy applies: a trivial task is reviewed if asked. Report the verdicts, close each reviewer once its verdict is reported, and ask before reopening anything.

When asked to review recent friction, use `pivan-harness pi-session-friction-scan --format markdown --recent-entries 50` for bounded evidence and treat its output as candidates, not findings. Group supported findings by cause and link existing owners instead of duplicating work. [Mark each decided finding](../task/task-state.md#mark-a-friction-entry-processed), including those routed to a running task.
