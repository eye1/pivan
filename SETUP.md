# Pivan setup

← [README](README.md)

This is the canonical setup guide for Pivan, the macOS desktop app. The harness/control workspace (`pivan-workspace`) owns task state and operational docs; this repo owns product install, contributor setup, packaging, and release handoff guidance.

## Choose your path

| Profile            | Use when                                                                    | Required Pivan artifact                                                           |
| ------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Normal operator    | You use Pivan to run agentic tasks in `pivan-workspace` or other app repos. | Unified installer PKG: `Install.Pivan_<version>_<arch>.pkg` / `Install Pivan.pkg` |
| GUI contributor    | You edit, test or build Pivan itself.                                       | Ordinary source checkout and development tools; no Pivan installation required    |
| Release maintainer | You cut or publish Pivan releases.                                          | Task worktree plus the unified installer packaging helper                         |

Most operators should follow **Normal operator setup** and should not clone this source repo.

## Normal operator setup

### 1. Download and verify the unified installer

Open the latest Pivan release:

```text
https://github.com/codexa-bh/pivan/releases/latest
```

Download the unified installer asset for your architecture. Current Apple Silicon releases use:

```text
Install.Pivan_<version>_aarch64.pkg
```

Verify the downloaded file against the `sha256` value published in the release body before opening it:

```bash
shasum -a 256 ~/Downloads/Install.Pivan_<version>_aarch64.pkg
```

### 2. Run `Install Pivan.pkg`

Open the verified PKG and run the installer titled `Install Pivan.pkg`.

The unified installer:

- installs `Pivan.app` to `/Applications/Pivan.app`;
- installs the versioned Pivan-owned runtime at `/Library/Pivan/harness` and collision-checked launcher at `/usr/local/bin/pivan-harness`;
- provisions Homebrew-backed Git/gh entrypoints under `/Library/Pivan/git-tools/bin`, enforcing Git 2.55.0 and gh 2.98.0 minimums; Node/npm and managed Python setup retain their existing policies;
- detects optional system Pi read-only; GUI RPC uses Pivan's bundled Pi by default and system Pi is never installed by the installer;
- runs prerequisite setup in the same installer session;
- logs prerequisite setup to `/var/log/pivan-prerequisites.log`;
- never writes SSH keys, GitHub credentials, Pi auth files, provider config, API keys, or other secrets.

Pivan native operations, packaged helper children and Pi Bash commands use the same Git/gh minimum policy. Managed tools win over old ambient Apple Git. If a managed source is missing, broken or outdated, only an installed compatible fallback may run. Readiness and `pivan-harness doctor --json` identify the minimum, selected source path/version, managed/fallback origin and repair guidance. No compatible candidate produces an actionable failure rather than running an old tool.

Provisioning runs only during installer setup or explicit prerequisite repair. It may install/upgrade the shared Homebrew Git/gh formulas; startup, `--verify` and `--dry-run` never update them. Keep those shared sources installed. Missing Homebrew or a stale catalog produces deferred/failed repair guidance, not a success claim. Global shell profiles, Git configuration, credentials, SSH and gh auth are unchanged. Source contributors and Linux validation also need compatible Git/gh for affected operations; no minimum is relaxed for fixtures. Hosted Git-dependent test jobs use `scripts/prepare-ci-git.sh` to reuse compatible Git or build checksum-verified local-test tooling in runner scratch (without HTTP transport). This helper is never called by the app or production installers. Debug app smoke may set `PIVAN_MANAGED_GIT_TOOLS_ROOT` to an isolated managed-layout fixture; release builds ignore that override.

If the release notes say the build is not notarized, macOS may require an explicit trust decision before first launch. Broad no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling.

### 3. Connect a compatible harness/control workspace

Pivan reads tasks from a separate, versioned workspace repository. In startup setup, enter its SSH or HTTPS Git remote, review or edit the derived destination, and confirm the exact `git clone` command. Pivan connects the clone only when it contains the canonical workspace markers; incompatible cloned files remain at the selected destination for operator review.

For example, an organization may clone its workspace over SSH:

