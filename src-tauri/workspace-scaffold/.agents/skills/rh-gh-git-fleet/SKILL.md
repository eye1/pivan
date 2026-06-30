---
name: rh-gh-git-fleet
description: >
  Fleet-ops supplement for GitHub and git terminal work in km-repohub.
  TRIGGER when: the active epic declares `Scope-tag: fleet-ops` and the task
  involves repo-changing implementation across fleet repos, branch targeting,
  promotion PRs, release waves, back-sync, branch protection,
  default-branch alignment, workflow trigger fixes, or bulk GitHub
  configuration sweeps across repos. Keeps the fleet hot path compact and
  pushes deep release/protection/config detail into helper references that are
  read on demand only when that path is in scope.
---

# rh-gh-git-fleet — fleet branching / release / GitHub-config patterns

Supplement to `rh-gh-git` for fleet-only operational patterns.

> Load `rh-gh-git` first for common gh/git terminal usage. This file adds only the fleet-specific layer.
>
> **Bypass / "cheat mode" policy:** this file documents the exceptional fleet-only path for protected-branch operations when the operator explicitly commands it. It is not the default flow, and it is not for routine single-PR work.

## Branch targeting + flow (fleet-ops epics)

**Canonical flow:** `feature → dev → staging → main/master`

- Load this supplement before the first repo-changing batch when fleet branch targeting or promotion flow is in scope.
- Follow the generic repo-changing execution defaults in `.agents/skills/rh-task/SKILL.md` first (feature-branch/PR default, refreshed `origin` base, dirty-state stop condition, post-batch reporting).
- For fleet implementation work, branch from `origin/dev`, not stale local `dev` state.
- Open PRs to `dev` by default; never directly to `staging`, `main`, or `master` for ordinary implementation work.
- Promotion PRs (`dev → staging`, `staging → main`) are opened as part of release cycles.
- `staging → dev` auto back-sync runs on every staging merge. Do not rebase feature branches onto `origin/staging`.
- After a branch is promoted `dev → staging → main`, fire the release workflow to trigger prod deploy (read `release-patterns.md`, Pattern 5).

**Before opening a PR:** verify the branch contains only the intended changes and has no unrelated commits.

```bash
git fetch origin dev
git diff origin/dev...HEAD --name-only
```

## Progress / DoD override for fleet-ops

`.agents/skills/rh-task/task-state.md` owns the default progress reference. Fleet-ops epics override the PR/deploy milestones below only when this supplement is in scope.

| Milestone | Weight |
|---|---|
| PR to `dev` open | 50% |
| Merged to `dev` | 70% |
| Promoted to `staging` | 85% |
| Prod deploy success (release-triggered) | 100% |

Use the helper refs below for the operational detail behind these milestones.

## Helper refs — read on demand

- `repo-mechanics.md` — common NestJS/fleet commands, private registry, pre-push verification, cross-repo build/lint gotchas
- `release-patterns.md` — release waves, promotion PR checks, prod release timing, deploy confirmation, sync-vs-deploy, back-sync conflict handling
- `protection-patterns.md` — `enforce_admins` bypass, branch-protection mutation, REST vs GraphQL verification
- `bulk-config-patterns.md` — multi-repo GitHub-config sweeps, snapshots, repo-name mapping, final verification passes

### When to load which helper

- Fleet repo build/lint/pre-push/private-registry question → read `repo-mechanics.md`
- Release wave / promotion / back-sync task → read `release-patterns.md`
- Protected-branch or branch-protection task → read `protection-patterns.md`
- Multi-repo GitHub-config audit or mutation → read `bulk-config-patterns.md`

## Rules

- Keep normal PR-first GitHub usage in `rh-gh-git`; keep only fleet-specific overrides here.
- If a fleet task touches more than one helper area, read only the helper files that match the actual path in scope.
- Do not move ordinary lock/task-state rules here; those stay in the `rh-task` skill.
