# rh-task helper — task-state sweep

Run before switching tasks, ending a session, releasing a lock, after significant plan/scope decisions, and first in task close. Read current task state before writing; persist deltas, then verify/sync as applicable. These helper instructions may be reused under the runtime/AGENTS guidance-reuse rule when usable and unchanged; Resume alone does not require rereading them. Missing/changed/uncertain guidance still needs a genuine read. Reuse never skips this sweep or fresh mutable task/control checks.

For an existing Kanban task, read/reuse [stage semantics](kanban-stages.md) when selecting or reaffirming dominant work, including Resume and review/readiness. Current controls remain independent; non-Kanban sweeps gain no scheduler.

## 0. Friction + learning scan (mandatory)

Scan the conversation since the last `### YYYY-MM-DD HH:MM` trace entry. Include hidden overhead, not only operator-visible mistakes.

### What counts as friction

Capture only evidenced avoidable harness/process drag with a plausible reusable harness/workflow improvement. A specific incident can expose a general defect; task-specific detail alone neither qualifies nor excludes it. A supported remedy hypothesis is enough; a completed fix is not required.

1. Treat operator input, tool failures/retries, scanner counts/snippets and historical friction labels as **candidate signals**, not findings. Inspect bounded context for what happened and why it was avoidable.
2. Identify the reusable mechanism that could prevent/reduce the drag. Ordinary implementation uncertainty or a signal without supporting context does not qualify.
3. If unqualified, do not create/append a friction entry. Keep consequential decisions, actual validation failures, blockers and recovery evidence in normal trace/checklist state; do not erase adverse facts or log every message.
4. If qualified, capture the generalized issue and plausible remedy in Finding, with incident references in Evidence. Capture is record-only; it neither creates work nor grants implementation approval.

**Types describe the drag, not its scope, severity or destination.** Choose the dominant type in Finding; use the compatible Category vocabulary for the observed symptom (mappings below are examples, not new stored values). Types can overlap; do not duplicate an incident merely to assign labels.

| Type                | Distinction and qualifying example                                                                                                       | Category examples     |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Operator disruption | Avoidable interaction/lifecycle disruption: repeated clarification caused by contradictory intake rules, not merely an operator response | correction, ambiguity |
| Tooling breakdown   | Prescribed path fails: helper retries caused by contradictory instructions; identify the broken contract and remedy                      | tool-failure, retry   |
| Hidden overhead     | Unnecessary effort/context: repeated dumps or setup that bounded reads/reusable setup could avoid, even on a successful run              | retry, other          |
| Duplicated work     | Work redone because durable routing/state is missing: repeated rediscovery that a persistent owner/index could prevent                   | other                 |
| Stale assumptions   | Outdated canonical task/branch/command facts cause a wrong action: operator corrects a wrong branch caused by stale routing              | correction, ambiguity |
| Reusable learning   | Supported process improvement exposed by avoidable drag, even when work succeeds; not a catch-all for coding discoveries                 | learning              |

For repeated command failures, record the unsafe construction and safer form (see `bash-cli`). For repeated large outputs, record the search/read/log pattern, why a bounded excerpt/artifact sufficed, and any existing output-budget task. A reusable harness fix need not have disrupted the operator visibly.

Append only qualified findings to task-local `friction.md`, not trace. With none, leave any existing file unchanged; do not create one. Preserve existing fields/categories and historical entries; do not relabel history.

```markdown
← [checklist](checklist.md)

# Friction — <task title>

### YYYY-MM-DD HH:MM — <short label>

- Scope: task | epic | harness
- Category: correction | retry | tool-failure | ambiguity | learning | other
- Finding: <type; generalized avoidable drag and plausible reusable remedy>
- Evidence: <bounded incident/context and tool/command/operator prompt/task reference, no secrets>
- Routed to: none | <existing owner reference, if known>
```

### Non-examples

Do not capture new requests, preferences, questionnaire answers, deliberate scope changes or normal clarifications merely because the operator spoke. “Actually use X” after a requirements change is not friction by itself; a correction qualifies only with evidence of avoidable reusable process drag, not automatic operator blame or failure.

Ordinary code/test/format failures, unfamiliar-code exploration, bounded validation, immediately corrected one-off typos, task-local scope gaps and downstream bugs are not friction unless context establishes a reusable harness/workflow defect. Transient external/network/registry failure without a Pivan remedy is not friction; preserve its actual blocker/recovery evidence normally. Repeated failure alone is not proof.

### Record-only boundary