```bash
mkdir -p ~/IdeaProjects
git clone git@code.example:platform/pivan-workspace.git ~/IdeaProjects/pivan-workspace
cd ~/IdeaProjects/pivan-workspace
```

Or over HTTPS with its normal Git credential setup:

```bash
mkdir -p ~/IdeaProjects
git clone https://code.example/platform/pivan-workspace.git ~/IdeaProjects/pivan-workspace
cd ~/IdeaProjects/pivan-workspace
```

Pivan does not create, read, or store Git credentials. Use normal operator-owned SSH keys, Git credential helpers, or host-specific authentication before retrying readiness checks.

Keep the primary checkout on `main`. Reviewed source changes should use task-scoped worktrees; operational task-state sync happens separately.

### 4. Recheck readiness and finish interactive setup

Run the lightweight harness check:

```bash
cd ~/IdeaProjects/pivan-workspace
pivan-harness --version
pivan-harness bootstrap
```

`bootstrap` checks the clone you run it from until the app has a selected workspace.
After you select or clone the workspace in Pivan, `pivan-harness doctor` (from any
directory) reports readiness for that selected workspace and lists problems to fix.

Launch Pivan and select or clone the workspace through startup setup. Production launches use the persisted startup selection, not `PIVAN_WORKSPACE_ROOT`:

```bash
open -n /Applications/Pivan.app
```

Then use Pivan startup readiness and App Settings to recheck:

- Git and GitHub access through either SSH or HTTPS/GitHub CLI-backed Git auth;
- SSH diagnostics and GitHub CLI availability/`gh auth login` status for repositories hosted on GitHub;
- Pi CLI/RPC availability, `/login`, and provider/model setup;
- selected compatible Pivan workspace;
- toolchains for the actual app repos you work on.

Auth, model selection, SSH keys, provider config, API keys, and per-repo developer toolchains remain operator-owned steps. The installer can install safe software prerequisites, but it does not create or store credentials.

## Support artifacts and troubleshooting

DMG artifacts such as `Pivan_<version>_<arch>.dmg` remain maintainer/support artifacts for inspecting or handing off the app bundle directly. Normal operators should use the unified installer first.

The lower-level `Pivan Prerequisites.pkg` support artifact may still be built for maintainer diagnostics, but it is no longer the normal operator install path.

Useful checks:

```bash
# Installer prerequisite log
sudo tail -n 200 /var/log/pivan-prerequisites.log

# Harness readiness check
cd ~/IdeaProjects/pivan-workspace
pivan-harness bootstrap

# Pi direct check from a new Terminal session in the harness workspace
pi
```

If you need the terminal `pi` command for development or `PIVAN_PI_RPC_SOURCE=system` testing, install it manually from Terminal with `curl -fsSL https://pi.dev/install.sh | sh`, then open a new Terminal and retry `pi`. GUI RPC uses Pivan's bundled Pi by default and does not require a system Pi install.

If the app opens but does not show tasks, use startup setup to select a directory containing `epics/`, `.agents/skills/`, `AGENTS.md`, and `README.md`. App Settings can reset the remembered selection and relaunch Pivan back to startup setup without deleting workspace files.

## GUI contributor setup

Use an ordinary clone wherever you keep source. You do not need to install Pivan,
create a control workspace/task packet, use Kanban or run an injected agent session
to develop, test, build or propose a change.

Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools on macOS;
- Python 3.9+ for source helpers; Python 3.12 plus committed test pins for portable harness parity;
- compatible Git/gh for operations that use them (see operator tool policy above);
- optional Apple Development signing identity for explicitly authorized local production/TCC verification.

```bash
git clone https://github.com/codexa-bh/pivan.git
cd pivan
git switch -c contributor/my-change
npm ci
npm run build
npm test
```

`npm run build` builds the frontend; a macOS desktop app build uses
`./build-prod.sh --bundles app` and needs the native toolchain. Neither installs
Pivan. Follow [development/testing](docs/development-testing.md) for preparation,
Python test pins, change-aware final validation, diagnostics and the normal PR path.
Use a feature branch/PR; never push directly to protected/base branches.

