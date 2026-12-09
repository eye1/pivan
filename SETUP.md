# Install Pivan

← [README](README.md)

Pivan is a macOS desktop app for Apple Silicon Macs. Install it from Terminal with one command.

## Before you start

- Install [Homebrew](https://brew.sh). The installer uses it to provision Git, GitHub CLI, Python and Node.
- For first launch, have a model-provider account and access to your Git host (for example, an SSH key or `gh auth login` for GitHub). You do not need a GitHub login to install Pivan.

## Install

Run this in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/eye1/pivan/main/install.sh | bash
```

The command checks the download against the published SHA-256 checksum before asking for your Mac password. See the [manual install](docs/installer.md#manual-install) or [signing and Gatekeeper](docs/installer.md#signing-and-gatekeeper) if you prefer to download and verify the PKG yourself.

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

Quit Pivan, then run the [Install](#install) command again. It installs the latest release over the existing one and keeps your workspace and settings.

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
