# Release-note fragments

Feature branches add one release-note fragment per task/change under [`unreleased/`](unreleased/) instead of editing the shared `RELEASE_NOTES.md` `Unreleased` section directly. This keeps parallel branches from conflicting on the same Markdown block.

`RELEASE_NOTES.md` remains the lightweight published release-note index and current-cycle entry point. Shipped release bodies live one file per version under [`releases/`](releases/). Fragments are task-time input that a release-cut task validates, reviews, copies into the matching per-version release file, then deletes after they are consumed.

## Fragment filename

Use a stable task-prefixed filename:

```text
release-notes/unreleased/T0208-release-note-fragments-conflict-avoidance.md
```

Use the task ID plus a short kebab-case slug. If one task has multiple unrelated shippable changes, prefer separate fragments with suffixes such as `T0208-fragment-workflow.md` and `T0208-release-cut-helper.md`.

## Required format

Each fragment is Markdown with small front matter followed by the exact bullet(s) to copy into the published release notes:

```markdown
---
task: T0123
category: Changed
release_note_required: true
---

- T0123 — Operator-facing summary.
  - Technical: Maintainer detail if useful.
  - Risk/Migration: none.
```

Allowed categories: `Added`, `Changed`, `Fixed`, `Removed`, `Security`, `Internal`.

Keep the body operator-facing first. Add the PR number in the body once known when it materially helps traceability, for example `T0123 / PR #45`.

## No release note required

Most tasks with operator/user/repo-operation impact should add a required fragment. Do not add required fragments or published entries for release-only tickets: routine version bumps, note promotion, build/sign/package/publish execution and handoff are release bookkeeping. Record `Release notes: not required — release-only bookkeeping` in the task checklist/trace; keep release-task/PR provenance in operational evidence rather than product notes. Actual changes to release tooling, packaging behavior or policy still need outcome-focused entries.

For test-only, internal-only, abandoned, or non-shipping changes, record the no-note decision in the task checklist/trace. If a release manager wants an auditable repo-local no-note marker, use an optional fragment:

```markdown
---
task: T0124
category: Internal
release_note_required: false
reason: test-only refactor with no operator-facing behavior change
---
```

No-note fragments are validated but are not copied into published per-version release files.

## Release-cut consumption

From the repo root:

```bash
python3 scripts/collect_release_note_fragments.py --check
python3 scripts/collect_release_note_fragments.py
```

During a release cut:

1. Validate fragments with `--check`.
2. Review generated Markdown and edit wording as needed.
3. Copy required entries into the new dated `release-notes/releases/x.y.z.md` version file, excluding release-only bookkeeping. The cut helper promotes required fragments without inserting a cut-ticket entry; with no required fragments it writes a readable no-changes statement. Review notes and the derived release body as required by the [release runbook](../docs/release-notes.md#releaseversion-cut-runbook). Preserve genuine product/tooling/policy changes and migration warnings; optional no-note markers remain unconsumed.
4. Delete consumed fragment files from `release-notes/unreleased/` in the release-cut commit.
5. Refresh `RELEASE_NOTES.md` as the small published-release index; do not commit generated preview output separately.

Every new version file ends with a **Change size** table, even when there are no required fragments. It measures the previous version’s local `v<version>` tag against the source commit before the cut edits any files. The table shows files and added/removed lines and characters by category, with lockfiles and generated files excluded. The notes flag incomplete figures or a fallback to default rules. If the previous tag is missing or measurement fails, the cut stops before writing any files. The GitHub release body carries the table from the version file; the index stays a list of releases.
