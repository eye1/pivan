# Verify

Query actual PR, branch, merge, and deployment state across repos and update task checklists with ground truth.

## Usage

```
/rh-verify              — verify active task
/rh-verify TNNN         — verify specific task in active epic
/rh-verify all          — verify all tasks in active epic
```

## How it works

### Step 1 — Determine scope

- **Active task** (default): read checklist.md for the currently focused task
- **Specific task**: read checklist.md for task TNNN in the active epic
- **All**: read every task's checklist.md in the active epic, skip tasks marked ✅ closed

### Step 2 — Extract checkpoints

Parse checklist.md for every row that references a repo. For each repo, identify PR references and current recorded status.

### Step 3 — Query reality

#### PR status
```bash
gh pr view <number> --repo spletnik/<repo> --json state,mergedAt,baseRefName,headRefName
```

#### Deployment status (check after every merged PR)

**Merged ≠ deployed.** Always verify the deploy pipeline succeeded:

```bash
gh run list --repo spletnik/<repo> --branch <baseRefName> --limit 5 \
  --json status,conclusion,createdAt,headSha,workflowName \
  --jq '[.[] | select(.createdAt > "<mergedAt>")]'
```

**Time-window source:** always derive `<mergedAt>` from `gh pr view --json mergedAt` (UTC). Do not use trace.md timestamps — they are local time and will produce incorrect filters.

If the repo doesn't use GitHub Actions for deploys, fall back to `gh api repos/spletnik/<repo>/deployments`.

#### Staging vs production delta (when relevant)
```bash
gh api repos/spletnik/<repo>/compare/<prod-branch>...staging \
  --jq '{ahead_by:.ahead_by,behind_by:.behind_by}'
```

### Step 4 — Update checklist

| Situation | Status cell |
|---|---|
| PR open | 🟡 PR open |
| PR merged, deploy pending/running | 🟡 Merged, deploying |
| PR merged, deploy succeeded | ✅ Merged + deployed |
| PR merged, deploy failed | ❌ Deploy failed |
| PR merged, deploy untracked | ✅ Merged (deploy untracked) |

Compare observed vs recorded. If they differ: update checklist.md, append to trace.md:
```
## YYYY-MM-DD HH:MM — /rh-verify
Checked N repos. Changes: <list what moved>
```
**Only update what you can verify.** If a PR is missing or repo inaccessible, leave that row unchanged and note it.

### Step 5 — Check blocker resolution

Scan `checklist.md` for `Blocked by:` lines. For each blocker, read the referenced task's checklist — check if `## Status:` is `✅ Done`. Flag resolved blockers for the user to confirm removal; do not auto-remove.

### Step 6 — Update progress

Recalculate using standard weights (see AGENTS.md), then run `python3 scripts/agent/rh-sync-progress.py <epic-slug> <task-id>` to update the INDEX task row, README row, and canonical epic status in epic.md. If running `/rh-verify all`, run the sync script for each task whose checklist changed. Do not put epic-level status in INDEX.md.

### Step 7 — Print delta

Print what moved and what didn't. If nothing changed: "All repos match recorded state. No updates."
