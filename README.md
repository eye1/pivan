# Pivan

**Kanban + Cockpit for Agentic Coding** — a local-first macOS app that turns AI coding work into an observable, governable loop. Create tasks through guided intake, choose autonomy or human-in-the-loop gates, watch execution live in the cockpit, and review code movement before closing the loop. Built with Tauri 2 + React 19 + Rust.

> Not an IDE, not a terminal, not Jira. Pivan is the **operator layer** for agentic coding — where work is created, governed, parallelized, observed, reviewed, and synced.

## What Pivan is

Pivan is the product/operator layer for agentic coding. Agents operate in the code; the operator works above them — creating tasks, setting gates, steering execution, and approving outcomes — in one local-first window instead of stitching together terminals, tickets, diffs, and chat logs.

**The product loop:** Create Task → Set Gates → Agent Session → Cockpit → Review/Done.

- **Kanban board** — cards carry workflow state, run policy, gates, and handoff context; cards decide what runs.
- **Guided task creation** — AI-guided questionnaires extract the right context up front so the resulting card becomes durable execution state.
- **Autonomy & HITL gates** — choose end-to-end autonomy or stop at QA smoke, review, PR approval, or final operator confirmation, per task.
- **Live cockpit** — reasoning, tool calls, edits, checks, and file activity in real time so review and steering start early.
- **Git worktree parallelism** — task-scoped worktrees let one operator run multiple tasks in parallel without branch collisions.
- **Local-first, git-synced** — task state lives in versioned files, **no database, no cloud, no telemetry**; state syncs through git and stays readable in plain files if the app is closed.

For the operator UI flow (select a task on the board and choose autonomy/HITL), see [`docs/product-overview.md`](docs/product-overview.md).

For the whole-system Mermaid diagram and component responsibilities, see [`docs/components-overview.md`](docs/components-overview.md).

## Topology

Pivan source lives in this dedicated repo. The harness/control workspace is a separate checkout that owns `epics/`, task state, slash commands, and operational auto-sync.

Typical local layout keeps task state and primary source clones in separate roots:

```text
$PIVAN_WORKSPACE_ROOT/                                            # harness/control repo
$HOME/Library/Application Support/com.pivan.app/repositories/   # canonical primary clones
  pivan/                                                   # this source repo clone
$HOME/Library/Application Support/com.pivan.app/worktrees/      # task worktrees
```

Choose whatever harness path fits your machine. Normal production launches remember the workspace selected in startup setup; release builds do not discover a workspace from environment variables, the current directory, executable ancestry, or a default home path. `PIVAN_WORKSPACE_ROOT` remains a contributor/debug fallback for dev and test launches when no valid persisted selection exists. The repositories root is separate and still supports a portable override:

```bash
export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace # dev/test fallback only
export PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"
```

The app resolves primary clones through `PIVAN_REPOSITORIES_ROOT` or the Application Support default and never implicitly scans `$PIVAN_WORKSPACE_ROOT/repos`.

## New-machine install with a Pivan workspace

See the canonical setup guide in [`SETUP.md`](SETUP.md) for the full normal-operator, contributor, and release-maintainer paths.

