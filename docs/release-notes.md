# Release-note workflow

Pivan uses [`../RELEASE_NOTES.md`](../RELEASE_NOTES.md) as the lightweight published release-note index. Feature branches add fragments under [`../release-notes/unreleased/`](../release-notes/unreleased/); release cuts promote them into one file per version under [`../release-notes/releases/`](../release-notes/releases/).

Feature/docs tasks read only [Close-time checklist](#close-time-checklist-for-agents) and the [fragment format](../release-notes/README.md). Version/release/sign/package/publish tasks read version ownership and the **entire** [Release/version cut runbook](#releaseversion-cut-runbook), including nested commands and collapsed details; a collapsed block does not reduce required reading. Release tooling changes also need their applicable implementation validation. These routes change reading granularity, not release or installation authority.

## App version source of truth

- `package.json` `version` is canonical; `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the Pivan entry in `src-tauri/Cargo.lock` mirror it.
- `src-tauri/build.rs` injects `PIVAN_APP_VERSION` for the About dialog.
- `npm run version:check` checks the three manifests; the release cut and production build already run it. It does not alone prove both lockfile mirrors.
- Hosted CI's [content-proven release-metadata route](development-testing.md#ci-infrastructure-reference) checks all five mirrors in its required lightweight classification job. Only exact owned version edits plus Markdown note promotion qualify; dependency/config/source changes keep normal coverage. Invalid or ambiguous candidate mirrors fail that job. This is not a local-suite, build, signing or artifact-verification waiver. Compatible packaged merge-evaluator adoption is separate from source delivery.

## Close-time checklist for agents

1. For user/operator/repo-operation impact, add a task-prefixed fragment using [`../release-notes/README.md`](../release-notes/README.md). Changes to versioning behavior, packaging, workflow and public documentation need an entry, except for routine release-only bookkeeping below.
2. Do not publish release-only tickets as release-note entries: version bumps, fragment promotion, routine build/sign/package/publish execution and release handoff are bookkeeping, not product changes. Record `Release notes: not required — release-only bookkeeping` in task state and keep release-task/PR provenance in task evidence and the PR. Genuine changes to release tooling, packaging behavior or policy still deserve their own outcome-focused notes. For other no-impact changes, record the appropriate reason; optional no-note fragments remain audit markers, not published entries.
3. Lead with the operator outcome and task/PR reference; add Technical and Risk/Migration details only when needed.
4. Feature tasks do not append to the shared `RELEASE_NOTES.md` Unreleased section. The release cut owns promotion and consumes required fragments.

## Release/version cut runbook

This is the standard process for **routine version/release-note-only releases**. Source, dependency, workflow or packaging implementation changes must first follow their normal development validation/PR workflow; do not hide them in a release cut.

### Four steps

| Step                      | Required outcome                                                                                                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Check readiness**    | Record the exact current `origin/main` SHA and clean source state. The existing **Codexa Pivan** identity is usable. Record hosted CI observations as asynchronous evidence, not a green prerequisite.                     |
| **2. Cut and merge**      | Create a task worktree from that main commit, review/promote notes and bump the version with the cut helper. Deliver through a normal checked PR. After merge, sync clean canonical main and record the exact release SHA. |
| **3. Build and sign**     | Build once from that recorded main commit. Sign **Pivan.app with Codexa Pivan** and put it inside an **unsigned PKG**. Verify the extracted app signature/certificate, versions, payload and checksum.                     |
| **4. Publish and verify** | Publish the verified PKG/tag/release with the signing caveat. Verify the remote tag SHA, latest release and uploaded asset digest. Clean up and finalize the task when authorized; leave the installed app alone.          |

**No local CI-suite prerequisite:** do not rerun `ci:local-*`, frontend/Rust test suites, clippy or the old local-fast release checklist for a routine cut. Required hosted checks on the exact current release PR head must succeed before merge; no local-suite prerequisite is added. Dependency preparation, the actual production build, version/fragment sanity checks and artifact verification are still necessary; a failing build/signature/check blocks publication.

**No local app side effects:** never quit, close, restart, launch or install the operator app, open the installer, or run `release_full.py local-install` as part of a release. Do not run production install/launch helpers against installed app paths. Package staging under the known build/scratch roots is not a local installation: installer scripts execute only when a user later installs the PKG. Smoke is **artifact-only** (signature, metadata and payload), not an About-window/screenshot session. Installation is a separate explicit operator request.

Task/worktree/PR, protected-branch and release-publication approvals still apply. A full-release request delegates the release gates within its task scope; it does not authorize failed-check bypasses, direct pushes to main, changing system trust or unrelated changes. Explicit selected HITL gates and task prohibitions remain binding.

### Asynchronous CI and lifecycle close

Routine releases retain the [task-linked asynchronous CI contract](monitoring-workflows.md#registered-asynchronous-failure-lifecycle-t1192) for observation/history and post-merge main monitoring. All applicable required hosted checks must actually succeed on the exact current release PR head before merge, using provider requirements plus declared workflow coverage; pending/missing/unknown/failed required evidence refuses. Hosted completion is not a prerequisite for preparation or PR publication. After a confirmed checked merge, post-merge main success is not an additional production-build/publication/lifecycle gate. Register feature/base remote evidence through the existing task-linked PR/finalization helpers; retain foreground ownership through useful bounded feature-CI observation, checked merge and provider confirmation under rh-task's unified run contract. A progressing task-ci-wait timeout alone is not an operator resume request or session-end gate; post-merge main observations remain asynchronous. Do not silently leave pending evidence unregistered, or present missing/stale observations as successful CI.

Keep the authorized release session responsible through useful bounded task-ci-wait observations and ordinary checked foreground merge; its exact-head hosted-success evaluator applies even without GitHub protection. Diagnose failures/stalls/unknown scope, preserve actual installed-helper refusals and never bypass provider or runtime gates. Unattended merging is retired: no new handoff, grant, background executor or timeout fallback. An open/unmerged PR still prevents building the release from it or claiming completion. After provider-confirmed merge, continue the agreed build/publication/verification work and normal finalization; main CI remains independently registered, not an additional completion wait.

Known failed required checks/guardrails, failed build or artifact smoke, signing/checksum mismatch, unsafe or changed source, missing execution credentials, protection/review/conflict refusals, publication ambiguity and explicit human gates remain stops. A hosted observation being unavailable is not the same as lacking credentials needed to merge or publish. Never rerun CI merely to satisfy a removed release-only gate or hide a known failure.

An authorized full-release run includes publication/verification, cleanup and evidence-backed task lifecycle finalization when its active run contract authorizes close and no explicit human gate remains. Do not invent a separate close question merely because this is a release. After all release work and evidence are assessed, run the canonical task-state sweep and authorized finalizer; optional terminal inspection diagnoses saved structure only and is not a completion gate. Do not pre-mark Done or bypass independent action gates. If an explicit close/HITL gate exists, retain it. Closing the **task** is distinct from closing the **running application**, which remains forbidden by this runbook.

### Signing contract

| Item                       | Standard                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| App identity               | **Codexa Pivan**, private key retained in macOS Keychain                                          |
| Identity SHA-1             | `B1D2DCD7085F88489524026A29D2880481EF40C6`                                                        |
| Certificate SHA-256        | `6E:60:C7:C8:75:D4:07:A9:C9:AB:49:5C:D6:31:45:52:7D:40:38:D1:31:AE:E7:03:1B:92:8F:2B:F9:D8:2C:3F` |
| Current certificate expiry | 2027-09-10; renew/replace only with an explicit identity decision                                 |
| PKG / notarization         | **Unsigned installer; not notarized**                                                             |

Stop if the pinned identity is absent, expired, untrusted, inaccessible or does not match the certificate. Never silently create a replacement, export the private key, choose another identity, fall back to ad-hoc/unsigned app signing, or broaden trust. A Keychain access prompt is an operator interaction, not permission to expose a password in commands.

This self-signed app has no Apple Team ID or Apple-verified publisher identity. Gatekeeper warnings/blocking remain. Apple-trusted distribution requires appropriate Developer ID Application/Installer certificates and notarization/stapling; that is a different, explicitly approved profile.

### Command reference

<details>
<summary>Expand exact commands and verification details</summary>

Use an existing/new release task and its workspace-root scratch. Set `VERSION` to the chosen unused version and `TASK_ID` to that task's ID; `RELEASE_REPO` below is the exact canonical Pivan clone resolved from `repos.json`. These are inputs, not paths to discover by scanning parent directories. Run the blocks in one shell or restore the same recorded values when resuming. Never overwrite an existing tag/release or reuse stale package outputs.

#### 1. Exact-main source and signing readiness

From the selected Pivan checkout, in Bash with fail-fast execution:

```bash
set -e
git fetch origin main
RELEASE_SHA="$(git rev-parse origin/main)"
git status --short --branch
security find-identity -v -p codesigning
```

Require a clean/safe selected checkout and the pinned identity to appear as valid. Record `RELEASE_SHA` independently of CI status; do not substitute an older green commit. The task worktree must start from this recorded source. A bounded hosted observation, when needed for safety/evidence, is separate from readiness:

```bash
gh run list --repo codexa-bh/pivan --workflow ci.yaml --branch main \
  --event push --commit "$RELEASE_SHA" --limit 1 \
  --json databaseId,attempt,headSha,status,conclusion,url
```

Record SHA/run ID/attempt/URL and observed status, or that evidence is pending/unavailable, under the asynchronous handling above. Do not assert `status=completed` or `conclusion=success` as release prerequisites. Do not filter for successful runs (that can hide a newer failure), accept another SHA/workflow as current evidence, automatically rerun CI or poll in a loop. A known failed required check blocks even if another run is green; cancelled/skipped/stale observations are not successful evidence and do not waive any actual required-check or protection gate.

#### 2. Metadata cut and PR

Create a task worktree with `pivan-harness task-source-setup <task-path>`. From its clean source checkout, after selecting the version and reviewing pending fragments:

```bash
python3 scripts/collect_release_note_fragments.py
python3 scripts/release_full.py cut --version "$VERSION" --task "$TASK_ID" --execute
```

The cut helper requires clean input and performs fragment/version checks. Commit any reviewed task fragment before the cut; do not bypass its clean-tree gate. It updates version mirrors, promotes required fragments into `release-notes/releases/<version>.md`, refreshes the index and deletes consumed fragments. Preserve migration warnings; optional no-note fragments are not shipped.

**Exclude release-only tickets during post-cut review.** The helper does not generate a cut-ticket note; the task ID remains required provenance, not a product change. Required fragments are promoted unchanged; optional no-note fragments remain unconsumed. With no required fragments, the new version notes explicitly state that there are no release-note changes. Review any promoted entry describing only routine release execution, but retain genuine product/tooling/policy changes and their migration warnings. Do not create a required fragment for the release ticket itself or rewrite historical releases. Verify the reviewed version notes and final GitHub release body contain no release-only ticket entries; `release-body` reads those reviewed notes. Signing caveats still belong in the release body's dedicated signing section.

Review/commit the metadata diff, sync the feature branch with main, run version/fragment sanity checks, push, open a task-linked PR and merge only through the normal checked path. Local CI suites are not prerequisites for this routine cut or its PR publication. All applicable required hosted checks must succeed for the exact current release PR head before merge; preserve known-failure and independent merge gates. After confirmed merge, fetch and fast-forward **clean canonical main**, record its new `RELEASE_SHA`, and verify `HEAD == origin/main == RELEASE_SHA`. Register exact merged/base evidence through the existing task-linked remote-CI path without waiting for hosted success. If main moves after recording the release source, stop and re-evaluate the new source/version and applicable safety evidence; do not quietly build or tag different code.

#### 3. Build once, sign the payload app, package unsigned

From clean canonical main at the recorded `RELEASE_SHA`, with absolute task scratch in `PIVAN_TASK_SCRATCH` and no concurrent packaging run in that checkout:

```bash
RELEASE_REPO="$(pwd -P)"
IDENTITY='B1D2DCD7085F88489524026A29D2880481EF40C6'
case "$(uname -m)" in arm64) ARCH=aarch64 ;; x86_64) ARCH=x64 ;; *) exit 1 ;; esac
RELEASE_DISPOSABLE="$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category disposable --create)"
PKG="$RELEASE_DISPOSABLE/Install.Pivan_${VERSION}_${ARCH}.pkg"
SCRIPTS="$RELEASE_REPO/tmp/unified-installer-pkg/scripts"

