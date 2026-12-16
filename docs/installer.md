# Pivan installer reference

← [SETUP](../SETUP.md) · [README](../README.md)

Start with the [one-line install in SETUP](../SETUP.md#install). This reference covers manual installation, what the installer provisions, signing, readiness checks and support artifacts.

## Manual install

On an Apple Silicon Mac with [Homebrew](https://brew.sh), quit Pivan if it is running. To download the PKG manually in Terminal, use the GitHub CLI (`brew install gh`, then `gh auth login` if needed):

```bash
cd "$(mktemp -d)"
gh release download --repo eye1/pivan --pattern 'Install.Pivan_*_aarch64.pkg'
shasum -a 256 Install.Pivan_*_aarch64.pkg
```

Compare the hash against the `sha256` value on the [latest release page](https://github.com/eye1/pivan/releases/latest). If it does not match, stop. If it matches, run:

```bash
sudo installer -pkg Install.Pivan_*_aarch64.pkg -target /
```

The installer asks for your Mac password to write to the system locations listed below. Afterward, follow [First launch](../SETUP.md#first-launch).

## What the installer does

**Homebrew is required.** The installer never installs Homebrew itself. Without it, the managed Python step fails and the installer reports an error; Git and gh provisioning is deferred. Only an Apple Silicon (`aarch64`) installer is published.

The unified installer:

- installs `Pivan.app` to `/Applications/Pivan.app`;
- installs the versioned Pivan-owned runtime at `/Library/Pivan/harness` and collision-checked launcher at `/usr/local/bin/pivan-harness`;
- provisions Homebrew-backed Git/gh entrypoints under `/Library/Pivan/git-tools/bin`, enforcing Git 2.55.0 and gh 2.98.0 minimums;
- provisions managed Python; it installs no Node.js, because the app carries its own;
- detects optional system Pi read-only; GUI RPC uses Pivan's bundled Pi by default and system Pi is never installed by the installer;
- runs prerequisite setup in the same installer session;
- logs prerequisite setup to `/var/log/pivan-prerequisites.log`;
- never writes SSH keys, GitHub credentials, Pi auth files, provider config, API keys, or other secrets.

## Managed Git and gh

Pivan native operations, packaged helper children and Pi Bash commands use the same Git/gh minimum policy. Managed tools win over old ambient Apple Git. If a managed source is missing, broken or outdated, only an installed compatible fallback may run. Readiness and `pivan-harness doctor --json` identify the minimum, selected source path/version, managed/fallback origin and repair guidance. No compatible candidate produces an actionable failure rather than running an old tool.

Provisioning runs only during installer setup or explicit prerequisite repair. It may install/upgrade the shared Homebrew Git/gh formulas; startup, `--verify` and `--dry-run` never update them. Keep those shared sources installed. Missing Homebrew or a stale catalog produces deferred/failed repair guidance, not a success claim. Global shell profiles, Git configuration, credentials, SSH and gh auth are unchanged. Source contributors and Linux validation also need compatible Git/gh for affected operations; no minimum is relaxed for fixtures. Hosted Git-dependent test jobs use `scripts/prepare-ci-git.sh` to reuse compatible Git or build checksum-verified local-test tooling in runner scratch (without HTTP transport). This helper is never called by the app or production installers. Debug app smoke may set `PIVAN_MANAGED_GIT_TOOLS_ROOT` to an isolated managed-layout fixture; release builds ignore that override.

## Signing and Gatekeeper

Current releases ship a self-signed app (identity **Codexa Pivan**) inside an unsigned installer PKG, and are not notarized. The [signing contract](release-notes.md#signing-contract) owns the details.

Browsers mark downloaded files for macOS Gatekeeper, which can block the unsigned PKG. If a browser download is blocked, use the [one-line Terminal installer](../SETUP.md#install) instead. It uses `curl` and verifies the published `.sha256` file before running the installer. A matching checksum checks download integrity; it does not turn the PKG into an Apple-signed installer.

If the release notes say the build is not notarized, macOS may require an explicit trust decision before first launch. Broad no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling.

## Readiness checks

Installer verification checks Git, gh and managed Python, not Node.js or npm. Neither is an installed-app prerequisite; see [GUI contributor setup](contributor-setup.md#gui-contributor-setup) for source-build requirements. App readiness checks the bundled Node as a required runtime.

### Bundled Node

`Pivan.app` ships one pinned official `darwin-arm64` Node binary and its `LICENSE` under `Contents/Resources/bundled-node`, next to `bundled-pi-cli`. Pivan runs bundled Pi, the model catalog and the auth bridge only on it; a missing, non-executable or too-old binary fails with a reinstall/rebuild message and never falls back to PATH or known locations. `PIVAN_PI_RPC_SOURCE=system` still runs the developer's own `pi`.

- **Pin:** `scripts/prepare-bundled-node.sh` holds the version and the SHA-256 of the official archive (from `SHASUMS256.txt`). Build and dev launch (`bundled-node:prepare`) download or reuse the cached archive, fail closed on a checksum mismatch and extract only `bin/node` and `LICENSE` into the ignored `src-tauri/bundled-node`. The version must satisfy bundled Pi's Node minimum.
- **Bump:** change the version and checksum together in that script, rerun `npm run bundled-node:prepare`, then the third-party notices generator and the Node-using smoke; the release note names the new version.
- **Signing:** `install-prod.sh` signs the nested binary with the app identity, hardened runtime and `src-tauri/entitlements/bundled-node.entitlements.plist` before signing the app. Only `com.apple.security.cs.allow-jit` is granted: without it a hardened Node aborts at start, and with it Node, bundled Pi and its WebAssembly parser run. Library validation stays on, so Node cannot load native add-ons signed by another team; GUI RPC does not use them. Notarization belongs to the release process.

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

## Migration from 0.1.33 and earlier

The `/Library/Pivan` layout does not depend on `/usr/local/share` ownership or permissions.
Both PKGs validate the install root and existing payload destinations **before payload
extraction**, rejecting symlinks, unexpected owners, writable contents and allow
ACLs on ancestors instead of recursively chowning/chmodding existing trees. The
privileged ancestor chain must be root-owned and non-writable by other users.
A rejected destination names its exact path/reason and needs explicit administrator
review; do not change shared Homebrew directories to satisfy this check.

Migration provisions a fresh venv at its final `/Library/Pivan` generation path.
Legacy `/usr/local/share/pivan-harness` and `pivan-prerequisites` contents are never
executed, copied, moved, or deleted by installer hooks, including broken links and
Python-only shims. They remain unreferenced for explicit later administrator
cleanup. No compatibility shim is installed through the unsafe shared ancestor.

Upgrade app, launcher and runtime together with a **new unified installer**.
The support prerequisite PKG repairs only the `/Library/Pivan` runtime: it does not retrofit
older apps or launchers that still select the legacy path. App-only rebuilds do
not deliver this migration. Downgrading to an old PKG restores its old path
contract and can reproduce the original shared-directory failure; it is not a
supported repair. `doctor` reports the installed version/path pairing.

Retrying failed provisioning preserves a previously healthy `/Library/Pivan`
entrypoint and builds a fresh generation; healthy repeats download
nothing. This is not a globally atomic app-plus-Python transaction: a failed PKG
postinstall may already have installed the new app/payload. Retry the compatible
installer after resolving the reported dependency/path failure. Alternate-volume
PKG installs are rejected rather than accidentally provisioning the startup host.

## Support artifacts and troubleshooting

DMG artifacts such as `Pivan_<version>_<arch>.dmg` remain maintainer/support artifacts for inspecting or handing off the app bundle directly. Normal operators should use the unified installer first.

Local beta DMGs (`scripts/package-release-dmg.sh`) and the `Pivan Prerequisites.pkg` diagnostic artifact are maintainer workflows, not the standard install path. Releases publish the unified installer PKG and its `.sha256` checksum file. See the [source map](agent-codebase-guide.md#source-map) for where packaging and payload files live.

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
