# Pivan installer reference

← [SETUP](../SETUP.md) · [README](../README.md)

[SETUP](../SETUP.md) has the install commands. This page owns the detail behind them: what the installer provisions, the managed Git/gh policy, the signing caveat, readiness checks and support artifacts.

## What the installer does

**Homebrew is required.** The installer never installs Homebrew itself. Without it, the managed Python step fails and the installer reports an error; Git and gh provisioning is deferred. Only an Apple Silicon (`aarch64`) installer is published.

The unified installer:

- installs `Pivan.app` to `/Applications/Pivan.app`;
- installs the versioned Pivan-owned runtime at `/Library/Pivan/harness` and collision-checked launcher at `/usr/local/bin/pivan-harness`;
- provisions Homebrew-backed Git/gh entrypoints under `/Library/Pivan/git-tools/bin`, enforcing Git 2.55.0 and gh 2.98.0 minimums; Node/npm and managed Python setup retain their existing policies;
- detects optional system Pi read-only; GUI RPC uses Pivan's bundled Pi by default and system Pi is never installed by the installer;
- runs prerequisite setup in the same installer session;
- logs prerequisite setup to `/var/log/pivan-prerequisites.log`;
- never writes SSH keys, GitHub credentials, Pi auth files, provider config, API keys, or other secrets.

## Managed Git and gh

Pivan native operations, packaged helper children and Pi Bash commands use the same Git/gh minimum policy. Managed tools win over old ambient Apple Git. If a managed source is missing, broken or outdated, only an installed compatible fallback may run. Readiness and `pivan-harness doctor --json` identify the minimum, selected source path/version, managed/fallback origin and repair guidance. No compatible candidate produces an actionable failure rather than running an old tool.

Provisioning runs only during installer setup or explicit prerequisite repair. It may install/upgrade the shared Homebrew Git/gh formulas; startup, `--verify` and `--dry-run` never update them. Keep those shared sources installed. Missing Homebrew or a stale catalog produces deferred/failed repair guidance, not a success claim. Global shell profiles, Git configuration, credentials, SSH and gh auth are unchanged. Source contributors and Linux validation also need compatible Git/gh for affected operations; no minimum is relaxed for fixtures. Hosted Git-dependent test jobs use `scripts/prepare-ci-git.sh` to reuse compatible Git or build checksum-verified local-test tooling in runner scratch (without HTTP transport). This helper is never called by the app or production installers. Debug app smoke may set `PIVAN_MANAGED_GIT_TOOLS_ROOT` to an isolated managed-layout fixture; release builds ignore that override.

## Signing and Gatekeeper

Current releases ship a self-signed app (identity **Codexa Pivan**) inside an unsigned installer PKG, and are not notarized. The [signing contract](release-notes.md#signing-contract) owns the details.

macOS Gatekeeper checks files that carry the `com.apple.quarantine` attribute, which browsers add to downloads. A PKG downloaded from Terminal with `gh release download` or `curl` does not carry it, which is why [SETUP](../SETUP.md#install) installs from Terminal. If you already downloaded the PKG with a browser, remove the attribute before installing:

```bash
xattr -d com.apple.quarantine ~/Downloads/Install.Pivan_<version>_aarch64.pkg
```

Always compare the SHA-256 with the release page first: with an unsigned installer it is the only integrity check.

If the release notes say the build is not notarized, macOS may require an explicit trust decision before first launch. Broad no-warning distribution requires Developer ID Application signing, Developer ID Installer signing, and Apple notarization/stapling.

## Readiness checks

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

Local beta DMGs and prerequisite support PKGs are separate maintainer workflows, not the standard release path. Only the unified installer PKG is published with a release.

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
