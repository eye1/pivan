# rh-task helper — task-state sweep

Run the task-state sweep at natural breakpoints: before switching tasks, before ending a session, after significant plan/scope decisions, before releasing a lock, and as the first step of task close.

Read current task files before writing. Persist durable state, then run the read-only verifier/sync helpers that match the state.

## 0. Friction + learning scan (mandatory)

Scan the conversation since the last `### YYYY-MM-DD HH:MM` entry in `trace.md`.

### What counts as friction

Friction is avoidable drag caused by Pivan harness/process gaps, stale guidance, or missing helper behavior. It is not ordinary implementation uncertainty by itself. Classify both visible and hidden friction before routing.

Capture a finding when any category applies:

- **Operator-visible disruption:** operator correction/redirect, repeated clarification, wrong task or Kanban state, blocked task creation/close, or manual cleanup the operator had to notice.
- **Workflow/tooling breakdown:** denied/failed helper path, retried command because the prescribed path was wrong, stale/contradictory guidance, missing helper behavior, or harness rules forcing non-obvious manual work.
- **Hidden avoidable overhead:** long-running or excessive tool-call sequences, broad rediscovery scans, avoidable waits/polls, repeated large/context-polluting tool-result dumps, repeated bash command-composition retries from raw markdown/backticks, unquoted paths, or malformed inline scripts, or repeated mechanical setup that a better rule/helper/template could predictably shorten.
- **Duplicated work / repeated rediscovery:** the agent redoes prior analysis, re-finds routing facts, or repeats context gathering because durable state, indexes, or hot-path guidance are missing or unclear.
- **Stale-info wrong assumptions:** out-of-date task, repo, branch, PR, command, or summary information leads the agent to a wrong assumption or unsafe next step.
- **Learning worth codifying:** the task exposes a reusable process/harness improvement opportunity even if execution ultimately succeeds.

Hidden friction does not require an operator-visible correction. If a better harness rule/helper would predictably prevent the drag across future sessions, record and route it. For repeated command-composition retries, note the unsafe construction pattern and the avoided safer form (often covered by `bash-cli`); for repeated large tool results, include the source pattern (for example broad read/search, validation log, CI log flood), why a bounded excerpt/artifact would have sufficed, and route to an existing output-budget task when one covers it.

When findings exist, append them to task-local `friction.md` instead of `trace.md`. If there are no findings, do not create or update `friction.md`; an existing file remains unchanged.

Use this compact, parser-friendly shape:

```markdown
← [checklist](checklist.md)

# Friction — <task title>

### YYYY-MM-DD HH:MM — <short label>

- Scope: task | epic | harness
- Category: correction | retry | tool-failure | ambiguity | learning | other
- Finding: <bounded summary>
- Evidence: <tool/command/operator prompt/task reference, no secrets>
- Routed to: inline | epic task | E0001 proposal | none
```

### Non-examples

Do not promote these unless they reveal a reusable T1/T2 harness defect:

- Normal code/test/format failures while changing product or harness source.
- Expected exploratory reads in unfamiliar code, bounded validation runs, or one-off command typos corrected immediately.
- Transient external/network/CI/package-registry failures with no Pivan fix.
- Task-local scope gaps that can be fixed in the current plan/checklist/trace.
- Epic-local process gaps that belong in the current epic rather than shared harness guidance.
- Downstream implementation bugs in a target repo.

### Routing and E0001 proposal decision tree

For each finding:

1. **Filter noise:** if it matches a non-example and exposes no reusable harness/process defect, route `none` or fix task state inline.
2. **Choose scope:** task-scope fixes go inline; epic-scope gaps create/update a normal task in the current epic (`🟡 Not started`) or update `epic.md` if no task is warranted; harness-scope gaps affect shared Pivan rules, skills, commands, scripts, task-state, or Kanban protocol.
3. **Check severity:** one high-severity event can qualify for an E0001 proposal. High severity includes operator-visible disruption, wrong/unsafe state, blocked lifecycle, failed prescribed helper path, avoidable long/excessive tool-call path, duplicated work across sessions/tasks, or stale info causing a wrong assumption. Medium recurring friction can qualify when the same pattern repeats in the session or recent friction/scanner evidence. Low one-off inconvenience usually records only task/epic learning.
4. **Check proposal eligibility:** promote only when the likely fix is reusable, targets a T1/T2 harness layer, is not already covered by an existing task/proposal, and is not merely transient, task-local, or downstream implementation noise.
5. **Route:** task scope → inline; epic scope → epic task/update; eligible harness scope → E0001 `🔵 Proposed` stub; ineligible harness observation → record with `Routed to: none` or the existing task reference.
6. **If promoting:** read `e0001-proposals.md`, create the proposed stub with target layer + cost-script evidence, and stop. Do not implement the improvement until the operator approves the proposal.

Never implement a harness improvement without an approved task. If no friction/learning is found, skip silently.

## 1. Append `trace.md`

Append only the delta since the last trace entry: decisions/outcomes, current state, validation evidence, and next action. Do not write transcript-style summaries.

Use the installed helper so it owns the current local timestamp, canonical heading, spacing, and final newline. Do not compose or insert a date/heading manually:

