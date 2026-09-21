# Workspace Hygiene

Audit task worktrees and localhost dev-processes, then report safe cleanup options without applying them by default.

## Usage

```
/rh-hygiene
/rh-hygiene commands
/rh-hygiene apply   # only after explicit operator approval
```

## Source of truth

Run `pivan-harness docs path workspace-hygiene.md` and read the returned absolute path first (or use `pivan-harness docs show workspace-hygiene.md`). It owns the detailed cleanup policy, bucket meanings, and safety rules for both hygiene scripts. This command is only the operator-facing entry point.

## Workflow

### Step 1 — Read the hygiene policy

Review the packaged `workspace-hygiene.md` reference, especially:
- use `git worktree remove`-based cleanup, not `rm -rf`, for registered worktrees;
- never use broad `pkill -f node`, `pkill -f npm`, or repo-name process-kill patterns;
- treat review/unknown buckets as manual-inspection items, not automatic cleanup.

### Step 2 — Run read-only audits

```bash
pivan-harness worktree-audit
pivan-harness dev-process-audit
```

Collect the buckets reported by each script:
- safe cleanup candidates;
- keep items for active tasks, active PRs, production, or user-owned processes;
- review/unknown items requiring manual inspection.

### Step 3 — Optional command suggestions

If the user asks for exact cleanup commands, or if safe candidates exist and command collection would help the report, run:

```bash
pivan-harness worktree-audit --commands
pivan-harness dev-process-audit --commands
```

Only present commands emitted by the helpers. Do not invent destructive cleanup commands.

### Step 4 — Summarize and gate cleanup

Report:
- whether the workspace is clean enough;
- safe cleanup candidates and helper-emitted commands, if any;
- keep items and why they are protected;
- review items and the exact evidence needing inspection.

Before any cleanup apply or process stop action, ask for explicit operator approval naming the action. Approval is required even when helpers classify an item as safe.

### Step 5 — Apply only when approved

For approved worktree cleanup, prefer the helper safety gate:

```bash
pivan-harness worktree-audit --apply --safe-only
```

For approved process cleanup, use only the process-group commands emitted by `rh-dev-process-audit.py --commands`, and only for the approved safe stale task process groups.

After approved cleanup, rerun the relevant read-only audit and report the result.
