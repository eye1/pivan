---
name: rh-gh-git
description: >
  Reference guide for common gh CLI and git terminal patterns used in the
  Pivan workspace. TRIGGER when: any task involves repo-changing code or
  config work, gh CLI commands, git operations, feature branches, PR opening
  or updating, target-branch selection, polling CI runs, gh api calls,
  checking PR status, branch queries, merging PRs, gh run list, waiting for
  workflows, or any interaction with GitHub via the terminal. Keeps the
  common-path guidance hot: repo-change execution defaults, polling, gh api
  ?ref=, jq piping, PR hygiene, and the normal PR-first path. For fleet-only
  branching/release/branch-protection/config-sweep work, also load
  `rh-gh-git-fleet`.
---

# rh-gh-git — common gh / git Usage Patterns

Quick reference for patterns that are broadly useful whenever a task uses GitHub from the terminal.

> Fleet-only branching, release, back-sync, branch-protection, and bulk GitHub-config sweep guidance lives in `rh-gh-git-fleet`.

---

## Repo-changing execution default

For ordinary repo-changing implementation work, follow the generic execution defaults in `.agents/skills/rh-task/SKILL.md` (`Repo-changing execution`). This skill adds only common gh/git mechanics on top of that base rule.

If the task is actually fleet multi-repo / promotion / release work, load `rh-gh-git-fleet` as well.

## PR safety + hygiene

Rules that apply to any PR opened against an external repo (fleet repos today; any future external target tomorrow).

**Safety:**

- Never push directly to a protected branch — always open a PR, no matter how small the change.
- Never force-push to a shared branch (`dev`, `staging`, `main`, `master`). Force-pushes on feature branches are fine if you own them.

**Hygiene:**

- After pushing additional commits to a branch where a PR is already open, update the PR title and description if the scope changed:
  ```bash
  gh pr edit <number> --title "..." --body "..."
  ```
- A PR-gated phase is _in progress_ while the PR is open; _complete_ only when the PR is merged and the downstream deploy (if any) is confirmed. Progress is derived from status and eligible phase leaves as specified in `.agents/skills/rh-task/task-state.md` step 4; do not maintain milestone percentages.

**Pivan PR creation:** after committing reviewed source changes, push the feature branch to `origin`, then from the harness checkout/worktree prefer the shared helper with an explicit source worktree:

```bash
pivan-harness task-pr --repo <source-worktree> --task <task-path> --title "<task title>" --body-file <pr-body.md>
```

Pass the exact task folder or `kanban.json` path when it is available; absolute task paths are preferred for clarity, and relative task paths are resolved from the helper's invocation directory before the helper enters the source repo. Relative `--body-file` paths also resolve from the caller's invocation directory before repository entry, so task-local bodies need no absolute-path workaround. The helper detects an existing PR, creates without unsupported `gh pr create --json`, then queries structured metadata with `gh pr view --json`. For Kanban tasks it registers task-linked feature remote-CI metadata. If PR metadata already exists but the task is non-Kanban or lacks `kanban.json`, the helper prints a `WARNING:` that remote CI enrollment is Kanban-only and exits successfully; keep the printed PR URL/JSON as the source PR evidence and continue normal PR state updates. If the shared helper is unavailable or fails before mutation, use the bounded direct sequence `gh pr create --body-file ...` followed by `gh pr view --json ...`; do not improvise create-time JSON flags.

**PR metadata capture:** raw `gh` JSON for terminal verifier/finalizer input is scratch, not durable task evidence. Prefer:

```bash
mkdir -p <workspace>/tmp/<epic-id>/<task-id>
gh pr view <number> --repo <owner>/<repo> --json number,url,state,headRefName,baseRefName,mergeCommit,statusCheckRollup > <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json
```

Keep summaries/links in checklist, trace, kanban, or the PR body; do not save `pr-*.json` directly in the root task directory.

---

## Worktree-safe PR merge + cleanup

When merging a PR for work done in a task-scoped source worktree, avoid `gh pr merge --delete-branch` from that worktree. In a multi-worktree checkout, `gh` can merge the PR remotely and then fail local cleanup with errors like `fatal: 'main' is already used by worktree ...` because the target branch is checked out in the primary worktree.

Use repo-qualified remote merge first, then cleanup explicitly.

Worktree path rule: create task worktrees with `pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>`, which resolves an absolute path under the app-owned canonical root (`~/Library/Application Support/com.pivan.app/worktrees` by default). When manually running `git -C <primary-checkout> worktree move/remove`, pass that absolute path. Never pass a relative destination to `git -C <primary-repo>`; Git resolves it under the primary repo and can create accidental nested worktrees. Run cleanup against the source repo that owns the worktree.

```bash
# From any directory; --repo avoids relying on the current worktree checkout.
gh pr merge <pr-number> --repo <owner>/<repo> --squash

# Verify remote merge state before deleting anything.
gh pr view <pr-number> --repo <owner>/<repo> --json state,mergedAt,mergeCommit,url

# Delete the remote feature branch only after the PR is confirmed merged.
git -C <source-worktree> push origin --delete <feature-branch>

# Remove the local feature worktree by qualifying the owning repo and using its absolute path,
# then delete the now-unchecked-out local branch.
git -C <primary-checkout> worktree remove <absolute-source-worktree>
git -C <primary-checkout> branch -d <feature-branch>

# If -d refuses after a squash/rebase merge, re-check that the PR is MERGED above,
# then force-delete only the local feature branch (remote branch is already deleted).
git -C <primary-checkout> branch -D <feature-branch>

# Sync the primary checkout that owns the target branch; use the repo's canonical base.
git -C <primary-checkout> fetch origin <base-branch>
git -C <primary-checkout> merge --ff-only origin/<base-branch>
```

