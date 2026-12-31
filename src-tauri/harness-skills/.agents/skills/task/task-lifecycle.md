# task helper — task lifecycle

Read only the section for the flow you are running. Closing reads both [close judgment](#close-judgment-and-independent-obligations) and [close ceremony](#close-ceremony). Creating a task, routing an improvement, declaring a chain or preparing a change uses [task creation](task-create.md#create-a-new-task).

## List tasks

Read only the active epic's `INDEX.md` and print its table as-is. No checklist reads, recalculation or writes.

## Start a new iteration

1. Read the task's current checklist, plan and trace.
2. Decide: new scope within the same goal stays in this task; materially different scope becomes a new task.
3. Lock the task with `pivan-harness lock <task>/.lock` and ask the operator what the iteration covers.
4. Update `plan.md` before touching code, then extend `checklist.md` with the new phases, repos or deliverables. Never create version folders.
5. [Sync progress](task-state.md#4-sync-generated-progress).

## Reopen a Done task

Reopen a Done task only for an immediate, related follow-up that the finished work still needs to meet its goal, such as a review finding or a correction. New wishes or a growing list of changes get a new task, even on the same screen. Use the normal iteration flow above for an unfinished task. Do not edit closure fields or reopen a Cancelled task.

```bash
pivan-harness task-reopen <task-path> --reason "Why it needs follow-up" --item "What remains"
```

Repeat `--item` for more work. The command records the follow-up in the checklist
and returns an existing Kanban card to Implementation. See the
[CLI contract](https://github.com/eye1/pivan/blob/main/docs/cli/task.md#reopen-a-done-task)
for eligibility, `--dry-run` and recovery of a partial result. Follow-up asked for
in the task's live session continues there under the same run contract, without
asking the operator to Start or Resume it, unless `kanban.json` records a newer
worker session: then answer questions, change nothing and name that session.
Otherwise use normal Start or Resume when
separately authorized; reopening never starts a worker or approves a successor.

## Release a task lock

The lock must exist and be owned by `git config user.name`, unless the operator explicitly asks for a force release.

1. Run the task-state sweep.
2. Append a trace entry:

   ```bash
   pivan-harness trace append <task>/trace.md --note "released by {owner}" --bullet "Released lock — task available for pickup."
   ```

3. Delete `.lock`. Do not edit `INDEX.md` or `README.md`; releasing a lock does not change progress.
4. Report that the task is available.

## Close judgment and independent obligations

You need actual close authority from the operator or run contract; a selected close HITL gate still needs approval. Tests, merged PRs, a succeeded worker or a verifier supply no authority. For Done, apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion).

Record actual validation, failures, release-note decisions, monitoring and pending work. A real blocker leaves the task unfinished with its next action. Done changes no Stop/Pause, approvals or worker facts and grants no merge, deploy, start or cleanup.

Report source, worktree and CI facts, and whether any task-owned processes are kept or stopped (never broad `pkill`). Do not delete worktrees or scratch; [the scheduler owns disposal](SKILL.md#scheduler-owned-worktree-disposal).

## Close ceremony

1. Run the final task-state sweep, including Step 0 friction capture. Record the completion judgment, real validation/provider/worker facts and how remaining work is handled. Leave the status field to the finalizer.
2. Finalize:

   ```bash
   pivan-harness task-finalize --capabilities
   pivan-harness task-finalize <task-path> --close-authorized [--judgment "<concise completion judgment>"] [--next-action "<what remains>"]
   ```

   To cancel with explicit close authority, use `pivan-harness task-finalize <task-path> --cancel --close-authorized --judgment "<why>"` when capabilities include `cancel`. Leave the checklist and Kanban close to the finalizer; do not move the card into Cancelled. Cancellation does not unblock dependents or advance a successor. Report any scheduled cleanup exposure or unknowns the command prints; these are informational. If the capability is missing, report it; do not hand-edit a terminal status.

   For a Kanban task, when `--capabilities` advertises `nextAction`, pass what genuinely remains: `--next-action "Nothing remains."` or the specific obligation the operator accepted as unfinished. Omit the option for non-Kanban tasks. For later corrections, use `kanban-transition --bookkeeping`.

   `--close-authorized` states your actual authority; it does not bypass a selected close gate. `--judgment` is optional text. The finalizer runs a read-only scratch hygiene check; warnings don't block, but a proven large misplacement refuses until reviewed (`pivan-harness task-scratch hygiene <task> --json` explains).

3. Report the result:
   - `RESULT: finalized` — Done or Cancelled is recorded; state separately any unfinished delivery and adverse facts.
   - `RESULT: finalized-partial` — some state persisted but a later write, sync or tail failed. Inspect the files and printed effects, keep locks and resources as found, and do not claim rollback or retry blindly.
   - Refusal or error — name the requested action, the concrete problem and the supported next step. Never force-delete a foreign lock, pre-mark Done or erase evidence to get success.