Most operators do **not** need this source repo. If you use Pivan to work on other applications, download the latest `Install.Pivan_<version>_<arch>.pkg` installer from [GitHub Releases](https://github.com/eye1/pivan/releases/latest), verify its published `sha256`, then run the one-step `Install Pivan.pkg` flow. The unified installer installs `Pivan.app` to `/Applications/Pivan.app`, installs the versioned `pivan-harness` CLI/runtime under `/usr/local`, and installs or launches setup for Git, GitHub CLI, Node/npm, and Python 3 where safe. GUI RPC uses Pivan's bundled pinned Pi by default; system Pi is detected read-only and never installed by the installer. Install Pi manually if you need the terminal command for development or `PIVAN_PI_RPC_SOURCE=system` testing. It never writes SSH keys, GitHub credentials, Pi auth files, provider config, or secrets. After it finishes, launch Pivan and use startup setup to clone any SSH/HTTPS Git repository that contains the canonical Pivan workspace markers, or clone one manually and select it in startup setup. This example uses `pivan-workspace`; it is not a required repository name or host:

```bash
git clone git@github.com:OWNER/pivan-workspace.git /path/to/pivan-workspace
cd /path/to/pivan-workspace
pivan-harness --version
pivan-harness bootstrap
open /Applications/Pivan.app
```

Unified installer assets use the canonical uploaded name `Install.Pivan_<version>_aarch64.pkg` for current Apple Silicon builds. Verify the downloaded file against the `sha256` value published in the release body before opening it:

```bash
shasum -a 256 ~/Downloads/Install.Pivan_<version>_aarch64.pkg
```

DMG artifacts remain available for maintainer/support flows that need to inspect or hand off the app bundle directly, but normal operators should run the unified installer first and use startup readiness only to recheck software, auth, model, and workspace configuration. If the release notes say the build is not notarized, macOS may require an explicit operator trust decision on first open. Broad distribution, notarization, tags, and GitHub release publication remain maintainer/operator-gated.

The full operator-facing guide lives in `pivan-workspace/docs/install-new-machine.md`.

Clone/build this repo only when contributing to Pivan itself:

```bash
export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace
cd "$PIVAN_WORKSPACE_ROOT"
pivan-harness bootstrap --gui-dev --clone-gui --install-gui-deps
cd "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan"
```

Manual source-clone equivalent:

```bash
export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace
export PIVAN_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}"
mkdir -p "$PIVAN_REPOSITORIES_ROOT"
git clone git@github.com:eye1/pivan.git "$PIVAN_REPOSITORIES_ROOT/pivan"
cd "$PIVAN_REPOSITORIES_ROOT/pivan"
npm ci
```

Do not use a submodule for the primary source clone. Keep it as an independent checkout under the repositories root.

### Transitioning an existing nested clone

Pivan does not move existing clones. Before relocating or recloning one manually, stop processes using it and verify `git status --short`, untracked files, local commits not on the remote, and every linked worktree reported by `git worktree list --porcelain`. Do not move a primary clone while linked worktrees are registered: finish/push or remove those worktrees through Git first. Prefer a fresh clone in the repositories root, compare remotes/branches, and keep the old ignored clone untouched until the new checkout and worktrees are verified. `PIVAN_GUI_PATH=/old/explicit/path` is available as a bounded transition override; there is no automatic nested-workspace fallback.

## Quick start

```bash
# Dev mode (hot reload). Primary checkout keeps 1420/17654; feature worktrees
# get deterministic per-worktree Vite/bridge ports and a unique dev app id.
# Native Pi/harness git sync is disabled by default in dev builds.
./launch-dev.sh

# Optional explicit isolation when two launches need fixed addresses:
PIVAN_DEV_INSTANCE_ID=t173 PIVAN_DEV_PORT=15173 PIVAN_DEV_BRIDGE_PORT=18173 ./launch-dev.sh

# Opt in only when testing native Pi lifecycle git sync from a dev build:
VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1 ./launch-dev.sh

# Production rebuild + restart (preferred local prod flow)
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
pkill -f "Pivan.app/Contents/MacOS/Pivan" 2>/dev/null || true
./launch-prod.sh

# Stop one isolated dev instance using the config path printed by launch-dev.sh:
pkill -f "/tmp/pivan-tauri-dev-<instance>.json"

# Audit stale Pivan smoke/dev process groups before cleanup:
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run kill plan
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM of stale groups only
```

## Local production install and screenshots

For reliable screenshot smoke tests, install production builds to a stable app path and launch them with the repo helper. When an agent is asked to “rebuild and restart production,” it should use the Quick start rebuild/restart block above, not `./build-prod.sh` plus `open` against the target bundle. `launch-prod.sh` starts the binary inside the stable `.app` directly so bridge environment is inherited in normal task flow.

Install/sign manually if needed:

```bash
# Optional but recommended: use a stable local Apple Development codesign identity
security find-identity -v -p codesigning
PIVAN_CODESIGN_IDENTITY="Apple Development: Your Name (TEAMID)" ./install-prod.sh

# Or install without signing for local-only smoke
./install-prod.sh --no-sign

./launch-prod.sh
```

If `security find-identity -v -p codesigning` shows no identities, create one through Xcode → Settings → Accounts → Manage Certificates → `+` → Apple Development, then rerun `./install-prod.sh --sign "<identity name>"`.

Default install path: `~/Applications/Pivan.app`. Override with `PIVAN_PROD_APP_PATH` or `--app-path`.

For task smoke screenshots, use the self-snapshot helper. It renders Pivan's own DOM to PNG through the bridge and does not use macOS `screencapture`, Screen Recording permission, window IDs, or desktop visibility:

```bash
PIVAN_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "tmp/screenshots/T123-app-self-$(date +%Y%m%d-%H%M%S).png"
```

The full production smoke bridge (`scripts/launch_prod_smoke_bridge.sh`) is still available for UI-driving commands. It seeds an isolated persisted workspace selection for the smoke app instead of relying on `PIVAN_WORKSPACE_ROOT`, but screenshots do not require a second production instance.

## Installer and release packaging

Use the [four-step release runbook](docs/release-notes.md#releaseversion-cut-runbook): **exact-source/signing readiness → version/notes checked PR → build/sign/package → verify/publish and authorized task close**. Hosted CI is task-linked asynchronous hygiene, not a green prerequisite; pending/unavailable observations alone do not require a Pi wait or operator resume. Known failures, actual protection/review/conflict refusals and explicit human gates remain; pending-required-check refusals use runner-owned merge pending, not a bypass or release-completion claim. Use evidence-backed lifecycle finalization when the active run authorizes it, without an extra release-only close question.

The standard artifact is `Install.Pivan_<version>_<arch>.pkg`: **Pivan.app must be self-signed with Codexa Pivan; the PKG is unsigned and not notarized**. No unsigned/ad-hoc app fallback is allowed. Routine release cuts skip local CI suites but retain the production build and artifact verification. **Never quit/restart/install the local app or open the installer as part of release.**

The runbook uses [`scripts/package-unified-installer-pkg.sh`](scripts/package-unified-installer-pkg.sh) for canonical payload staging, then signs the app and repacks the same payload/scripts unsigned. The helper's automatic app-to-installer identity fallback is not compatible with this local certificate; plain `--no-sign` output is staging-only, not a releasable artifact. Follow the pinned identity, exact-source provenance, asynchronous CI handling, checksum and publication safety requirements in the runbook.

Use [`package-release-dmg.sh`](package-release-dmg.sh) for local beta and release-candidate DMG support artifacts. The helper builds through the production path, installs/signs the app with [`install-prod.sh`](install-prod.sh), creates the canonical `Pivan_<version>_<arch>.dmg` from that installed app, mounts the DMG, verifies the mounted app signature/version, and prints a SHA-256 checksum.

Local beta versions should use prerelease names such as `0.1.5-b01` and must not be published as GitHub releases without explicit operator approval:

```bash
PIVAN_CODESIGN_IDENTITY="Apple Development: Your Name (TEAMID)" \
  ./package-release-dmg.sh --version 0.1.5-b01
```

These local beta/DMG commands are **not** part of the standard release process and may touch installed app paths. Use them only for a separate explicit local-beta/install request; normal releases follow the PKG runbook above.

Build the lower-level prerequisite setup PKG directly only when you need a maintainer/support artifact for the prerequisite action matrix:

```bash
scripts/package-prerequisite-pkg.sh --dry-run
scripts/package-prerequisite-pkg.sh --no-sign
```

The support DMG helper can still copy that artifact as `Pivan Prerequisites.pkg` with `./package-release-dmg.sh --include-prerequisite-pkg --no-sign`, but this is no longer the normal operator-facing install path.

Both PKG flows log prerequisite setup to `/var/log/pivan-prerequisites.log`, use an existing Homebrew installation for `gh`, Node/npm, and Python 3 when available, launch Apple Command Line Tools setup for Git/Python fallback, and detect optional system Pi read-only. GUI RPC uses Pivan's bundled pinned Pi by default and does not require a system Pi install. Install Pi manually with `curl -fsSL https://pi.dev/install.sh | sh` if you need the terminal command for development or `PIVAN_PI_RPC_SOURCE=system` testing. `gh auth login` plus Pi `/login` or model setup remain explicit interactive next steps.

The helpers do not notarize, create tags, create GitHub releases, upload assets, or publish installer artifacts. Public no-warning distribution still requires Developer ID Application signing for the app, Developer ID Installer signing for the PKG, and Apple notarization/stapling.

## Release notes

Repo-changing tasks should add one task-prefixed fragment under [`release-notes/unreleased/`](release-notes/unreleased/) before task close when the change affects operators, users, repo operation, install/build behavior, workflow behavior, or public docs. `RELEASE_NOTES.md` remains the published release log assembled during release cuts. For changes that do not need an entry, record the reason in the task checklist or trace. See [`docs/release-notes.md`](docs/release-notes.md) and [`release-notes/README.md`](release-notes/README.md) for the close-time agent checklist, fragment format, and examples.

## Task source worktrees and PRs

Pivan task work should use the installed all-repository helper so relative `git -C` paths cannot create nested worktrees under a source clone:

```bash
export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace
cd "$PIVAN_WORKSPACE_ROOT"
pivan-harness task-worktree --repo pivan \
  --branch e0007-t123-pivan-worktree-pr-helpers --base origin/main
cd "$HOME/Library/Application Support/com.pivan.app/worktrees/pivan/e0007-t123-pivan-worktree-pr-helpers"
scripts/prepare_dev_checkout.sh
```

The generic helper supports any workspace repository, resolves `<root>/<normalized-repo>/<normalized-task-or-branch>`, refuses unsafe primary state, creates `.metadata_never_index` markers at the canonical root and repository parent before worktree content, and prints branch/base/worktree facts for task state. `PIVAN_WORKTREE_ROOT` or `--root` overrides the global root. `scripts/task_worktree.sh` remains a repo-local Pivan wrapper; `--worktree-root` is retained only for bounded legacy direct-parent migration/cleanup. Pivan's generic helper owns Git worktree lifecycle; `scripts/prepare_dev_checkout.sh` is a separate, repository-specific dependency and dev-preflight step.

Before deleting stale worktree directories, clean up stale dev process groups first so running processes do not keep old task worktrees alive:

```bash
cd "${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan"
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry run; review stale groups and preserved groups
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM for classified stale PIDs only
```

The process helper groups Pivan npm/Vite/esbuild/Tauri dev processes by process group, preserves production app processes, IDE/Tailwind language servers, the current task, locked tasks, and non-closed task worktrees, and refuses ambiguous dev groups. It never uses broad repository-name `pkill` patterns.

After process cleanup, audit canonical worktrees and any migration-only legacy residue before explicit cleanup:

```bash
pivan-harness worktree-audit
pivan-harness worktree-audit --migration-plan
pivan-harness worktree-audit --commands
```

The audit preserves registered active/dirty worktrees, reports ignored/upstream/registration evidence, and blocks unregistered directories instead of inheriting parent Git state. Repo-local leftover cleanup remains available for verified no-`.git` direct children.

After committing reviewed source/docs/script deliverables on the feature branch, open/query PRs from the harness checkout with the shared helper and explicit source worktree:

```bash
pivan-harness task-pr --repo "$HOME/Library/Application Support/com.pivan.app/worktrees/pivan/e0007-t228-pivan-worktree-pr-helpers" --title "T228 — Pivan worktree and PR helpers" --body-file /tmp/pr-body.md
```

It intentionally creates PRs without `gh pr create --json`, then queries metadata with `gh pr view --json`. Add `--view-only` to inspect an existing branch PR.

## Test / guardrails

The single source of truth for required CI guardrails is [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml). Check that workflow before claiming "guardrails passed" or pushing a CI-bound change.

```bash
# First-time task worktree setup/preflight. Installs this worktree's npm deps
# only when node_modules or required local binaries are missing/stale.
scripts/prepare_dev_checkout.sh

# Local convenience script — useful, but not CI-equivalent
./test-all.sh

# Common individual checks:
npm run -s format                     # Prettier + rustfmt, quiet npm wrapper
npm run -s lint                       # ESLint
npm run -s build                      # TypeScript + Vite build
npm test                              # Frontend tests (Vitest headless run; CI shards this suite 1/2 + 2/2)
npx knip --production                 # Dead code check
python3 scripts/check-rust-backend-guardrails.py
cargo test --manifest-path src-tauri/Cargo.toml -- workspace_tests

# Fast, change-aware iteration feedback. The agent still chooses focused tests
# for the edited behavior; this command is not final pre-PR evidence.
npm run ci:local-fast

# Final change-aware pre-PR profile. Fetch and merge current origin/main first,
# then run this once on the synchronized branch unless branch content changes.
# Narrow frontend/Rust/harness changes run only the complete affected-domain
# suite; mixed/ambiguous script/config/build-impacting changes fail closed to
# the complete non-coverage profile plus app-only Tauri build.
npm run ci:local-full
```

### Vitest command quick reference

Pivan uses Vitest, not Jest. Do not add Jest-only flags such as `--runInBand`, `--watchAll`, `--detectOpenHandles`, `--forceExit`, or `--testPathPattern` to docs, scripts, or task prompts.

| Use case                                | Command                                                               |
| --------------------------------------- | --------------------------------------------------------------------- |
| Full frontend suite                     | `npm test`                                                            |
| CI-style uninstrumented shards          | `npm test -- --shard=1/2` and `npm test -- --shard=2/2`               |
| Focused test files                      | `npm test -- src/__tests__/file.test.ts src/__tests__/other.test.tsx` |
| Direct Vitest focused run               | `npx vitest run src/__tests__/file.test.ts`                           |
| Watch mode while developing             | `npx vitest`                                                          |
| Serial-ish debugging without Jest flags | `npx vitest run <files> --no-file-parallelism --maxWorkers=1`         |

Notes:

- `vitest run` is already headless; the `npm test -- <paths>` form forwards path filters to Vitest.
- `--run` is a Vitest boolean that disables watch mode; prefer the clearer `vitest run` command in docs.
- The Vitest UI package is not installed in this repo; document headless/watch commands unless a task intentionally adds `@vitest/ui`.

### Cargo focused command quick reference

Use Cargo's built-in package/module/test-name filters for iteration, then hand off with the complete affected-domain final profile:

```bash
cargo test --manifest-path src-tauri/Cargo.toml -- workspace_tests
cargo test --manifest-path src-tauri/Cargo.toml task_metadata::tests:: -- --test-threads=1
npm run ci:local-full   # after fetching/merging origin/main; complete affected-domain final suite
```

The agent chooses focused Vitest/Cargo tests based on changed behavior and files. Focused commands and `npm run ci:local-fast` are iteration evidence only; they do not replace the complete affected-domain final suite.

Routine push CI is Linux-only and intentionally omits macOS coverage/bundling. Normal local task profiles also omit frontend and Rust coverage: `npm run ci:local-fast` is cheap iteration feedback, while `npm run ci:local-full` is the final change-aware pre-PR gate for the affected domain after synchronizing with current `origin/main`. Mixed, script, workflow, dependency, config, build, or unknown changes fail closed to the complete non-coverage profile, including `cargo +nightly udeps` and the no-DMG Tauri app-bundle validation. Nightly macOS validation remains the coverage owner; see the workflows for exact commands and runner requirements.

## Smoke evidence

For GUI smoke tests, save a targeted app-window screenshot under `tmp/screenshots/` with the task ID and timestamp in the filename whenever the changed behavior has a visual surface, then record that exact path in the task checklist or trace. If screenshot capture is not applicable, record why and include alternate evidence such as bridge selector/text assertions, DOM or memory snapshots, command logs, or operator-observed verification. For visual tasks where screenshot capture should work, repeated screenshot failure is not completion evidence: record a valid PNG path or an explicit operator-accepted blocker/fallback with helper and identity diagnostics. See [docs/dev-bridge.md](docs/dev-bridge.md#smoke-evidence-contract) for the detailed contract and examples.

## Coverage reports

GitHub Actions also publishes the frontend and Rust coverage summaries in the job summary.

```bash
# Frontend coverage summary (nightly/local coverage investigation only)
npm run -s test:coverage

# Rust coverage summary (nightly/local coverage investigation only)
cargo llvm-cov --manifest-path src-tauri/Cargo.toml --summary-only
```

## Docs

| Doc                                                                    | What                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [SETUP.md](SETUP.md)                                                   | Canonical normal-operator install, GUI contributor setup, and release maintainer setup guide     |
| [docs/product-overview.md](docs/product-overview.md)                   | Product positioning, the five-step product loop, features, data-trust boundary, operator UI flow |
| [docs/components-overview.md](docs/components-overview.md) | Whole-system component diagram, responsibilities, and local/external boundaries |
| [docs/pivan-overview.md](docs/pivan-overview.md)                       | Compact required agent quickstart and read-on-demand router                                      |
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
