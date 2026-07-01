# RepoHub

**Kanban + Cockpit for Agentic Coding** — a local-first macOS app that turns AI coding work into an observable, governable loop. Create tasks through guided intake, choose autonomy or human-in-the-loop gates, watch execution live in the cockpit, and review code movement before closing the loop. Built with Tauri 2 + React 19 + Rust.

> Not an IDE, not a terminal, not Jira. RepoHub is the **operator layer** for agentic coding — where work is created, governed, parallelized, observed, reviewed, and synced.

## What RepoHub is

RepoHub is the product/operator layer for agentic coding. Agents operate in the code; the operator works above them — creating tasks, setting gates, steering execution, and approving outcomes — in one local-first window instead of stitching together terminals, tickets, diffs, and chat logs.

**The product loop:** Create Task → Set Gates → Agent Session → Cockpit → Review/Done.

- **Kanban board** — cards carry workflow state, run policy, gates, and handoff context; cards decide what runs.
- **Guided task creation** — AI-guided questionnaires extract the right context up front so the resulting card becomes durable execution state.
- **Autonomy & HITL gates** — choose end-to-end autonomy or stop at QA smoke, review, PR approval, or final operator confirmation, per task.
- **Live cockpit** — reasoning, tool calls, edits, checks, and file activity in real time so review and steering start early.
- **Git worktree parallelism** — task-scoped worktrees let one operator run multiple tasks in parallel without branch collisions.
- **Local-first, git-synced** — task state lives in versioned files, **no database, no cloud, no telemetry**; state syncs through git and stays readable in plain files if the app is closed.

For the operator UI flow (select a task on the board and choose autonomy/HITL), see [`docs/product-overview.md`](docs/product-overview.md).

## Topology

RepoHub source lives in this dedicated repo. The harness/control workspace is a separate checkout that owns `epics/`, task state, slash commands, and operational auto-sync.

Typical local layout after choosing a workspace root:

```text
$KM_REPO_TASKS_ROOT/                   # harness/control repo
$KM_REPO_TASKS_ROOT/repos/repohub-gui/ # this source repo clone
```

Choose whatever local path fits your machine and export it before running examples:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
```

The app resolves the harness workspace through `KM_REPO_TASKS_ROOT` first, then source/current-directory ancestry, then a built-in local development fallback. Set `KM_REPO_TASKS_ROOT` explicitly for portable setup.

## New-machine install with km-repo-tasks

See the canonical setup guide in [`SETUP.md`](SETUP.md) for the full normal-operator, contributor, and release-maintainer paths.

Most operators do **not** need this source repo. If you use RepoHub to work on other applications, download the latest `Install.RepoHub_<version>_<arch>.pkg` installer from [GitHub Releases](https://github.com/spletnik/repohub-gui/releases/latest), verify its published `sha256`, then run the one-step `Install RepoHub.pkg` flow. The unified installer installs `RepoHub GUI.app` to `/Applications/RepoHub GUI.app` and installs or launches setup for Git, GitHub CLI, Node/npm, Python 3, and Pi where safe; when Pi is missing after npm is ready, it installs Pi into a RepoHub-owned prefix and writes `/usr/local/bin/pi` so a normal new Terminal can run `pi`. It never writes SSH keys, GitHub credentials, Pi auth files, provider config, or secrets. After it finishes, clone `km-repo-tasks` and run the lightweight harness check:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
git clone git@github.com:spletnik/km-repo-tasks.git "$KM_REPO_TASKS_ROOT"
cd "$KM_REPO_TASKS_ROOT"
scripts/bootstrap-repohub-machine.sh
nohup ~/Applications/RepoHub\ GUI.app/Contents/MacOS/repohub-gui >/tmp/repohub-gui-prod.log 2>&1 &
```

Unified installer assets use the canonical uploaded name `Install.RepoHub_<version>_aarch64.pkg` for current Apple Silicon builds. Verify the downloaded file against the `sha256` value published in the release body before opening it:

```bash
shasum -a 256 ~/Downloads/Install.RepoHub_<version>_aarch64.pkg
```

DMG artifacts remain available for maintainer/support flows that need to inspect or hand off the app bundle directly, but normal operators should run the unified installer first and use startup readiness only to recheck software, auth, model, and workspace configuration. If the release notes say the build is not notarized, macOS may require an explicit operator trust decision on first open. Broad distribution, notarization, tags, and GitHub release publication remain maintainer/operator-gated.

The full operator-facing guide lives in `km-repo-tasks/docs/install-new-machine.md`.

Clone/build this repo only when contributing to RepoHub itself:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
cd "$KM_REPO_TASKS_ROOT"
scripts/bootstrap-repohub-machine.sh --gui-dev --clone-gui --install-gui-deps
cd repos/repohub-gui
```

Manual source-clone equivalent:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
cd "$KM_REPO_TASKS_ROOT"
mkdir -p repos
git clone git@github.com:spletnik/repohub-gui.git repos/repohub-gui
cd repos/repohub-gui
npm ci
```

