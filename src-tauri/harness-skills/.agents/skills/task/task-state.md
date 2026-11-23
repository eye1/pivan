# task helper — task-state sweep

Run before switching tasks, ending a session or releasing a lock, after significant plan or scope decisions, and first when closing. Read the current task files and controls before writing. Kanban tasks also follow [stage semantics](kanban-stages.md).

## 0. Friction + learning scan (mandatory)

Look back over the work since the latest trace entry, including hidden overhead. Record only **evidenced, avoidable harness or process drag with a plausible reusable remedy**. A plausible remedy is enough; it does not have to be built.

### What counts as friction

Operator corrections, failures, retries and scanner counts are signals, not findings. A finding needs: what happened, why it was avoidable, and which reusable mechanism could prevent it. Otherwise keep consequential failures and decisions in ordinary task state.

Name the dominant type in Finding: Operator disruption, Tooling breakdown, Hidden overhead, Duplicated work, Stale assumptions, or Reusable learning. For repeated shell failures, record the unsafe construction and the safer form (see `bash-cli`).

Append findings only to the task's `friction.md`, creating it on the first finding. With none, leave any existing file unchanged; do not create one. Never relabel old entries.

```markdown
← [checklist](checklist.md)

# Friction — <task title>

### YYYY-MM-DD HH:MM — <short label>

- Scope: task | epic | harness
- Category: correction | retry | tool-failure | ambiguity | learning | other
- Finding: <dominant type; generalized avoidable drag and plausible reusable remedy>
- Evidence: <bounded incident/context and command/prompt/task reference, no secrets>
- Routed to: none | <existing owner reference>
```

### Non-examples

Requests and preferences, deliberate scope changes, normal clarification, ordinary coding or debugging uncertainty, bounded validation, one-off typos and transient external failures are not findings by themselves. A simple failure to apply guidance already loaded in the session belongs in ordinary trace, not friction. A finding may still qualify when it exposes a concrete gap, contradiction, or usability problem in guidance or tooling; describe that problem rather than restating existing guidance. Repetition or a correction alone proves no reusable defect.

### Record-only boundary

Capture stays here regardless of severity or recurrence. A sweep must not publish a ticket, reserve an ID, modify epic policy or stop authorized work for improvement approval. You may name an existing owner without creating or modifying that owner; otherwise use `none`.

Turning findings into work is a separate, operator-requested step: harness and process improvements from friction and learnings become ordinary `🟡 Not started` tasks in **E0001 (harness improvements)** through normal [task creation](task-lifecycle.md#create-a-new-task). The sweep itself never does this.

## 1. Append `trace.md`

Record meaningful deltas (outcome or decision, current state, actual validation, next action), not a transcript. The helper owns timestamps and formatting:

```bash
pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin <<'TRACE_BODY'
- Reviewed `symbol`, literal $HOME and $(not-a-command), quotes ' " and a | b.
- Next: <action>
TRACE_BODY
```

Use a single-quoted heredoc for any text with backticks, `$`, quotes or pipes; one `- ` bullet per line. `--bullet "<text>"` (repeatable) and `--note "<heading note>"` suit short plain text. Never hand-write trace headings.

Put conclusions directly in their owner (task files, PR, code). Do not create parallel scratch narratives or certificates; scratch holds raw logs, captures, provider JSON and reproduction inputs.

## 2. Sync `checklist.md` to reality

Update lifecycle status, work items, blockers and repo/PR facts. Do not leave unchecked work in a completed phase. History belongs in trace; the current next action belongs only in `kanban.json`. Do not store percentages or progress bars. After every edit:

```bash
pivan-harness checklist verify <path>
```

Verification checks structure only. Unchecked accepted work needs a truthful disposition, never a fabricated check. For executable successor chains, read source [task successors](https://github.com/codexa-bh/pivan/blob/main/docs/task-successors.md) → **Guided creation recipe** first.

## 3. Independent lifecycle, worker and delivery facts

Apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion). Record actual worker, test and provider results separately from the lifecycle judgment; keep failures, open work and monitoring visible. Never rewrite a worker to succeeded, infer merge or approval from prose, or treat pending, skipped or unavailable as green.

Optional reports never grant or veto completion.

## 4. Sync generated progress

After the checklist verifies, run once (never hand-edit INDEX/README rows or epic status):

```bash
pivan-harness sync-progress <epic-slug> <task-id>
```

Progress is derived from eligible phase checkboxes; Done is 100%, Cancelled 0%. No percentage grants Done.

## 5. Retained artifacts

Task inputs, attachments and outputs (even small text) belong in the primary workspace's `artifacts/<epic>/<task>/`, not task `content/` or scratch, and need no commit. Screenshots submitted to guided Create are the exception: temporary evidence under task-lifecycle create step 9, never smoke proof. Promoting a reusable output into tracked epic `content/` is a deliberate, reviewed change, not a close step. Scratch stays in `tmp/<epic>/<task>/`.

## Rules

Read before writing and persist meaningful deltas immediately. Sweeps never `git add`, commit or push; operational state is synced separately from feature delivery and never goes into feature PRs.