scripts/prepare_dev_checkout.sh
./build-prod.sh --bundles app
scripts/package-unified-installer-pkg.sh --skip-build \
  --sign-app "$IDENTITY" --unsigned-installer --pkg-path "$PKG"
```

**Stop at any failed command; never continue to packaging/publication after a failure.** Confirm `VERSION` equals canonical `package.json` before this block. The preparation step installs only checkout build dependencies; `--bundles app` avoids DMG/Finder flows. The package helper stages its app internally without changing the installed application. Its fixed checkout-local `tmp/unified-installer-pkg` is an isolated assembly exception: keep the selected build checkout exclusive through packaging and verification, with no concurrent build/package writer. The final package and extraction use registered disposable scratch; retain compact source/build/assertion/digest logs in evidence scratch. Do not set an installed-app destination or run the package's scripts yourself.

`--unsigned-installer` keeps app signing and strict verification while suppressing installer signing, including an installer identity inherited from the environment. It requires an app identity and rejects explicit `--sign-installer` or `--no-sign` in either order. The helper stages the signed app and invokes `pkgbuild` **once**, producing only the final PKG. Callers without this option retain their existing signing defaults. **Never pass Codexa Pivan as an installer identity or use `release_full.py publish` for this profile**: its rebuild would replace the verified artifact/use coupled signing.

Rollback reference for older source: the previous workaround staged with `--no-sign` into a discarded PKG, signed the payload app with the pinned identity, then ran unsigned `pkgbuild` again. That intermediate PKG is not publishable. Reverting helpers requires a reviewed source change, not silently dropping app signing or artifact checks.

Verify the final PKG with the maintained artifact-only command. Use a fresh absent output directory under existing task scratch; it refuses reuse and never executes archived scripts, the app or Installer:

```bash
python3 scripts/verify_release_artifact.py \
  --pkg "$PKG" --version "$VERSION" --authority 'Codexa Pivan' \
  --certificate-sha256 '6E:60:C7:C8:75:D4:07:A9:C9:AB:49:5C:D6:31:45:52:7D:40:38:D1:31:AE:E7:03:1B:92:8F:2B:F9:D8:2C:3F' \
  --scripts-root "$SCRIPTS" --output-dir "$RELEASE_DISPOSABLE/verified-package"