Do not use a submodule for `repos/repohub-gui`; it is a normal independent nested clone under the harness workspace's ignored `repos/` directory.

## Quick start

```bash
# Dev mode (hot reload). Primary checkout keeps 1420/17654; feature worktrees
# get deterministic per-worktree Vite/bridge ports and a unique dev app id.
# Native Pi/harness git sync is disabled by default in dev builds.
./launch-dev.sh

# Optional explicit isolation when two launches need fixed addresses:
REPOHUB_DEV_INSTANCE_ID=t173 REPOHUB_DEV_PORT=15173 REPOHUB_DEV_BRIDGE_PORT=18173 ./launch-dev.sh

# Opt in only when testing native Pi lifecycle git sync from a dev build:
VITE_REPOHUB_DEV_NATIVE_GIT_SYNC=1 ./launch-dev.sh

# Production rebuild + restart (preferred local prod flow)
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  REPOHUB_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
pkill -f "RepoHub GUI.app/Contents/MacOS/repohub-gui" 2>/dev/null || true
./launch-prod.sh

# Stop one isolated dev instance using the config path printed by launch-dev.sh:
pkill -f "/tmp/repohub-gui-tauri-dev-<instance>.json"

# Audit stale RepoHub smoke/dev process groups before cleanup:
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run kill plan
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM of stale groups only
```

## Local production install and screenshots

For reliable screenshot smoke tests, install production builds to a stable app path and grant macOS Screen Recording to that installed app once. When an agent is asked to “rebuild and restart production,” it should use the Quick start rebuild/restart block above, not `./build-prod.sh` plus `open` against the target bundle. `launch-prod.sh` starts the binary inside the stable `.app` directly so environment and app-owned screenshot capture work in normal task flow. If the app is already allowed and diagnostics still show the same stable path, bundle identifier, and TeamIdentifier, do **not** repeatedly ask the operator to re-add the app unless an actual screenshot attempt fails.

Install/sign manually if needed:

```bash
# Optional but recommended: use a stable local Apple Development codesign identity
security find-identity -v -p codesigning
REPOHUB_CODESIGN_IDENTITY="Apple Development: Your Name (TEAMID)" ./install-prod.sh

# Or install without signing (works, but Screen Recording permission may be less durable)
./install-prod.sh --no-sign

./launch-prod.sh
```

If `security find-identity -v -p codesigning` shows no identities, create one through Xcode → Settings → Accounts → Manage Certificates → `+` → Apple Development, then rerun `./install-prod.sh --sign "<identity name>"`.

Default install path: `~/Applications/RepoHub GUI.app`. Override with `REPOHUB_PROD_APP_PATH` or `--app-path`.

Inspect the TCC-relevant production identity before escalating permission prompts:

```bash
scripts/prod_app_identity.sh
```

Why: RepoHub production owns smoke screenshots through its native bridge command. A stable installed/signed `.app` gives macOS TCC a durable identity for Screen Recording across frequent rebuilds. Dev builds are screenshot targets only; do not grant Screen Recording to each generated dev identity.

For task smoke screenshots, use the single production-app-owned helper. It can target a dev build window or the production window itself, but the stable signed production app owns Screen Recording/capture. Current production builds expose a local capture-only endpoint by default, so normal production can own screenshots without launching a second smoke-bridge instance:

```bash
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "tmp/screenshots/T123-native-window-$(date +%Y%m%d-%H%M%S).png" \
  "RepoHub Dev t123"
```

The full production smoke bridge (`scripts/launch_prod_smoke_bridge.sh`) is still available for UI-driving commands, but screenshots should not depend on starting a second production instance.

## Installer and release packaging

Use [`scripts/package-unified-installer-pkg.sh`](scripts/package-unified-installer-pkg.sh) for the normal one-step macOS installer handoff. The helper builds through the production path, installs/signs the app into a package payload, reuses the audited prerequisite setup helper in the PKG postinstall step, and prints a SHA-256 checksum plus app/installer signature summaries.

```bash
scripts/package-unified-installer-pkg.sh --dry-run --no-sign
scripts/package-unified-installer-pkg.sh --no-sign
```

Use [`package-release-dmg.sh`](package-release-dmg.sh) for local beta and release-candidate DMG support artifacts. The helper builds through the production path, installs/signs the app with [`install-prod.sh`](install-prod.sh), creates the canonical `RepoHub.GUI_<version>_<arch>.dmg` from that installed app, mounts the DMG, verifies the mounted app signature/version, and prints a SHA-256 checksum.

Local beta versions should use prerelease names such as `0.1.5-b01` and must not be published as GitHub releases without explicit operator approval:

