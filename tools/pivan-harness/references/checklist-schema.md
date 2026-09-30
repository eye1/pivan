# Checklist Schema v1 — canonical spec

The only root `checklist.md` format, written by `pivan-harness checklist` and consumed by GUI `checklist-parser.ts`.

Checklist owns current execution state and actionable checkboxes. Plan owns problem/outcome, scope/non-goals, acceptance, analyzed context, constraints/risks/resolved assumptions and high-level strategy. Phase names/order may match; do not copy granular actions into plan. For newly finalized or explicitly targeted tasks, run `pivan-harness plan-checklist-lint <task-dir>`; do not scan historical tasks.

## Section order (non-negotiable)

| #   | Section                      | Contract                                                             |
| --- | ---------------------------- | -------------------------------------------------------------------- |
| 1   | `# Task TNNNN — Short Title` | Required H1 with task ID/title                                       |
| 2   | Breadcrumbs                  | Optional epic link plus plan/trace links                             |
| 3   | `## Status:`                 | Required canonical emoji/text; optional task blockers directly below |
| 4   | Metadata                     | Required `**Epic:**`; creator rules below; no stored progress        |
| 5   | `## 👉 What's left`          | Required prioritized checkboxes                                      |
| 6   | `## Goal`                    | Required single plain-Markdown paragraph                             |
| 7   | `## Phases`                  | Required phase headings and action checkboxes                        |
| 8   | `## Dependencies`            | Optional checkbox list                                               |
| 9   | `## Outputs`                 | Optional checkbox list of created/modified paths                     |
| 10  | `## Notes`                   | Optional free-form content; always last, preserved verbatim          |

Omit optional sections when unnecessary; never reorder them.

## Meta block (Status / Epic)

```markdown
## Status: 🔴 Blocked

Blocked by: E0012/T0001 — waiting for source archive access

**Epic:** E0005-pivan
**Created by:** Jane Developer
```

- Exactly one `## Status:` heading with one canonical emoji/text: 🟡 Not started / In progress, ✅ Done, 🔴 Blocked, ❌ Cancelled, or 🔵 Proposed (E0001 only).
- One `Blocked by: E000N/TNNNN — <reason>` per task blocker, immediately below status and before metadata.
- Epic is a required bold-label line. Do not author Progress metadata or bars; legacy fields are tolerated but ignored.
- Creator comes **only** from workspace `git config user.name`, never OS-user/lock-owner/prose inference. Require nonempty `**Created by:**` while `**Task creation state:** creating`; any present creator line must be nonempty. Finalized historical tasks lacking creator metadata remain valid—no broad backfill.

## 👉 What's left

```markdown
## 👉 What's left

- [ ] Phase 3 — remaining work
- [x] Phase 1 — completed work
- [x] Phase 2 — completed work
```

Use the exact heading. Only `- [ ]`/`- [x]`/`- [X]`/`- [-]` items, incomplete first and completed last; no prose/subheadings. Completed phase rows require matching bodies with no unchecked items.

## Goal

Under exact `## Goal`, write one paragraph of plain Markdown, no checklist.

## Phases

```markdown
## Phases

### Phase 1 — Short title

- [x] Step one
  - [x] Nested step
  - [ ] Pending nested step

### Phase 2 — Short title

Blocked by: E0012/T0001 — waiting for source archive access

- [ ] Step one
```

Use `### Phase N — Title` (or `### Phase N`); N may be numeric or a label such as `V3.1`/`A`. Preserve document order. Each body has checkboxes, optionally nested. Between heading and first item allow only structured phase blockers, one per line.

## Derived progress and cancellation

Only checkbox leaves under the first `## Phases` count. Group/parent rows, other sections and fenced code examples do not count. `[-]` explicitly cancels that item only: cancelled leaves count in neither numerator nor denominator, while children remain independently eligible. A parent with only cancelled children never becomes a leaf. `[x]` and `[X]` are completed; `[ ]` is pending. Plain bullets participate in nesting but do not count themselves.

