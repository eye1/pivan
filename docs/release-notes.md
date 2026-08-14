# Release-note workflow

Pivan uses [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) as the repo-local lightweight published release-note index. Feature branches capture task-time entries as separate fragments under [`../release-notes/unreleased/`](../release-notes/unreleased/), and release cuts promote shipped history into one file per version under [`../release-notes/releases/`](../release-notes/releases/) so agents can inspect the index without loading every historical release body.

## App version source of truth

- `package.json` `version` is the canonical app version.
- `src-tauri/tauri.conf.json` `version` mirrors it for Tauri bundle metadata.
- `src-tauri/Cargo.toml` `[package].version` mirrors it for Rust metadata and the About dialog fallback.
- `src-tauri/build.rs` injects `PIVAN_APP_VERSION` from `package.json` so the app-visible About version follows the canonical package version.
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

## Release/version cut runbook

Use this runbook when the operator asks to cut a Pivan release. Release cuts remain PR-gated; git tags, GitHub releases, notarization/distribution, and announcement are explicit operator approval gates unless the task plan delegates them.

### Fast helper path

For routine patch releases, use `scripts/release_full.py` to automate the repetitive mechanics and reduce context/tool churn:

```bash
# Non-mutating readiness snapshot before or after a cut.
python3 scripts/release_full.py status \
  --version 0.1.7 \
  --repo spletnik/repohub-gui \
  --summary-json tmp/release-status-0.1.7.json

# From a task-scoped release worktree after choosing the version.
python3 scripts/release_full.py cut --version 0.1.7 --task T123 --execute

# Optional preview/dry-run forms; these do not modify or publish.
# release-body reads the selected release-notes/releases/<version>.md file.
python3 scripts/release_full.py cut --version 0.1.7 --task T123
python3 scripts/release_full.py release-body \
  --version 0.1.7 \
  --asset Install.Pivan_0.1.7_aarch64.pkg \
  --sha256 <digest> \
  --signing-status "- App signed with ...\n- Installer signed with ...\n- Not notarized ..."

# From clean canonical main after the PR is merged and the operator/task has
# authorized publication gates.
python3 scripts/release_full.py publish \
  --version 0.1.7 \
  --repo spletnik/repohub-gui \
  --sign "Developer ID Application: Example (TEAMID)" \
  --sign-installer "Developer ID Installer: Example (TEAMID)" \
  --signing-status "- App signed with Developer ID Application identity.\n- Installer signed with Developer ID Installer identity.\n- Not notarized; macOS may require an explicit trust decision." \
  --summary-json tmp/publish-0.1.7.json \
  --execute

# After publication or for local handoff, install/verify a built PKG.
python3 scripts/release_full.py local-install \
  --pkg src-tauri/target/release/bundle/pkg/Install.Pivan_0.1.7_aarch64.pkg \
  --version 0.1.7 \
  --summary-json tmp/local-install-0.1.7.json \
  --execute
```

The helper intentionally does **not** create a worktree, commit, open/merge the PR, wait for CI, notarize, or announce the release. Those remain explicit task/runbook steps. `publish` is dry-run by default and only packages the unified installer PKG, tags, and creates the GitHub release when `--execute` is present. Use `status` and the `--summary-json` outputs to capture durable evidence without scraping long build logs.

### Faster validation profile

For version/release-note-only cuts where no app source, dependencies, workflows, scripts, or build behavior changed, agents may use this shorter local pre-PR validation profile and rely on GitHub CI for the full matrix:

```bash
python3 scripts/release_full.py self-test
python3 scripts/collect_release_note_fragments.py --check
python3 scripts/collect_release_note_fragments.py
npm run version:check
npm run build
git diff --check
```

Still run app-visible version smoke before PR/release handoff, and still wait for GitHub PR CI before merge plus post-merge main CI before publication when practical. If the release task changes source code, workflow config, dependencies, scripts, packaging helpers, or build behavior, run the broader relevant local validation instead of the shorter profile.

### 1. Prepare the release branch

1. Start from a task-scoped worktree/branch based on `origin/main`.
2. Confirm the intended PR base (`main`) and current mirrored version in:
   - `package.json`
   - `package-lock.json`
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/Cargo.lock`
3. Review the lightweight `RELEASE_NOTES.md` index, existing per-version files under `release-notes/releases/`, and pending fragments under `release-notes/unreleased/` before editing shared release-note state.

### 2. Choose the version

1. Propose the next semantic version (`x.y.z`, with optional prerelease/build metadata if needed).
2. If the version level is ambiguous, stop and ask the operator to confirm it.
3. Record the chosen version in the task trace/checklist before changing version files.

### 3. Validate and review release-note inputs

Run both commands from the repo root:

```bash
python3 scripts/collect_release_note_fragments.py --check
python3 scripts/collect_release_note_fragments.py
```

Review the generated preview for category placement, duplicate entries, missing PR numbers, and wording. Required fragments are release inputs; optional `release_note_required: false` fragments are audit markers and are not copied into the published release notes unless intentionally converted to required entries.

### 4. Apply the release metadata cut

1. Update the canonical version in `package.json` and its lockfile mirror in `package-lock.json`.
2. Mirror the same version into `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`.
3. Update published release-note state:
   - Set `RELEASE_NOTES.md` `**Current app version:**` to the chosen version.
   - Leave `RELEASE_NOTES.md` `## Unreleased` at the top with empty category headings for the next cycle.
   - Write any already-promoted `Unreleased` bullets plus reviewed required fragment bullets into `release-notes/releases/x.y.z.md` under `## x.y.z — YYYY-MM-DD`.
   - Add a concise entry for the release-cut task itself when it changes release policy, docs, metadata, or operator workflow.
   - Refresh the `RELEASE_NOTES.md` published-release links so the new per-version file appears in descending version order.
