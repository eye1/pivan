# Checklist Schema v1 — canonical spec

The **only** valid format for root `checklist.md` files in this workspace.
The `pivan-harness checklist` API writes this format. The GUI `checklist-parser.ts` expects this format.

`checklist.md` owns current execution state and granular actionable checkbox items. `plan.md` owns the durable contract and high-level strategy: problem/motivation, desired outcome, scope/non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions, and phase intent. Phase names/sequencing may align across the two files, but checklist-style action steps should not be copied into `plan.md`. For newly finalized or explicitly targeted tasks, run `pivan-harness plan-checklist-lint <task-dir>` to check that split without scanning historical tasks.

---

## Section order (non-negotiable)

Every checklist must contain sections in this exact order. Sections marked **(optional)** may be omitted; all others are required.

| #   | Heading                                                         | Required | Content                                                                                                                         |
| --- | --------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `# Task TNNNN — Short Title`                                    | ✅       | H1 — task ID + slug                                                                                                             |
| 2   | _(breadcrumb links)_                                            | ❌       | `← [epic](../../INDEX.md)` + `→ [plan](plan.md) · [trace](trace.md)`                                                            |
| 3   | `## Status:` …                                                  | ✅       | Single emoji status + text; optional task-level `Blocked by:` lines immediately below                                           |
| 4   | `**Epic:**` / creator-aware `**Created by:**` / `**Progress:**` | ✅       | Key-value metadata block; new task stubs in `creating` state must record creator metadata from workspace `git config user.name` |
| 5   | `## 👉 What's left`                                             | ✅       | Prioritized `- [ ]` / `- [x]` list                                                                                              |
| 6   | `## Goal`                                                       | ✅       | One paragraph                                                                                                                   |
| 7   | `## Phases`                                                     | ✅       | `### Phase N — Title` sub-headings with `- [ ]` items                                                                           |
| 8   | `## Dependencies`                                               | ❌       | `- [ ]` list (e.g. `npm install …`)                                                                                             |
| 9   | `## Outputs`                                                    | ❌       | `- [ ]` list of file paths created/modified                                                                                     |
| 10  | `## Notes`                                                      | ❌       | Free-form markdown. Preserved verbatim, never parsed structurally.                                                              |

---

## Meta block (Status / Epic / Progress)

```markdown
## Status: 🔴 Blocked

Blocked by: E0012/T0001 — waiting for source archive access

**Epic:** E0005-pivan
**Created by:** Jane Developer
**Progress:** █████░░░░░ 50%
```

**Rules:**

- `## Status:` is its own `##` heading line — exactly one emoji followed by text (e.g. `🟡 In progress`, `✅ Done`, `🔴 Blocked`)
- Optional task-level blockers use `Blocked by: E000N/TNNNN — <reason>` directly under the status line, before the metadata block
- `**Epic:**` and `**Progress:**` are required bold-label metadata lines after any task-level blocker lines
- `**Created by:** <git config user.name>` records task creator identity from workspace Git config only, with no OS-user, lock-owner, or prose fallback inference
- `**Created by:**` is required while `**Task creation state:** creating` is present, and any present `**Created by:**` line must be non-empty; finalized historical tasks without creator metadata remain valid to avoid broad backfill
- Progress bar uses `█` (full) and `░` (empty) characters — 10 blocks total; percentage follows after a space

Valid status emojis: `🟡` (Not started / In progress), `✅` (Done), `🔴` (Blocked), `❌` (Cancelled), `🔵` (Proposed — E0001 only)

---

## 👉 What's left

```markdown
## 👉 What's left

- [ ] Phase 3 — remaining work description
- [x] Phase 1 — completed work
- [x] Phase 2 — completed work
```

**Rules:**

- Must start with `## 👉 What's left` (exact heading, including emoji)
- Contains `- [ ]` / `- [x]` checklist items only
- Incomplete items first, completed items last (prioritized)
- No narrative text, no sub-headings — pure checklist

---

## Goal

```markdown
## Goal

Single paragraph describing what the task accomplishes.
```

One paragraph of plain markdown. No checklist items.

---

## Phases

```markdown
## Phases

### Phase 1 — Short title

- [x] Step one description
- [x] Step two description
  - [x] Sub-step (nested)
  - [ ] Sub-step pending

### Phase 2 — Short title

Blocked by: E0012/T0001 — waiting for source archive access

- [ ] Step one
- [ ] Step two
```

**Rules:**

- Must start with `## Phases`
- Each phase is `### Phase N — Title` (N is a number or label like `V3.1`, `1`, `A`)
- Phase body contains `- [ ]` / `- [x]` checklist items with optional nesting
- Optional phase-level blockers use `Blocked by: E000N/TNNNN — <reason>` immediately under the phase heading, before any checkbox item
- Phases are ordered in the document (no automatic reordering by parser)
- No narrative text between phase headings and first checklist item except structured `Blocked by:` lines

---

## Dependencies (optional)

```markdown
## Dependencies

- [x] `npm install some-package`
- [ ] `cargo install some-tool`
```

---

## Outputs (optional)

```markdown
## Outputs

- [x] `src/components/NewComponent.tsx` — description of what was created
- [x] `src/App.css` — styles for the new component
```

---

## Notes (optional — free-form)

```markdown
## Notes

Any markdown content here. Tables, 2D grids, extra commentary, **bold**,
`code`, links — anything goes. The parser ignores this section completely.
The script API preserves it verbatim.

| Col A | Col B |
| ----- | ----- |
| val 1 | val 2 |
```

**Rules:**

- Must be the **last** section in the file. Everything below `## Notes` is free-form.
- Never parsed for checklist items or phases.
- The script API's `update-notes` subcommand replaces the entire Notes section.

---

## Validation rules (enforced by `pivan-harness checklist verify`)

These schema rules validate `checklist.md` only through `pivan-harness checklist verify <path>`. The optional single-task plan/checklist split check is `pivan-harness plan-checklist-lint <task-dir>`; it flags duplicated checklist action items in `plan.md` while allowing shared phase names and high-level strategy.

| Rule | Check                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- |
| R1   | H1 matches `# Task TNNNN — …` or `# Checklist …`                                                                              |
| R2   | `## Status:` section exists                                                                                                   |
| R3   | Status value is one of the canonical emoji + text statuses                                                                    |
| R4   | `**Epic:**` and `**Progress:**` lines are present in the Status metadata block                                                |
| R5   | Progress bar is 10 chars of `█░■□` + ` <pct>%`                                                                                |
| R6   | `## 👉 What's left` exists for active tasks                                                                                   |
| R7   | `## Goal` exists for active tasks                                                                                             |
| R8   | If What's left references phases, `## Phases` exists for active tasks                                                         |
| R9   | Each phase heading matches `### Phase N — Name` or `### Phase N`                                                              |
| R10  | Phase bodies contain checkbox items; `Blocked by: E000N/TNNNN — <reason>` is allowed immediately under a phase heading        |
| R11  | `## Notes` is the last section (if present)                                                                                   |
| R12  | No orphaned text appears between the H1/nav block and first `##` section                                                      |
| R13  | For open tasks, each completed `Phase N` row in `## 👉 What's left` has a matching `### Phase N` body with no unchecked items |
| R14  | `**Created by:**` is non-empty when present and is required for checklists whose `**Task creation state:**` is `creating`     |