Task percentage is completed / eligible leaves, rounded to nearest integer with ties upward; no eligible leaves yields 0%. Canonical Done overrides to 100%, Cancelled to 0%, without changing raw completed/total counters. An open task may derive 100%; it does not grant lifecycle authority. Real pending phase items (including children of cancelled parents), summary/body consistency and all close/evidence gates still apply. Authors update status and work items, never percentages or milestone weights. Sync regenerates summaries without modifying checklists; finalization changes authorized status without adding progress metadata.

Older installed tooling may reject metadata-free files or recreate fields. Install a compatible app/harness with explicit approval and verify readers/writers before migrating a live workspace; preserve legacy prose and unrelated task state.

## Dependencies (optional)

Exact `## Dependencies`, followed by checkboxes such as `- [ ] npm install …`.

## Outputs (optional)

Exact `## Outputs`, followed by path/result checkboxes, e.g. `- [x] src/Component.tsx — implemented surface`.

## Notes (optional — free-form)

Exact `## Notes` must be last. Everything below is free-form/unparsed (including tables and checkboxes), preserved verbatim unless deliberately changed in a checkpoint candidate.

## Explicit execution checkpoints

With a compatible runtime, running Kanban agents use:

```bash
# Capture from the original checklist BEFORE editing a scratch candidate.
shasum -a 256 "$PIVAN_TASK_PATH/checklist.md" "$PIVAN_TASK_PATH/kanban.json"
pivan-harness checklist update "$PIVAN_TASK_PATH/checklist.md" \
  --content-file "$PIVAN_TASK_SCRATCH/checklist-candidate.md" \
  --expected-sha256 <original-checklist-digest> --expected-kanban-sha256 <original-kanban-digest> \
  --run-id <current-scheduler-run-id> \
  --phase qa --next-action "Inspect smoke" --evidence "Focused tests passed"
```

Legacy v1/v2 active presets: `implementation` (`coding` alias), `qa`, `review-pr`, `integrate`. They declare lane and substate together under the existing running scheduler. Every running Kanban update requires an explicit phase, including unchanged-state reaffirmation; reaffirmation does not append a fictitious transition. The update preserves gates, scheduler/session timing/identity, first implementation time, costs, PR/CI facts and successor declaration. No progress, phase heading or assistant narrative establishes workflow phase.

For legacy v1/v2, missing/invalid phase, stale digest/run/task identity, non-running scheduler, stop/pause requests, malformed candidates/metadata and terminal checklist claims reject with nonzero exit before accepting a live update. A checkpoint cannot launch/resume/settle a worker, clear gates, authorize successor consent or finalize Done. Use existing lifecycle/terminal verification and task-finalize for those paths. Non-Kanban/creation updates may omit execution parameters and never manufacture a scheduler. `verify` remains read-only and takes no phase parameters.

On coordinated native `taskRecover: 2` channels, ordinary `task-check` declarations need no prelaunch contract. Schema-v2 local failure evidence does not stop the owning worker; checkpoints preserve that evidence and delivery remains blocked. Native `task-recover` can reconcile exact-owner legacy generic Validation failed into repair-capable bookkeeping while retaining an unresolved failure reference. Existing shell reports are explicitly worker-reported, not native execution receipts; arbitrary logs or bare phases cannot clear gates. See source `docs/task-recovery.md` for exact commands, supersession and adoption. Await `applied`, reread canonical files and continue normal checkpoints. Legacy `taskRecover: 1` retains captured-contract/native-receipt recovery; missing capabilities/contracts are not backfilled. Explicitly cancelled legacy requirements remain cancelled, never passed.

A non-running checkpoint refusal does not imply the linked RPC worker disconnected. If it is live, a compatible native channel may accept `pivan-harness task-continue "$PIVAN_TASK_PATH" --operator-message latest --phase implementation --next-action "Continue the approved work" --evidence "Explicit operator gate resolution"` only after the model verifies that exact operator intent. Await `applied`, reread both files and rebuild the checkpoint. Saved gates remain; arbitrary chat, copied records or phase declarations grant nothing. Unsupported/uncertain outcomes require evidence inspection, not another worker. Disconnected workers retain native Resume.