```bash
pivan-harness trace append <task>/trace.md \
  --note "<optional single-line note>" \
  --bullet "<outcome/decision>" \
  --bullet "<current state>" \
  --bullet "Next: <next concrete action>"
```

Omit `--note` when no heading note is needed. For Markdown containing backticks, shell variables, pipes, quotes, or other shell-sensitive text, write a temporary UTF-8 body file under workspace-root `tmp/<epic-id>/<task-id>/` with one nonempty canonical `- ` bullet per nonblank line, then pass `--body-file <path>` instead of `--bullet`; never interpolate rich Markdown directly into a shell command. `--bullet` and `--body-file` are mutually exclusive.

## 2. Sync `checklist.md` to reality

Update the active/latest checklist so a fresh session can resume from the top:

- `## 👉 What's left` lists next concrete actions first, with exact PR/branch/commit facts when relevant.
- Phase rows and `## Phases` checkboxes agree. If a phase is complete, all matching phase items must be `[x]`.
- Status/progress/blockers/outputs reflect actual state, not aspiration.
- Historical/audit detail stays below `## Notes`.

After every checklist edit, run:

```bash
pivan-harness checklist verify <path>
```

The verifier is schema/readiness only and never writes. It rejects active/open checklists where `## 👉 What's left` marks a phase complete while that phase body still has unchecked items.

For requested executable-chain creation or declaration changes, also read the active epic repo catalog's Pivan source `docs/task-successors.md` → **Guided creation recipe** before metadata edits and completion claims. Verify complete schemas, canonical predecessor agreement and exact intended order/count against read-only root discovery; blockers/prose alone are insufficient. Report declaration, validation, approval and startup separately without obtaining authority as a validation side effect. If the documentation or validation capability is unavailable, retain that explicit limitation rather than claim completion.

## 3. Terminal Kanban verifier when entering a gated/terminal state

For dispatcher-managed Kanban runs whose `kanban.json` is or will become `succeeded`, `needs-operator`, `failed`, `blocked`, `Done evidence pending`, `PR open`, `CI failed`, `Validation failed`, or `close-eligible`, run and route by:

```bash
pivan-harness kanban-terminal-state --soft-exit <task-path> [--pr-json <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json]
```

PR metadata JSON is scratch; do not place it next to `plan.md`, `checklist.md`, or `trace.md` beside root task-state files. For a Kanban task, pass current PR JSON whenever available: merged metadata is authoritative over stale scheduler text such as `PR open`, so rerun the verifier rather than manually repairing that stale wording. A merged PR with local validation/smoke/release-note evidence and task-linked hosted checks registered as Pivan async hygiene must not be routed to `needs-operator` solely because hosted checks remain pending; failed checks, unregistered pending checks, explicit hosted-CI gates, selected HITL gates, protected-branch refusals, and open/unmerged PR gates remain blocking. The `done` transition records `Done evidence pending`; finalization normalizes it to `Complete`.

- `RESULT: close-eligible` permits the close ceremony only when no task/epic/deploy/protected-branch/failed-guardrail/scope-change/human gate remains.
- A merged PR with failed hosted GitHub CI may close only when task state records all of: explicit operator approval to ignore/override that hosted CI, local CI/build or validation passed, final smoke passed or is not applicable with stronger evidence, and the release-note decision. This narrow route does not cover failed local validation/smoke, open PRs, protected-branch/admin bypasses, direct protected-branch pushes, deploy/release gates, or failed non-hosted guardrails; route those as blockers/gates.
- `RESULT: needs-operator`, `failed`, or `blocked` must be reflected in `kanban.json` with the exact gate/evidence.
- `RESULT: safe-to-continue` means continue the unfinished task work.

## 4. Sync generated progress

After checklist verification, run exactly one generated-progress sync:

```bash
pivan-harness sync-progress <epic-slug> <task-id>
```

Do not manually edit generated task rows in `INDEX.md`, epic rows in `README.md`, or canonical epic status in `epic.md`.

Default progress weights: not started 0%, coding/PR open 70%, merged to staging 85%, complete 100%. Fleet-ops epics use the fleet skill's milestone weights. Each task reports the percentage from its root checklist.

## 5. Close-only artifact promotion

Only when closing a task, scan task-local `content/`. Promote accepted/reused epic documentation to `epics/E000N-<epic>/content/` with `git mv` and update links. Task-local inputs stay in the task folder; scratch stays under workspace-root `tmp/<epic-id>/<task-id>/`.

## 6. Auto-verify when PR evidence exists

Skip if `checklist.md` has no PR references or the last `## YYYY-MM-DD HH:MM — /rh-verify` trace entry is under 10 minutes old. Otherwise run the active task's verification flow. If network is unavailable, append `verify skipped — no network` to trace and continue; do not block solely on this auto-verify.

## Rules

- Read current state before writing.
- Task-state upkeep during execution happens immediately after meaningful changes; this sweep reconciles and persists at natural breakpoints.
- Keep trace/checklist concise and truthful.
- Do not run `git add`, `git commit`, or `git push` from this sweep.
- Operational task-state persistence is separate from feature-branch source commits.
- Do not manually commit operational task files (`trace.md`, `checklist.md`, `.lock`, `kanban.json`, generated progress files) into feature PRs.
