---
name: rh-epic
description: >
  Pivan epic and cross-epic status operating guide. TRIGGER when: the user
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

Before drafting a new epic's goal, scope, responsibility, or workstream-boundary contract—and before invoking the helper or manual creation path—explicitly read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool. Before establishing its validation/smoke approach, explicitly read `.agents/skills/smoke-testing/SKILL.md` with the read tool, including for non-software epics where irrelevant concerns can be marked N/A. These new-epic reads do not apply merely to selecting an epic or creating an ordinary task in an existing epic. Reuse usable unchanged guidance under the runtime/AGENTS rule and preserve selected-workspace plugin reads.

When defining prospective software validation, use [delivery-engineering's early-smoke/stable-head defaults](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation): cheap checks/necessary build then iterative actual behavior smoke, timely integration/affected refresh and final required hosted success on the stable current PR head before merge. Preserve stronger local/platform/artifact gates and legitimate early-hosted/artifact exceptions; reasoned non-software N/A or supported absent-hosted applicability is not fictional green or CI onboarding authority.

1. Clarify the complete epic contract before writing: slug, title, kind (`initiative` fixed-scope or `ongoing` perpetual), Goal, Why, Scope, optional `repos.md` catalog, owner/dependencies, and whether remote-visible helper publication is required.
2. Prefer the packaged helper when the installed command is available. Check capability first with `pivan-harness create-epic --help`; do not assume every machine has a compatible runtime yet.
3. For the helper path, write rich Goal/Why/Scope/Repo catalog text to UTF-8 files under workspace-root `tmp/<epic-id>/<task-id>/` or another scratch path, then run `pivan-harness create-epic <slug> --title "<title>" --kind initiative|ongoing --goal-file <goal> --why-file <why> --scope-file <scope> [--repo-catalog-file <repos>] --json`. Record the returned epic ID/path/commit/push metadata in task state, then continue with first-task creation only after the helper succeeds.
4. If the helper is unavailable or incompatible:
   - If remote-visible atomic publication/collision recovery is required, stop with a clear no-helper handoff: compatible `pivan-harness create-epic` is not installed, so epic publication must wait for install or operator-approved manual fallback.
   - If the operator accepts manual/local fallback, create the files manually using the exact canonical schema below, then run validation/sync before creating the first task.
5. Manual fallback creates:

   ```text
   epics/E000N-<name>/
   ├── epic.md
   └── INDEX.md
   ```

6. Manual `epic.md` must include:
   - First line: `← [README](../../README.md)`
   - Heading
   - Canonical status line `**Status:** 🟡 In progress`, or `**Status:** 🔵 Active — ongoing` for perpetual epics
   - Goal, Why, Owner, Scope bullets, and dependencies when present
   - `See [INDEX.md](INDEX.md) for task-level status.`
7. Manual `INDEX.md` must include the exact empty task table accepted by `rh-sync-progress.py` and `create-task-stub`:

   ```markdown
   | # | Slug | Versions | Progress | Status |
   |---|---|---|---|---|
   ```

   Do not add epic-level `**Status:**`; canonical status belongs only in `epic.md`.
8. Update `README.md` with the new epic row: ongoing epics go under `## Ongoing` with task counts; fixed-scope initiatives go under `## Initiatives` with `□□□□□□□□□□   0%`, `🟡 In progress`, and `0 done`.
9. Before first-task creation, verify the new epic artifacts with `pivan-harness index-audit --scope epics/E000N-<name>` where available, then run `pivan-harness create-task-stub` for the first task.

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
   - `Task` — `TNNNN slug`
   - `Progress` — progress bar from INDEX as-is
   - `Status` — status cell from INDEX as-is

5. If all tasks are done, say `All tasks complete. Nothing in flight.`
6. Scan all non-done task folders for `.lock` files and print lock summary if any exist:

   ```text
   Locks held:
     <owner> → E0002 / T0007-workspace-commands (since 2026-04-15T16:41Z)
   ```

## Epic status values

| Status | Meaning |
|---|---|
| `🟡 In progress` | Fixed-scope epic has active/incomplete tasks |
| `✅ Done` | Fixed-scope epic complete |
| `🔵 Active — ongoing` | Perpetual infrastructure/skills/spec/harness epic |
| `🔴 Blocked` | Cannot proceed because a dependency is unresolved |

Fixed-scope epics use a progress bar. Perpetual epics show task counts (`N done · N active · N proposed`) and never become terminal solely because active count reaches zero.
