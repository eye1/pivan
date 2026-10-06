# rh-task helper — task-state sweep

Run before switching tasks, ending a session, releasing a lock, after significant plan/scope decisions, and first in task close. Read current task state before writing; persist deltas, then verify/sync as applicable.

## 0. Friction + learning scan (mandatory)

Scan the conversation since the last `### YYYY-MM-DD HH:MM` trace entry. Friction is avoidable harness/process drag, not ordinary implementation uncertainty. Include hidden overhead, not only operator-visible mistakes.

### What counts as friction

- **Operator disruption:** corrections/redirects, repeated clarification, wrong task/Kanban state, blocked creation/close, operator-noticed cleanup.
- **Tooling breakdown:** denied/failed prescribed helpers, retries caused by stale/contradictory guidance, missing helpers or non-obvious manual work.
- **Hidden overhead:** excessive tool sequences, broad rediscovery, avoidable waits/polls, large context-polluting dumps, repeated quoting/backtick/path/script errors or mechanical setup.
- **Duplicated work:** redoing analysis/routing discovery because durable state/indexes/hot-path guidance are missing.
- **Stale assumptions:** outdated task/repo/branch/PR/command/summary facts cause incorrect or unsafe choices.
- **Reusable learning:** a process improvement opportunity, even when execution succeeds.

For repeated command failures, record the unsafe construction and safer form (see `bash-cli`). For repeated large outputs, record the search/read/log pattern, why a bounded excerpt/artifact sufficed, and any existing output-budget task. A reusable harness fix need not have disrupted the operator visibly.

When findings exist, append to task-local `friction.md`, not trace. With none, leave any existing file unchanged; do not create one.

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

Do not promote ordinary code/test/format failures, unfamiliar-code exploration, bounded validation, immediately corrected one-off typos, transient external/network/registry failures without a Pivan fix, task-local scope gaps, epic-local process gaps or downstream bugs—unless they expose a reusable T1/T2 harness defect.

### Routing and E0001 proposal decision tree

1. Filter non-examples: route `none` or fix task state inline.
2. Classify: task fixes go inline; epic gaps use a normal epic task (`🟡 Not started`) or `epic.md` update if no task is warranted; shared rules/skills/scripts/state/Kanban issues are harness scope.
3. Assess severity: one high-severity event can qualify (operator disruption, unsafe/wrong state, blocked lifecycle, failed prescribed path, excessive calls, repeated rediscovery or stale-info wrong action). Medium friction requires recurrence here or in recent scanner evidence; low one-offs normally stay local.
4. Propose only if the fix is reusable, T1/T2, not already covered and not transient/task-local/downstream noise. Otherwise record `none` or the existing task reference.
5. For eligible harness findings, read `e0001-proposals.md`, create an E0001 `🔵 Proposed` stub with target layer and cost-script evidence, and stop. **Never implement before operator approval.**

If no findings exist, skip silently.

## 1. Append `trace.md`

Record only the delta: decisions/outcomes, current state, validation and next action—not a transcript. The installed helper owns timestamp, heading, spacing and final newline; do not insert dates/headings manually.

```bash
pivan-harness trace append <task>/trace.md \
  --note "<optional single-line note>" \
  --bullet "<outcome/decision>" \
  --bullet "<current state>" \
  --bullet "Next: <concrete action>"
```

Omit `--note` if unnecessary. For rich Markdown/backticks/variables/pipes/quotes, write a UTF-8 body file in workspace-root `tmp/<epic-id>/<task-id>/`, one nonempty `- ` bullet per nonblank line, then pass `--body-file <path>`. Never interpolate rich Markdown into shell commands. `--bullet` and `--body-file` are mutually exclusive.

## 2. Sync `checklist.md` to reality

- Notes next action: current concrete action, with exact PR/branch/commit facts when relevant.
- Phase bodies reflect actual work; a completed phase has no unchecked items. For checkbox-only/batch completion, use `checklist list` then `checklist check <file> <phase>/<item> [...]` as described in `SKILL.md` → Checklist shape. Direct edits, including mixed updates, remain allowed; completion does not replace verification, Notes/trace/lane upkeep, progress sync or close gates. Do not create or synchronize legacy What's left summaries.
- Status/work items/blockers/outputs reflect reality. Progress is derived, never maintained metadata. Historical detail belongs below `## Notes`.

After **every** checklist or Kanban edit, declare or reaffirm `Lane/state: <lane> / <state>. Next action: <action>` in checklist Notes and trace, even when the lane did not change. Use the existing transition helper for saved Kanban lane/state; do not invent scheduler state for non-Kanban work. Declarations describe work, never grant action permission.

