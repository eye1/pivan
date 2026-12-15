# Checklist Schema v1 — canonical spec

The only root `checklist.md` format, written by `pivan-harness checklist` and consumed by GUI `checklist-parser.ts`.

Checklist owns current execution state and actionable checkboxes. Plan owns problem/outcome, scope/non-goals, acceptance, analyzed context, constraints/risks/resolved assumptions and high-level strategy. Phase names/order may match; do not copy granular actions into plan. For newly finalized or explicitly targeted tasks, run `pivan-harness plan-checklist-lint <task-dir>`; do not scan historical tasks.

## Section order (non-negotiable)

| #   | Section                      | Contract                                                             |
| --- | ---------------------------- | -------------------------------------------------------------------- |
| 1   | `# Task TNNNN — Short Title` | Required H1 with task ID/title                                       |
| 2   | Breadcrumbs                  | Optional epic link plus plan/trace links                             |
| 3   | `## Status:`                 | Required canonical emoji/text; optional task blockers directly below |
| 4   | Metadata                     | Required `**Epic:**`; creator/timestamp rules below; no stored progress |
| 5   | `## Goal`                    | Required single plain-Markdown paragraph                             |
| 6   | `## Phases`                  | Execution phase headings/checkboxes                                  |
| 7   | `## Dependencies`            | Optional checkbox list                                               |
| 8   | `## Outputs`                 | Optional checkbox list of created/modified paths                     |
| 9   | `## Notes`                   | Optional free-form content; always last, preserved verbatim          |

Omit optional sections when unnecessary; never reorder them.

## Meta block (Status / Epic)

```markdown
## Status: 🔴 Blocked

Blocked by: E0012/T0001 — waiting for source archive access

**Epic:** E0005-pivan
**Created by:** Jane Developer
**Created at:** 2026-10-11T07:30:02Z
```

- Exactly one `## Status:` heading with one canonical emoji/text: 🟡 Not started / In progress, ✅ Done, 🔴 Blocked or ❌ Cancelled. 🔵 Proposed remains valid only on historical E0001 records; new Proposed publication is retired.
- One `Blocked by: E000N/TNNNN — <reason>` per task blocker, immediately below status and before metadata.
- Epic is a required bold-label line. Do not author Progress metadata or bars; legacy fields are tolerated but ignored.
- Creator comes **only** from workspace `git config user.name`, never OS-user/lock-owner/prose inference. Require nonempty `**Created by:**` while `**Task creation state:** creating`; any present creator line must be nonempty. Finalized historical tasks lacking creator metadata remain valid—no broad backfill.
- `**Created at:**` is helper-authored canonical RFC3339 UTC (the producer emits `YYYY-MM-DDTHH:MM:SSZ`), required while creation state is `creating`. Any present timestamp must use UTC `Z` and a real calendar date/time; the existing verifier also accepts fractional seconds before `Z`. Preserve creator and timestamp during expansion, retries and recovery. Finalized historical tasks without a timestamp remain valid; do not backfill them.
- `**Task creation state:** creating` marks a stub still being expanded; creation sets `finalized` only after the full packet is written. Absent on historical tasks.
- `**Technical specification:** [tech-spec.md](tech-spec.md)` links an applicable spec; omit it when the task has none.
- `**Closed at:**` (zoned ISO instant) and `**Closure ID:**` (32 hex) are written together by the finalizer directly below the terminal status; never author them by hand. Retention and CI-monitoring eligibility read Closed at; missing, duplicate, malformed or future values keep resources and are reported. Historical terminal tasks without them stay valid.

## Legacy summary compatibility

What's left is retired: do not create, update or synchronize it. Historical sections remain unchanged in raw editing/diffs, are hidden in checklist presentation and impose no validation or phase-summary consistency obligations. Use phase work and Notes/trace for current execution state; this introduces no replacement summary.

## Goal

Under exact `## Goal`, write one paragraph of plain Markdown, no checklist. Keep it a short outcome brief ([documentation → Task packet](../documentation/SKILL.md#task-packet)); `plan-checklist-lint` warns above 50 words.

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

Task percentage is completed / eligible leaves, rounded to nearest integer with ties upward; no eligible leaves yields 0%. Canonical Done overrides to 100%, Cancelled to 0%, without changing raw completed/total counters. An open task may derive 100%; it does not grant lifecycle authority. Real pending phase items (including children of cancelled parents), and all independent close/evidence gates still apply. Authors update status and work items, never percentages or milestone weights. Sync regenerates summaries without modifying checklists; finalization changes authorized status without adding progress metadata.

Older installed tooling may reject metadata-free files or recreate fields. Install a compatible app/harness with explicit approval and verify readers/writers before migrating a live workspace; preserve legacy prose and unrelated task state.

## Dependencies (optional)

Exact `## Dependencies`, followed by checkboxes such as `- [ ] npm install …`.

## Outputs (optional)

Exact `## Outputs`, followed by path/result checkboxes, e.g. `- [x] src/Component.tsx — implemented surface`.

## Notes (optional — free-form)

Exact `## Notes` must be last. Everything below is free-form/unparsed (including tables and checkboxes), preserved verbatim. Edit Notes directly; Notes have no phase-item addresses. `pivan-harness checklist list <file>` discovers current phase-item addresses; `checklist check <file> <phase>/<item> [...]` completes selected pending items only. Direct checklist edits remain allowed, including mixed updates. `checklist verify <file>` is read-only validation; neither checking nor verification updates Notes/status, maintains other task state or authorizes Done.

## Validation rules (enforced by `pivan-harness checklist verify`)

`pivan-harness checklist verify <path>` is read-only schema validation. The optional single-task plan/checklist lint checks duplicated granular actions, not shared phase names/strategy.

| Rule | Check                                                                   |
| ---- | ----------------------------------------------------------------------- |
| R1   | H1 matches `# Task TNNNN — …` or `# Checklist …`                        |
| R2   | `## Status:` exists                                                     |
| R3   | Status uses canonical emoji/text                                        |
| R4   | Bold Epic metadata follows status/blockers                              |
| R5   | Retired: stored Progress metadata is ignored                            |
| R6   | Retired: legacy summary presence is not required                        |
| R7   | Active tasks have Goal                                                  |
| R8   | Retired: legacy summary phase references are inert                      |
| R9   | Phase headings match `### Phase N — Name` or `### Phase N`              |
| R10  | Phase bodies contain checkboxes; structured blockers may precede them   |
| R11  | Notes, if present, is last                                              |
| R12  | No orphan text between H1/navigation and first H2                       |
| R13  | Retired: legacy summary/body consistency is not checked                 |
| R14  | Present creator is nonempty; required when creation state is `creating` |
| R15  | Present Created at is canonical UTC and valid; required when creation state is `creating` |
| R17  | Not started, In progress and Proposed checklists have checkboxes in the first `## Phases` section and no top-level `## Phase N` headings |