```

Require command success before publication. It verifies the **extracted** strict/non-ad-hoc app signature, Authority=Codexa Pivan and pinned certificate SHA-256; structurally parses the `PackageInfo` pkg-info version (not the XML declaration); checks both app plist versions and payload harness VERSION; checks canonical harness/reference/prerequisite/launcher and representative bundled Pi resources against their declared layout/versions; and compares every archived installer script's bytes and executable modes to the current generated set. It accepts pkgutil's expected unsigned status with exit 0/1, but rejects actual command errors or a signed PKG. It records the final SHA-256 and refuses a package that changes during verification. No output is a lifecycle certificate or source/build provenance proof: retain the exact source/build record, digest and native assertion log separately. Preserve failed diagnostics and choose a new output directory after repairs; do not clear unknown extraction contents. Do not launch Pivan or the installer to verify these facts.

#### 4. Publish only the verified artifact

Prepare a reviewed release-body file under task scratch containing the version notes, migration warnings, asset name/checksum, certificate fingerprint, **app self-signed / installer unsigned / not notarized** caveat, prerequisite log `/var/log/pivan-prerequisites.log`, and post-install readiness/auth/model/workspace responsibilities. `release_full.py release-body` formats it from the reviewed per-version notes plus `--version`, `--asset`, `--sha256` and an explicit multiline `--signing-status`; it does not sign, publish or discover a certificate. The helper inserts the signing text unchanged, so supply the whole [Signing contract](#signing-contract) statement, including the pinned certificate SHA-256, rather than only a status phrase. From the release checkout, with `VERSION`, `PKG` and `PIVAN_TASK_SCRATCH` set as above:

```bash
set -e
# Read the pin from the Signing contract table (the sole authority); never retype it.
CERT_SHA256="$(sed -n 's/^| Certificate SHA-256 .*`\([0-9A-F:]\{95\}\)`.*/\1/p' docs/release-notes.md)"
test "${#CERT_SHA256}" -eq 95
SIGNING_STATUS="$(cat <<STATUS
- App: self-signed with the pinned **Codexa Pivan** identity; certificate SHA-256 \`$CERT_SHA256\`. There is no Apple Team ID or Apple-verified publisher identity.
- Installer: **unsigned**.
- Notarization: **not notarized**; Gatekeeper warnings or blocking remain.
STATUS
)"
python3 scripts/release_full.py release-body \
  --version "$VERSION" --asset "$(basename "$PKG")" \
  --sha256 "$(shasum -a 256 "$PKG" | awk '{print $1}')" \
  --signing-status "$SIGNING_STATUS" --output "$PIVAN_TASK_SCRATCH/release-body.md"
grep -qF "$CERT_SHA256" "$PIVAN_TASK_SCRATCH/release-body.md"
```