Writers cooperate through a task-directory inode lease separate from retention admission. Each file replacement is atomic; the two-file pair is **not** a filesystem transaction. An interruption returns `INCOMPLETE` and retains original/candidate snapshots at task scratch `checkpoint-incomplete.json`; subsequent supported writes refuse until recovery. Inspect both live files and the recovery record, reconcile with current lifecycle facts under exclusive task-writer ownership, then archive/remove the recovery record only after schema/consistency verification. Never blindly retry or roll back newer facts. A crash after both replacements but before record removal is still incomplete until inspected. Direct human/legacy/external edits remain possible and are outside this coupled guarantee.

Ship runtime, app writers and scaffold together. Do not enable this instruction in a live workspace whose installed runtime lacks `checklist update`; retain legacy verify/transition guidance until explicitly authorized compatible installation. No mass record migration is required. Boards use explicit metadata, canonical terminal status and conservative nonterminal status fallback, never completion percentages as phase authority.

### Schema-v3 snapshot/checkpoint facade

Compatible v3 source uses `pivan-harness task-state read <task-dir> --json` and
`task-state checkpoint <task-dir> --expected <token> --content-file <candidate>
--phase implementation|qa|review-pr|integrate --condition working|blocked|needs-operator
--next-action <text> --evidence <text> [--reason <text>]`. The directory-based facade
delegates to the same checklist writer; the low-level `checklist update` spelling
still requires the canonical root `checklist.md` path. V3 reuses `currentLane` and
adds `phaseDeclaredAt`; declarations preserve scheduler state and real gates,
including failed checks, instead of requiring lifecycle recovery solely for phase
recording. Non-working conditions require a reason. Stop/Pause permits only bounded
observational non-working declarations. Cancelled/terminal writes remain refused.

The opaque token binds task/checklist/phase/policy/owner fields; independent CI/PR/
cost observations survive. Read refuses an incomplete pair. `task-state reconcile`
can roll forward only its exact inode-bound retained pair, never overwrite newer
facts, clear failures or grant worker/Done authority. Existing digest callers remain
supported conservatively. See the complete source [task-state contract](../../../docs/task-state.md).
Production creation remains legacy pending coordinated later adoption; do not
migrate live records, retrofit channels or patch installed tools.

## Closed task with pending completion acknowledgment

Compatible finalizers distinguish completed task closure from its native-channel
acknowledgment. `RESULT: closed-ack-pending` (exit 4) with `Closure: closed` leaves
Done/Complete intact; do not convert it to a validation failure or restart/reopen
the task. `task-finalize <task> --retry-ack` may publish only the acknowledgment
using the retained original channel and immutable successful close-tail proof.
Missing proof, invalidated authority or conflicting records refuse. Never create
replacement proof from checklist text or copy channels. `Acknowledgment:
published` is not native acceptance: settlement and successor consent remain
separate. Adopt app/runtime together; source delivery alone does not retrofit
historical completion evidence or installed sessions.

## Validation rules (enforced by `pivan-harness checklist verify`)

`pivan-harness checklist verify <path>` is read-only schema validation. The optional single-task plan/checklist lint checks duplicated granular actions, not shared phase names/strategy.

| Rule | Check                                                                              |
| ---- | ---------------------------------------------------------------------------------- |
| R1   | H1 matches `# Task TNNNN — …` or `# Checklist …`                                   |
| R2   | `## Status:` exists                                                                |
| R3   | Status uses canonical emoji/text                                                   |
| R4   | Bold Epic metadata follows status/blockers                                         |
| R5   | Retired: stored Progress metadata is ignored                                       |
| R6   | Active tasks have exact What's left heading                                        |
| R7   | Active tasks have Goal                                                             |
| R8   | Phase references in What's left require Phases                                     |
| R9   | Phase headings match `### Phase N — Name` or `### Phase N`                         |
| R10  | Phase bodies contain checkboxes; structured blockers may precede them              |
| R11  | Notes, if present, is last                                                         |
| R12  | No orphan text between H1/navigation and first H2                                  |
| R13  | Each completed open-task summary phase has a matching body without unchecked items |
| R14  | Present creator is nonempty; required when creation state is `creating`            |
