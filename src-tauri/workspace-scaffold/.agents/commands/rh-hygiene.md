# Workspace Hygiene

Audit task worktrees and localhost dev processes; report cleanup options without applying by default.

## Usage

```text
/rh-hygiene
/rh-hygiene commands
/rh-hygiene apply   # explicit operator approval required
```

## Source of truth

First run `pivan-harness docs path workspace-hygiene.md` and read the returned path (or `docs show workspace-hygiene.md`). That packaged reference owns buckets and cleanup safety; this is only the operator entry point.

## Workflow

### Step 1 — Read the hygiene policy

Use `git worktree remove`, not `rm -rf`, for registered worktrees. Never broad-kill Node/npm/repo-name processes. Review/unknown buckets require inspection, never automatic cleanup.

### Step 2 — Run read-only audits

```bash
pivan-harness worktree-audit
pivan-harness dev-process-audit
```

Collect safe candidates, protected active-task/PR/production/user-owned items, and review/unknown evidence.

### Step 3 — Optional command suggestions

When requested, or useful for reporting safe candidates:

```bash
pivan-harness worktree-audit --commands
pivan-harness dev-process-audit --commands
```

Present only helper-emitted commands; never invent destructive commands.

### Step 4 — Summarize and gate cleanup

Report whether the workspace is clean enough, safe candidates/commands, protected items/reasons, and exact review evidence needed. **Before any apply/process stop, obtain explicit operator approval naming the action—even for “safe” candidates.**

### Step 5 — Apply only when approved

For approved worktree cleanup, prefer `pivan-harness worktree-audit --apply --safe-only`. For approved processes, use only `rh-dev-process-audit.py --commands` output for the approved safe stale groups. Rerun the relevant read-only audit and report the result.