If `gh pr merge --delete-branch` was already run and returned the worktree collision after a remote merge attempt, do not rerun blindly. First check `gh pr view <pr-number> --repo <owner>/<repo> --json state,mergedAt,mergeCommit`; if merged, continue with the explicit cleanup steps above. If still open, resolve the reported merge/check gate before retrying the repo-qualified merge without `--delete-branch`.

---

## Automatic visual smoke screenshot evidence

When an automatic visual smoke run captures screenshots, make the PR carry that evidence before terminalization. `gh pr edit --body-file` and `gh pr comment --body-file` accept Markdown bodies, but GitHub CLI/REST PR body/comment APIs do not expose the web UI's binary user-attachment upload. Prefer a URL-addressable image and Markdown image link.

Recommended automated path:

1. Copy reviewed smoke screenshots into the feature branch, for example `.github/pr-assets/<task-id>/smoke-<name>.png`. For Pivan tasks, use `scripts/pr_smoke_assets.sh --task <TNNNN> --label "<scenario>" --screenshot <path>` from the source worktree when available.
2. Commit those assets with the source changes when the screenshots are intended review evidence.
3. After pushing, add a PR body/comment section with raw GitHub image URLs, for example `![Smoke screenshot](https://raw.githubusercontent.com/<owner>/<repo>/<head-sha-or-branch>/.github/pr-assets/<task-id>/smoke.png)`.
4. If screenshots cannot be uploaded, committed, or URL-addressed, the PR body/comment must state the explicit skip/fallback reason plus local artifact paths and alternate smoke evidence. Generic "local-only" or "no upload target" text is not enough when a source branch exists and the helper can run.

Use comments for additive evidence and `gh pr edit --body-file` when updating a task-owned PR template. Do not rely on local-only task paths as the sole reviewer evidence when a URL-addressable image can be produced.

## Polling CI runs

Use bounded one-shot `gh run list` / `gh pr checks` observations for publication, merge safety, failed-check triage or terminal evidence. Save full logs in task scratch and show bounded excerpts. Tool flags must come from the available tool schema; do not assume background execution support.

Registered task-linked hosted CI is asynchronous hygiene after required local validation/smoke unless saved policy explicitly gates on hosted CI. Never sleep/watch/poll solely to wait in the ordinary path. A checked merge refused solely for pending required checks routes to runner-owned merge pending, not bypass, operator waiting or false green. Known failures, unregistered coverage and review/conflict/protection/human gates still stop. Explicit hosted-CI gates retain their own supported observation/wait contract; they are not permission to weaken checks.

---

## Transient CI failure triage + one rerun

When a CI run fails, inspect failed jobs/logs before declaring `CI failed`:

```bash
gh run view <run-id> --log-failed
```

Classify the failure:

- **Likely transient infra:** DNS/connectivity errors, package registry timeouts, GitHub-hosted runner network flakiness, Homebrew/apt/download failures, or 5xx package service errors that happen before project tests/build logic runs.
- **Not transient:** project test assertions, TypeScript/lint/build failures, missing secrets/credentials, workflow/config errors, dependency/version conflicts, or logs too ambiguous to classify.

For likely transient infra only, rerun failed jobs once automatically:

```bash
gh run rerun <run-id> --failed
```

Then record the original failure classification, rerun command, rerun run/job status, and final outcome in the task files. If the rerun passes, continue with `transient CI infra failure; rerun passed`. If it fails again, or the original failure was code/config/credential/ambiguous, stop in the proper failed/needs-operator state with the exact failing job and a short log excerpt.

---

## `gh api` — branch/ref queries

**`--ref` is not a valid `gh api` flag.** It will silently be ignored or error.

**Wrong:**

```bash
gh api repos/org/repo/contents/file --ref staging   # ❌ invalid flag
```

**Correct — embed as query param in the URL:**

```bash
gh api "repos/org/repo/contents/file?ref=staging"   # ✅
gh api "repos/org/repo/git/ref/heads/staging"        # ✅ for branch tip SHA
```

---

## `gh run list` — jq piping

Inline `--jq` with multi-field transforms or numeric types (`databaseId`) is unreliable — produces `expected object` errors.

**Wrong:**

```bash
gh run list --json databaseId,status --jq '.[] | select(.status=="completed") | .databaseId'  # ❌ may fail
```

**Correct — pipe to `jq -r`:**

```bash
gh run list --json databaseId,status | jq -r '.[] | select(.status=="completed") | .databaseId'  # ✅
```

Rule: use inline `--jq` only for single-field extraction on string fields. For anything involving numeric types, `.select()`, or multi-field transforms — pipe to `jq -r`.

---

## Protected-branch exceptions

Routine work should follow normal PR flow. Do **not** treat bypass/"cheat mode" as part of ordinary single-PR execution.

For fleet-only protected-branch exceptions — including temporary protection relaxation, branch-protection mutation, release waves, back-sync, and bulk GitHub-config sweeps — see `rh-gh-git-fleet`.
