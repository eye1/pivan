# RepoHub GUI — Agent Task Workflow

Use this guide after the compact [`repohub-gui-overview.md`](repohub-gui-overview.md) when a task changes RepoHub GUI source, docs, scripts, workflow config, or release artifacts.

## Source worktree flow

E0007 repo changes must use a task-scoped feature branch/worktree and PR. From the harness root:

```bash
export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks
cd "$KM_REPO_TASKS_ROOT"
repos/repohub-gui/scripts/task_worktree.sh --task T123-task-slug
cd repos/_worktrees/repohub-gui/e0007-t123-task-slug
scripts/prepare_worktree.sh
```

`task_worktree.sh` creates or verifies `repos/_worktrees/repohub-gui/<branch>` from `origin/main`, refuses unsafe primary-checkout state, and prints branch/base/worktree facts. Copy those facts into task state before editing.

`prepare_worktree.sh` checks Node/npm and Rust tooling, installs worktree-local npm dependencies when missing/stale, checks smoke helpers, and prints isolated dev-smoke commands. Use `scripts/prepare_worktree.sh --check` for a non-mutating preflight.

Keep the primary checkout at `repos/repohub-gui` on `main`. Commit only reviewed RepoHub GUI deliverables from the task worktree branch.

## Validation source of truth

[`.github/workflows/ci.yaml`](../.github/workflows/ci.yaml) is the required CI source of truth. Check it before claiming guardrails passed.

Current workflow jobs include:

| CI job                    | Commands                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Lint / Format / TS Build  | `npm run version:check`, `npm run format:js`, `npm run lint`, `npm run build`                                        |
| Dead Code Check           | `npx knip --production`                                                                                              |
| Frontend Tests / Coverage | `npx vitest run --coverage --shard=<n>/3 --reporter=blob --coverage.reporter=json-summary`, then coverage merge      |
| Rust Clippy / Build       | `npm run format:rust`, `python3 scripts/check-rust-backend-guardrails.py`, `cargo clippy ...`, `cargo build`         |
| Rust Coverage             | `cargo llvm-cov --manifest-path src-tauri/Cargo.toml --json --summary-only --output-path rust-coverage-summary.json` |
| Rust Dependencies         | `cargo +nightly-2026-06-06 udeps --manifest-path src-tauri/Cargo.toml --all-targets`                                 |

Local helper scripts are convenience tools, not the source of truth:

- `scripts/prepare_worktree.sh` prepares the worktree.
- `./test-all.sh` is useful but may not match GitHub Actions exactly.
- `package.json` scripts define reusable commands; the workflow decides which commands are required for CI.

For docs-only changes, run docs-appropriate checks such as formatting, Markdown link checks, stale-reference greps, and targeted file inspection. Record clearly if full CI-equivalent checks were not run because the change is docs-only.

## Common local commands

```bash
npm run format          # Prettier + rustfmt
npm run format:js       # Prettier check for src/ per package script
npm run lint            # ESLint
npm run build           # TypeScript + Vite build
npm test                # Vitest headless suite
npm run test:coverage   # Frontend coverage
npx knip --production   # Dead code check
python3 scripts/check-rust-backend-guardrails.py
cargo test --manifest-path src-tauri/Cargo.toml
```

Vitest is not Jest. Do not use Jest-only flags such as `--runInBand`, `--watchAll`, `--detectOpenHandles`, `--forceExit`, or `--testPathPattern`.

## Dev launch and bridge smoke

Set `KM_REPO_TASKS_ROOT` to the harness/control workspace. From the RepoHub GUI source/worktree root:

```bash
KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
```

For repeatable task-isolated smoke runs, choose explicit ports:

```bash
REPOHUB_DEV_INSTANCE_ID=t123 REPOHUB_DEV_PORT=15123 REPOHUB_DEV_BRIDGE_PORT=18123 \
  KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
REPOHUB_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh wait-health 60000
```

The dev bridge can open the cockpit, open a Pi session, send local slash commands, inspect DOM/app state, and drive targeted assertions. See [`dev-bridge.md`](dev-bridge.md) for the full command list.