### Optional Pivan-managed source layout

If you already use a control workspace, app-managed clones/worktrees and
`pivan-harness bootstrap --gui-dev --clone-gui --install-gui-deps` are conveniences,
not contribution prerequisites. Managed source clones normally live at
`~/Library/Application Support/com.pivan.app/repositories/pivan`; task worktrees
live under `~/Library/Application Support/com.pivan.app/worktrees/pivan`.
See [helper contracts](docs/pivan-harness-cli.md#source-setup-and-worktree-contracts).

`PIVAN_REPOSITORIES_ROOT` overrides the whole canonical clone root; `PIVAN_GUI_PATH`/`--gui-path` explicitly overrides only the GUI clone. Pivan never discovers `$PIVAN_WORKSPACE_ROOT/repos` implicitly. Existing nested clones are not migrated automatically: first verify dirty and untracked files, unpushed commits, remotes, and `git worktree list --porcelain`; never move a primary clone with linked worktrees. Prefer a fresh external clone, verify it, and retire the old ignored clone only through a separate operator-controlled migration.

### Run the development app

App behavior needs a compatible workspace as runtime **data**, not a requirement
to manage your contribution there. For repeatable smoke without the operator's
workspace, use the [disposable fixture recipe](docs/dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures);
it works with an explicitly declared ordinary scratch directory, no installed harness.
The ordinary launch path accepts explicit workspace selection (or inference):

```bash
PIVAN_WORKSPACE_ROOT=/absolute/compatible/workspace ./launch-dev.sh
```

It prepares bundled Pi; wait for bridge/frontend readiness before claiming success.
Ports/labels alone do not isolate HOME or remembered workspace selection.
For explicit dev-instance ports:

```bash
PIVAN_DEV_INSTANCE_ID=t123 \
PIVAN_DEV_PORT=15123 \
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_WORKSPACE_ROOT=~/IdeaProjects/pivan-workspace \
./launch-dev.sh
```

### Explicit local production verification

The following commands **install/restart** a local app; they are not ordinary build,
PR validation or release steps. Use only when separately authorized, never against
the operator app as incidental smoke. Build/install to the stable app path:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
./launch-prod.sh
```

Do not use `build-prod.sh` plus direct target-bundle launch as the normal production path; `install-prod.sh` and `launch-prod.sh` preserve the stable installed-app path used by macOS permissions. If the production app has no remembered workspace, startup setup is the supported way to select, clone, or create one.

## Release maintainer setup

Follow the [four-step release runbook](docs/release-notes.md#releaseversion-cut-runbook): **exact-source/signing readiness → version/notes checked PR → build/sign/package → verify/publish and authorized task close**.

- Required app identity: **Codexa Pivan**, with its pinned certificate from the runbook already usable in macOS Keychain. Stop if unavailable; do not silently choose another identity or sign ad-hoc.
- Standard artifact: `Install.Pivan_<version>_<arch>.pkg`, containing the **self-signed app inside an unsigned PKG; not notarized**. Gatekeeper warnings remain.
- Routine release cuts do **not** require local CI-suite reruns. Production build and artifact signature/version/payload/checksum checks still apply.
- Leave the local app and installation untouched: **no quit/restart/install, app launch, or automatic installer opening**. The contributor install commands above are not release steps.
- Hosted CI is task-linked asynchronous hygiene, not a green prerequisite. Pending/unavailable observations alone do not require Pi waits or operator resume; a pending-required-check merge refusal uses runner-owned merge pending without bypass or claiming unfinished release work complete.
- Worktree/PR, known-failure, protected-branch/review/conflict and explicit publication/HITL gates remain. An authorized full-release run finishes cleanup and evidence-backed lifecycle finalization without an extra release-only close question; task close never means closing the running app.

Use the runbook's payload-signing/repack commands: existing helpers otherwise propagate the app identity to installer signing, which this certificate cannot satisfy. Do not publish a plain `--no-sign` staging artifact or invoke `release_full.py publish` for the mixed-signing profile.

Local beta DMGs and prerequisite support PKGs are separate maintainer workflows, not the standard release path.
