# CLI — Installation and runtime

← [Command index](../pivan-harness-cli.md)

Resolve workspace and Python, check compatibility, and find runtime command paths.

## Installed-helper compatibility

Operational helper updates follow the [runtime delivery boundary](../components-overview.md#runtime-dependencies-and-delivery).
Older installed participants keep their own behavior and may refuse newer options;
report those limitations, without a manual workaround. Command-specific
compatibility rules in the command guides supplement that boundary.

## Installed command

This section owns launcher/workspace/help behavior. Individual interfaces are
[validation](task.md#workspace-validation-command), [creation readiness](task.md#creation-readiness-and-scoped-diagnostics)
and [checklist editing](task.md#checklist-command); select the command you change rather
than reading every interface. The [command index](../pivan-harness-cli.md) routes other contracts.

`pivan-harness` is the stable command surface. Each session works in exactly one workspace: the Pivan session's `PIVAN_WORKSPACE_ROOT` (always set for Pi processes and Bash calls), otherwise the workspace selected in the app (`workspaceRoot` in the app's `workspace.json`). The current directory is never searched, and a configured but invalid source is refused rather than skipped. Without a workspace, commands that need one fail with `no Pivan workspace: run from a Pivan session (PIVAN_WORKSPACE_ROOT) or select a workspace in the Pivan app`. `bootstrap`, `task-ci-wait`, `task-create-session`, `task-create-name` and every `<command> --help`/`-h` run without a workspace (bootstrap then checks its current directory for first-time setup). An undocumented `--workspace <path>` override exists for tests, scripts and nested helper calls.

The launcher uses only Pivan's package-owned Python 3.12 at `/Library/Pivan/python/bin/python3` (never Homebrew, `PATH` or system Python) and fails with reinstall/repair guidance if it is missing or not 3.12. `pivan-harness --version` and `doctor` report the product version, runtime source, selected workspace and Python/runtime paths. `doctor` prints one line per area (version/source, package, Python, workspace, git/gh, git operation records and, for a valid workspace, layout) and a `Problems:` list with fixes, or `No problems found.`; it exits 1 when any problem is listed. The layout line and JSON `workspaceLayout` report `toolsRoot` (`present`, `missing`, `unsafe` for a symlink or file, `unknown`), `toolsIgnored` (`true`, `false`, or `null` when Git cannot tell) and the names of leftover `artifacts/tools/` entries (`legacyTools`, at most 20, plus `legacyToolsCount`); see [shared local resources](../workspace-artifacts.md#shared-local-resources). Doctor is read-only and creates nothing; `bootstrap` creates a missing `.tools/` and warns when it is not ignored, without editing `.gitignore`. `doctor --json` prints the full report with the same exit status; other options are refused.

**Help.** No arguments, `-h`, `--help` and `help` show the same grouped catalog without workspace discovery or dispatch. `pivan-harness <command> --help` (or `help <command>`) shows one command and always names it `pivan-harness <command>`, never a script path (tested for the whole catalog). `help` for `help`, `version`, `doctor` and `app` (and the retired `docs`/`run`) needs no workspace; for other commands it equals `<command> --help`. An unknown command exits 1 with up to three close-match suggestions. Retired commands (`docs`, `run`, `reserve-task-id`, `task-ready`, `task-successor`, `index-audit`, `validate-harness-core`, `task-worktree`, `task-merge`, `kanban-remote-ci`, `kanban-terminal-state`, `terminal-evidence`, `scan-open-kanban`, `task-content`, `script-tests`, `calc-proposal-cost`) are not listed; `reserve-task-id` refuses and points to `create-task-stub`. `app` is the [machine-facing JSON interface](../app-operations.md). Help is presentation only: it changes no dispatch, arguments, admission or authority. Script mappings live in the source `cli.py` dispatch map and the [operational file manifest](#operational-file-manifest). See [automatic orientation in new Pivan conversations](../session-launch-workflows.md#initial-cli-orientation).

GUI-launched Pi and its Bash calls also receive [`PIVAN_SOURCE_AVAILABLE`](../session-launch-workflows.md#public-contracts-and-single-owners) for improvement routing. It is not a CLI workspace selector or a permission grant.

Named commands are the only dispatch route (the former `run <path>` entry refuses). Child exit codes and output pass through unchanged. The CLI exports `PIVAN_WORKSPACE_ROOT`, `PIVAN_HARNESS_RUNTIME_ROOT`, `PIVAN_HARNESS_PACKAGE_ROOT`, `PIVAN_HARNESS_VERSION` and `PIVAN_HARNESS_PYTHON` so nested helpers reuse the selected interpreter.

## Relative path arguments

When a command accepts a relative path, it looks in the directory you ran it
from first, then in the selected workspace. If neither path exists, errors name
the caller-relative path. For a new file, such as an epic's first `trace.md`, an
existing parent directory determines the location when neither file exists.
For example, from a task folder run `pivan-harness checklist verify checklist.md`.

Absolute paths and command-specific target checks still apply. `task-pr` keeps
its existing caller-relative rules. Workspace selectors (such as `--scope`)
and `workspace-publish --path` keep their workspace-based meanings. Exact-target
options that require absolute paths, including `storage-remove` targets and
`git-index-lock --checkout`, still require them.

## Managed Python readiness and recovery

The required **Pivan-managed Python** readiness card probes that same package-owned executable,
not ambient `python3`, and requires Python 3.12.x. Missing, non-executable, broken, unsupported,
malformed, failing, or timed-out runtimes fail the check even when system Python works. Open the
card's raw command details for the exact path and diagnostic.

Repair or reinstall through **Install Pivan.pkg**, then choose **Retry checks**. Readiness never
installs or repairs software. An app-only `install-prod.sh` rebuild/relaunch does not provision
installer-owned Python. Continue-anyway remains a launch-only override; it does not mark the
runtime healthy. After runtime recovery, subsequent task-associated Bash calls load current source
metadata/aliases without a Pi restart solely for source setup. Missing task metadata or aliases
still omit source facts; multiple repositories still omit ambiguous defaults.

## Session Python defaults and project overrides

New Pi sessions launched by the updated app put a session-owned, `python3`-only
adapter ahead of ambient system/CLT Python. It forwards to the stable managed
3.12.x entrypoint, validates it on every invocation, and is removed with the
session context. No `python` or `pip` alias, global PATH/profile edit, package
installation, or managed-bin-directory exposure is performed.

Explicit project activation retains normal PATH precedence, including nested
Bash calls and deactivation; an absolute project interpreter or command-specific
PATH override remains available. Pivan-owned helpers instead select managed
Python explicitly, so activating a project does not redirect harness, native
Git/gh policy, launcher, bridge, or capture Python execution.

Missing, non-executable, broken or unsupported managed Python fails with repair
instructions rather than falling through to ambient Python, including runtime
loss after startup. **Continue anyway** still allows non-Python work and explicit
project Python; it does not make Python-dependent owned operations healthy.
Repair/reinstall **Install Pivan.pkg**, then retry readiness. Existing running
sessions are not retrofitted; packaged changes reach operators through a later
authorized installer upgrade and newly launched sessions.

CLI dispatch and native local **Check** also prepend an invocation-owned,
`python3`-only adapter to their shared execution environment. Nested owned shell
helpers use the exact harness parent interpreter, not ambient system/CLT or
project Python, and retain arguments and exit status. The temporary adapter is
removed on success or failure; caller PATH and explicit project interpreters
outside the owned operation remain unchanged. A lost/broken selected executable
fails without falling through to ambient Python. Source contributors retain the
supported parent interpreter without a hard-coded managed-runtime dependency.
Packaged local Check recovery requires a separately authorized installer upgrade
and fresh installed verification; source tests alone do not prove adoption.

Source dev/smoke helpers share preparation's interpreter contract:
`PIVAN_HARNESS_PYTHON`, when supplied, must be an absolute executable Python
3.12.x path (spaces supported). Without it, standalone contributors/CI use
supported PATH Python >=3.9, without requiring the macOS installation. Bridge
JSON failures propagate nonzero rather than reporting a successful empty request.

## Installer-managed pytest

The unified installer and support prerequisite PKG share the same helper and
`installer/pivan-python-requirements.txt`. Fresh installation and repair provision
Python 3.12 with pytest 9.0.2 and its complete pinned dependency closure in a
Pivan-owned venv. Updating these pins requires reviewing/testing the whole closure;
provisioning uses binary wheels only, `--no-deps`, isolated pip configuration and
no pip cache. Network access to PyPI is required only when repair is needed.
No packages are installed into system Python, Homebrew's base or the user site.

The stable Python wrapper selects a unique generation under
`/Library/Pivan/python/environments/`. Repair verifies Python,
venv isolation, pinned distributions and actual `-m pytest --version` before an
atomic wrapper replacement. Generations are never relocated. Failed staging
preserves the previous entrypoint; interrupted orphan generations are never
selected. Old generations remain for in-flight callers (no automatic pruning).
Unsafe directory ownership or group/world-writable runtime directories fail
repair rather than silently making shared executable dependencies user-writable.

A healthy repeat repair downloads nothing. A Python-only legacy shim, missing
pytest, pin mismatch or a venv broken by Homebrew interpreter replacement triggers
repair. `pivan_prereq_setup.sh --verify` and `--dry-run` do not install packages,
write logs or bytecode, or repair state. Installer verification checks the full
dependency contract; the app's existing Python readiness card remains a runtime
version/launch check, not a pytest status UI. Repair failures identify the failed
stage without printing package-index credentials.

Pivan-launched local CI captures the managed interpreter before scrubbing session
routing, then uses a scratch Python-only adapter for probes and nested tests.
A stale managed runtime fails actionably, never via ambient fallback. Validation
and readiness do not provision dependencies. Operators receive compatible source changes
through a later released installer upgrade/repair, not an app-only rebuild.

## Canonical package layout

- `tools/pivan-harness/cli.py` — standard-library dispatcher and diagnostics.
- `tools/pivan-harness/runtime/` — installed Python/Bash implementation, including canonical `worktree_paths.py` root/segment resolution.
- `tools/pivan-harness/tests/` — portable pytest suite and fixtures.
- `/Library/Pivan/harness/` — installer-owned CLI/runtime copy.
- `/Library/Pivan/python/bin/python3` — Pivan-managed harness Python 3.12 entrypoint written by installer prerequisite repair.
- `/Library/Pivan/prerequisites/` — packaged setup helper, path guard and pinned requirements.
- `/usr/local/bin/pivan-harness` — collision-checked Pivan-managed launcher.

The unified installer refuses to replace a non-Pivan launcher. Upgrade replaces only a launcher carrying the Pivan ownership marker. The `/usr/local/bin` launcher is a user convenience, not a trusted privileged installer input; hooks execute only their own package-archive helpers.

For upgrading a legacy layout, see [Migration from 0.1.33 and earlier](../installer.md#migration-from-0133-and-earlier).

## Offline reference documents

This command is retired. The checklist and Kanban schemas ship with the bundled `task`
skill: [`checklist-schema.md`](../../src-tauri/harness-skills/.agents/skills/task/checklist-schema.md),
[`kanban-json-schema.md`](../../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md)
and [`kanban.schema.json`](../../src-tauri/harness-skills/.agents/skills/task/kanban.schema.json).
Agents read them with the read tool next to the advertised `task/SKILL.md`, which
lists them under Helper refs. Use `worktree-audit --help` and `dev-process-audit --help`
for read-only inspection; [the scheduler owns disposal](../task-scratch.md#automatic-terminal-task-retention).

`pivan-harness docs ...` (any arguments) prints that location on stderr and exits
1 without reading or changing anything, and is not offered as a typo suggestion.
`help docs` explains the retirement. Older installed harnesses still serve the
previous packaged copies until a compatible installer is adopted; workspace copies
are never touched.

## Operational file manifest

`cli.py::COMMANDS` is the dispatch truth; this table maps commands to runtime paths and former workspace scripts.

| Previous workspace path                        | Pivan runtime path                                 | Named command                  |
| ---------------------------------------------- | -------------------------------------------------- | ------------------------------ |
| scripts/bootstrap/bootstrap-pivan-machine.sh | `runtime/bootstrap/bootstrap-pivan-machine.sh`     | `bootstrap`                    |
| scripts/agent/rh-checklist.py                | `runtime/agent/rh-checklist.py`                    | `checklist`                    |
| Repository catalog schema verifier             | `runtime/agent/rh-repo-catalog.py`                 | `repo-catalog`                 |
| New canonical epic creation helper             | `runtime/agent/rh-create-epic.py`                  | `create-epic`                  |
| scripts/agent/rh-create-task-stub.py         | `runtime/agent/rh-create-task-stub.py`             | `create-task-stub`             |
| scripts/hygiene/rh-dev-process-audit.py      | `runtime/hygiene/rh-dev-process-audit.py`          | `dev-process-audit`            |
| Schema-v1 Kanban validation                    | `runtime/agent/rh-kanban-json-validate.py`         | `kanban-json-validate`         |
| Task classification suggestions                | `runtime/agent/rh-kanban-classification-values.py` | `kanban-classification-values` |
| Pivan-native command                           | `runtime/agent/kanban_pr_disposition.py`           | `kanban-pr-disposition`        |
| Pivan-native command                           | `runtime/agent/kanban_pr_record.py`                | `kanban-pr-record`             |
| Former source compatibility entry point        | `runtime/agent/kanban_transition.py`               | `kanban-transition`            |
| scripts/agent/rh-lock.py                     | `runtime/agent/rh-lock.py`                         | `lock`                         |
| scripts/agent/rh-pi-session-friction-scan.py | `runtime/agent/rh-pi-session-friction-scan.py`     | `pi-session-friction-scan`     |
| scripts/agent/rh-plan-checklist-lint.py      | `runtime/agent/rh-plan-checklist-lint.py`          | `plan-checklist-lint`          |
| Pivan-native command                           | `runtime/agent/rh-task-creation-check.py`          | `task-creation-check`          |
| Former source compatibility wrapper            | `runtime/agent/rh-pr-smoke-assets.py`              | `smoke-evidence`               |
| scripts/agent/rh-sync-progress.py            | `runtime/agent/rh-sync-progress.py`                | `sync-progress`                |
| Pivan-native command                           | `runtime/agent/rh-task-ci-wait.py`                 | `task-ci-wait`                 |
| Pivan-native command                           | `runtime/agent/rh-task-create-session.py`          | `task-create-session`          |
| — | `runtime/agent/rh-task-subscriptions.py` | `task-subscribe` |
| — | `runtime/agent/rh-task-subscriptions.py` | `task-unsubscribe` |
| — | `runtime/agent/rh-task-subscriptions.py` | `task-subscriptions` |
| — | `runtime/agent/rh-task-subscriptions.py` | `task-message` |
| — | `runtime/agent/rh-notify.py` | `notify` |
| — | `runtime/agent/rh-session-epic.py` | `session-epic` |
| — | `runtime/agent/rh-task-session-close.py` | `task-session-close` |
| Pivan-native command                           | `runtime/agent/rh-task-create-name.py`             | `task-create-name`             |
| Live GUI catalog                               | `runtime/agent/rh-models.py`                       | `models`                       |
| scripts/agent/rh-task-finalize.py            | `runtime/agent/rh-task-finalize.py`                | `task-finalize`                |
| —                                              | `runtime/agent/rh-task-reopen.py`                  | `task-reopen`                  |
| Pivan-native command                           | `runtime/agent/rh-task-pr-merge.py`                | `task-pr-merge`                |
| scripts/agent/rh-task-pr.sh                  | `runtime/agent/rh-task-pr.sh`                      | `task-pr`                      |
| Pivan-native command                           | `runtime/agent/rh-task-retention.py`               | `task-retention`               |
| Pivan-native command                           | `runtime/agent/rh-storage-report.py`               | `storage-report`               |
| Pivan-native command                           | `runtime/agent/rh-storage-remove.py`               | `storage-remove`               |
| Pivan-native command                           | `runtime/agent/rh-task-scratch.py`                 | `task-scratch`                 |
| — | `runtime/agent/rh-window-capture.py` | `window-capture` |
| New task source setup helper                   | `runtime/agent/rh-task-source-setup.py`            | `task-source-setup`            |
| Pivan-native command                           | `runtime/agent/rh-task-base-sync.py`               | `task-base-sync`               |
| Pivan-native command                           | `runtime/agent/rh-task-base-recover.py`            | `task-base-recover`            |
| Pivan-native command                           | `runtime/agent/rh-task-start.py`                   | `task-start`                   |
| Manual trace entry composition                 | `runtime/agent/rh-trace.py`                        | `trace`                        |
| scripts/ci/validate-harness.sh               | `runtime/ci/validate-harness.sh`                   | `validate-harness`             |
| Explicit approved workspace maintenance        | `runtime/agent/rh-workspace-publish.py`            | `workspace-publish`            |
| scripts/hygiene/rh-worktree-audit.py         | `runtime/rh-worktree-audit.py`                     | `worktree-audit`               |

Helpers, not commands: `runtime/agent/checklist_reminder.py` advises
`kanban-transition`, `trace`, `task-pr` and `task-finalize`;
`workspace-publish` uses `runtime/agent/git_mutation_lock.py`.

## Validation ownership

Pivan CI owns Ubuntu Python/pytest coverage for the portable package, Bash syntax plus macOS Bash 3.2 compatibility checks, Node/Rust guardrails, and package resource tests. macOS validation builds an unsigned local unified installer, verifies launcher collision behavior in an isolated prefix, installs the packaged command, and runs lifecycle fixtures with the Pivan source checkout unavailable.

Cutover order is strict: merge Pivan implementation, obtain explicit release publication authorization, publish/checksum/install-verify the compatible PKG, then merge workspace caller/removal changes. Before that release gate, the workspace-removal PR remains open. A compatible previous PKG plus the pre-removal workspace commit is the rollback pair.
