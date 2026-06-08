# Release-note fragments

Feature branches add one release-note fragment per task/change under [`unreleased/`](unreleased/) instead of editing the shared `RELEASE_NOTES.md` `Unreleased` section directly. This keeps parallel branches from conflicting on the same Markdown block.

`RELEASE_NOTES.md` remains the published release log. Fragments are task-time input that a release-cut task validates, reviews, copies into the versioned release section, then deletes after they are consumed.

## Fragment filename

Use a stable task-prefixed filename:

```text
release-notes/unreleased/T208-release-note-fragments-conflict-avoidance.md
```

Use the task ID plus a short kebab-case slug. If one task has multiple unrelated shippable changes, prefer separate fragments with suffixes such as `T208-fragment-workflow.md` and `T208-release-cut-helper.md`.

## Required format

Each fragment is Markdown with small front matter followed by the exact bullet(s) to copy into the published release notes:

```markdown
---
task: T123
pr: pending
category: Changed
release_note_required: true
---
- T123 — Operator-facing summary.
  - Technical: Maintainer detail if useful.
  - Risk/Migration: none.
```

Allowed categories: `Added`, `Changed`, `Fixed`, `Removed`, `Security`, `Internal`.

Keep the body operator-facing first. Add the PR number in the body once known when it materially helps traceability, for example `T123 / PR #45`.

## No release note required

Most tasks with operator/user/repo-operation impact should add a required fragment. For test-only, internal-only, abandoned, or non-shipping changes, record the no-note decision in the task checklist/trace. If a release manager wants an auditable repo-local no-note marker, use an optional fragment:

```markdown
---
task: T124
pr: none
category: Internal
release_note_required: false
reason: test-only refactor with no operator-facing behavior change
---
```

No-note fragments are validated but are not copied into `RELEASE_NOTES.md`.

## Release-cut consumption

From the repo root:

```bash
python3 scripts/collect_release_note_fragments.py --check
python3 scripts/collect_release_note_fragments.py
```

During a release cut:

1. Validate fragments with `--check`.
2. Review generated Markdown and edit wording as needed.
3. Copy required entries into the new dated `RELEASE_NOTES.md` version section.
4. Delete consumed fragment files from `release-notes/unreleased/` in the release-cut commit.
5. Keep `RELEASE_NOTES.md` as the published history; do not commit generated preview output separately.