The unquoted `STATUS` here-document expands only `CERT_SHA256`; the escaped backticks stay literal. Review the written file for the fingerprint, all three caveats, the reviewed version notes and migration warnings, asset name/checksum, prerequisite log and readiness responsibilities before publishing.

Fetch `origin/main` and recheck that canonical main is clean at `RELEASE_SHA`, `origin/main` has not moved, no known required check/guardrail failed, the PKG checksum is unchanged, and the tag/release do not already exist. Record any bounded hosted observation as asynchronous evidence; pending/unavailable hosted status alone does not delay publication. With publication authority:

```bash
git tag -a "v$VERSION" -m "Pivan $VERSION" "$RELEASE_SHA"
git push origin "refs/tags/v$VERSION"
gh release create "v$VERSION" "$PKG" --repo codexa-bh/pivan --verify-tag --latest \
  --title "Pivan $VERSION" --notes-file "$PIVAN_TASK_SCRATCH/release-body.md"
gh api repos/codexa-bh/pivan/releases/latest
```

Verify latest points to `v$VERSION`, the remote tag resolves to `RELEASE_SHA`, the uploaded asset is the expected PKG, and its digest equals the verified local SHA-256. If no remote digest is exposed, download that asset into task scratch and compare hashes. Stop and record partial state on failure; never blindly repeat tag/release creation, overwrite an asset, or rebuild it during upload recovery.

Finish with the release URL, checksum, signing status, exact source/PR provenance, registered remote-CI state and task evidence. Clean task worktrees according to normal policy, then perform the authorized evidence-backed lifecycle close described above without adding a separate confirmation. Preserve any explicit human gate or unfinished release work. **Do not open the installer or alter the running application.**

</details>
