---
name: epic
description: >
  Pivan epic and cross-epic status operating guide. TRIGGER when: the user
  asks to list/switch/create epics, shape a new idea or large feature, resolve
  an epic selector, show cross-epic in-flight status, inspect locks across
  tasks, or use task-selection shorthand that names an epic.
---

# epic — epic and status workflow

Epics group task folders under `epics/E000N-<name>/`. The workspace `README.md` is the canonical epic index. Each epic has `epic.md` and `INDEX.md`; `epics/<epic>/repos.json`, when present, is the per-epic repo router.

## List epics

Read `README.md` only. Print the epics table as-is. Do not scan `epics/`, do not read individual `epic.md` files, and do not write.

## Switch/select an epic

Argument resolution:

- Bare number (for example `2`) → zero-pad to `E0002` and match that epic.
- Full prefix (`E0002`) → match directly.
- Otherwise treat as a partial slug and match against the epic name in `README.md`.

Workflow:

1. Read `README.md` to resolve the selector to the epic folder.
2. Read `epics/E000N-<name>/epic.md` for goal, owner and completion criteria.
3. Read `epics/E000N-<name>/INDEX.md` for task status.
4. If `epics/E000N-<name>/repos.json` exists, read it in full.
5. Print a brief summary.
6. Scope subsequent task work to that epic.

## Shape before building

A new epic, or a feature larger than one task, is shaped with the operator before tickets exist. "Do not build it" is a valid result.

1. Question the idea and look for evidence: what happens today, who needs the change and what would show it works.
2. Ask the planner's challenge questions about the whole feature: will it stay easy to maintain and extend over time? Also ask about code or AI, smallest version, cause or symptom, whole request and cheapest proof ([Guided Create → Challenge the approach](https://github.com/eye1/pivan/blob/main/src-tauri/harness-prompts/guided-create-task.md#challenge-the-approach-before-writing-the-plan)).
3. Agree what is left out.
4. Once the epic is settled, write a [brief](#briefs) at `briefs/<feature>.md` in the epic.
5. Turn only the first stage into tasks.
6. Keep the brief current, so the session can be compacted or replaced at any time.

## Create a new epic

Selecting an epic or creating an ordinary task in an existing epic does not need this flow.

1. **Read the engineering angles** with the read tool: `clean-code` and `delivery-engineering` (each has a short "Forming a new epic" section) and `smoke-testing` (for the validation/smoke approach). When establishing or materially changing CI, also read [ci-design](../ci-design/SKILL.md); ordinary execution uses its established recipe. Non-software concerns can be marked N/A.
2. **Agree the epic contract** with the operator: slug, title, kind (`initiative` = fixed scope, `ongoing` = perpetual), Goal, Why, Scope, owner and dependencies, the workstream split and the validation/smoke approach, and an optional `repos.json` repository catalog. Validation follows [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation).
3. **Create it with the helper.** Write Goal, Why, Scope and the optional catalog to UTF-8 files in task scratch, then run:

   ```bash
   pivan-harness create-epic <slug> --title "<title>" --kind initiative|ongoing \
     --goal-file <goal> --why-file <why> --scope-file <scope> [--repo-catalog-file <repos>] --json
   ```

   It writes `epic.md`, `INDEX.md` and the README row, validates them, then commits and pushes to `origin/main`. Record the returned epic ID, path and commit in task state.

4. **Attach the session.** An epic assistant started without an epic runs `pivan-harness session-epic <epic-id>` right after creating the epic, or after choosing an existing one as its home. It is then that epic's assistant and records the creation in the [epic trace](#epic-trace). A failed attach leaves the epic as it is; run the command again.
5. **Create the first tasks.** An epic assistant delegates the first stage's tasks to guided Create. Elsewhere, use `pivan-harness create-task-stub` (see `task` → Create a new task).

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

## Repository catalog CI targets

Catalogs follow [Repository Catalog Schema v1](repo-catalog-schema.md): repository
path, remote, base/protected branches and entry-doc links; optional read-only
references, saved CI setup and numbered `ciTargets` objects in `repos.json`. No prose or commands:
move living epic rules to `epic.md`/`content/`, and delete obsolete history.
`repo-catalog verify` and `validate-harness` reject nonconforming catalogs;
`create-epic` rejects supplied invalid catalogs before writing.

The `ciTargets` array records advisory push time-to-verdict targets per change
profile and cost in runner-minutes per run and/or period. Include measurement
boundaries, percentile or per-run cost, observation window, setter and date.
Keep detailed measurements, exclusions and status in the task that produced them;
do not link them from the catalog. If targets are absent during CI design or
Optimize CI intake, ask the operator and save their answer; never invent
or borrow targets. Saved CI admission setup stays separate: targets are not
required checks or merge/wait gates. Optimize CI tasks read them when the operator
runs one; ordinary execution needs no new targets questionnaire.

## Cross-epic status summary

Use this when the user asks for an at-a-glance view of active work.

1. Use the GUI Kanban board for live task states and gates.
2. For tasks without Kanban records, read `README.md` for epic rows and only the relevant epics' `INDEX.md`, skipping `✅ Done` rows. Print:

   ```markdown
   | Epic | Task | Progress | Status |
   | ---- | ---- | -------- | ------ |
   ```

   using `E000N short-name`, `TNNNN slug`, and the INDEX progress and status cells as-is. If nothing is in flight, say `All tasks complete. Nothing in flight.`

3. For locks, list exact `epics/*/T*/.lock` files and print `<owner> → E000N / TNNNN-slug (since <time>)` for each.

## Epic status values

| Status                | Meaning                                           |
| --------------------- | ------------------------------------------------- |
| `🟡 In progress`      | Fixed-scope epic has active/incomplete tasks      |
| `✅ Done`             | Fixed-scope epic complete                         |
| `🔵 Active — ongoing` | Perpetual infrastructure/skills/spec/harness epic |
| `🔴 Blocked`          | Cannot proceed because a dependency is unresolved |

Fixed-scope epics use a progress bar. Perpetual epics show task counts (`N done · N active`) and never become terminal solely because the active count reaches zero.