4. Delete consumed required fragments from `release-notes/unreleased/` in the same release-cut commit. Preserve optional no-note fragments only when they are intentionally retained for audit.

### 5. Validate the cut

At minimum, run and record:

```bash
npm run version:check
python3 scripts/collect_release_note_fragments.py --check
python3 scripts/collect_release_note_fragments.py
```

Then run the repo validation appropriate to touched files and CI policy. For normal release cuts, include formatting/lint/build/tests and Rust backend guardrails where practical. Build/package through the production path when the release task is expected to produce or prove installable artifacts; `build-prod.sh` reruns `npm run version:check` before invoking Tauri.

Inspect package/bundle metadata where practical to confirm the chosen version is visible outside the source files.

### 6. Smoke, PR, and merge

1. Run a dev or production app smoke that verifies the app-visible About/version surface reports the chosen version.
2. Save a screenshot for visual evidence when possible; otherwise record bridge/text/operator evidence and why a screenshot was not captured.
3. Open/update the PR to `main` with release version, promoted fragment summary, validation, smoke evidence, and explicit post-merge gates.
4. Wait for CI and merge only when the normal E0007 auto-merge conditions are satisfied or the operator approves the remaining gate.
5. After merge, sync the primary checkout and rerun lightweight version/smoke evidence from the canonical checkout when practical.

### 7. Post-merge handoff gates

Do not perform these actions without explicit operator approval:

- creating or pushing a git tag
- creating/publishing a GitHub release
- notarizing, distributing, or uploading signed artifacts
- announcing the release to users/operators

When the operator approves GitHub release publication, standardize the public unified-installer handoff before uploading:

1. Build the verified PKG from canonical `main` with `scripts/package-unified-installer-pkg.sh`. The helper builds through the production path, installs/signs the app into the package payload, runs the audited prerequisite helper from the installer postinstall, and prints the canonical `Install.Pivan_<version>_<arch>.pkg` path plus SHA-256 checksum:
   ```bash
   PIVAN_CODESIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
   PIVAN_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
     scripts/package-unified-installer-pkg.sh --version <version> --persist-version
   ```
   If no explicit installer identity is supplied, the helper resolves `installer_sign_identity` from the effective app signing identity and reports that fallback in `--print-config`, dry-run output, and `scripts/release_full.py publish --summary-json`. For public handoff, prefer a proper Developer ID Installer identity whenever available; the fallback does not replace notarization or Apple distribution requirements. For local unsigned proof only, use `scripts/package-unified-installer-pkg.sh --dry-run --no-sign` or `--no-sign`; do not publish unsigned public artifacts unless the task/operator explicitly accepts that release caveat.
2. Use `package-release-dmg.sh` only for local beta/release-candidate support artifacts that need the app bundle directly. DMGs are not the normal operator-facing install path.
3. In the GitHub release body, add a short install/download block that includes:
   - latest/install guidance telling normal operators to run `Install Pivan.pkg`,
   - the exact `Install.Pivan_<version>_<arch>.pkg` asset filename,
   - `sha256: <digest>` printed by `scripts/package-unified-installer-pkg.sh` or `scripts/release_full.py publish --summary-json`,
   - app signing, installer signing, and notarization status, or an explicit trust exception if notarization was not performed,
   - prerequisite log path `/var/log/pivan-prerequisites.log` and the post-install readiness/auth/model/workspace recheck boundary.
4. Public no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling. Do not imply Apple Development/local signatures are sufficient for broad distribution.
5. After publishing, verify `https://github.com/OWNER/repohub-gui/releases/latest` resolves to the new release and that the release asset metadata digest matches the recorded checksum when GitHub exposes it. Use `python3 scripts/release_full.py status --version <version> --repo <owner/repo> --json` to capture tag, release, asset, package, and signing-identity state in one summary.

If any gate is not performed, leave the exact handoff state in the task checklist/trace (merged PR, version, commit SHA, validation, smoke evidence, PKG path/checksum if built, signing/notarization status, and the next operator action).

## Synthetic examples

Release note required:

```markdown
- T200 / PR #52 — Added a Kanban review lane indicator so operators can see why an autonomous run stopped.
  - Technical: derives the indicator from `kanban.json` scheduler state.
  - Risk/Migration: none.
```

No release note required:

```text
Release notes: not required — renamed a private helper and updated tests only; no operator-facing or repo-operation behavior changed.
```