```bash
REPOHUB_CODESIGN_IDENTITY="Apple Development: Your Name (TEAMID)" \
  ./package-release-dmg.sh --version 0.1.5-b01
```

For a real release branch, pass the approved release version and `--persist-version` only after the release-cut/version decision is recorded:

```bash
./package-release-dmg.sh --version 0.1.5 --persist-version --sign "Developer ID Application: Example (TEAMID)"
```

Build the lower-level prerequisite setup PKG directly only when you need a maintainer/support artifact for the prerequisite action matrix:

```bash
scripts/package-prerequisite-pkg.sh --dry-run
scripts/package-prerequisite-pkg.sh --no-sign
```

The support DMG helper can still copy that artifact as `RepoHub Prerequisites.pkg` with `./package-release-dmg.sh --include-prerequisite-pkg --no-sign`, but this is no longer the normal operator-facing install path.

Both PKG flows log prerequisite setup to `/var/log/repohub-prerequisites.log`, use an existing Homebrew installation for `gh`, Node/npm, and Python 3 when available, launch Apple Command Line Tools setup for Git/Python fallback, and ensure Pi is usable from a normal new Terminal. When `pi` is missing from the console user's login shell after npm is ready, setup installs Pi with `npm install -g --ignore-scripts --prefix /usr/local/share/repohub-gui-prerequisites/pi-cli @earendil-works/pi-coding-agent` and writes a RepoHub-managed `/usr/local/bin/pi` wrapper. If `/usr/local/bin/pi` is occupied by a non-RepoHub file, setup defers with log guidance to resolve that conflict or run `curl -fsSL https://pi.dev/install.sh | sh` manually from Terminal. `gh auth login` plus Pi `/login` or model setup remain explicit interactive next steps.

The helpers do not notarize, create tags, create GitHub releases, upload assets, or publish installer artifacts. Public no-warning distribution still requires Developer ID Application signing for the app, Developer ID Installer signing for the PKG, and Apple notarization/stapling.

## Release notes

Repo-changing tasks should add one task-prefixed fragment under [`release-notes/unreleased/`](release-notes/unreleased/) before task close when the change affects operators, users, repo operation, install/build behavior, workflow behavior, or public docs. `RELEASE_NOTES.md` remains the published release log assembled during release cuts. For changes that do not need an entry, record the reason in the task checklist or trace. See [`docs/release-notes.md`](docs/release-notes.md) and [`release-notes/README.md`](release-notes/README.md) for the close-time agent checklist, fragment format, and examples.

## Task source worktrees and PRs

RepoHub task work should use the canonical helper from the harness root so relative `git -C` paths cannot create nested worktrees under the source clone:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
cd "$KM_REPO_TASKS_ROOT"
repos/repohub-gui/scripts/task_worktree.sh --task T228-repohub-gui-worktree-pr-helpers
cd repos/_worktrees/repohub-gui/e0007-t228-repohub-gui-worktree-pr-helpers
scripts/prepare_worktree.sh
```

The helper creates or verifies `repos/_worktrees/repohub-gui/<branch>` from `origin/main`, refuses dirty/non-main primary-checkout state, and prints the branch/base/worktree facts to copy into task state.

Before deleting stale worktree directories, clean up stale dev process groups first so running processes do not keep old task worktrees alive:

```bash
cd repos/repohub-gui
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry run; review stale groups and preserved groups
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM for classified stale PIDs only
```

The process helper groups RepoHub npm/Vite/esbuild/Tauri dev processes by process group, preserves production app processes, IDE/Tailwind language servers, the current task, locked tasks, and non-closed task worktrees, and refuses ambiguous dev groups. It never uses broad `pkill -f repohub-gui` patterns.

After process cleanup, list any stale no-`.git` direct-child worktree leftovers before deleting them explicitly:

```bash
repos/repohub-gui/scripts/task_worktree.sh --list-leftovers
repos/repohub-gui/scripts/task_worktree.sh --delete-leftovers
```

Leftover cleanup preserves registered worktrees and any child containing `.git`; deletion is limited to direct children under `repos/_worktrees/repohub-gui/` that are not in `git worktree list`.

After committing reviewed source/docs/script deliverables on the feature branch, open/query PRs with the local `gh`-compatible helper:

```bash
scripts/task_pr.sh --title "T228 — RepoHub worktree and PR helpers" --body-file /tmp/pr-body.md
```

It intentionally creates PRs without `gh pr create --json`, then queries metadata with `gh pr view --json`. Use `scripts/task_pr.sh --view-only` to inspect an existing branch PR.

## Test / guardrails

The single source of truth for required CI guardrails is [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml). Check that workflow before claiming "guardrails passed" or pushing a CI-bound change.

```bash
# First-time task worktree setup/preflight. Installs this worktree's npm deps
# only when node_modules or required local binaries are missing/stale.
scripts/prepare_worktree.sh

