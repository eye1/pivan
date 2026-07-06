# RepoHub setup

← [README](README.md)

This is the canonical setup guide for RepoHub, the macOS desktop app. The harness/control workspace (`km-repo-tasks`) owns task state and operational docs; this repo owns product install, contributor setup, packaging, and release handoff guidance.

## Choose your path

| Profile            | Use when                                                                    | Required RepoHub artifact                                                             |
| ------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Normal operator    | You use RepoHub to run agentic tasks in `km-repo-tasks` or other app repos. | Unified installer PKG: `Install.RepoHub_<version>_<arch>.pkg` / `Install RepoHub.pkg` |
| GUI contributor    | You edit, test, build, or release RepoHub itself.                           | Source checkout under `km-repo-tasks/repos/repohub-gui/`                              |
| Release maintainer | You cut or publish RepoHub releases.                                        | Task worktree plus the unified installer packaging helper                             |

Most operators should follow **Normal operator setup** and should not clone this source repo.

## Normal operator setup

### 1. Download and verify the unified installer

Open the latest RepoHub release:

```text
https://github.com/spletnik/repohub-gui/releases/latest
```

Download the unified installer asset for your architecture. Current Apple Silicon releases use:

```text
Install.RepoHub_<version>_aarch64.pkg
```

Verify the downloaded file against the `sha256` value published in the release body before opening it:

```bash
shasum -a 256 ~/Downloads/Install.RepoHub_<version>_aarch64.pkg
```

### 2. Run `Install RepoHub.pkg`

Open the verified PKG and run the installer titled `Install RepoHub.pkg`.

The unified installer:

- installs `RepoHub GUI.app` to `/Applications/RepoHub GUI.app`;
- installs or launches setup for Git, GitHub CLI, Node/npm, Python 3, and Pi where safe;
- when Pi is missing after npm is ready, installs Pi into a RepoHub-owned prefix and writes `/usr/local/bin/pi` so a normal new Terminal can run `pi`;
- runs prerequisite setup in the same installer session;
- logs prerequisite setup to `/var/log/repohub-prerequisites.log`;
- never writes SSH keys, GitHub credentials, Pi auth files, provider config, API keys, or other secrets.

If the release notes say the build is not notarized, macOS may require an explicit trust decision before first launch. Broad no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling.

### 3. Clone the harness/control workspace

RepoHub reads tasks from a separate `km-repo-tasks` checkout. SSH remains the default clone path:

```bash
mkdir -p ~/IdeaProjects
git clone git@github.com:spletnik/km-repo-tasks.git ~/IdeaProjects/km-repo-tasks
cd ~/IdeaProjects/km-repo-tasks
```

If your machine uses HTTPS credentials or GitHub CLI-backed Git auth instead of SSH, clone with HTTPS:

```bash
mkdir -p ~/IdeaProjects
git clone https://github.com/spletnik/km-repo-tasks.git ~/IdeaProjects/km-repo-tasks
cd ~/IdeaProjects/km-repo-tasks
```

RepoHub does not create, read, or store GitHub credentials. Use normal operator-owned setup such as adding an SSH key to GitHub, configuring a Git credential helper, or running `gh auth login` before retrying readiness checks.

Keep the primary checkout on `main`. Reviewed source changes should use task-scoped worktrees; operational task-state sync happens separately.

### 4. Recheck readiness and finish interactive setup

Run the lightweight harness check:

```bash
cd ~/IdeaProjects/km-repo-tasks
scripts/bootstrap/bootstrap-repohub-machine.sh
```

Launch RepoHub:

```bash
KM_REPO_TASKS_ROOT=~/IdeaProjects/km-repo-tasks open -n /Applications/RepoHub\ GUI.app
```

Then use RepoHub startup readiness and App Settings to recheck:

- Git and GitHub access through either SSH or HTTPS/GitHub CLI-backed Git auth;
- SSH diagnostics for the default clone path and GitHub CLI availability/`gh auth login` status for the HTTPS path;
- Pi CLI/RPC availability, `/login`, and provider/model setup;
- selected `km-repo-tasks` workspace;
- toolchains for the actual app repos you work on.

