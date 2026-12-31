# task helper — task-state sweep

Run before switching tasks, ending a session or releasing a lock, after significant plan or scope decisions, and first when closing. Read the current task files and controls before writing. Kanban tasks also follow [stage semantics](kanban-stages.md).

## 0. Friction + learning scan (mandatory)

Record **evidenced, avoidable harness or process drag that cost something and whose remedy has a named layer**. The remedy does not have to be built, but it must be concrete enough for a later triage to judge whether it is worth a task.

### Gather signals from evidence, not memory

Review the work since the latest trace entry, including hidden overhead. When the sweep ends a session, releases a lock or closes the task and `PI_SESSION_FILE` is set, also list this session's failed tool calls and operator corrections, because context compaction hides earlier trouble:

```bash
pivan-harness pi-session-friction-scan --session-file "$PI_SESSION_FILE" --no-friction-files --min-tools 0
```

Scan counts and snippets are signals, not findings: a search that matched nothing, an expected refusal or a corrected typo is noise. Skip signals this task's `friction.md` or trace already covers.

### Reflect at task close

At close, use existing task evidence to briefly consider what worked, what to prevent next time and what you learned. For a demonstrated, transferable success, add one `Learning:` bullet to the [trace](#1-append-tracemd): the technique, when to reuse it and the evidence. It is an observation, not a binding `Decision:` or permission to change policy or start intake. With none, add nothing: no extra search, entry, checkbox or report.

A worker closing an implementation task (not a planner or reviewer) also judges its reading, using the scan's largest results: read nothing extra and spend about one turn. Add to the closing trace entry at most three notes, on a bloated document, a file where only one section was needed, noisy command output or a long search for one fact:

`- Unneeded reading: <what> · <which part, or all> · <size from the scan> · <why not needed>`

`<what>` names the content, not the tool, so that notes from different tasks line up: a repository or skill path even when a shell command printed it, the bare name of a task's own file (`kanban.json`), otherwise the command without arguments (`git diff`, never `bash`). One result can join several commands while the scan shows only the first, so skip what you cannot place. For a long search, give the number of calls as the size. Writing none is a good answer: you may call your reading useful, and an unused safety rule can still matter. Notes are hints for later review, not `friction.md` entries.

### What counts as friction

A finding passes all four tests; otherwise keep consequential failures and decisions in ordinary task state.

1. **Avoidable:** a better tool, instruction or recipe would have prevented it. The work's own difficulty does not count.
2. **Costly:** it caused an operator interruption or correction, a wrong result, repeated failures or retries, or noticeable rework or waiting; or it poses a real correctness, safety, privacy or data risk. A single failure or retry resolved quickly in the same session by a rerun or local workaround, with no operator time, wrong result or real risk, belongs in the trace only.
3. **Reusable:** it would recur for another session or task, not only this one.
4. **Layer named:** you can say where the remedy lives (`Layer` below). If you cannot, it is not yet a finding.

For repeated shell failures, record the unsafe construction and the safer form (see `bash-cli`).

### Non-examples

If the current task fixes the issue or already owns the fix in its agreed scope, keep it in task state (trace, and plan if work remains), not in `friction.md`.

Requests and preferences, deliberate scope changes, normal clarification, ordinary coding or debugging uncertainty, bounded validation, one-off typos and transient external failures are not findings by themselves. Neither are tidiness or placement issues where nothing was lost, such as a file landing in a slightly wrong folder with no failure, risk or operator time spent. A simple failure to apply guidance already loaded in the session belongs in ordinary trace, not friction. An operator preference about this task's content belongs in its plan or trace; it qualifies only as a behavior rule every session should follow, with Layer `skill` or `prompt`. A finding may still qualify when it exposes a concrete gap, contradiction, or usability problem in guidance or tooling; describe that problem rather than restating existing guidance. Repetition or a correction alone proves no reusable defect.

### Recurrence and owners

Before appending, run one bounded search of existing friction for the same command, tool or guidance passage, for example `rg -l -F '<distinctive term>' epics/*/T*/friction.md` from the workspace root. List up to three earlier matches in `Recurs`. Recurrence across tasks is the strongest triage signal. Within this task, extend nothing: record a root cause once, however often it struck.

Name an existing owner in `Routed to` only when one exists. If that owner is already Done and the drag still happened, say so (`T0123 (Done; recurred)`): either the fix is not installed yet or it is incomplete.

### Entry format

Append findings only to the task's `friction.md`, creating it on the first finding. With none, leave any existing file unchanged; do not create one. Every new entry needs a `Cost:` line. Sweeps never mark entries as processed.

```markdown
← [checklist](checklist.md)

# Friction — <task title>

### YYYY-MM-DD HH:MM — <short label naming the tool or guidance>

- Scope: task | epic | harness
- Type: tooling-breakdown | operator-disruption | hidden-overhead | duplicated-work | stale-assumption | reusable-learning | improvement
- Layer: cli | skill | prompt | app | repo-recipe | domain-docs
- Finding: <one or two sentences: the avoidable drag, then the remedy in that layer>
- Evidence: <one line: command, error, file or session reference; no secrets>
- Cost: <one line: concrete impact or risk, e.g. operator correction, two failed CI rounds, minutes of rework or risk of data loss>
- Recurs: none | <links to earlier matching entries>
- Routed to: <existing owner; omit the line when there is none>
```

`Layer` says where the remedy lives:

- `cli`: a `pivan-harness` command's behavior, help or error text.
- `skill` or `prompt`: wording in a bundled skill or session prompt.
- `app`: the Pivan desktop app, dev bridge or tool guard.
- `repo-recipe`: a source repository's setup, validation or smoke recipe.
- `domain-docs`: product or domain knowledge for the epic's repository docs or epic content.

`improvement` records an idea with no drag behind it, such as a better recipe noticed while work went well. It skips the Avoidable and Costly tests but must still be concrete and reusable, and name a Layer. Use `Cost: none (idea)`. Write it briefly and carry on: do not stop, implement it inline or create a ticket.

Keep an entry to about eight short field lines. State evidence once, and leave out what you did not do (no guard disabled, no path rewritten) unless that is itself the evidence.

Sessions without an active task (epic assistant, operational or analysis sessions) have no friction file and must not create one; the friction scanner reads their transcripts instead.

### Record-only boundary

Capture stays here regardless of severity or recurrence. A sweep must not publish a ticket, reserve an ID, modify epic policy or a named owner, or stop authorized work for improvement approval.

Triage is separate: follow [finished-task follow-ups](../epic/assistant.md#merges-done-replies-and-friction), or [review recent friction](../epic/assistant.md#reviews-on-request) on request. Follow [Where improvements belong](task-create.md#where-improvements-belong) for routing by change type and source availability.

### Mark a friction entry processed

The session handling follow-up, a Cockpit proposal or a requested batch review marks each entry once its disposition is decided. Verify the source entry before writing. Add one line after its other fields, outside fenced code, or replace that line if the decision changes. Leave the rest of the entry intact.

```text
- Processed: YYYY-MM-DD · <outcome>
```

Use the decision date. The outcome is a relative link to the new or existing task that owns it (including a running task), `parked: <named place or condition>`, or `nothing to do: <short reason>` (including no ticket or an operator declining creation). Processed means decided, not fixed. An open question, a request for more evidence with no named condition, or an unpublished task leaves the entry unmarked.

When delegating creation, pass each source friction file and exact entry heading in the idea, with enough context to disambiguate and an instruction to mark after publication. The publishing session marks the entries only after confirming the completed task is published. Marking grants no authority to create or start work.

## 1. Append `trace.md`

Record meaningful deltas (outcome or decision, current state, actual validation, next action), not a transcript. The helper owns timestamps and formatting:

```bash
pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin <<'TRACE_BODY'
- Reviewed `symbol`, literal $HOME and $(not-a-command), quotes ' " and a | b.
- Next: <action>
TRACE_BODY
```

Use a single-quoted heredoc for any text with backticks, `$`, quotes or pipes; one `- ` bullet per line. `--bullet "<text>"` (repeatable) and `--note "<heading note>"` suit short plain text. Never hand-write trace headings.

Write each binding decision (an operator instruction, a settled choice or a constraint later sessions must follow, including what was turned down) as its own bullet. A task's decisions go in its trace, others in the epic's [decision log](../epic/assistant.md#decision-log); never both.

- `- Decision: <what was proposed or asked>; <what was decided>; <reason> (<who>[, date or place]).` A "no" is a decision.
- `- Correction: <what was chosen, and by whom>; <what the operator wants instead>; <reason> (operator).` Use it when he changes something chosen for him.

Each line makes sense without the session, links its task when there is one and quotes only when the wording matters; leave out mood and swearing. A correction binds and supersedes like a later decision. When a decision changes, add a new bullet that names what it supersedes; never edit earlier entries. Decisions that change the plan's scope or approach also update the plan.

To search earlier decisions, use two or three specific words and don't read whole files. The decision log prints last, so cut-off output keeps it; `Operator decision` is the older form:

`rg -i -N -M 300 --max-columns-preview --sort path '^- (Decision:|Correction:|Operator decision).*(<word>|<word>)' <epic-path> -g decisions.md -g trace.md`

Put conclusions directly in their owner (task files, PR, code). Do not create parallel scratch narratives or certificates; scratch holds raw logs, captures, provider JSON and reproduction inputs.

## 2. Sync `checklist.md` to reality

Update lifecycle status, work items, blockers and repo/PR facts. No unchecked work in a completed phase, fabricated checks, stored percentages or progress bars. History lives in trace; next action in `kanban.json`. After every checklist edit use checked sync below, or `pivan-harness checklist verify <file>` when no summary write is due. Verification checks structure only. Record the disposition of accepted unfinished work. For chains, read [Guided creation recipe](https://github.com/eye1/pivan/blob/main/docs/task-successors.md#guided-creation-recipe) first.

## 3. Independent lifecycle, worker and delivery facts

Apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion). Record actual worker, test and provider results separately from the lifecycle judgment; keep failures, open work and monitoring visible. Never rewrite a worker to succeeded, infer merge or approval from prose, or treat pending, skipped or unavailable as green.

Optional reports never grant or veto completion.

## 4. Sync generated progress

Run `pivan-harness sync-progress <task-directory>` once to verify and sync. Never hand-edit INDEX/README rows or epic status. Progress comes from eligible phase leaves; Done is 100%, Cancelled 0%. No percentage grants Done.

## 5. Retained artifacts

Task inputs, attachments and outputs (even small text) belong in the primary workspace's `artifacts/<epic>/<task>/`, not task `content/` or scratch, and need no commit. Screenshots submitted to guided Create are the exception: temporary evidence under [task creation](task-create.md#create-a-new-task) step 9, never smoke proof. Promoting a reusable output into tracked epic `content/` is a deliberate, reviewed change, not a close step. Scratch stays in `scratch.noindex/<epic>/<task>/`.

## Rules

Persist meaningful deltas immediately. Sweeps never `git add`, commit or push; operational state is synced separately from feature delivery and never goes into feature PRs.