After **every** checklist edit:

```bash
pivan-harness checklist verify <path>
```

This read-only schema check validates supported status, metadata and phase shape. Independent close readiness still rejects unfinished phase work; legacy summaries impose no requirements.

For requested executable-chain creation/link changes, first read the active epic catalog's Pivan source `docs/task-successors.md` → **Guided creation recipe**. Validate complete schemas, canonical predecessor agreement and exact order/count against read-only root discovery; blockers/prose are insufficient. Report declaration, validation, approval and startup separately; validation must not obtain authority. Missing docs/capability is a limitation, not completion evidence.

## 3. Terminal Kanban verifier when entering a gated/terminal state

Before a dispatcher-managed task becomes `succeeded`, `needs-operator`, `failed`, `blocked`, `Done evidence pending`, `PR open`, `CI failed`, `Validation failed` or `close-eligible`, run:

```bash
pivan-harness kanban-terminal-state --soft-exit <task-path> [--pr-json <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json]
```

Use current PR JSON whenever available; it is scratch, never a root task artifact. Merged metadata overrides stale scheduler wording such as `PR open`: rerun verification, do not manually “repair” that wording. The `done` transition records `Done evidence pending`; finalization normalizes `Complete`.

| Printed RESULT                        | Action                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `close-eligible`                      | Follow close ceremony only if no task/epic/deploy/protection/guardrail/scope/human gate remains |
| `needs-operator`, `failed`, `blocked` | Reflect the exact gate/evidence in `kanban.json`                                                |
| `safe-to-continue`                    | Continue unfinished work                                                                        |

A merged PR with sufficient local validation/smoke/release-note evidence independent of hosted results and registered task-linked hosted checks must not need an operator solely for registered runner-owned pending/failed hosted CI or its retained history. If the justified validation plan relies on hosted coverage instead of required local checks, that coverage must actually pass; pending/skipped/unavailable is not green. Use existing runner-owned pending/blocker routing, not polling or bypass. Failed required checks before merge, explicit hosted/replacement-coverage failures, independent failed guardrails, unregistered pending/failed evidence, hosted/HITL gates, protection refusals and open PRs remain gates.

**Registered asynchronous failure ownership:** the verifier validates canonical task/repo/workflow/head/check enrollment or attributed observer history per failed contract. Default local-sufficient merged tasks may close with red hosted facts retained and enrolled for monitoring; an authorized finalizer alone reconciles an eligible CI-only failed scheduler and retains its old outcome. Ordered successful observer receipts relate actual provider-verified coverage to old failures; pending/unavailable/cancelled replacements are not green. No notification grants repair, reopen or resume consent. Explicit hosted/remote-replacement gates still require actual applicable success. The existing narrowly recorded operator-approved hosted override remains available, never a waiver of failed local validation/smoke, open PRs, admin/protection bypasses, protected direct pushes, deploy/release gates or non-hosted guardrails.

## 4. Sync generated progress

After checklist verification, run exactly one sync; never manually edit generated INDEX task rows, README epic rows or canonical epic status:

```bash
pivan-harness sync-progress <epic-slug> <task-id>
```

Report the derived percentage from checklist verification: completed eligible phase leaves / total, nearest integer (ties up), empty 0%; Done 100%, Cancelled 0%. `[-]` cancels only that item, not its children; cancelled leaves, grouping parents, non-Phases sections and fenced examples do not count. Never maintain Progress metadata/bars or milestone weights. 100% does not authorize Done; preserve readiness/evidence/human gates. Sync writes generated summaries only. Before removing legacy metadata from a live workspace, obtain installation approval and prove compatible installed readers/writers.

## 5. Close-only artifact promotion

At close only, scan task-local `content/`. Use `git mv` to promote accepted/reused epic outputs to `epics/E000N-<epic>/content/` and update links. Inputs stay task-local; scratch stays in workspace-root `tmp/<epic-id>/<task-id>/`.

## 6. Auto-verify when PR evidence exists

Skip if the checklist has no PR references or the last `## YYYY-MM-DD HH:MM — /rh-verify` trace entry is under 10 minutes old. Otherwise run the active task's verification flow. If offline, append `verify skipped — no network` and continue; this auto-verify alone must not block.

## Rules

Read before writing; persist meaningful execution deltas immediately. The sweep reconciles concise, truthful state at breakpoints. Do not run `git add`, `git commit` or `git push` here: operational state persistence is separate from feature delivery. Never manually commit trace/checklist/lock/Kanban/generated progress into feature PRs.
