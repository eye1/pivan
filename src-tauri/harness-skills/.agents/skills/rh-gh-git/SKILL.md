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
- Report PR/deploy work as unfinished until its actual requested effect is confirmed. Ordinary agent close requires every agreed delivery PR confirmed merged; only explicit operator acceptance of this particular unfinished delivery permits an exception under [rh-task](../rh-task/SKILL.md#delivery-before-agent-completion). A historical pending-only handoff is not merged delivery; preserve its facts without reviving retired execution. Done grants no merge/deploy/cleanup authority. Progress is derived as specified in `.agents/skills/rh-task/task-state.md` step 4; do not maintain milestone percentages.

**Publication versus merge:** sufficient targeted local checks/current smoke permit push and PR creation/update while hosted CI is pending; no default full-local or completed-hosted publication prerequisite. Before foreground merge, follow rh-task's provider-required result contract: actual exact-current-head/current-attempt success, trusted check sources and nonempty authoritative requirements. Repository CI decides applicability/N/A; missing/unknown scope or skipped required results refuse. Use the checked merge helper and preserve independent gates, pending ownership and original failures.

**Pivan PR creation:** after committing reviewed source changes, push the feature branch to `origin`, then from the harness checkout/worktree prefer the shared helper with an explicit source worktree:

```bash
pivan-harness task-pr --repo <source-worktree> --task <task-path> --title "<task title>" --body-file <pr-body.md>
```

Pass the exact task folder or `kanban.json` path when it is available; absolute task paths are preferred for clarity, and relative task paths are resolved from the helper's invocation directory before the helper enters the source repo. Relative `--body-file` paths also resolve from the caller's invocation directory before repository entry, so task-local bodies need no absolute-path workaround. The helper detects an existing PR, creates without unsupported `gh pr create --json`, then queries structured metadata with `gh pr view --json`. For Kanban tasks it registers task-linked feature remote-CI metadata. If PR metadata already exists but the task is non-Kanban or lacks `kanban.json`, the helper prints a `WARNING:` that remote CI enrollment is Kanban-only and exits successfully; keep the printed PR URL/JSON as the source PR evidence and continue normal PR state updates. If the shared helper is unavailable or fails before mutation, use the bounded direct sequence `gh pr create --body-file ...` followed by `gh pr view --json ...`; do not improvise create-time JSON flags.

**PR metadata capture:** raw `gh` JSON is optional scratch observation, not a completion certificate. Prefer:

```bash
mkdir -p <workspace>/tmp/<epic-id>/<task-id>
gh pr view <number> --repo <owner>/<repo> --json number,url,state,headRefName,baseRefName,mergeCommit,statusCheckRollup > <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json
```

Keep summaries/links in checklist, trace, kanban, or the PR body; do not save `pr-*.json` directly in the root task directory.

---

## Worktree-safe PR merge + cleanup

When merging a PR for work done in a task-scoped source worktree, avoid `gh pr merge --delete-branch` from that worktree. In a multi-worktree checkout, `gh` can merge the PR remotely and then fail local cleanup with errors like `fatal: 'main' is already used by worktree ...` because the target branch is checked out in the primary worktree.

Use repo-qualified remote merge without resource deletion. Pivan's scheduler exclusively owns automatic task-worktree disposal. Do not initiate task-worktree deletion: never invoke worktree removal, retention apply/sweep or broad filesystem deletion for cleanup, including after Done. Report source/worktree/CI facts and independent process keep/stop decisions only; preserve worktrees/aliases while validation/delivery remains. Completion grants neither merge nor deletion. The separate confirmed operator manual-removal UI remains independent.

Create task worktrees with `pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>`; the helper resolves absolute app-owned paths. Branch/ref deletion is not part of automatic task-worktree cleanup and requires its own explicit scope.

```bash
# From any directory; --repo avoids relying on the current worktree checkout.
gh pr merge <pr-number> --repo <owner>/<repo> --squash

# Verify the actual remote merge state; do not clean task worktrees.
gh pr view <pr-number> --repo <owner>/<repo> --json state,mergedAt,mergeCommit,url

# Sync the primary checkout that owns the target branch; use the repo's canonical base.
git -C <primary-checkout> fetch origin <base-branch>
git -C <primary-checkout> merge --ff-only origin/<base-branch>
```

If `gh pr merge --delete-branch` was already run and returned the worktree collision after a remote merge attempt, do not rerun blindly. First check `gh pr view <pr-number> --repo <owner>/<repo> --json state,mergedAt,mergeCommit`; if merged, report the confirmed state and leave worktree disposal to Pivan's scheduler. If still open, resolve the reported merge/check gate before retrying the repo-qualified merge without `--delete-branch`.

---

## Automatic visual smoke screenshot evidence

Automatic screenshots belong in tooling-resolved canonical task scratch `evidence/screenshots/` (saved legacy root `screenshots/` records remain valid), never tracked Git assets or remote uploads. Inspect the actual image and record visible state, changed/adjacent behavior and pass/fail rationale.

Run `pivan-harness pr-smoke-assets --source-worktree "$PIVAN_SOURCE_WORKTREE" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-local-path> --analysis "<actual visual inspection result>"`. The compatibility command name now produces local evidence only. Select a concrete indexed source worktree for multi-repo tasks.

Copy its `Local smoke evidence: {...}` records into task/PR text: full task identity, scenario, tested revision, local image reference, capture success, inspection result, timestamp and content hash. Explain that images are temporary, expire with existing scratch cleanup and are not remotely viewable. Durable text survives expiration; a path alone is insufficient evidence. Failed/missing smoke remains a delivery gate. Capture failure needs helper diagnostics and an explicitly accepted fallback/blocker, not a generic local-only claim.

Historical GitHub asset links stay readable; do not delete/backfill old assets or rewrite old task packets. Use `gh pr edit --body-file` or `gh pr comment --body-file` for textual evidence.

## Polling CI runs

Keep CI polling output compact: prefer `gh run list`/`gh pr checks` status summaries, avoid default `gh run watch` log floods, and fetch only bounded failed-job excerpts (`gh run view <run-id> --log-failed` or redirected full logs) when diagnosis requires detail.

**Never** use `sleep N && command` — the harness blocks chained sleep and the agent retries.

**Bounded foreground observation:**

```bash
gh pr view <pr> --repo <owner/repo> --json headRefOid,baseRefName,statusCheckRollup
```

Keep delivery ownership through feature CI using `pivan-harness task-ci-wait --repository <owner/name> --pr <n> --head <full-sha> --base <branch>` (default 300s, 30s cadence, final bounded observation). A progressing timeout permits another useful bounded invocation; diagnose failed jobs, stalls and provider/unknown-scope errors instead of blind loops. The observer never merges or delegates. After ready, use checked foreground merge and provider confirmation, then normal completion. Unattended merging is retired; post-merge main CI remains asynchronous. See rh-task's unified run contract.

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