Do not launch `src-tauri/target/debug/repohub-gui` directly for dev smoke; the Vite server will not be running and the webview can be blank.

## Smoke evidence contract

Every E0007 task needs a final smoke phase before close.

### Visual changes

- Launch the app with the current repo-local dev or production flow.
- Exercise the changed behavior end-to-end and adjacent surfaces likely to regress.
- Save a targeted app-window screenshot under `tmp/screenshots/` with the task ID and timestamp in the filename.
- Record the exact screenshot path in task state.

Normal screenshot capture should go through the stable production app's capture endpoint so the production app owns macOS Screen Recording permission:

```bash
SCREENSHOT="tmp/screenshots/T123-scenario-$(date +%Y%m%d-%H%M%S).png"
REPOHUB_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh \
  "$SCREENSHOT" \
  "RepoHub GUI Dev t123"
```

Repeated screenshot failure is not completion evidence. If capture fails, record helper output plus `scripts/prod_app_identity.sh` diagnostics and route the blocker/fallback explicitly.

When automatic visual smoke captured screenshots and a source branch exists, promote screenshots before terminalization:

```bash
scripts/pr_smoke_assets.sh --task T123 --label "Scenario label" --screenshot "$SCREENSHOT"
```

Commit the generated `.github/pr-assets/<task-id>/` files and include the printed durable GitHub file-link Markdown in the PR body or comment.

### Non-visual or docs-only changes

Screenshots can be omitted only when they would not prove the changed behavior better than textual evidence. Record:

- `Screenshot: not applicable — <reason>`; and
- alternate evidence such as link-check output, grep/stale-reference checks, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

## Release-note decision

Before close, read [`release-notes.md`](release-notes.md) and decide whether the task affects operators, users, repo operation, install/build behavior, workflow behavior, public docs, or app-visible diagnostics.

If yes, add a task-prefixed fragment:

```text
release-notes/unreleased/T123-short-slug.md
```

Fragment shape:

```markdown
---
task: T123
pr: pending
category: Changed
release_note_required: true
---

- T123 — Operator-facing summary.
  - Technical: Maintainer detail if useful.
  - Risk/Migration: none.
```

If no release note is required, record the reason in the task checklist or trace, for example:

```text
Release notes: not required — docs-only internal orientation split with no shipped app behavior change.
```

Validate fragments when applicable:

```bash
python3 scripts/collect_release_note_fragments.py --check
```

## PR flow

After committing reviewed source/docs/script deliverables on the feature branch, use the helper from the task worktree:

```bash
scripts/task_pr.sh --title "T123 — Short task title" --body-file /tmp/pr-body.md
```

The helper creates/updates without `gh pr create --json`, then queries metadata with `gh pr view --json`. Use `scripts/task_pr.sh --view-only` to inspect an existing branch PR.

PR body/checklist should include:

- task backlink section (task ID, checklist path, task folder);
- summary of changed files/intent;
- validation commands and outcomes;
- smoke evidence and screenshot/GitHub asset links when applicable;
- release-note decision/fragment;
- explicit unresolved gates, if any.

Do not bypass protected branch rules, failed checks, deployment/release gates, conflict resolution, or ambiguous scope decisions without operator approval.

## Worktree and process cleanup

Before deleting stale worktree directories, clean up stale dev processes first:

```bash
cd repos/repohub-gui
node scripts/dev_process_audit.mjs inventory
node scripts/dev_process_audit.mjs cleanup          # dry-run
node scripts/dev_process_audit.mjs cleanup --execute # explicit TERM of classified stale groups only
```

Then inspect stale no-`.git` direct children from the harness root:

```bash
repos/repohub-gui/scripts/task_worktree.sh --list-leftovers
repos/repohub-gui/scripts/task_worktree.sh --delete-leftovers
```

Cleanup preserves registered git worktrees and any child containing `.git`.

## Close readiness

Before claiming the task is ready to close, task state should include:

- branch, base, worktree path, commit SHA(s), and PR URL/number;
- validation commands and outputs/status;
- smoke evidence or screenshot-not-applicable rationale;
- release-note fragment or not-required rationale;
- CI/check status when available;
- any human gate still required.
