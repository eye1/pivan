# Checklist Schema v1 — canonical spec

The only root `checklist.md` format, written by `pivan-harness checklist` and consumed by GUI `checklist-parser.ts`.

Checklist owns current execution state and actionable checkboxes. Plan owns problem/outcome, scope/non-goals, acceptance, analyzed context, constraints/risks/resolved assumptions and high-level strategy. Phase names/order may match; do not copy granular actions into plan. For newly finalized or explicitly targeted tasks, run `pivan-harness plan-checklist-lint <task-dir>`; do not scan historical tasks.

## Section order (non-negotiable)

| #   | Section                      | Contract                                                             |
| --- | ---------------------------- | -------------------------------------------------------------------- |
| 1   | `# Task TNNNN — Short Title` | Required H1 with task ID/title                                       |
| 2   | Breadcrumbs                  | Optional epic link plus plan/trace links                             |
| 3   | `## Status:`                 | Required canonical emoji/text; optional task blockers directly below |
| 4   | Metadata                     | Required `**Epic:**` and `**Progress:**`; creator rules below        |
| 5   | `## 👉 What's left`          | Required prioritized checkboxes                                      |
| 6   | `## Goal`                    | Required single plain-Markdown paragraph                             |
| 7   | `## Phases`                  | Required phase headings and action checkboxes                        |
| 8   | `## Dependencies`            | Optional checkbox list                                               |
| 9   | `## Outputs`                 | Optional checkbox list of created/modified paths                     |
| 10  | `## Notes`                   | Optional free-form content; always last, preserved verbatim          |

Omit optional sections when unnecessary; never reorder them.

## Meta block (Status / Epic / Progress)

```markdown
## Status: 🔴 Blocked

Blocked by: E0012/T0001 — waiting for source archive access

**Epic:** E0005-pivan
**Created by:** Jane Developer
**Progress:** █████░░░░░ 50%
```

- Exactly one `## Status:` heading with one canonical emoji/text: 🟡 Not started / In progress, ✅ Done, 🔴 Blocked, ❌ Cancelled, or 🔵 Proposed (E0001 only).
- One `Blocked by: E000N/TNNNN — <reason>` per task blocker, immediately below status and before metadata.
- Epic/progress are required bold-label lines. Progress is ten full/empty blocks (`█░`; verifier also accepts `■□`) then a space and percentage.
- Creator comes **only** from workspace `git config user.name`, never OS-user/lock-owner/prose inference. Require nonempty `**Created by:**` while `**Task creation state:** creating`; any present creator line must be nonempty. Finalized historical tasks lacking creator metadata remain valid—no broad backfill.

## 👉 What's left

```markdown
## 👉 What's left

- [ ] Phase 3 — remaining work
- [x] Phase 1 — completed work
- [x] Phase 2 — completed work
```

Use the exact heading. Only `- [ ]`/`- [x]` items, incomplete first and completed last; no prose/subheadings. Completed phase rows require matching bodies with no unchecked items.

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

## Dependencies (optional)

Exact `## Dependencies`, followed by checkboxes such as `- [ ] npm install …`.

## Outputs (optional)

Exact `## Outputs`, followed by path/result checkboxes, e.g. `- [x] src/Component.tsx — implemented surface`.

## Notes (optional — free-form)

Exact `## Notes` must be last. Everything below is free-form/unparsed (including tables and checkboxes), preserved verbatim. `pivan-harness checklist update-notes` replaces the entire section.

## Validation rules (enforced by `pivan-harness checklist verify`)

`pivan-harness checklist verify <path>` is read-only schema validation. The optional single-task plan/checklist lint checks duplicated granular actions, not shared phase names/strategy.

| Rule | Check                                                                              |
| ---- | ---------------------------------------------------------------------------------- |
| R1   | H1 matches `# Task TNNNN — …` or `# Checklist …`                                   |
| R2   | `## Status:` exists                                                                |
| R3   | Status uses canonical emoji/text                                                   |
| R4   | Bold Epic/Progress metadata follows status/blockers                                |
| R5   | Progress matches ten `█░■□` characters plus ` <pct>%`                              |
| R6   | Active tasks have exact What's left heading                                        |
| R7   | Active tasks have Goal                                                             |
| R8   | Phase references in What's left require Phases                                     |
| R9   | Phase headings match `### Phase N — Name` or `### Phase N`                         |
| R10  | Phase bodies contain checkboxes; structured blockers may precede them              |
| R11  | Notes, if present, is last                                                         |
| R12  | No orphan text between H1/navigation and first H2                                  |
| R13  | Each completed open-task summary phase has a matching body without unchecked items |
| R14  | Present creator is nonempty; required when creation state is `creating`            |