# Local convenience script — useful, but not CI-equivalent
./test-all.sh

# Common individual checks:
npm run -s format                     # Prettier + rustfmt, quiet npm wrapper
npm run -s lint                       # ESLint
npm run -s build                      # TypeScript + Vite build
npm test                              # Frontend tests (Vitest headless run)
npm run -s test:coverage              # Frontend tests + coverage
npx knip --production                 # Dead code check
python3 scripts/check-rust-backend-guardrails.py
cargo test --manifest-path src-tauri/Cargo.toml
```

### Vitest command quick reference

RepoHub uses Vitest, not Jest. Do not add Jest-only flags such as `--runInBand`, `--watchAll`, `--detectOpenHandles`, `--forceExit`, or `--testPathPattern` to docs, scripts, or task prompts.

| Use case                                | Command                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| Full frontend suite                     | `npm test`                                                                               |
| Focused test files                      | `npm test -- src/__tests__/file.test.ts src/__tests__/other.test.tsx`                    |
| Direct Vitest focused run               | `npx vitest run src/__tests__/file.test.ts`                                              |
| Coverage                                | `npm run -s test:coverage`                                                               |
| Watch mode while developing             | `npx vitest`                                                                             |
| CI-style sharded coverage               | `npx vitest run --coverage --shard=1/3 --reporter=blob --coverage.reporter=json-summary` |
| Serial-ish debugging without Jest flags | `npx vitest run <files> --no-file-parallelism --maxWorkers=1`                            |

Notes:

- `vitest run` is already headless; the `npm test -- <paths>` form forwards path filters to Vitest.
- `--run` is a Vitest boolean that disables watch mode; prefer the clearer `vitest run` command in docs.
- The Vitest UI package is not installed in this repo; document headless/watch commands unless a task intentionally adds `@vitest/ui`.

CI also runs macOS Rust clippy/build, Rust coverage, and `cargo +nightly udeps`; see the workflow for exact commands and runner requirements.

## Smoke evidence

For GUI smoke tests, save a targeted app-window screenshot under `tmp/screenshots/` with the task ID and timestamp in the filename whenever the changed behavior has a visual surface, then record that exact path in the task checklist or trace. If screenshot capture is not applicable, record why and include alternate evidence such as bridge selector/text assertions, DOM or memory snapshots, command logs, or operator-observed verification. For visual tasks where screenshot capture should work, repeated screenshot failure is not completion evidence: record a valid PNG path or an explicit operator-accepted blocker/fallback with helper and identity diagnostics. See [docs/dev-bridge.md](docs/dev-bridge.md#smoke-evidence-contract) for the detailed contract and examples.

## Coverage reports

GitHub Actions also publishes the frontend and Rust coverage summaries in the job summary.

```bash
# Frontend coverage summary
npm run -s test:coverage

# Rust coverage summary
cargo llvm-cov --manifest-path src-tauri/Cargo.toml --summary-only
```

## Docs

| Doc                                                                    | What                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [SETUP.md](SETUP.md)                                                   | Canonical normal-operator install, GUI contributor setup, and release maintainer setup guide     |
| [docs/product-overview.md](docs/product-overview.md)                   | Product positioning, the five-step product loop, features, data-trust boundary, operator UI flow |
| [docs/repohub-gui-overview.md](docs/repohub-gui-overview.md)           | Compact required agent quickstart and read-on-demand router                                      |
| [docs/agent-codebase-guide.md](docs/agent-codebase-guide.md)           | Codebase map, ownership rules, app surfaces, and runtime model                                   |
| [docs/agent-task-workflow.md](docs/agent-task-workflow.md)             | Worktree, validation, PR, release-note, and smoke evidence workflow                              |
| [docs/state-architecture.md](docs/state-architecture.md)               | Redux slices, A10–A15 rules, selectors, testing, and the dev-only action/state log               |
| [docs/integration-event-sources.md](docs/integration-event-sources.md) | Pi RPC, file-watcher, and native-git event sources                                               |
| [docs/dev-bridge.md](docs/dev-bridge.md)                               | Debug-only HTTP bridge and screenshot smoke-test workflow                                        |
| [docs/checklist-schema.md](docs/checklist-schema.md)                   | Checklist parsing schema; canonical copy will move to the harness repo during cutover            |
| [docs/release-notes.md](docs/release-notes.md)                         | Release-note workflow, close-time checklist, and examples                                        |

## Stack

- **Frontend:** React 19, Redux Toolkit, Monaco Editor, react-markdown, remark-gfm
- **Backend:** Rust (Tauri 2), Pi RPC subprocess integration, filesystem watcher, git operations
- **Agent integration:** `pi --mode rpc` over JSONL stdin/stdout; no embedded terminal GUI/backend
- **Build:** Vite, cargo, tsc
