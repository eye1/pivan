# Checklist Schema v1 — canonical spec

The **only** valid format for `checklist.md` files in this workspace.
The installed `pivan-harness checklist` API writes and validates this format. The GUI `checklist-parser.ts` expects this format.

---

## Section order (non-negotiable)

Every checklist must contain sections in this exact order. Sections marked **(optional)** may be omitted; all others are required.

| #   | Heading                                                   | Required | Content                                                                                                                              |
| --- | --------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `# Task TNNNN — Short Title`                              | ✅       | H1 — task ID + slug                                                                                                                  |
| 2   | _(breadcrumb links)_                                      | ❌       | `← [epic](../INDEX.md)` + root artifact links                                                                                        |
| 3   | `## Status:` …                                            | ✅       | Single emoji status + text                                                                                                           |
| 4   | `**Epic:**` / optional creator metadata / `**Progress:**` | ✅       | Key-value metadata block; new task stubs in `creating` state must include `**Created by:**` and canonical `**Created at:**` metadata |
| 5   | `## 👉 What's left`                                       | ✅       | Prioritized `- [ ]` / `- [x]` list                                                                                                   |
| 6   | `## Goal`                                                 | ✅       | One paragraph                                                                                                                        |
| 7   | `## Phases`                                               | ✅       | `### Phase N — Title` sub-headings with `- [ ]` items                                                                                |
| 8   | `## Dependencies`                                         | ❌       | `- [ ]` list (e.g. `npm install …`)                                                                                                  |
| 9   | `## Outputs`                                              | ❌       | `- [ ]` list of file paths created/modified                                                                                          |
| 10  | `## Notes`                                                | ❌       | Free-form markdown. Preserved verbatim, never parsed structurally.                                                                   |

---

## Meta block (Status / Epic / Progress)

```markdown
## Status: 🟡 In progress

**Epic:** E0007-repohub-gui
**Created by:** Jane Developer
**Created at:** 2026-07-16T13:45:00Z
**Progress:** █████░░░░░ 50%
```

**Rules:**

- `## Status:` is its own `##` heading line — exactly one emoji followed by text (e.g. `🟡 In progress`, `✅ Done`, `🔴 Blocked`)
- `**Epic:**` and `**Progress:**` are required bold-label metadata lines immediately after Status
- `**Created by:** <git config user.name>` records task creator identity from workspace Git config when present; it is required and nonblank for task stubs whose `**Task creation state:**` is `creating`
- `**Created at:** <RFC3339 UTC timestamp>` records canonical task stub creation time when present; it is required for task stubs whose `**Task creation state:**` is `creating` and must use `Z` UTC form such as `2026-07-16T13:45:00Z`
- Root checklist navigation labels must use plain root artifact names such as `[plan](plan.md)` and `[trace](trace.md)`; stale visible labels such as `v1 plan` or `v1 trace` are invalid for root `checklist.md` files.
- Progress bar uses `█` (full) and `░` (empty) characters — 10 blocks total; percentage follows after a space

Valid status emojis: `🟡` (Not started / In progress), `✅` (Done), `🔴` (Blocked), `❌` (Cancelled), `🔵` (Proposed — E0006 only)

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

- [ ] Step one
- [ ] Step two
```

**Rules:**

- Must start with `## Phases`
- Each phase is `### Phase N — Title` (N is a number or label like `V3.1`, `1`, `A`)
- Phase body contains `- [ ]` / `- [x]` checklist items with optional nesting
- Phases are ordered in the document (no automatic reordering by parser)
- No narrative text between phase headings and first checklist item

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

## Validation rules (enforced by `rh-checklist.py validate`)

| Rule | Check                                                              |
| ---- | ------------------------------------------------------------------ |
| R1   | H1 matches `# Task TNNNN — …`                                      |
| R2   | `## Status:` is the first `##` heading after breadcrumbs           |
| R3   | Status emoji is valid                                              |
| R4   | `**Epic:**` and `**Progress:**` lines present after Status         |
| R5   | Progress bar is 10 chars of `█░` + ` <pct>%`                       |
| R6   | `## 👉 What's left` exists and contains only `- [ ]`/`- [x]` items |
| R7   | `## Goal` exists and contains at least one non-empty text line     |
| R8   | `## Phases` exists                                                 |
| R9   | Each phase under `## Phases` starts with `### Phase `              |
| R10  | `## Dependencies` (if present) contains only checklist items       |
| R11  | `## Outputs` (if present) contains only checklist items            |
| R12  | `## Notes` is the last section (if present)                        |
| R13  | No unknown `##` headings before Notes                              |
