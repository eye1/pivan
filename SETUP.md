# Pivan setup

← [README](README.md)

This is the canonical setup guide for Pivan, the macOS desktop app. The harness/control workspace (`pivan-workspace`) owns task state and operational docs; this repo owns product install, contributor setup, packaging, and release handoff guidance.

## Choose your path

| Profile            | Use when                                                                  | Required Pivan artifact                                                           |
| ------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Normal operator    | You use Pivan to run agentic tasks in `pivan-workspace` or other app repos. | Unified installer PKG: `Install.Pivan_<version>_<arch>.pkg` / `Install Pivan.pkg` |
| GUI contributor    | You edit, test, build, or release Pivan itself.                           | Source checkout under the app-owned repositories root                             |
| Release maintainer | You cut or publish Pivan releases.                                        | Task worktree plus the unified installer packaging helper                         |

Most operators should follow **Normal operator setup** and should not clone this source repo.

## Normal operator setup

### 1. Download and verify the unified installer

Open the latest Pivan release:

```text
https://github.com/OWNER/repohub-gui/releases/latest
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
- installs the versioned Pivan-owned runtime at `/usr/local/share/pivan-harness` and collision-checked launcher at `/usr/local/bin/pivan-harness`;
- installs or launches setup for Git, GitHub CLI, Node/npm, Python 3, and Pi where safe;
- when Pi is missing after npm is ready, installs Pi into a Pivan-owned prefix and writes `/usr/local/bin/pi` so a normal new Terminal can run `pi`;
- runs prerequisite setup in the same installer session;
- logs prerequisite setup to `/var/log/pivan-prerequisites.log`;
- never writes SSH keys, GitHub credentials, Pi auth files, provider config, API keys, or other secrets.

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
pivan-harness doctor
pivan-harness bootstrap
```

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

If `pi` is still not found in a new Terminal, inspect `/var/log/pivan-prerequisites.log`. The setup helper defers instead of overwriting an existing non-Pivan `/usr/local/bin/pi`; resolve that conflict or run Pi's interactive installer from Terminal with `curl -fsSL https://pi.dev/install.sh | sh`, then open a new Terminal and retry `pi`.

If the app opens but does not show tasks, use startup setup to select a directory containing `epics/`, `.agents/skills/`, `AGENTS.md`, and `README.md`. App Settings can reset the remembered selection and relaunch Pivan back to startup setup without deleting workspace files.

## GUI contributor setup

Only follow this path if you will modify, test, rebuild, or release Pivan itself.

Typical source layout:

```text
~/IdeaProjects/pivan-workspace/                                      # harness/control workspace
~/Library/Application Support/com.pivan.app/repositories/repohub-gui/ # this source repo clone
~/Library/Application Support/com.pivan.app/worktrees/repohub-gui/   # task worktrees
```

Install source/build prerequisites:

- Node.js 22 + npm;
- Rust + Cargo;
- Xcode command line tools;
- optional Apple Development signing identity for stable local production/TCC identity.

Bootstrap the source checkout from the harness workspace:

```bash
cd ~/IdeaProjects/pivan-workspace
pivan-harness bootstrap --gui-dev --clone-gui --install-gui-deps
cd "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/repohub-gui"
```

Manual equivalent:

```bash
export PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"
mkdir -p "$PIVAN_REPOSITORIES_ROOT"
git clone git@github.com:OWNER/repohub-gui.git "$PIVAN_REPOSITORIES_ROOT/repohub-gui"
cd "$PIVAN_REPOSITORIES_ROOT/repohub-gui"
npm ci
```

`PIVAN_REPOSITORIES_ROOT` overrides the whole canonical clone root; `PIVAN_GUI_PATH`/`--gui-path` explicitly overrides only the GUI clone. Pivan never discovers `$PIVAN_WORKSPACE_ROOT/repos` implicitly. Existing nested clones are not migrated automatically: first verify dirty and untracked files, unpushed commits, remotes, and `git worktree list --porcelain`; never move a primary clone with linked worktrees. Prefer a fresh external clone, verify it, and retire the old ignored clone only through a separate operator-controlled migration.

Run dev mode:

```bash
PIVAN_WORKSPACE_ROOT=~/IdeaProjects/pivan-workspace ./launch-dev.sh
```

Run an isolated task-worktree dev instance:

```bash
PIVAN_DEV_INSTANCE_ID=t123 \
PIVAN_DEV_PORT=15123 \
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_WORKSPACE_ROOT=~/IdeaProjects/pivan-workspace \
./launch-dev.sh
```

Build/install production from source to the stable app path:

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

Release work remains PR-gated and task-scoped. Do not create tags, publish GitHub releases, upload assets, notarize, or announce releases without explicit operator approval.

For the normal operator artifact, build the unified installer from a clean release worktree/canonical main after the release gate is approved:

```bash
scripts/package-unified-installer-pkg.sh --dry-run --no-sign
scripts/package-unified-installer-pkg.sh --no-sign
```

With signing identities:

```bash
PIVAN_CODESIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
PIVAN_INSTALLER_SIGN_IDENTITY="Developer ID Installer: Example (TEAMID)" \
  scripts/package-unified-installer-pkg.sh
```

The helper prints the canonical uploaded asset name `Install.Pivan_<version>_<arch>.pkg`, the operator-facing installer title `Install Pivan.pkg`, SHA-256 checksum, app signature summary, installer signature summary, and caveats. It does not notarize or publish.

Use `package-release-dmg.sh` only for local beta/release-candidate DMG support artifacts. Use `scripts/package-prerequisite-pkg.sh` only for lower-level prerequisite support diagnostics.

See [`docs/release-notes.md`](docs/release-notes.md) for the release-cut runbook and release-note fragment workflow.
