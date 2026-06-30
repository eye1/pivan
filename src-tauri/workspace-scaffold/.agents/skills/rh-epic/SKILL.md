---
name: rh-epic
description: >
  RepoHub epic and cross-epic status operating guide. TRIGGER when: the user
  asks to list/switch/create epics, resolve an epic selector, show cross-epic
  in-flight status, inspect locks across tasks, or use task-selection shorthand
  that names an epic. Replaces the former operational epic/status command docs.
---

# rh-epic — epic and status workflow

Epics group task folders under `epics/E000N-<name>/`. The workspace `README.md` is the canonical epic index. Each epic has `epic.md` and `INDEX.md`; `epics/<epic>/repos.md`, when present, is the per-epic repo router.

## List epics

Read `README.md` only. Print the epics table as-is. Do not scan `epics/`, do not read individual `epic.md` files, and do not write.

## Switch/select an epic

Argument resolution:

- Bare number (for example `2`) → zero-pad to `E0002` and match that epic.
- Full prefix (`E0002`) → match directly.
- Otherwise treat as a partial slug and match against the epic name in `README.md`.

Workflow:

1. Read `README.md` to resolve the selector to the epic folder.
2. Read `epics/E000N-<name>/epic.md` for goal, owner, completion criteria, and `Scope-tag`.
3. Read `epics/E000N-<name>/INDEX.md` for task status.
4. If `epics/E000N-<name>/repos.md` exists, read it in full.
5. Print a brief summary. If `epic.md` declares `**Scope-tag:**`, include the scope-tag line and auto-load note.
6. Scope subsequent task work to that epic.

Scope-tag registry:

| Scope-tag | Auto-loads |
|---|---|
| `fleet-ops` | active epic `repos.md` + `rh-gh-git`/`rh-gh-git-fleet` skills |

## Create a new epic

1. Determine the next E-number from `README.md`; find the highest existing E-number and increment.
2. Create:

   ```text
   epics/E000N-<name>/
   ├── epic.md
   └── INDEX.md
   ```

3. Ask the user for goal and scope.
4. Write `epic.md`:
   - First line: `← [README](../../README.md)`
   - Heading
   - Canonical status line `**Status:** 🟡 In progress`, or `🔵 Active — ongoing` for perpetual epics
   - Goal, Owner, Scope bullets
   - `See [INDEX.md](INDEX.md) for task-level status.`
   - Dependencies on other epics, if any
5. Initialize `INDEX.md`:
   - First line: `← [README](../../README.md)`
   - Heading `# <Epic Name> — Task Index`
   - Empty task table
   - Do not add epic-level `**Status:**`; canonical status belongs only in `epic.md`.
6. Update `README.md` with the new epic row.

## Cross-epic status summary

Use this when the user asks for at-a-glance status across active work.

1. Read `README.md` and extract all epic rows, including folder paths and statuses.
2. Read each epic's `INDEX.md`.
3. Skip tasks marked `✅ Done`.
4. Print a flat table:

   ```markdown
   | Epic | Task | Progress | Status |
   |---|---|---|---|
   ```

   - `Epic` — `E000N short-name` (keep E-number, drop dash-slug prefix)
   - `Task` — `TNNN slug`
   - `Progress` — progress bar from INDEX as-is
   - `Status` — status cell from INDEX as-is

5. If all tasks are done, say `All tasks complete. Nothing in flight.`
6. Scan all non-done task folders for `.lock` files and print lock summary if any exist:

   ```text
   Locks held:
     <owner> → E0002 / T007-workspace-commands (since 2026-04-15T16:41Z)
   ```

## Epic status values

| Status | Meaning |
|---|---|
| `🟡 In progress` | Fixed-scope epic has active/incomplete tasks |
| `✅ Done` | Fixed-scope epic complete |
| `🔵 Active — ongoing` | Perpetual infrastructure/skills/spec/harness epic |
| `🔴 Blocked` | Cannot proceed because a dependency is unresolved |

Fixed-scope epics use a progress bar. Perpetual epics show task counts (`N done · N active · N proposed`) and never become terminal solely because active count reaches zero.
