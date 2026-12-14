---
name: gh-git
description: >
  Reference guide for gh CLI, git and pivan-harness PR/CI commands in the
  Pivan workspace. TRIGGER when: any task involves repo-changing code or
  config work, gh CLI commands, git operations, feature branches, opening or
  updating PRs, waiting for or diagnosing CI, gh api calls, checking PR status,
  merging PRs, or any interaction with GitHub from the terminal.
---

# gh-git — gh, git and PR/CI commands

Mechanics for working with GitHub from the terminal. [task](../task/SKILL.md#repo-changing-execution) owns when to branch, publish and merge; [its unified run contract](../task/SKILL.md#unified-run-contract) owns the publication, CI and merge gates, and [delivery before agent completion](../task/SKILL.md#delivery-before-agent-completion) owns when a task may be closed. This skill only covers how.

## Safety rules (every repository)

- Source and non-exempt delivery always use a PR, never a direct protected/base push. The only explicit workspace-maintenance exception is [task → Explicit workspace maintenance](../task/SKILL.md#explicit-workspace-maintenance), through `pivan-harness workspace-publish`, not manual `git push main`. Actual protections and failed guardrails still bind.
- Never force-push a shared branch (`dev`, `staging`, `main`, `master`). Force-pushing your own feature branch is fine.

## Worktrees and branches

Create source worktrees with `pivan-harness task-source-setup <task-path>` (for workspace changes add `--repo pivan-workspace --repo-path <absolute workspace>`). Never create feature branches in a primary checkout.

Pivan's scheduler exclusively owns automatic task-worktree disposal. Do not initiate task-worktree deletion, worktree removal or broad cleanup, including after Done; see [task](../task/SKILL.md#scheduler-owned-worktree-disposal).

If Git reports a stale `.git/index.lock`, inspect it with `pivan-harness git-index-lock inspect --checkout <absolute-checkout>` and only then use `recover --expect <token> --confirm-remove-lock`. Never delete the lock by hand.

## Opening and updating PRs

After committing and pushing the feature branch:

```bash
pivan-harness task-pr --repo <source-worktree> --task <absolute-task-path> --title "<plain outcome (TNNNN)>" --body-file <pr-body.md>
```

- It reuses an existing open PR for the branch, creates one otherwise and enrolls task-linked CI. Add `--draft` for a draft PR; use `--view-only` to only query an existing PR.
- If it fails **before** creating anything, fall back to `gh pr create --body-file ...` then `gh pr view --json ...`. `gh pr create` has no `--json` flag.
- `task-pr` puts the task brief (the checklist Goal) above the body on new PRs. When later commits change the scope, update the PR with `gh pr edit <n> --title ... --body-file ...`, and keep that brief paragraph at the top of the body.
- **Title and body are for the operator reading the PR.** Title: a plain outcome plus the task ID, such as `Let tools list available AI models (T1905)`. Body: **What changed** (1–4 plain bullets on what now works differently and why, with no internals, counts or jargon), **Watch out** only when real (an untested area, risk, follow-up, manual step or failed or missing check), then one `Task: TNNNN — <title>` line. Validation, CI and smoke detail stay in task state; GitHub already shows the checks.

```markdown
**What changed**

- Tools can now list the AI models available to them, so you no longer type model names by hand.

**Watch out**

- Only tried with the default provider.

Task: T1905 — harness-models-discovery
```

- Keep raw PR JSON (`gh pr view <n> --repo <owner>/<repo> --json number,url,state,headRefOid,baseRefName,mergeCommit,statusCheckRollup`) in task scratch, never in the task folder. Summarize facts in task state.

## Waiting for CI

Use the harness observer, not ad-hoc polling loops:

```bash
pivan-harness task-ci-wait --task <absolute-task-path> --repository <owner/name> --pr <n> --head <full-sha> --base <branch>
```

If it times out while checks are progressing, run it again. See the [CI wait contract](https://github.com/eye1/pivan/blob/main/docs/pivan-harness-cli.md#bounded-foreground-ci-observation) for timing and outcomes.

## Diagnosing CI failures

Read `task-ci-wait`'s `failure` block first: failed jobs, annotations, and the saved log path or why no log was saved. If the run is active and you need its log, observe again once it completes.

If the observer cannot supply details, use `gh run view <run> --json status,jobs`, `gh api repos/<owner/name>/check-runs/<job>/annotations` or, for a completed run, `gh run view <run> --attempt <n> --log-failed` with the exact repository and attempt. Never use `--allow-escape-sequences`.

- **Likely transient infrastructure:** DNS or connectivity errors, package registry timeouts, runner network flakiness, download failures or 5xx errors from package services, occurring before the project's own build or tests run. Rerun the failed jobs once (`gh run rerun <run-id> --failed`) and record the classification and result.
- **Everything else** (test assertions, type, lint or build errors, workflow or config errors, dependency conflicts, missing secrets, or logs too unclear to classify): do not rerun to get green. Diagnose and repair under [task](../task/SKILL.md#diagnosis-and-bounded-necessary-repair). Missing secrets or a required operator decision are real stops.

## Merging

Merge with the checked helper; it confirms the exact head and then syncs the primary checkout:

```bash
pivan-harness task-pr-merge --task <absolute-task-path> --repo <source-worktree> --pr <n> --head <full-sha> --squash
```

`--repo` for this helper is the local source checkout root (for example `$PIVAN_SOURCE_WORKTREE`), not GitHub's `owner/name`. `gh` commands take `--repo <owner/name>`.

Do not run `gh pr merge --delete-branch` from a worktree: the remote merge can succeed while local cleanup fails because `main` is checked out elsewhere. If that already happened, check `gh pr view <n> --repo <owner/name> --json state,mergedAt,mergeCommit` before doing anything else, and never rerun blindly.

## gh gotchas

`gh api` has no `--ref` flag. Put the ref in the URL:

```bash
gh api "repos/<owner>/<repo>/contents/<file>?ref=<branch>"
gh api "repos/<owner>/<repo>/git/ref/heads/<branch>"   # branch tip SHA
```

## Releases and GitHub settings

These need an explicit task scope; routine work never changes branch protection or repository settings.

- **`gh release create` always needs `--target`.** Without it GitHub tags whatever the default branch points to at that moment. Use the release branch name, or its exact SHA when the default branch differs.
- **Before changing branch protection, save the current object** (`gh api repos/<owner>/<repo>/branches/<branch>/protection > <scratch>/before.json`). Then build the PUT body from it rather than from memory, because a minimal body silently drops existing rules. Required checks should pin both `context` and `app_id`.
- **Across several repositories**, record the target list first, snapshot before and after in task scratch, and finish with one scripted verification pass over every target that prints only exceptions.
- **Editing files through the Contents API:** do the base64 round-trip in a small Python script, not with `sed` and shell base64.
