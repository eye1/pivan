# Release-note workflow

RepoHub GUI uses [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) as the repo-local published release-note artifact. Feature branches capture task-time entries as separate fragments under [`../release-notes/unreleased/`](../release-notes/unreleased/) so parallel work does not conflict in the shared published changelog.

## App version source of truth

- `package.json` `version` is the canonical app version.
- `src-tauri/tauri.conf.json` `version` mirrors it for Tauri bundle metadata.
- `src-tauri/Cargo.toml` `[package].version` mirrors it for Rust metadata and the About dialog fallback.
- `src-tauri/build.rs` injects `REPOHUB_APP_VERSION` from `package.json` so the app-visible About version follows the canonical package version.
- Run `npm run version:check` after any version edit. CI and `build-prod.sh` run the same check to prevent drift.

## Close-time checklist for agents

Before closing a repo-changing task:

1. Decide whether the change has operator/user/repo-operation impact.
2. If yes, add one new fragment file under `release-notes/unreleased/` using the task-prefixed filename and front matter documented in [`../release-notes/README.md`](../release-notes/README.md).
3. If the task changes versioning, build/package behavior, release-note policy, install/build scripts, app-visible diagnostics, public docs, or repo-operation workflow, it needs a release-note fragment.
4. If no, record the reason in the task checklist or trace, for example: `Release notes: not required — test-only refactor with no operator-facing behavior change.` Optional no-note fragments are allowed when a release manager wants an auditable repo-local marker.
5. For multi-repo tasks, repeat the decision for each affected repo and update every repo whose shippable behavior changed.

## Entry guidance

- Lead with the operator-facing outcome.
- Include the task ID and PR number when known.
- Keep feature branches out of the shared `RELEASE_NOTES.md` `Unreleased` bullet list unless the task is itself changing the release-note policy or a release-cut task is promoting fragments.
- Add nested `Technical:` notes only when maintainers need implementation context.
- Add nested `Risk/Migration:` notes for required operator action, compatibility changes, or rollback concerns.
- Keep `Unreleased` categorized with `Added`, `Changed`, `Fixed`, `Removed`, `Security`, and/or `Internal` as needed; remove empty categories only when they add noise.
- Do not add noisy entries for pure tests, formatting, dead-code cleanup, or local-only experiments unless the repo operation changes.

## Release/version cut workflow

When the operator asks to cut a RepoHub GUI release:

1. Choose the semantic version (`x.y.z`, with optional prerelease/build metadata if needed).
2. Update `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml` to the same version.
3. Run `npm run version:check` and keep the output with release evidence.
4. Validate and preview pending fragments:
   ```bash
   python3 scripts/collect_release_note_fragments.py --check
   python3 scripts/collect_release_note_fragments.py
   ```
5. Move any already-promoted `RELEASE_NOTES.md` → `Unreleased` bullets plus reviewed required fragment bullets into a new dated heading: `## x.y.z — YYYY-MM-DD`.
6. Delete consumed required fragments from `release-notes/unreleased/` in the release-cut commit; keep no-note fragments only if they are intentionally retained for audit.
7. Leave `Unreleased` at the top for the next development cycle.
8. Build/package using the normal production flow; `build-prod.sh` reruns the version check before invoking Tauri.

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
