# Pivan

![Coding agents are creative. Engineering is disciplined. Pivan is where they meet.](docs/images/pitch-cover.webp)

Pivan is a local Mac workbench for building with coding agents. Open the board to see what is moving, what passed and what needs you. It is built for people who want to direct several tasks without keeping each one in their head.

![AI Sessions beside the Intake, Implementation and Validation columns, showing five running and idle sessions across four projects](docs/images/board-sessions.webp)

## Install

On an Apple Silicon Mac with [Homebrew](https://brew.sh), run in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/eye1/pivan/main/install.sh | bash
```

The installer downloads the latest release, verifies the checksum and asks for your Mac password. To update, quit Pivan and run the same command; your workspace and settings stay. See [setup and first launch](SETUP.md) or [manual installation](docs/installer.md#manual-install).

## Is Pivan for you?

Start with the [product overview](docs/product-overview.md): it shows the task flow, what you see during a run, and [where Pivan is not a fit](docs/product-overview.md#what-pivan-is-not). The [user guide](docs/user-guide.md) walks through a first task, and the [system map](docs/components-overview.md) shows what runs locally and what leaves your Mac.

## Built with itself

Pivan is built with Pivan, by its first user. As of 14 December 2026 that workspace had completed 3,077 tasks across 11 projects, 2,155 on Pivan itself, on a Pivan repository of more than 2,800 commits. In the 30 days through 14 December it completed 644 tasks with a median of 36 minutes from creation to close, including pauses and waits for review. This is one person's usage, not a benchmark.

![Kanban analytics: completed tasks per day stacked by project, with a seven-day rolling median execution time](docs/images/kanban-analytics.webp)

_The app shows 645 completions for that period under its own completion-date rules, with a 29-minute median from Start to completion rather than from creation to close._

## Licence

Pivan is source-available under the [Functional Source License 1.1, Apache 2.0 Future License](LICENSE) (`FSL-1.1-ALv2`), a [Fair Source](https://fair.io/) licence. You can read, fork, modify and self-host under its terms. Competing commercial use, as defined in the licence, is not permitted. Each version becomes available under Apache 2.0 two years after release. The same licence terms cover earlier versions published in this repository.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a PR. For your own fork, start with [GUI contributor setup](docs/contributor-setup.md#gui-contributor-setup), the [source guide](docs/pivan-overview.md) and [validation](docs/development-testing.md#validation). You can contribute without installing Pivan or using a Pivan workspace.

## Releases

[Published notes](RELEASE_NOTES.md) describe shipped changes. Maintainers follow the [release runbook](docs/release-notes.md#releaseversion-cut-runbook).