A sweep records qualified task, epic and harness findings only in this task's `friction.md`, regardless of severity or recurrence. It must not publish a ticket, reserve an ID, modify epic policy, invoke proposal/cost helpers, or interrupt the authorized task for improvement approval. If an existing owner is known, record its reference without creating or modifying that owner; otherwise use `none`. Historical routing values remain readable and unchanged.

Explicit operator-invoked wrench or friction-scan intake separately evaluates evidence, ownership and duplicates and may create ordinary finalized `🟡 Not started` tasks through `task-lifecycle.md`. Capture does not invoke that intake. Continue authorized task work and bounded necessary repairs under the existing scope/safety rules; capture grants no unrelated improvement authority.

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

This read-only schema check validates supported status, metadata and phase shape, not engineering completeness. Unchecked work remains truthful and requires a disposition when intentionally accepting completion; it is not a runtime completion veto. Legacy summaries impose no requirements.

For requested executable-chain creation/link changes, first read the active epic catalog's Pivan source `docs/task-successors.md` → **Guided creation recipe**. Validate complete schemas, canonical predecessor agreement and exact order/count against read-only root discovery; blockers/prose are insufficient. Report declaration, validation, approval and startup separately; validation must not obtain authority. Missing docs/capability is a limitation, not completion evidence.

## 3. Independent lifecycle, worker and delivery facts

Apply [Delivery before agent completion](SKILL.md#delivery-before-agent-completion): all required delivery PRs must be confirmed merged before ordinary agent close; only explicit operator acceptance permits this particular unfinished delivery. Pending feature CI leaves the task unfinished, not merge work checked off; keep foreground ownership through useful bounded task-ci-wait observations and checked merge under rh-task's unified run contract. Record actual worker/test/provider outcomes separately from the operator/session's completion judgment. Do not infer failure, approval or merge from handoff prose, percentages or a report selector. Preserve open PRs, red CI/history, monitoring and pending next actions with an explicit disposition; completion must not silently discard them or rewrite a worker to `succeeded`.

For optional read-only structural diagnostics:

```bash
pivan-harness kanban-terminal-state --soft-exit <task-path> [--pr-json <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json]
```

This is not mandatory state-transition admission. With the attributed-completion capability, legacy `RESULT: close-eligible` means supported lifecycle/handoff shape, never approval or sufficient engineering evidence. `safe-to-continue` is not a worker-start grant; structural `failed` describes an unsupported/unreadable input, not failed tests. Supplied PR JSON is optional scratch observation. Optional evidence/readiness tools validate their own reports only; missing, damaged, stale or adverse reports do not block ordinary lifecycle operations.

Engineering judgment still requires appropriate validation, useful diagnosis and truthful limitations. Pending/cancelled/unavailable hosted coverage is not green; real protection/check/review/credential restrictions still constrain delivery. Existing background merge/start controls, native settlement, Stop/Pause and resource ownership remain independent. A notification or Done status never grants repair, successor launch, merge or deletion. Follow `task-lifecycle.md` for explicit attributed close and partial-effect handling; report an older installed participant's limitations without evasion.

## 4. Sync generated progress

After checklist verification, run exactly one sync; never manually edit generated INDEX task rows, README epic rows or canonical epic status:

```bash
pivan-harness sync-progress <epic-slug> <task-id>
```

Report the derived percentage from checklist verification: completed eligible phase leaves / total, nearest integer (ties up), empty 0%; Done 100%, Cancelled 0%. `[-]` cancels only that item, not its children; cancelled leaves, grouping parents, non-Phases sections and fenced examples do not count. Never maintain Progress metadata/bars or milestone weights. 100% does not authorize Done; preserve explicit lifecycle judgment and independent action/human controls. Sync writes generated summaries only. Before removing legacy metadata from a live workspace, obtain installation approval and prove compatible installed readers/writers.

## 5. Close-only artifact promotion

At close only, scan task-local `content/`. Use `git mv` to promote accepted/reused epic outputs to `epics/E000N-<epic>/content/` and update links. Inputs stay task-local; scratch stays in workspace-root `tmp/<epic-id>/<task-id>/`.

## 6. Auto-verify when PR evidence exists

Skip if the checklist has no PR references or the last `## YYYY-MM-DD HH:MM — /rh-verify` trace entry is under 10 minutes old. Otherwise run the active task's verification flow. If offline, append `verify skipped — no network` and continue; this auto-verify alone must not block.

## Rules

Read before writing; persist meaningful execution deltas immediately. The sweep reconciles concise, truthful state at breakpoints. Do not run `git add`, `git commit` or `git push` here: operational state persistence is separate from feature delivery. Never manually commit trace/checklist/lock/Kanban/generated progress into feature PRs.
