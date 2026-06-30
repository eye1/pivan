# rh-idea — Idea Notebook

Lightweight per-user capture. No ticket overhead. Human decides when an idea graduates to a task.

Ideas live in `ideas/<username>.md`. Username = `git config user.name`.

---

## File format

```markdown
# Ideas — <username>

## Active

| # | Idea | Added |
|---|---|---|
| I0001 | Short description | 2026-04-23 |
| I0002 | Another one ↓ | 2026-04-23 |

### I0002

Optional freeform details block. ↓ in the table cell signals this block exists.
Multi-line, freeform — links, snippets, context, anything.

## Done

| # | Idea | Outcome | Date |
|---|---|---|---|
| I0001 | Short description | → E0001/T022 | 2026-04-24 |
```

**Rules:**
- IDs are per-user, auto-incrementing: `I0001`, `I0002`, …
- Next ID = highest existing ID + 1 (scan both Active and Done sections)
- Details blocks are optional. If present, they live between the Active table and the `## Done` heading, ordered by ID
- `↓` appended to the Idea cell signals a details block exists — add it when creating a details block
- Done is append-only — ideas move there on `done` or `drop`, never deleted

---

## Subcommands

### `/rh-idea` (no args)

Print the Active table for the current user. If the file doesn't exist yet, say so and offer to create it.

---

### `/rh-idea add <text>`

Append a new row to the Active table.

1. Determine username: `git config user.name`
2. Open `ideas/<username>.md` (create with empty structure if missing)
3. Find the next ID by scanning all existing IDs in the file
4. Append row: `| I000N | <text> | <today> |`
5. Confirm: "Added I000N."

---

### `/rh-idea detail I000N <text>`

Add or append to the details block for an idea.

1. Check the idea exists in the Active table
2. If `### I000N` block already exists — append `<text>` to it
3. If not — create `### I000N` block after the Active table (before `## Done`), add `↓` to the idea's table cell
4. Confirm: "Details added to I000N."

---

### `/rh-idea done I000N <outcome>`

Mark an idea complete and archive it.

1. Remove the row from the Active table
2. Remove the `### I000N` details block if present
3. Append to Done table: `| I000N | <original idea text> | <outcome> | <today> |`
4. Confirm: "I000N moved to Done — <outcome>."

Outcome is freeform: `→ E0001/T022`, `superseded by X`, `no longer relevant`, etc.

---

### `/rh-idea drop I000N`

Shorthand for done with outcome "dropped".

Same as `/rh-idea done I000N dropped`.

---

## Notes

- Always read the file before writing — never overwrite unseen state
- If `ideas/` directory doesn't exist, create it before writing the file
- Do not create idea files for other users — only operate on the current user's file
