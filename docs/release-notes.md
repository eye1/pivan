# Release-note workflow

RepoHub GUI uses [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) as the repo-local release-note artifact.

## Close-time checklist for agents

Before closing a repo-changing task:

1. Decide whether the change has operator/user/repo-operation impact.
2. If yes, add or update an entry under `RELEASE_NOTES.md` → `Unreleased`.
3. If no, record the reason in the task checklist or trace, for example: `Release notes: not required — test-only refactor with no operator-facing behavior change.`
4. For multi-repo tasks, repeat the decision for each affected repo and update every repo whose shippable behavior changed.

## Entry guidance

- Lead with the operator-facing outcome.
- Include the task ID and PR number when known.
- Add nested `Technical:` notes only when maintainers need implementation context.
- Add nested `Risk/Migration:` notes for required operator action, compatibility changes, or rollback concerns.
- Do not add noisy entries for pure tests, formatting, dead-code cleanup, or local-only experiments unless the repo operation changes.

## Synthetic examples

Release note required:

```markdown
- T200 / PR #52 — Added a Kanban review lane indicator so operators can see why an autonomous run stopped.
  - Technical: derives the indicator from `kanban.md` scheduler state.
  - Risk/Migration: none.
```

No release note required:

```text
Release notes: not required — renamed a private helper and updated tests only; no operator-facing or repo-operation behavior changed.
```