Auth, model selection, SSH keys, provider config, API keys, and per-repo developer toolchains remain operator-owned steps. The installer can install safe software prerequisites, but it does not create or store credentials.

## Support artifacts and troubleshooting

DMG artifacts such as `RepoHub.GUI_<version>_<arch>.dmg` remain maintainer/support artifacts for inspecting or handing off the app bundle directly. Normal operators should use the unified installer first.

The lower-level `RepoHub Prerequisites.pkg` support artifact may still be built for maintainer diagnostics, but it is no longer the normal operator install path.

Useful checks:

```bash
# Installer prerequisite log
sudo tail -n 200 /var/log/repohub-prerequisites.log

# Harness readiness check
cd ~/IdeaProjects/km-repo-tasks
scripts/bootstrap/bootstrap-repohub-machine.sh

# Pi direct check from a new Terminal session in the harness workspace
pi
```

If `pi` is still not found in a new Terminal, inspect `/var/log/repohub-prerequisites.log`. The setup helper defers instead of overwriting an existing non-RepoHub `/usr/local/bin/pi`; resolve that conflict or run Pi's interactive installer from Terminal with `curl -fsSL https://pi.dev/install.sh | sh`, then open a new Terminal and retry `pi`.

If the app opens but does not show tasks, confirm that `KM_REPO_TASKS_ROOT` points to a directory containing `epics/`, `AGENTS.md`, and `README.md`.

## GUI contributor setup

Only follow this path if you will modify, test, rebuild, or release RepoHub itself.

Typical source layout:

```text
~/IdeaProjects/km-repo-tasks/                    # harness/control workspace
~/IdeaProjects/km-repo-tasks/repos/repohub-gui/  # this source repo clone
```

Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools;
- optional Apple Development signing identity for stable local production/TCC identity.

Bootstrap the source checkout from the harness workspace:

```bash
cd ~/IdeaProjects/km-repo-tasks
scripts/bootstrap/bootstrap-repohub-machine.sh --gui-dev --clone-gui --install-gui-deps
cd repos/repohub-gui
```

Manual equivalent:

```bash
cd ~/IdeaProjects/km-repo-tasks
mkdir -p repos
git clone git@github.com:spletnik/repohub-gui.git repos/repohub-gui
cd repos/repohub-gui
npm ci
```

Run dev mode:

```bash
KM_REPO_TASKS_ROOT=~/IdeaProjects/km-repo-tasks ./launch-dev.sh
```

Run an isolated task-worktree dev instance:

```bash
REPOHUB_DEV_INSTANCE_ID=t123 \
REPOHUB_DEV_PORT=15123 \
REPOHUB_DEV_BRIDGE_PORT=18123 \
KM_REPO_TASKS_ROOT=~/IdeaProjects/km-repo-tasks \
./launch-dev.sh
```

Build/install production from source to the stable app path:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
KM_REPO_TASKS_ROOT=~/IdeaProjects/km-repo-tasks ./launch-prod.sh
```

Do not use `build-prod.sh` plus direct target-bundle launch as the normal production path; `install-prod.sh` and `launch-prod.sh` preserve the stable installed-app path used by macOS permissions.

## Release maintainer setup

Release work remains PR-gated and task-scoped. Do not create tags, publish GitHub releases, upload assets, notarize, or announce releases without explicit operator approval.

For the normal operator artifact, build the unified installer from a clean release worktree/canonical main after the release gate is approved:

```bash
scripts/package-unified-installer-pkg.sh --dry-run --no-sign
scripts/package-unified-installer-pkg.sh --no-sign
```

With signing identities:

```bash
REPOHUB_CODESIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
REPOHUB_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
  scripts/package-unified-installer-pkg.sh
```

The helper prints the canonical uploaded asset name `Install.RepoHub_<version>_<arch>.pkg`, the operator-facing installer title `Install RepoHub.pkg`, SHA-256 checksum, app signature summary, installer signature summary, and caveats. It does not notarize or publish.

Use `package-release-dmg.sh` only for local beta/release-candidate DMG support artifacts. Use `scripts/package-prerequisite-pkg.sh` only for lower-level prerequisite support diagnostics.

See [`docs/release-notes.md`](docs/release-notes.md) for the release-cut runbook and release-note fragment workflow.
