# Install Pivan

← [README](README.md)

Pivan is a macOS desktop app. You install it from Terminal with four commands; the installer sets up everything else it needs.

## Before you start

- An Apple Silicon Mac with [Homebrew](https://brew.sh) installed. The installer uses Homebrew to provision Git, GitHub CLI, Python and Node.
- An account with a model provider. You sign in inside the app after installing.
- Access to your Git host (an SSH key or `gh auth login`), so Pivan can clone your workspace and repositories.

## Install

The repository is private for now, so the download uses GitHub CLI with an account that can read `codexa-bh/pivan`. If you do not have it yet: `brew install gh && gh auth login`.

```bash
cd "$(mktemp -d)"
gh release download --repo codexa-bh/pivan --pattern 'Install.Pivan_*_aarch64.pkg'
shasum -a 256 Install.Pivan_*_aarch64.pkg
sudo installer -pkg Install.Pivan_*_aarch64.pkg -target /
```

Before you run the last command, check that the `shasum` output matches the `sha256` value on the [latest release page](https://github.com/codexa-bh/pivan/releases/latest). The installer asks for your password because it writes to `/Applications`, `/Library/Pivan` and `/usr/local/bin`.

Installing from Terminal matters: the installer is not signed or notarized by Apple, and a copy downloaded with a browser is blocked by macOS. See [signing and Gatekeeper](docs/installer.md#signing-and-gatekeeper) if you already downloaded it that way.

## First launch

```bash
open /Applications/Pivan.app
```

Startup setup then walks you through three things:

1. **Choose a workspace.** Select an existing one, clone one from a Git remote, or create a new one. A workspace is a Git repository that holds your epics and tasks as Markdown files.
2. **Check readiness.** Pivan lists anything still missing, such as Git host access, and how to fix it.
3. **Sign in to a model provider.** Credentials stay with you: Pivan does not create or store SSH keys, tokens or API keys.

Next: the [user guide](docs/user-guide.md) takes you from here to your first finished task.

## Optional: Claude Code subscription

To run sessions on a Claude subscription, install the Claude Code CLI yourself, sign in with `claude auth login`, then turn the integration on in **App Settings → Claude Code**. It is off by default. See [Claude Code subscription](docs/claude-code-subscription.md) for what it sends and how quota applies.

## Update

Quit Pivan, then run the [Install](#install) commands again. They download and install the latest release over the existing one; your workspace and settings are kept.

## If something goes wrong

```bash
pivan-harness doctor                              # readiness of the selected workspace
sudo tail -n 200 /var/log/pivan-prerequisites.log  # what the installer set up
```

The [installer reference](docs/installer.md) covers what the installer provisions, the Git/gh version policy, readiness checks and support artifacts.

<a id="gui-contributor-setup"></a>
<a id="normal-operator-setup"></a>

## Building or releasing Pivan

You do not need any of this to use Pivan.

- **Contributors:** [GUI contributor setup](docs/development-testing.md#gui-contributor-setup) covers the clone, build tools and development app.
- **Release maintainers:** follow the [release runbook](docs/release-notes.md#releaseversion-cut-runbook).
