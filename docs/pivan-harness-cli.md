# Pivan harness CLI and command manifest

Pivan owns and distributes the operational harness implementation. Workspaces own task/epic state, `.agents/`, root policy, and repo catalogs; they do not carry a `scripts/` implementation tree.

Operational helper updates follow the [runtime delivery boundary](components-overview.md#runtime-dependencies-and-delivery).
Older installed participants keep their own behavior and may refuse newer options;
report those limitations, without a manual workaround. Command-specific
compatibility rules below supplement that boundary.

Task IDs use the strict **T0001–T9999** contract. See [four-digit identity](task-id-migration.md) for compatibility and retained evidence. The existing workspace conversion is a task-owned one-time operation, not a packaged CLI command.

## Commands

Command groups match `pivan-harness --help`. Use `pivan-harness <command> --help` for options; see the sections below for contracts.

**Task and epic lifecycle**

| Command               | What it does                                                      |
| --------------------- | ----------------------------------------------------------------- |
| `create-epic`         | Create and publish a canonical epic.                              |
| `create-task-stub`    | Create and publish a minimal task packet.                         |
| `lock`                | Acquire or refresh a task lock.                                   |
| `task-start`          | Request an operator-authorized task start or chain approval.      |
| `task-create-session` | Request a background guided Create session from the live GUI.     |
| `task-create-name`    | Set the temporary slug for the current guided Create tab.         |
| `models`              | List the live GUI model catalog as JSON (read-only).              |
| `task-finalize`       | Persist attributed task completion and reconcile its close tail.  |
| `task-reopen`         | Reopen a Done task with follow-up work without starting a worker. |

**Task state and validation**

| Command               | What it does                                                                           |
| --------------------- | -------------------------------------------------------------------------------------- |
| `checklist`           | Inspect, verify or complete selected task checkboxes.                                  |
| `repo-catalog`        | Verify versioned JSON repository catalogs (read-only).                                 |
| `trace`               | Append a canonical entry to an existing task trace.                                    |
| `sync-progress`       | Verify a task checklist and sync summaries, or use legacy selectors.                   |
| `plan-checklist-lint` | Check one task for duplicated plan/checklist action steps; warns above 50 Goal words.  |
| `task-creation-check` | Check one new task packet, including relative links; read-only.                         |
| `validate-harness`    | Run workspace harness consistency checks and audits.                                   |
| `workspace-publish`   | Commit and push approved exact files in the primary workspace to main; observe/resume. |

**Source and PR delivery**

| Command                 | What it does                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| `task-source-setup`     | Create the task's source worktree and record it in Kanban (one-step setup).              |
| `task-base-sync`        | Sync a clean task worktree with its saved origin base.                                  |
| `task-pr`               | Open a PR with a task reference, inspect PRs or register task-linked CI.                  |
| `task-pr-merge`         | Merge a specific checked PR and safely reconcile the primary checkout.                   |
| `task-ci-wait`          | Observe exact-current-head required CI within a bounded foreground wait.                 |
| `kanban-pr-disposition` | Record descriptive PR delivery intent without executing it.                              |
| `kanban-pr-record`      | Record or correct one task PR's URL, state and CI without changing task execution state. |
| `smoke-evidence`        | Record an inspected local smoke screenshot as task evidence (no upload).                 |

**Kanban state and diagnostics**

| Command                        | What it does                                                           |
| ------------------------------ | ---------------------------------------------------------------------- |
| `kanban-transition`            | Update saved Kanban lane/state and handoff metadata.                   |
| `kanban-json-validate`         | Check a new task's Kanban configuration (--creation-ready); read-only. |
| `kanban-classification-values` | List an epic's task classification suggestions (read-only).            |

**Artifacts and resources**

| Command          | What it does                                                                |
| ---------------- | --------------------------------------------------------------------------- |
| `task-scratch`   | Resolve scratch (path), import screenshots, or report its hygiene.       |
| `task-retention` | Show which closed tasks' resources the scheduler will clean up (read-only). |
| `storage-report` | Report storage cleanup candidates and kept items per category (read-only).  |
| `storage-remove` | Remove exact named storage-report candidates after fresh checks.            |

**Setup, testing and hygiene**

| Command                    | What it does                                                                 |
| -------------------------- | ---------------------------------------------------------------------------- |
| `bootstrap`                | Bootstrap or check a Pivan workstation.                                      |
| `dev-process-audit`        | Report local dev-server processes and why each is kept or stale (read-only). |
| `worktree-audit`           | Report task worktrees and why each is kept or removable (read-only).         |
| `pi-session-friction-scan` | Scan bounded Pi-session and task-friction evidence.                          |

**Built in**

| Command          | What it does                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `help`           | Show the command list, or the help of one command.                                                 |
| `version`        | Print the harness version.                                                                         |
| `doctor`         | Report harness, runtime and workspace readiness.                                                   |
| `git-record`     | Read one canonical managed Git operation snapshot.                                                 |
| `git-index-lock` | Inspect or explicitly confirm exact-target lock recovery.                                          |
| `app`            | Machine-facing JSON interface used by the app; see [App operational interface](app-operations.md). |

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

## Repository catalog verification

`pivan-harness repo-catalog verify <path>...` checks [Repository Catalog Schema v1](repo-catalog-schema.md)
without writing. Success exits 0 silently; violations exit 1 with a bounded path/line
diagnostic; usage errors exit 2. Catalogs allow only versioned JSON repository facts/doc
links, reference links, saved CI setup and numbered advisory target objects. Keep
CI measurements in the task and living rules in epic.md/content. For an existing
catalog, see [manual migration](repo-catalog-schema.md#manual-migration).
`validate-harness` hard-fails on every existing invalid epic catalog; absent catalogs
are valid. `create-epic --repo-catalog-file` verifies before any write/publication.
Saved CI semantics are unchanged; all consumers require the JSON catalog.

## Offline reference documents

This command is retired. The checklist and Kanban schemas ship with the bundled `task`
skill: [`checklist-schema.md`](../src-tauri/harness-skills/.agents/skills/task/checklist-schema.md),
[`kanban-json-schema.md`](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md)
and [`kanban.schema.json`](../src-tauri/harness-skills/.agents/skills/task/kanban.schema.json).
Agents read them with the read tool next to the advertised `task/SKILL.md`, which
lists them under Helper refs. `workspace-hygiene.md` was retired: its advice to run
removal commands conflicted with scheduler-owned worktree disposal; use
`worktree-audit --help` and `dev-process-audit --help`.

`pivan-harness docs ...` (any arguments) prints that location on stderr and exits
1 without reading or changing anything, and is not offered as a typo suggestion.
`help docs` explains the retirement. Older installed harnesses still serve the
previous packaged copies until a compatible installer is adopted; workspace copies
are never touched.

## Independent application contract

Native app automation uses `pivan-harness app`, a versioned, allowlisted JSON interface, rather than agent command arguments or private script paths. See [App operational interface](app-operations.md) for the complete caller/effect matrix, wire schema, deadlines, cancellation and installer compatibility. Existing agent commands, help, exits and diagnostics remain supported. Protected-branch observation is fact-only and separate from checked foreground delivery.

<a id="protected-branch-monitoring-enrollment-t1625"></a>

## Protected-branch monitoring enrollment

`task-pr` outcomes and `task-finalize` tails (through the internal remote-CI registration script; the public `kanban-remote-ci` command is retired) enroll a durable workspace-owned repository plus optional finite task/PR revision context. Their version-1 receipt names `monitoring: "protected-branches"`, repository, association ID, generation and whether registration changed state. It is not hosted coverage, merge approval or task success. Duplicate activity coalesces canonical provider identity; new task activity does not append an indefinite historical alarm.

The internal observe entry (`rh-kanban-remote-ci.py observe`) accepts `--workspace`, not a task selector. It and the app's `remote-ci.observe` call the same [observation use case](monitoring-workflows.md#contracts-and-single-owners). Its explicit version-2 result contains task-reference eligibility, actual protection anchors and definition-led latest non-PR workflow/ref executions, retained frozen/pending finite contexts, scoped evidence/attempt times, summary and diagnostics. Registration receipts remain version 1. State lives under the exact selected workspace Git directory at `pivan-branch-health/state.json`; validated v1 state is upgraded without resetting facts, while malformed/unsupported/unavailable identity refuses. The app's `refreshMetadata` input and the internal CLI's `--refresh-metadata` flag explicitly invalidate eligible metadata under the same single-flight and provider/time bounds. No flag bypasses observation ownership or certifies a check.

[Monitoring workflows](monitoring-workflows.md#protected-branch-health-t1625) owns what observation does: 72-hour task-reference eligibility, latest-execution reporting, saved CI=no omission, metadata reuse and 180-second cadence, retained history and frozen results, budgets, aliases and limits. A monitoring result is never saved merge setup, finite delivery proof or a passed check.

Explicit saved hosted-CI gates require a separate provider-bound workflow and saved check scope. A repository monitoring receipt cannot satisfy them; missing enrollment identity refuses even if monitoring enrollment succeeded. Protection discovery never overwrites saved checked-merge setup below. No live migration, notification replay or worker start follows.

## Exact delayed merge handoff

There is no unattended merge CLI command. See
[merge compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230)
for historical records, supported reconciliation and checked foreground delivery.

## Saved repository CI setup

Repository setup is saved in the selected epic `repos.json`, not rediscovered during
normal waits/merges. Refresh only on operator request. The catalog's `ciExpectations`
subtree contains one inert document; each repository/base occurs once. Its compact
schema v2 is distinct from the outer catalog schemaVersion 1:

```json
{
  "schemaVersion": 2,
  "repositories": [
    {
      "repository": "example/project",
      "base": "main",
      "hostedCi": true,
      "checks": [{ "context": "Required CI", "appId": 15368 }],
      "origin": "operator-declared"
    }
  ]
}
```

`hostedCi` is strictly boolean. Yes requires nonempty unique completion contexts and
producer bindings: positive `appId`, or positive `statusCreatorId` for legacy REST
statuses. Provider-discovered any-source requirements retain `appId: null`; operator
declarations must pin a producer. No optional-CI mode. Explicit no uses `hostedCi: false`
and `checks: []` with the actual operator decision, never inferred workflow
absence, an empty rollup or HTTP 403. Only v2 is accepted, with exactly the five fields
shown; v1 records are refused. Unknown/duplicate fields, malformed provenance or
conflicting/wrong targets refuse. Monitoring compares full records and cannot establish
a no-CI omission from a rejected v1 catalog or conflicting v2 records.

For explicit initial setup or an **operator-requested refresh**, run:

```bash
pivan-harness task-ci-wait --discover-setup --repository owner/name --base main
```

This separately reads classic protection/active inherited requirements and prints a
candidate labeled with schemaVersion 2, never persists or changes remote settings. Empty/unsupported/inaccessible
configuration returns its actual limitation and asks for operator facts; generic
403 never identifies account tier. Merge provider-discovered requirements without
weakening existing contexts/producer/inherited obligations. Use the normal owning
task/feature PR to review/save the catalog. No automatic enrollment or migration.

Normal wait/merge requires `--task <absolute-task>` or admitted `PIVAN_TASK_PATH`,
plus the CLI-selected workspace (`--workspace` when needed). Only the exact primary
workspace on main and its **committed clean catalog** are admitted. Feature worktree
catalogs, symlink escapes, dirty/untracked catalogs and arbitrary catalog/no-CI flags
are not trusted. Missing standalone context refuses with setup instructions, never
ancestor scanning. Content is rebound around observation and immediately before the
sole merge request; changed setup requires revalidation, not silent rebinding.

With CI=yes, actual checks/statuses/Actions are read fresh at every observation and
again independently at merge; a wait result is not a merge certificate. No recurring
branch/protection/rules configuration endpoints are called. With CI=no, live results
are still inspected for contradiction/known failure: unexpected hosted results
refuse and ask the setup owner to reconcile, never auto-switch mode. Readiness means
**hosted CI not expected**, not successful tests or certified local validation.
Actual provider review/protection/merge refusals, task controls, Stop/Pause, ownership,
local validation/smoke and failed guardrails remain binding. Saved setup may lag remote
changes; GitHub's ordinary merge gate remains authoritative. Before adopting a v2-only
runtime, migrate every affected workspace catalog using a runtime that reads both v1
and v2; never use unreviewed merge code for bootstrap. To downgrade to a v1-only runtime,
first use a dual-reader runtime and restore v1 catalogs. No automatic conversion occurs.

## Bounded foreground CI observation

```bash
pivan-harness task-ci-wait --task /workspace/epics/E0005-example/T0042-example \
  --repository owner/name --pr 42 \
  --head <full-lowercase-sha> --base main
```

Bounded observation uses the same saved-setup/fresh-results evaluator as checked
foreground merge, never rollup-green guessing or installed path classification.
Repository CI owns applicability and conditional N/A; absent/unknown/contradictory
[saved setup](#saved-repository-ci-setup) refuses with the repository setup owner.
Explicit CI=no readiness is hosted N/A, not a test pass. Defaults: `--max-seconds 300`
and `--interval-seconds 30`; explicit values must be finite in (0, 3600]. Observe
immediately and at the cadence, reserving up to 15 seconds for a final bounded
observation. Every provider request/pagination/identity read shares the monotonic
budget and has a 30-second maximum; so do the saved-setup Git reads, whose exhaustion
is a pending timeout, not a refusal. Incomplete deadline evidence cannot be green.
SIGINT/SIGTERM requests cancellation without interrupting subprocess startup or
reaping. Cancellation stops the owned provider process group, not unrelated
processes, and reaps the provider before reporting the result.

JSON stdout binds repository/PR/head/base and reports `outcome`, elapsed/budget,
observation count/final flag, applicable checks, pending/failures, job/run/attempt
identities/URLs and incomplete-observation diagnostics. Flushed stderr progress is
compact. Exit codes: `ready` 0, terminal failed/cancelled CI 1, `pending-timeout`
or `reobserve-eligible` 2 (call again with the same arguments), `changed-target` 3,
`unknown-scope` 4, provider/auth/network error or other budget exhaustion 5,
user cancellation 130. If the final read is incomplete only because its budget
ran out and the last complete observation was pending, the command returns
`pending-timeout`. The report retains that pending snapshot in `checks`, records
the timeout in `incompleteObservation`, and does not count the incomplete read as
a final observation. The budget limits provider observation; process cleanup and
reporting can add a small amount to the measured elapsed time.
A bound provider-required failure remains primary if later discovery fails.
Other workflow-job failures stay raw diagnostics; a pending repository verdict
cannot be replaced by the installed app's guess about upstream applicability.
Changed head/base never silently rebinds; revalidate the new delivery target.

When a saved required GitHub Actions check is missing, a bounded, best-effort
lookup can flag a completed failed run on the same PR head that created no jobs
for its observed attempt. Progress still reports the missing check and points to
the run as a likely workflow file error: inspect it rather than retrying unchanged.
The run need not be the one that produces the missing check. The hint never
changes the verdict, ends the wait early or uses the `failure` block. A
`pending-timeout` report includes `missingCheckWorkflowHint` only when its pending
snapshot has a hint: `runId` (integer), `workflowPath`, `conclusion` and `message`
(strings). Unavailable diagnostic reads do not invalidate the observation or
extend its deadline. A newer complete observation replaces the previous hint.

Only `failed` includes a `failure` block. `jobs` contains up to eight completed
failed jobs from the bound observation (required checks first), with ID, name,
URL, conclusion, run and attempt when known, and up to five check-run annotations
per job (path, starting line, level and message; text is clipped). Truncation and
annotation refusals are reported separately from empty annotations. `logs` reports
one entry per represented Actions attempt: a private failed-step log path in the
selected task's [evidence scratch](task-scratch.md#explicit-recovery-and-disposable-categories)
or an `unavailable` reason, such as an active run, no task evidence directory, a
provider refusal or the 1 MiB per-log limit. It does not wait for an active run to
finish or disable GitHub CLI escape-sequence protection. These optional reads use
the remaining budget and stop on cancellation without changing the failed outcome
or exit code. This evidence does not grant rerun or merge authority.

When complete Actions identity is verified but only pending/success result snapshots
straddle a transition, the foreground wait may reobserve at its existing cadence and
within the same deadline. The original bounded result differences remain in
`resultTransitionHistory` (with `transitionHistoryTruncated` when capped). A changed
run, attempt, source or target, known required failure, unverified identity or other
unknown is not retried away. If the final observation still shows only an eligible
result transition with verified, unchanged identity, it returns `reobserve-eligible`,
not success or a pending timeout. Other unknowns remain `unknown-scope`. Only a
fresh internally consistent observation can become ready; checked merge independently
reads fresh provider evidence.

A progressing timeout permits another useful bounded invocation with no task-wide
attempt cap, compulsory operator action, session end or background fallback.
Diagnose failures, stalls, repeated `reobserve-eligible` results and repeated
infrastructure/auth/unknown-scope refusals instead of looping blindly. Waiting never
merges, mutates task lifecycle, registers delegation or reruns workflows. Retain
foreground ownership through checked merge, provider confirmation and normal completion;
post-merge main CI remains registered asynchronous monitoring, not this command's default target.

## Installed command

This section owns launcher/workspace/help behavior. Individual interfaces are
[validation](#workspace-validation-command), [creation readiness](#creation-readiness-and-scoped-diagnostics)
and [checklist editing](#checklist-command); select the command you change rather
than reading every interface. Commands elsewhere use their named section in this guide.

`pivan-harness` is the stable command surface. Each session works in exactly one workspace: the Pivan session's `PIVAN_WORKSPACE_ROOT` (always set for Pi processes and Bash calls), otherwise the workspace selected in the app (`workspaceRoot` in the app's `workspace.json`). The current directory is never searched, and a configured but invalid source is refused rather than skipped. Without a workspace, commands that need one fail with `no Pivan workspace: run from a Pivan session (PIVAN_WORKSPACE_ROOT) or select a workspace in the Pivan app`. `bootstrap`, `task-ci-wait`, `task-create-session`, `task-create-name` and every `<command> --help`/`-h` run without a workspace (bootstrap then checks its current directory for first-time setup). An undocumented `--workspace <path>` override exists for tests, scripts and nested helper calls.

The launcher uses only Pivan's package-owned Python 3.12 at `/Library/Pivan/python/bin/python3` (never Homebrew, `PATH` or system Python) and fails with reinstall/repair guidance if it is missing or not 3.12. `pivan-harness --version` and `doctor` report the product version, runtime source, selected workspace and Python/runtime paths. `doctor` prints one line per area (version/source, package, Python, workspace, git/gh, git operation records and, for a valid workspace, layout) and a `Problems:` list with fixes, or `No problems found.`; it exits 1 when any problem is listed. The layout line and JSON `workspaceLayout` report `toolsRoot` (`present`, `missing`, `unsafe` for a symlink or file, `unknown`), `toolsIgnored` (`true`, `false`, or `null` when Git cannot tell) and the names of leftover `artifacts/tools/` entries (`legacyTools`, at most 20, plus `legacyToolsCount`); see [shared local resources](workspace-artifacts.md#shared-local-resources). Doctor is read-only and creates nothing; `bootstrap` creates a missing `.tools/` and warns when it is not ignored, without editing `.gitignore`. `doctor --json` prints the full report with the same exit status; other options are refused.

**Help.** No arguments, `-h`, `--help` and `help` show the same grouped catalog without workspace discovery or dispatch. `pivan-harness <command> --help` (or `help <command>`) shows one command and always names it `pivan-harness <command>`, never a script path (tested for the whole catalog). `help` for `help`, `version`, `doctor` and `app` (and the retired `docs`/`run`) needs no workspace; for other commands it equals `<command> --help`. An unknown command exits 1 with up to three close-match suggestions. Retired commands (`docs`, `run`, `reserve-task-id`, `task-ready`, `task-successor`, `index-audit`, `validate-harness-core`, `task-worktree`, `task-merge`, `kanban-remote-ci`, `kanban-terminal-state`, `terminal-evidence`, `scan-open-kanban`, `task-content`, `script-tests`, `calc-proposal-cost`) are not listed; `reserve-task-id` refuses and points to `create-task-stub`. `app` is the [machine-facing JSON interface](app-operations.md). Help is presentation only: it changes no dispatch, arguments, admission or authority. Script mappings live in the source `cli.py` dispatch map and the [operational file manifest](#operational-file-manifest). See [automatic orientation in new Pivan conversations](session-launch-workflows.md#initial-cli-orientation).

GUI-launched Pi and its Bash calls also receive [`PIVAN_SOURCE_AVAILABLE`](session-launch-workflows.md#public-contracts-and-single-owners) for improvement routing. It is not a CLI workspace selector or a permission grant.

Named commands are the only dispatch route (the former `run <path>` entry refuses). Child exit codes and output pass through unchanged. The CLI exports `PIVAN_WORKSPACE_ROOT`, `PIVAN_HARNESS_RUNTIME_ROOT`, `PIVAN_HARNESS_PACKAGE_ROOT`, `PIVAN_HARNESS_VERSION` and `PIVAN_HARNESS_PYTHON` so nested helpers reuse the selected interpreter.

## Workspace validation command

**`validate-harness`.** Help wins over any mixed operational flags and runs no validation or writes. Repeatable `--scope <epic-or-task>` (`E0005`, `E0005-pivan`, `epics/...` or an absolute path) scopes INDEX/Kanban audits; each value resolves once, and unknown/ambiguous/non-epic values or unknown options exit 2 without validating. `--repair-generated-progress` repairs generated summaries then validates strictly; `--local-check-noise-policy` applies the Kanban local-check warning policy. Without scope, `CHANGED_EPICS`, then `CHANGED_DIRS`, then GitHub Actions change discovery select touched epics; otherwise audits are workspace-wide. The core pass always validates the full workspace (the standalone `validate-harness-core` is retired).

Examples:

```bash
pivan-harness lock epics/E0007-task/T0001-task/.lock
pivan-harness checklist verify epics/E0007-task/T0001-task/checklist.md
pivan-harness checklist list epics/E0007-task/T0001-task/checklist.md
pivan-harness checklist check epics/E0007-task/T0001-task/checklist.md 2/2 2/3
pivan-harness trace append epics/E0007-task/T0001-task/trace.md --bullet "Recorded validation."
pivan-harness create-epic ai-training --title "AI Training" --kind initiative --goal-file /tmp/goal.md --why-file /tmp/why.md --scope-file /tmp/scope.md --json
pivan-harness task-source-setup /path/to/pivan-workspace/epics/E0007-task/T0001-task
pivan-harness task-source-setup /path/to/pivan-workspace/epics/E0007-task/T0001-task --repo pivan-workspace --repo-path /authorized/selected/workspace
pivan-harness worktree-audit
pivan-harness validate-harness --scope E0007-task
pivan-harness task-pr --repo /path/to/source-worktree --title "Plain outcome (T0001)" --body-file /tmp/pr.md
```

## Creation readiness and scoped diagnostics

**`task-creation-check`.** Run `pivan-harness task-creation-check "<absolute-new-task-path>" [--json]` on the complete packet before setting its finalization marker. It accepts both `creating` and `finalized` new packets. It runs the checklist schema check, plan/checklist split lint and Kanban creation configuration check, and verifies navigation in `checklist.md`, `plan.md`, `trace.md`, `tech-spec.md` and `friction.md` when present. Relative Markdown link destinations must resolve inside the workspace. A fragment targeting a Markdown file, including `#heading` within the current file, must match a heading anchor. External URLs are not fetched. The command writes no task or workspace state, does not sync progress and grants no Start.

The report lists each check even when another fails. The exit code is 0 when all pass, or 1 for a failed check or refused target. With `--json` the report has `ok` (boolean), `error` (null, or a target refusal message) and `checks` (four `{name, passed, diagnostics}` objects, or an empty array for a refused target). Check names are `checklist`, `plan-checklist-lint`, `kanban-json-validate` and `relative-links`; `diagnostics` is an array of strings and can include non-blocking warnings. Argument errors use normal CLI usage diagnostics.

**`kanban-json-validate`.** `kanban-json-validate "<absolute-new-task-path>" --creation-ready` is a read-only new-creation check, separate from schema validation and Start admission. It needs one canonical non-symlink task directory with a finalized Not started or dependency-blocked checklist. A present schema-v1 record is fully validated, including [classification](kanban-workflows.md#new-task-configuration-validation), and must have `modeType: "Dispatcher-managed"` and autonomy meeting the A1-or-higher Start policy; null/incompatible values fail with field diagnostics and the Dispatcher-managed/A3 defaults. A missing Kanban record is accepted, not created; unsafe/unreadable/malformed inputs fail. Creating, Proposed, active and terminal targets are not applicable. Do not combine it with scope flags. It writes nothing and grants no eligibility, consent or launch; creators run it before handoff.

Scoped `kanban-json-validate <workspace> --scope <task-or-epic> [...]` still validates every record and keeps all failures and exit codes, but prints only in-scope warning details plus an `out-of-scope warnings omitted` count; `warnings` remains the total. Omitted details do not use the 100-warning display limit; unknown/noncanonical paths stay visible; empty `--scope` keeps empty-selection semantics. `--show-out-of-scope-warnings` restores unrelated details (also forwarded by `validate-harness --scope`). This is reporting only, not narrowed validation.

`task-source-setup --repo-path` is owned by [source setup](#source-setup-and-worktree-contracts).

## Task classification suggestions

`pivan-harness kanban-classification-values <epic-path> [--json]` reads existing task records directly in one epic, without following symlinks. `area` comes from the epic; `workType` combines epic values with global suggestions (count 0 if unused). Each list is sorted by descending count, then by exact value. JSON output contains `workType` and `area` arrays of `{ "value": "…", "count": 0 }` objects.

Folders without a Kanban record are ignored. Unreadable or invalid records are skipped with bounded stderr warnings. This command never writes, and the suggestions never restrict the free-text values accepted by [task creation](#initial-task-stub-status).

## Checklist command

**`checklist`.** All subcommands take an explicit readable UTF-8 checklist **file**; a directory error suggests `<task>/checklist.md` without reading it. Missing, non-regular, unreadable or invalid UTF-8 inputs exit nonzero; `verify` never writes.

- `checklist list <file>` prints each phase/item address, checkbox state and source line.
- `checklist check <file> <phase>/<item> [...]` validates the whole selection before writing and prints each item as `changed` or `already-done`. Phase tokens are heading labels (`2`, `A`, `V3.1`), with trailing `:：.;,` stripped, case-sensitive; duplicate labels or labels containing `/` fail. Item positions start at 1 per phase, count all states and nesting levels in document order, and ignore plain bullets, fenced examples and sections outside the first `## Phases`. Addresses belong to the current snapshot: `list` before choosing. Repeated selectors deduplicate. Checking a parent never checks children; already-checked items are unchanged; selecting `[-]`, an invalid address or an invalid checklist rejects the whole batch without writing.
- Only selected pending state characters change; bytes, line endings, final newline and permissions are preserved, and no-op checks do not rewrite. A pinned parent, single-link checks, [ordered writer locks](git-workflows.md#managed-git-mutation-locking) and atomic replacement protect writes (external editors need not honor the lock; this is not universal compare-and-swap). On error, inspect `list` before retrying. Checking items never marks Done, syncs progress, appends trace or declares lanes.

Successful verification prints `✅ valid` and derived progress:

```text
✅ valid
Checklist completion: 12/19 (derived 63%; eligible phase-leaf checkboxes)
Progress is derived from status and phase leaves; it does not authorize Done.
```

Only checkbox leaves under Phases count (matching Cockpit nesting); parents and other sections do not. Percentages round half up; no eligible leaves is 0%. `[-]` cancels only that item; cancelled leaves and fenced examples are excluded. Done shows 100% and Cancelled 0% without changing the raw fraction. Legacy Progress and What's left sections are ignored and never required. Even 100% does not authorize close. Invalid inputs print no success summary.

## Dependency-aware INDEX audit and repair

`sync-progress` and the INDEX audit inside `validate-harness` derive the complete INDEX status cell from the
root checklist lifecycle status plus canonical `Blocked by: E000N/TNNNN — reason`
lines. References keep first-occurrence order with duplicates removed. Audit
compares that entire rendered cell: missing, extra, wrong or reordered references
remain status mismatches. `validate-harness --repair-generated-progress` uses the same rendering;
it changes generated INDEX rows, not checklist status or blocker lines.

Dependency decoration does not change lifecycle-based severity: In progress
progress drift remains warning-only unless `--strict-active-progress` is selected.
Use disposable fixtures for repair smoke; source validation does not update
installed tooling or authorize broad live repair.

## Summary synchronization and guided handoff

`sync-progress <task-directory>` verifies the selected root `checklist.md` before
updating the task INDEX row, epic README row and epic status. Pass the exact task
folder in the selected workspace (absolute, or [relative](#relative-path-arguments));
from the task folder, use `sync-progress .`. Missing, ambiguous, malformed,
symlinked or mismatched targets and invalid or unreadable checklists fail before
summary writes. The selected task's row and contribution to epic counters use the
verified content. Checklist, trace and Kanban are not changed; use `checklist verify`
for verification without summary writes.

The legacy two-selector form `sync-progress <epic-slug> <task-id>` still syncs
without schema verification. Summaries are written once in either form; storage
failures and partial effects propagate without replay, contention recovery or a new lock.

Opted-in guided Create hands finalized tickets to the app when the creator goes idle.
[Creator coordination](git-workflows.md#creator-coordination) defines admission and recovery.
`handoff-busy` means this call did not submit a request, not that another producer stopped.
Creator `task-start <task>` is optional early handoff; both paths use the same
[verified producer](integration-event-sources.md#opt-in-verified-implementation-handoff).
Its sync subprocess has a 30-second timeout and verifies the bound target before writes;
the producer compares target and chain again before publishing the immutable request.
Once a request exists, `task-start` only observes its outcome: no more sync, publication
or launch retry. Unknown or claimed is not started.

Older installed workspace-overlap participants may still perform their narrowly classified
admission recovery; [installed-helper compatibility](#pivan-harness-cli-and-command-manifest) applies. Never classify a content/validation failure as transient merely because
an old workspace-effect Busy source has been retired.

## Source setup and worktree contracts

These optional managed-workflow helpers are not prerequisites for ordinary source
contribution. Workspace AGENTS and advertised skills own task procedure; the active
task/epic/run contract owns authority. The helper contracts below grant none.

Read this setup core and [allocation/primary safety](#worktree-allocation-and-primary-safety)
for setup changes; add [recovery/selection](#recovering-and-selecting-allocations-t1791)
for disposal recovery or multiple allocations. Shared allocation changes read all three.

`task-source-setup <task-path> [--repo <name>]` resolves catalog/`--repo` source, delegates worktrees, upserts `kanban.json.repositories[]`, appends trace and prints the next command. Aliases are `scratch.noindex/<epic-id>/<task-id>/source-worktree` (first/one repo) and `source-worktrees/<repo>` (explicit selection). Pass `--repo <name>` for ambiguous catalogs. Use quoted `$PIVAN_SOURCE_WORKTREE` when set; otherwise select and name a concrete indexed `PIVAN_SOURCE_REPO_<N>_NAME`/`_WORKTREE`, never guess an unset default.

Without `--repo`, inference reads logical `name` fields from the validated `repos.json`
`repositories` array. Paths and remote guidance remain inert: setup neither evaluates
them nor infers identity from paths. Missing catalogs or empty arrays require
`--repo <name>`; multiple names are ambiguous. Malformed catalogs and duplicate or
unsafe names refuse before worktree/state writes. Explicit `--repo` takes precedence.

Successful setup also checks the selected checkout's GitHub origin and base against
[saved CI setup](#saved-repository-ci-setup) in the task epic's committed primary/main
catalog. An exact usable entry (including explicit no-CI) is quiet. Otherwise stderr
identifies the target and catalog and points to explicit discovery and review. If the
origin cannot be identified, the warning starts with how to resolve it. Setup does not
run discovery or write the catalog; the warning does not change setup output on stdout,
allocation or success status.

For an explicitly authorized primary outside the application clone catalog, pass both the logical name and absolute primary path:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan-workspace --repo-path /authorized/selected/workspace
```

`--repo-path <absolute-primary>` requires an explicit nonempty `--repo <name>`; the name stays the alias/metadata identity and the path, passed as one argument to the canonical worktree helper, overrides the default application clone. Identity is never inferred from the path or a catalog declaration, so it works for a selected-workspace primary with no application clone or a same-named decoy clone. The worktree helper validates the primary and keeps all safety refusals, never falling back to another clone. Existing ownership, aliases and repository metadata behavior are kept; a conflicting named alias is never repointed. Missing names, empty/relative paths and missing/non-Git/unsafe primaries fail. Calls without the flag keep catalog/name-only behavior.

New default branches use verified canonical epic/task identity: `epics/E0001-tools/T0208-example` produces `e0001-t0208-example`, independent of selected epic or repository name. Source setup passes the full task path to allocation and ownership binding. Explicit branches and prefixes retain their supported semantics; established current feature records, exclusively owned registered worktrees and repository-verified source aliases are reused unchanged. Missing PR-associated branch identity, duplicate same-branch allocations, ambiguous defaults and unknown/nonexclusive reuse refuse rather than adopting ownership. Multiple distinct branches for the same task/repository are supported with explicit selection below. Repeat source setup also preserves the saved repository base unless `--base` is supplied; PR/CI metadata and aliases are not renamed or repointed. Use a full task path when the same short selector exists across epics.

<a id="recovering-and-selecting-allocations-t1791"></a>

## Recovering and selecting allocations

Use the same supported command after managed worktree disposal:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan
# Explicitly create or reuse another allocation; this does not switch the default:
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan --branch repair/alternative
```

The literal `--branch` identifies one allocation. Each branch has its own canonical
physical path, exclusive receipt and ordinary `repositories[]` row keyed by
`(name, featureBranch)`, including its own base and PR history. Existing rows and
opaque data survive setup; a secondary allocation never renames a repository or
replaces another branch's PRs. The returned concrete **Worktree** and branch-qualified
`source-allocations/<repo>/<collision-safe-branch>` alias select the secondary.
The original `source-worktrees/<repo>` and root alias remain unchanged. Default and
indexed `PIVAN_SOURCE_*` exports describe each logical repository's corroborated
**default**, not the most recently selected allocation. Multiple allocations do not
create extra indexed repository exports or a new GUI allocation-selection workflow.

No-selector calls reuse the existing repository default or a sole established
identity. If scratch aliases have expired and several allocations remain, setup
refuses to guess: select a literal branch and use its returned path. Selection in
this ambiguous case does not promote it to default. Normal legacy single-allocation
and multiple-logical-repository behavior is unchanged.

Recovery leaves exact dangling aliases in place and recreates only the recorded
branch's configured canonical target after safe ancestor/identity checks. A surviving
local feature head is reused without reset. If only origin retains the feature,
setup verifies its singular matching fetch/push identity, obtains the exact observed
feature commit with bounded transport and restores that history—not main. Unknown
transport/authentication and ambiguous evidence are not missing refs; an established
branch absent both locally and remotely refuses rather than substituting the base.
Divergent local/origin heads refuse non-destructively; differing ancestor-related
heads preserve the local head with a diagnostic, leaving integration separate.

An absent target with a surviving Git registration requires exact supported-owner
reconciliation; setup reports it and does not prune registrations, remove aliases,
adopt old receipts or force a duplicate checkout. Foreign/replaced/redirected targets
and conflicting ownership remain refusals. Partial failures print retained allocation
facts: inspect those facts and retry the same selection, never blindly allocate another.
Task-inode transactions serialize compatible setup/scratch effects; ordinary Git and
owner checks still bind. Scheduled retention discovers every receipt-owned allocation
independently and includes branch-qualified aliases in exact competing claims, with
unchanged closure clocks/proofs. No live cleanup is part of setup.

For branch-specific PR bookkeeping use `kanban-transition --repo <name>
--feature-branch <literal-branch>` with the PR flags. Full `--repository-json` selects
by name/featureBranch; `--pull-request-json` additionally supplies `featureBranch`
when a name has several allocations. Unselected scalar/PR patches refuse ambiguity.
`task-pr --repo <concrete-worktree>` continues selecting the actual repository/head;
merged predecessors still permit normal follow-up PRs.

Older allocators reject multiplicity; older source-context readers do not understand
repeated repository identities. Apply [installed-helper compatibility](#pivan-harness-cli-and-command-manifest),
preserving metadata/receipts and coordinating writers rather than removing safety
evidence. Live recovery remains separately authorized.

## Worktree allocation and primary safety

Read with the [setup core](#source-setup-and-worktree-contracts); recovery and
multiplicity also require [recovery/selection](#recovering-and-selecting-allocations-t1791).

Without canonical context, bare-selector compatibility may still create an unbound worktree; names alone cannot claim a task. Explicit `--branch-prefix` remains a caller choice (prefix plus task basename), not a second inferred epic. Existing branches, worktree paths and receipts are never migrated automatically.

The internal worktree helper behind `task-source-setup` (the retired public `task-worktree` command) creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, writes no Spotlight marker (older roots may hold a `.metadata_never_index` file, which readers skip and Spotlight ignores), supports `PIVAN_WORKTREE_ROOT`/`--root`, and prints branch/base/path. Legacy-root scans are bounded migration/cleanup only.

Primary dirt is classified without staging, cleanup or content inheritance. Unrelated untracked files (including task inputs/outputs) proceed automatically; exact root checklist/plan/trace/tech-spec/friction/Kanban/lock files under existing committed task packets and generated-only README/epic INDEX rows or epic status changes also proceed. Both staged and unstaged summary boundaries must be generated-only; human prose, deletes/renames and arbitrary tracked source/config/docs remain explicit classification gates. Diagnostics show category counts and at most ten escaped, width-bounded path entries; source setup preserves these diagnostics, including on success. The feature checkout starts from the requested committed base, never primary dirt.

`--allow-dirty-primary` remains an explicit, policy-bound acceptance of explained unrelated tracked changes, not automatic recovery. It cannot bypass unmerged indexes, ongoing merge/rebase/cherry-pick/revert operations, wrong/detached primary branches, missing bases, repository/branch/target collisions, ownership or canonical write-root/marker safety. Overrides resolving inside the primary are refused before marker/worktree allocation, including symlink aliases. Existing dirty feature content remains untouched on reuse; `--check` still requires a clean existing feature checkout and never fetches/allocates. `--dry-run` remains non-mutating. [Installed-helper compatibility](#pivan-harness-cli-and-command-manifest) applies.

See [checkout preparation](development-testing.md#prepare-a-checkout) for the separate
repository development step, [legacy task-content retirement](#explicit-local-task-content-commits)
for narrowly scoped operational content, [starts/chains](task-successors.md) and
[scheduler resource ownership](task-scratch.md#automatic-terminal-task-retention).

## Pre-PR task base sync

```bash
pivan-harness task-base-sync <task> [--repo <name>] [--branch <name>] [--json] [--dry-run]
```

Without `--branch`, sync uses the recorded default feature worktree. Pass
`--branch` with the literal name of a saved allocation to sync that worktree
against its own saved base. It checks the canonical worktree and its alias when
present, and refuses an unknown branch before fetching. It does not change the
default allocation. Use `--repo` for an ambiguous catalog or an explicitly
configured source such as `pivan-workspace`. The command reports the selected
branch and worktree in text and JSON. It refuses missing or contradictory
ownership/base records, primary or base checkouts, detached HEAD, dirty worktrees,
active Git operations, and repositories without a single `origin` fetch URL.
Commit reviewed changes before running it.

Under the [managed Git mutation lock](git-workflows.md#managed-git-mutation-locking),
it fetches only the exact base branch into `refs/remotes/origin/<base>` and merges
that commit without editing the message. There is no push, rebase or automatic
conflict resolution. In `pivan-workspace`, incoming task-state paths or changes
to generated summary rows/status refuse before merging. The paths are listed;
allocate a fresh task branch at the current base and transfer only reviewed
deliverable commits. The tracking ref may already have been updated on refusal.

| Status | Exit | Meaning |
| --- | --- | --- |
| `up-to-date` | 0 | The feature already contains the fetched base. |
| `fast-forwarded` | 0 | The feature now points to the fetched base. |
| `merged` | 0 | A merge commit was created. |
| `dry-run` | 0 | Checks passed locally; no fetch or merge. The local tracking ref may be stale or missing. |
| `refused` | 1 | No successful sync; inspect the reason and any recorded effects. |
| `conflicted` | 3 | The unresolved merge stays in place. Follow the [conflict skill](../src-tauri/harness-skills/.agents/skills/resolve-conflicts/SKILL.md) before validation or publication. |

`--json` emits one result on stdout (invalid argument syntax exits 2 with usage
on stderr). `status`, `reason`, and `message` give the outcome, refusal code, and
diagnostic. `repo`, `worktree`, `branch`, `base`, `beforeHead`, `head`, and
`baseHead` identify observed inputs and commits, or are `null` when not established.
`dryRun` is the requested mode; `fetched` confirms an observed tracking update, not
that the ref moved. `incomingPaths` lists base changes since the common ancestor;
`conflictPaths` and `operationalPaths` list paths requiring attention. `diffCheck`
reports `git diff --check` findings in the feature diff (committed changes only,
using the original feature head if conflicted). Findings are informational; review
the incoming paths and decide which validation to repeat before publishing.

## Task PR selection and remote-CI outcomes

`task-pr --repo <worktree>` scopes publication to that worktree's GitHub repository,
head and base. It reuses one matching **OPEN** PR. If only **MERGED** predecessors
exist, creation mode can create a follow-up and queries its returned URL rather
than the historical branch selector. Closed-unmerged history without an open
follow-up, ambiguous/truncated metadata, and authentication/query failures stop
before mutation. Creation failures are never blindly retried.

To inspect or save a PR snapshot, including a historical PR:

```bash
pivan-harness task-pr --repo <source-worktree> --view-only [--head <branch> [--base <branch>] | --pr <n>] [--save --task <path>]
```

Without `--pr`, lookup uses the selected worktree's branch (or `--head`) and
`--base` (default `main`). `--pr <n>` selects by positive number in that repository,
regardless of local branch, and cannot be combined with `--head` or `--base`.
The command prints the PR JSON and a compact number/state/head SHA/base line,
with merge commit and time when merged. The JSON includes the check rollup;
viewing it does not judge CI or authorize a merge.

`--save` requires an explicit canonical `--task` in the selected workspace.
It also saves the JSON as `pr-<number>-<state>-<unique>.json` in the task's
[local evidence scratch](#categorized-task-scratch) without overwriting existing
files, and prints its path. Viewing never writes Kanban metadata or enrolls CI.

On creation, a usable task brief (the finalized checklist `## Goal` as plain prose,
with Markdown links reduced to their labels) goes above the body unless already there.
With an explicit canonical `--task`, the helper adds `Task: TNNNN — <slug>` as the
final paragraph of the inline, file or default body, even when there is no usable brief.
A matching authored reference is left alone. A conflicting reference is preserved with
a warning, not replaced or followed by a competing reference. Body files are not changed.
Without explicit `--task`, legacy body-based task lookup is unchanged and no reference
is added. Reusing or viewing a PR never edits it. Creation `--dry-run` previews the
brief and reference without GitHub calls or evidence writes. Relative task/body paths
remain relative to the invocation directory; `--task` accepts the task folder or its `kanban.json`.
After a reported PR, an In-progress Kanban task gets the advisory
[checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751); it never changes the exit code.

Base registration and provider-confirmed merged-feature reconciliation share the
[compatible enrollment owner](monitoring-workflows.md#equivalent-post-merge-enrollment-t1609).
Equivalent base registration accumulates required checks without replacing the
original ID, observations or control provenance. Sparse workflow identity requires
unambiguous binding; ambiguous or unavailable discovery cannot coalesce contracts.
The optional original-hash identity extension is not a passing coverage receipt;
older digest-only readers may conservatively refuse enriched requests. Existing
legacy duplicate IDs/history are retained, not migrated or dismissed.

Authoritative PR metadata is printed first. For a created or reused PR with a Kanban
task, the canonical PR upsert matches the existing repository allocation by exact
head branch, then GitHub repository name (including a qualified name), then a sole
row. Missing or ambiguous allocations refuse without inventing a row. The record
links to the absolute task path and defaults CI to `pending` only if no CI value is
saved. Exit **3** means the PR exists but recording failed; inspect the printed PR
and run the printed `kanban-pr-record` recovery command after fixing the cause, rather than repeating creation.
Remote-CI registration follows recording. Non-Kanban tasks retain warning-success.
For Kanban tasks, only the structured skip
`workflow identity unavailable and repository is not enrolled` for the intended
repository/task is warning-success, provided no existing enrollment/workflow
contract or explicit structured hosted-CI gate requires registration. This means
**PR operation succeeded; remote CI not enrolled/unavailable**, not CI passed.
Other skips, malformed/mixed results, missing persisted request evidence, or a
nonzero registrar exit remain hard failures. Registrar `register`/`register-pr-json`
exit 2 with `{ "outcome": "busy", "reason": "remote-ci-lock-held", "kanban":
"<canonical path>", "lock": "<operation/control lock name>" }` reports only actual
flock contention, without a traceback or success receipt. Inspect saved state (earlier
items in a multi-PR invocation may have completed); do not remove the lock or loop. If registration fails after a PR
exists, use the printed URL to inspect/update that PR; do not repeat creation
blindly. The helper neither enrolls repositories automatically nor waives close,
merge, or hosted-CI policy gates. [Contributor validation](development-testing.md#validation)
owns local publication evidence; managed work additionally follows [task's run
contract](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).

## Foreground PR merge and primary sync

```bash
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --base main --squash
# Intentional opt-out, with no deferred/background sync:
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --squash --skip-main-sync
```

This additive **foreground** command does not grant merge authority. Apply current
caller/task/repository gates first. Unattended merging is retired; the `task-merge` command is retired too. This command does not change historical
controls, scheduler state, task lifecycle or CI enrollment. [Installed-helper
compatibility](#pivan-harness-cli-and-command-manifest) applies.

`--repo` requires an exact source checkout root, `--pr` an exact positive number or
same-repository GitHub URL, and `--head` the full lowercase expected SHA. `--base`
defaults to `main`; a different base is checked explicitly and never mapped into
main. Exactly one of `--squash`, `--merge`, or `--rebase` is required. Origin must
identify a single github.com repository; inherited Git/gh routing is cleared.
Draft, closed-unmerged, conflict, adverse/required review, unknown metadata and
failed required-check states refuse mutation. Foreground merge and bounded observation share `required_hosted_checks.py` and `repo_ci_expectations.py`: load validated reviewed [saved setup](#saved-repository-ci-setup), then observe actual current results without recurring configuration discovery. Repository CI owns job applicability and conditional N/A; installed Pivan does not inventory/hash workflow contents, classify the feature delta or decode repository topology. Missing/contradictory setup refuses; explicit CI=no is truthful hosted N/A, never a test pass. Unauthorized, malformed, truncated, unavailable or unsupported evidence refuses actionably. Required results must actually succeed; pending/skipped/neutral/cancelled are not success. `merge.hostedChecks` retains state/reason, provider source facts, exact target, job/run/attempt diagnostics, pending/failures and incomplete-observation errors; known bound failures remain primary. See the source/identity contract below. Ordinary GitHub protection still applies. No admin, auto, deletion or passthrough flags
are accepted. Identity/gates are freshly checked immediately before the sole
head-bound merge request, and the exact PR is queried afterwards without polling.
GitHub's head match protects the mutation; the base is freshly checked, not an
atomic lock against an unrelated concurrent retarget.

All repositories, including `codexa-bh/ai-garmin-trainer`, use the same configured
provider contract, without repository-name decoders or automatic settings changes.
REST PR/source repository/head/base and saved catalog content are rebound around fresh
check discovery. Check runs bind actual app, suite, details and current result;
GitHub Actions additionally bind consistent workflow ID/path, exact same-repository
source head/branch, supported push/PR event, latest run and complete current-attempt
job identity. No prior-attempt pass transfers. Fork/synthetic-head ambiguity,
unsupported ruleset workflows and inconsistent sources refuse with limitations.
Legacy status contexts use the latest authenticated exact-head REST
status/creator, with an explicit saved creator pin when operator-declared; a status/check collision is ambiguous, not best-green selection.
Other required-check producers bind exact check/suite/app identity. Requirements
without app pinning intentionally retain the provider's any-source contract;
ambiguous or changing sources still refuse.

CI-definition review remains essential: provider status requirements identify
contexts/apps, not semantic workflow contents. Pivan checks consistent actual
workflow identity rather than enforcing filenames or bytes. Optional workflow/job
failures remain diagnostics, not a second applicability engine; the repository's
required completion verdict decides its upstream obligations. Independent historical
alarm/coverage policy stays separate. [Installed-helper compatibility](#pivan-harness-cli-and-command-manifest)
applies to older evaluators; this contract grants no other-repository onboarding.

After a provider-confirmed merge, the default sync identifies the original primary
checkout through shared Git worktree metadata, verifies its origin/base and clean
staged/unstaged/untracked state, and refuses in-progress operations or locks. It
fetches only the explicit base without force-updating tracking refs, pins the fetch
receipt and verifies it contains the provider merge commit. An equal primary is a
no-op; an ancestor is fast-forwarded. Ahead/diverged, detached/off-base, missing,
dirty or unsafe primaries are preserved. No branch switching, stash/reset/rebase,
push, workspace sync or worktree/branch cleanup occurs. The task feature checkout
may be dirty and is never updated. A cooperative sync lock and repeated local-state
checks reduce races; arbitrary Git/editor processes need not honor that lock.

`--skip-main-sync` suppresses primary resolution, sync fetch and update even if the
primary is dirty/unavailable; it does not waive remote checks. Already-merged PRs
skip the remote mutation and can reconcile safe sync for the same head/base.

With `--task` (or `PIVAN_TASK_PATH`), a confirmed merge records `MERGED` in the same
allocation as [`task-pr`](#task-pr-selection-and-remote-ci-outcomes), creating the
PR record if needed. The CI field records `success` for successful required checks
on the exact head or `not expected (hostedCi false)` for saved CI=no. On already-merged
reconciliation without fresh check evidence, CI is preserved or left unrecorded.
Unconfirmed merges do not write PR metadata.

Output is one JSON object with `repository`, `pr`, `url`, independent `merge`
(`status`, provider `state`, `commit`, optional `reason`/`requestError`, and gate evidence) and `sync`
(`status`, `reason`, `primary`, `base`, `before`, `after`, `fetched`, optional
`paths` and `recovery`). Unknown fields/revisions are null or omitted, never fabricated.

A refusal at a merge gate includes `merge.mergeGate` with `mergeStateStatus`
(the observed GitHub state, or null if missing or unrecognized), the refusing
`check` (`initial`, `recheck`, or `final`), the bound `pr`, `base`, and `head`,
and `observedAt` (when the provider read completed, in UTC RFC 3339).
This is the observation at the refused check, not a diagnosis of why GitHub
reported the state. `merge.reason` still carries the refusal message.

- Exit **0**: confirmed `merged`/`already-merged` plus `updated`, `already-current`
  or intentional `skipped-by-option` sync.
- Exit **1**: refused/unconfirmed `not-merged` or `unknown` merge; sync
  `not-attempted`. Parser errors exit **2** before any provider effect.
- Exit **2** after a valid invocation: confirmed remote merge but
  `awaiting-operational-sync`, `blocked` or `failed` sync. The remote success
  remains real; it was not rolled back.
- Exit **3**: confirmed merge but Kanban PR recording failed. The JSON retains the
  separate `merge` and `sync` outcomes, even if sync also failed. Follow the
  `kanban-pr-record` recovery command on stderr; do not retry the merge mutation.

### PR change-size breakdown

Every confirmed merge gets an informational, AI-free breakdown of what it changed;
it gates nothing. `pr_change_size.py` measures the base and merge commits with
plain Git (`-M -w -U0`, an isolated Git directory, no user or repository diff
config, and an empty attribute source), so the same commit pair always yields the
same numbers. Whitespace-only edits count nothing, renames are listed once instead
of as delete plus add, binaries and submodules count as files only, and non-whitespace
characters sit beside lines. Rows are categories (production, tests, supporting,
docs, release notes, shipped skills/prompts/scaffold, lockfiles/generated), each
split by language; lockfiles/generated stay visible but are left out of the headline
total. A diff over 20 000 files or 64 MiB is marked `truncated`, never silently cut.

The PR comment and app show character deltas like `+7.5k / −1.1k`. Counts below
1,000 are integers; larger counts use thousands to one decimal. Saved counts stay
exact. Task Details and [Done handoffs](kanban-workflows.md#plain-language-stop-explanations)
show expandable language rows in the chart and table.

A repository may override the built-in rules with `.pivan/change-size.json` in the
**merged commit**: `schemaVersion: 1`, ordered `rules` (`glob`, `category`, optional
`language`), `exclude` globs and an optional repo-relative `script` (`.py` or `.sh`).
The script receives the base and head SHAs, runs in a checkout of the merge tree with
a minimal environment, a 20 s limit, a 1 MiB output cap and (on macOS) no network, and
prints `{"schemaVersion": 1, "files": [{"path", "category", "language"}]}` for the
paths it reclassifies. An invalid rules file or a failing, slow, oversized or
malformed script falls back to the defaults and the result records
`fallback: {used: true, reason}`.

`task-pr-merge` (recording outcome in its JSON `changeSize` field), the remote-CI
observation (one provider lookup per poll, which also covers GitHub auto-merge)
and the `task-finalize` backstop each call `pr_change_size_record.py`. It stores
the result as the optional `changeSize`
field of the PR entry in `kanban.json` once per base/merge pair, then creates or updates
the single PR comment carrying `<!-- pivan-change-size:v1 -->`; the PR description is
never edited. The base is the merge commit's first parent, or `merge~N` for a rebase
merge that replayed N commits. A missing local checkout, an unfetchable commit or a
comment failure becomes a warning and leaves the record or comment for the next event;
it never changes the merge, finalize or monitoring result.

`awaiting-operational-sync` means a check before the local update found only
classified task-state changes. `sync.paths` lists the repository-relative dirty
paths. This result is immediate and does not change `HEAD`, the index or the
working files. If [Automatic workspace Git sync](integration-event-sources.md#native-git-sync)
is enabled for that workspace and can persist the changes, let it do so; otherwise
persist or resolve them through the normal workflow. Untracked files (including
locks), mixed or other changes still refuse, and dirt detected after an update
attempt is not reported as a wait.

For partial sync, preserve local work and reinvoke for the same provider-confirmed
already-merged PR once the reported primary issue is resolved. For an unknown
remote outcome, inspect that exact PR first; never blindly replay the mutation.
This command performs at most one merge request and no scheduled follow-up.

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

## Discover models for task sessions

Run `pivan-harness models` with no arguments from a live Pivan GUI session. It reads
fresh choices from the same native catalog as the New AI Session picker, without
starting a session or changing preferences. Exit 0 returns one compact JSON object:
`status: "ok"`, `models` (an ordered list of `provider/id` refs), `thinkingLevels`
(an object keyed by ref that holds only the models reporting selectable levels; `{}`
when none do), and `warnings` (partial-catalog notes; `[]` when none). No
authentication, request configuration or other per-model fields are included.
Disabled Claude Code adds neither models nor a warning; an unavailable enabled
source adds a warning when a partial catalog is available.

Use a ref with `task-start --model` for an operator-authorized Start, or pass it
unchanged as the `model` in a [guided Create override](task-create-session.md#public-helper).

Exit 1 returns `{status, message}`. `unavailable` means there is no compatible
channel or no usable catalog, or another read already occupies this session's slot.
`rejected` means the request was refused (for example, the session origin was
revoked). `unknown` means a response was not confirmed within the bounded read;
it is safe to retry this read-only command. Run from the current GUI session and
upgrade the app and runtime together if the capability is missing.

## Background guided Create session

Use `pivan-harness task-create-session --questionnaire` for unstated launch choices;
see the [questionnaire and answer mapping](task-create-session.md#launch-questionnaire).

`pivan-harness task-create-session --input <UTF-8 JSON file|-> [--request-id <32 lowercase hex>]`
requests an attendable background creator from a supported live GUI session, without
publishing a ticket or changing selection. Required input: existing `epicId` and
nonblank `idea`. Include an optional proposed `slug` when possible so the tab is
recognizable from launch. Other optional inputs include `taskType`, category lookback,
and independent planning and implementation overrides; autostart defaults off, implementation overrides require
explicit autostart true. See the [complete input/result/lifetime contract](task-create-session.md).
Exact-ID replay reconciles retained status; claimed/unknown is not started. Missing
capability requires matching app/runtime or manual New AI Session → Create task,
never an alternate launch API. Malformed caller JSON instead reports a safe reason,
line/column and serializer guidance before submission. Local read/encoding/validation,
channel and publication/outcome diagnostics are separate; publication may have occurred
on a local transport failure, so retain the exact request ID/input for reconciliation.
Local `rejected` diagnostics are not native launch rejections; result fields and exit
behavior are unchanged. Notification Open alone changes navigation.

`pivan-harness task-create-name --slug <slug>` sends a [temporary tab name](task-create-session.md#temporary-creator-name)
from the current guided Create session. It needs a compatible live creator channel
and does not change task state, publish or start work.

## GUI prompt helper commands

### `kanban-transition`

`pivan-harness kanban-transition <task-path> --phase <phase> --next-action "..." --evidence "..."`
moves stages (`implementation`/Coding, `validation`/QA, `delivery`/Review/PR; aliases `coding`/`qa`/`review-pr`) or sets operational presets that keep the saved lane. [Stage semantics](../src-tauri/harness-skills/.agents/skills/task/kanban-stages.md) own selection and non-authority. After `updated ...` it may print the advisory [checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751). Manual execution needs all of `--lane`, `--substate` and a canonical `--run-state` (`pending` or a missing run-state refuses). `done` keeps the stage with Done evidence pending; it is not lifecycle finalization, chain approval or launch.

`--bookkeeping --next-action "..." --evidence "..."` is descriptive only: it needs an existing valid schema-v1 record, `--lane`/`--substate` may only reaffirm current values, and it changes only `lastUpdated`, `handoffNextAction`, `handoffEvidence` and one appended same-lane transition (`--timestamp`, `--transition-note` customize it). It also works on a Done/Complete task whose checklist agrees (history reason prefixed `bookkeeping —`, attribution kept); Cancelled, Done-evidence-pending and disagreeing states refuse. It cannot combine with phase, run-state, outcome, resume-prompt, repository or PR flags, and grants no execution or close authority.

**PR identity.** PR writes need an explicit positive `--pr-number` and/or canonical `--pr-url` (`https://github.com/<owner>/<repo>/pull/<number>`); repository context alone never supplies one. Both must agree with each other and with the selected repository's existing PR, otherwise the write refuses before any change. Scalar updates are patches (omitted URL/state/CI/taskLink stay; URL-only derives the number; new PRs get null defaults). Scalar branch/PR flags need one `--repo` or the sole saved repository. Example: `--repo pivan --pr-number 959 --pr-ci success` updates only that PR's CI; `--pr-ci success` alone refuses. `--pull-request-json` needs `repository` plus all canonical PR keys (`number`, `url`, `state`, `ci`, `taskLink`); `--repository-json` needs a complete repository object and replaces PR membership/order (an empty list clears it). Duplicate identities refuse; legacy identity-less records stay untouched.

**Validation and writes.** Unknown root/nested keys are opaque JSON, kept across updates; they never grant actions or relax known controls ([compatibility limits](kanban-workflows.md#schema-v1-additive-compatibility-t1281)). Targets in another workspace refuse. Input and the complete candidate pass the canonical validator with the checklist's lifecycle profile before any write; missing records, newer schemas, malformed input and invalid candidates refuse without changing bytes. Writes use the task-directory writer lease, snapshot checks and atomic replacement; competing or stale writes refuse. Gates and Stop/Pause controls are preserved.

### `smoke-evidence`

`pivan-harness smoke-evidence --source-worktree "/absolute/source worktree" --task T0123 --task-path "$PIVAN_TASK_PATH" --label "Scenario" --screenshot "$PIVAN_TASK_SCRATCH/screenshots/proof.png" --analysis "Actual inspected UI state and pass/fail rationale"`
records inspected **local-only** evidence; it never stages, commits or uploads images. It needs the absolute source Git root and full canonical task/workspace identity (no task-ID lookup); relative inputs resolve in the source worktree. Screenshots must be regular non-symlink PNG/JPEG/WebP/GIF files up to 16 MiB inside that worktree or task scratch; others are copied atomically to unique names under task scratch `evidence/screenshots/`. Legacy root `screenshots/` records stay valid.

Inspect the image before writing `--analysis`, then copy the printed `Local smoke evidence: {...}` record verbatim into task state. It holds task identity, scenario, source revision/dirty state, image reference, capture/inspection outcome, analysis, timestamp, size/hash and a temporary-storage declaration. Images expire with scratch retention; the record stays valid. Malformed input refuses this command only. The session judges smoke adequacy; completion does not certify it. Deprecated `--repo`, `--head` and `--durable-ref` are accepted with a diagnostic but produce no links. `--dry-run` validates without writing.

Both commands ship in the package; the old source scripts are compatibility entry points only.

## PR metadata record

```bash
pivan-harness kanban-pr-record /absolute/workspace/epics/E0005-pivan/T1280-pr-delivery-soft-feedback \
  --pr-url https://github.com/eye1/pivan/pull/42 --pr-state MERGED --pr-ci success
```

Records or corrects one task PR's URL, state and CI in `repositories[*].pullRequests` and
changes nothing else. `--pr-url` is required and is the identity; `--pr-state` and
`--pr-ci` are optional patches, so an omitted field keeps its saved value. A new PR
record needs `--pr-state`. `--repo` (exact repository name) and `--feature-branch`
select the repository row when matching is ambiguous. Rows are never created.

It works on Done/Complete tasks without reopening them or taking an execution lock.
Scheduler (including `lastHeartbeat`), lane/substate, transitions, attribution,
`lastUpdated` and handoff fields stay byte-equal. Ambiguous rows, conflicting PR
identity, a task outside the selected workspace, a missing `kanban.json`, a
non-canonical URL and a concurrent or stale write refuse before writing. A failed
`task-pr` or `task-pr-merge` recording prints this command with the saved repository
selectors. Run it after the cause is fixed; it never invents a CI value.

## PR delivery disposition

```bash
pivan-harness kanban-pr-disposition /absolute/workspace/epics/E0005-pivan/T1280-pr-delivery-soft-feedback \
  --repo pivan --pr-number 42 --reason "Intentionally retain this PR for separate review."
pivan-harness kanban-pr-disposition /absolute/workspace/epics/E0005-pivan/T1280-pr-delivery-soft-feedback \
  --repo pivan --pr-url https://github.com/eye1/pivan/pull/42 --clear
```

This separate descriptive command sets `deliveryDisposition` to
`{kind: "accepted-unmerged", reason: "..."}` or removes that optional field. Exact
repository name and exactly one existing PR number or canonical URL are required;
missing/ambiguous targets and empty/malformed input refuse. No PR/repository is created.
It accepts canonical root task directories or their `kanban.json`, including already
Done tasks, without reopening or creating an execution lock. Only the selected PR's
disposition changes; scheduler, lifecycle/lane, Stop/Pause, grants, ownership, CI,
next action, timestamps and attribution remain unchanged. Existing transition and
bookkeeping flag combinations are not relaxed.

Selected-workspace/root admission, canonical validator, task-directory writer lease,
pre-write snapshot/identity comparison and atomic replacement are reused. Redirected,
foreign, competing and stale targets refuse without overwriting concurrent bytes.
The acknowledgement suppresses only that PR's Done/open unresolved-intent advisory,
never the persistent card badge or QA advisory. It grants no merge/start/close or
cleanup authority. [Feedback semantics and compatibility](kanban-workflows.md#recorded-pr-delivery-feedback-t1280).

## Managed Git operation records

All recorder work reads this storage/coverage core,
[reader/schema](#reader-and-downstream-producer-contract) and
[atomicity/failure](#atomicity-bounds-and-failure-semantics). Native adapter or lock
correlation changes add [native observations](#native-coverage-and-current-index-lock-observations-t1407);
helper interval changes add [helper-held locks](#helper-held-index-lock-intervals-t1408).
Coverage/attribution work also uses the [coverage matrix](#bounded-task-content-inspection-t1431).
For a single diagnostic lookup, read this core plus the reader contract; add the
relevant correlation/failure sections before interpreting unknown results or changing producers.

Managed CLI/Pi Git adapters record production diagnostics without enabling Redux
or performance logging. The canonical owner is `managed_tools.py` (the same
self-contained source ships in CLI, installer and native adapter layouts).
Native managed Git Command builders use this same recorder with producer `native`;
there is no Rust journal. This boundary does not claim coverage for external/absolute
Git, scrubbed PATH, or hooks where Git's own exec-path takes precedence. `gh` itself is not a Git record; actual adapter-routed Git children
are. Selection/version and repository-identity probes are not operations and do
not enter the caller's private Trace2 stream. Requested Git keeps its Trace2.

The store is `<selected-workspace>/.pivan-state-log/git-operations/`, or
`$PIVAN_STATE_LOG_DIR/git-operations` when explicitly routed. The shipped workspace
ignores `.pivan-state-log/`; synthetic/legacy workspaces must retain that namespace
ignore or explicitly route diagnostics outside their Git inputs. The default store
keeps its dot-named namespace because Spotlight skips hidden directories, so
record churn never reaches `mds`; a guard test fails if the store path loses its
only hidden (or `.noindex`) component.

The recorder skips an operation whose resolved repository (checkout, Git directory
and common directory) lies entirely outside the selected workspace, the
repositories root and the worktrees root (`PIVAN_REPOSITORIES_ROOT` /
`PIVAN_WORKTREE_ROOT`, else their Application Support defaults). Throwaway
repositories such as test fixtures in the OS temp folder therefore produce no
record and cannot evict useful ones. Git still runs unchanged; the skip is not a
store failure. Unresolved identities (unsupported routing, clone/init, non-repository
commands) are still recorded with their uncertainty. Pivan's harness pytest
sessions route their own store into session temp, so an inherited real workspace
is never written.

**Read-only queries are recorded only when they fail.** `read_only_query` in
`managed_tools.py` admits an exact allowlist of argv forms that cannot take a Git
lock under their actual environment: the inspection categories below except `diff`
(whose worktree refresh ignores optional locks), and excluding `log`/`show --output`,
`grep -O` and `describe --dirty`/`--broken`; `config` only in get/list forms;
`remote` with no subcommand, `-v` or `get-url`; `symbolic-ref` reading one name;
`branch` only listing or `--show-current`. It also requires optional locks to be
off: effective `GIT_OPTIONAL_LOCKS=0` (the adapter default) or `--no-optional-locks`.
Unknown options, aliases, redacted categories, an explicit caller value other than
`0`, a recorded parent (`PIVAN_GIT_PARENT_OPERATION`, including helper intervals)
and `helper-run` callers with pre-assigned IDs all keep the up-front record. A
qualifying query runs with no store transaction, identity probe or lease. Exit 0
or 1 writes nothing. Exit 128 or higher, a signal or a spawn failure writes one
terminal schema-v1 snapshot after the fact: identity is resolved then, the child's
PID/birth observed at spawn is kept, and no lease exists. Such a record describes
an ended process and is never a lock `candidate`; a lock-refused query becomes a
`historical-failure` reference. A still-running read-only query holds no lock, so
missing records for running queries lose no lock evidence. Every other command
keeps the up-front intent, live lease, running snapshot and terminal result.

No producer adds Git ignores/configuration or changes the target repository. No global discovery,
hooks, daemon, content logging or Git-lock mutation is introduced.

The shared namespace may already be owner-controlled 0755 (for example from
local-CI history) or 0700. Both recording and reading admit it only when it is
owned by the effective user, non-symlink and not group/world writable. Existing
namespace permissions and sibling history bytes are never changed. Fresh
namespaces are created 0700; the child `git-operations` must remain private 0700,
with files 0600, including when explicitly routed. Unsafe objects are refused,
not adopted or repaired with chmod.

## Reader and downstream producer contract

A stable reference is **physical store path + operationId**, not a PID or a task
copy of the record. One collision-resistant 32-hex operation ID identifies one actual Git process
or one attempted [helper index-lock interval](#helper-held-index-lock-intervals); never both.
Adapter-routed nested children receive distinct IDs and optional parent references.
Use the installed read-only single-ID route:

```bash
pivan-harness git-record <32-hex-operation-id>
pivan-harness doctor --json
```

`git-record` returns JSON `{availability: "available", store, record, observation}` and exit 0. Output is one compact line when piped and indented on a terminal or with `--pretty` (same document); `git-record --help` explains where IDs come from.
The additive `observation.terminalOutcome` is `observed` or `unobserved` from the saved
lifecycle, and `processActivity` is always `not-assessed`: a running snapshot does not
assert current liveness. Existing schema-v1 snapshots remain unchanged. Lookup returns
`{availability: "unavailable", reason}` and exit 1 for missing/expired/unsafe/
corrupt/unsupported records. Invalid IDs are rejected before lookup; reads create
nothing. Failure responses add a finite `category` and static `recovery` guidance
without raw exception text: `routing-unavailable`, `unsafe-storage`,
`permission-denied`, `storage-missing`, `storage-full`, `store-busy`,
`record-unavailable`, `recording-failed`, or `storage-io`. Existing `reason` fields
remain compatible. These fields also explain failures before a writable store or
health marker exists; they are current observations, not proof of earlier writes.
There is no unbounded listing/search API. Python consumers use
`read_operation(id, env)` with the same semantics. Consumers ignore additive
unknown fields; unsupported schema and missing required lifecycle facts are not
success. Native producers use this owner rather than a Rust journal copy; instrumenting
an adapter-launched process a second time is forbidden.

Schema version 1 snapshots contain:

- `schemaVersion`, `operationId`, monotonic `revision`, `producer` (`managed-adapter`, `native`,
  or `helper-index-lock`), closed `category` (unknown Git operations/options become redacted;
  helper intervals use `index-lock`).
- `repository`: physical `checkout`, `gitDir`, `commonDir`, active `index` path
  including `-C`, explicit Git/worktree directories and `GIT_INDEX_FILE`; observed
  device/inode facts where present, or explicit uncertainty reasons. A missing
  index stat is an observation, not ownership proof. Scoped helper-private child indexes use
  `scope: helper-private`, a SHA-256 `pathDigest` and available device/inode instead of the
  raw temporary path; they cannot match the real index interval. Unsupported routing and
  non-repository commands retain uncertainty rather than inventing a checkout.
  Clone/init destination operands and unknown aliases deliberately remain
  unresolved; their launch cwd must not be mistaken for a verified target.
- `launcher` and `git`: observed `pid`, `birth` (Darwin proc_bsdinfo timeval or
  Linux start ticks), `boot` (Darwin boot timeval or Linux boot ID), and unavailable
  reasons. PID/birth observations never assert current liveness; PID reuse and
  reboot require matching complete identities in any later observation.
- `context`: allowlisted available canonical `taskPath`, `sessionId`, `toolCallId`
  and explicit environment provenance, **not consent or authority**; nullable
  `parentOperationId`. Identifiers are 1–160 ASCII letters/digits or `_.:|-`,
  including Pi pipe-bearing call IDs; controls, spaces and oversized values are
  omitted at ingestion and storage projection. No transcript/receipt contents are copied.
  The production Pi delegate/native capture exports only diagnostic
  `PIVAN_GIT_DIAGNOSTIC_SESSION` / `PIVAN_GIT_DIAGNOSTIC_CALL` after capture,
  discarding receipt/invocation/owner capabilities before user code. The session
  is Pi's actual session ID, not the externally assigned RPC ID. Each delegate
  invocation clears inherited aliases; unsupported capture paths retain absence
  rather than another call's identity. Nested adapter children can inherit that
  invocation's facts. Legacy origin-session/call environment remains accepted
  for compatible producers when the diagnostic key is absent; neither namespace
  is authorization. Native background builders strip both namespaces.
- `intentAt`, `startedAt`, `updatedAt`, `finishedAt` Unix-second timestamps;
  `lifecycle` (intent, running, exited, spawn-failed); nullable observed `exitCode`
  or `signal`. Exited/zero means only that Git's process exited zero, not that a
  task, publication or higher-level transaction completed.

`OperationStore.begin` admits the sanitized intent and returns a writer holding a
lifetime lease. `writer.update(pid=...)` records observed start identity;
`writer.update(returncode=...)` records **only an observed wait result**;
`writer.close()` releases the lease without fabricating a terminal outcome.
Revision comparison plus exclusive admission prevents overwriting a different
operation or stale revision. Never infer safe-to-retry from a missing record.
The actual-process supervisor uses `writer.finish` for an observed wait/spawn
failure: at most four terminal persistence attempts, each with the unchanged
100 ms transaction admission and 20 ms between failed attempts (about 460 ms
lock/backoff budget, excluding filesystem IO/scheduling). It reconciles only an
exact attempted snapshot after uncertain replacement and retries its directory
sync without creating a new revision or child. An observed result can supersede
an unwritten start observation; an exactly replaced start can be reconciled first.
Conflicting revisions/unsafe records are not adopted or overwritten. Helper
interval updates keep their separate, non-retrying lifecycle.

<a id="native-coverage-and-current-index-lock-observations-t1407"></a>

## Native coverage and current index-lock observations

`managed_git_tools::command("git")` preserves native Command configuration and
streaming through the same signal-aware supervisor, using the already selected
backing executable. Native sync/manual/run helpers (`git_ops.rs`, `git_ops/sync.rs`),
diff/head reads (`git_ops/inspection.rs`), image object/size/streaming reads
(`git_image.rs`), workspace initialization (`workspace_ops.rs`) and task publication
checks (`task_created/publication.rs`) all join this boundary, and their read-only
queries follow the recorder's failure-only rule above.

The Git status scan (`list_all_git_changes`) is the exception: it is direct and
unrecorded. Discovery reads `.git` entries without running Git, and each repository's
status query runs the selected backing executable through
`managed_git_tools::direct_query()`, with no Python supervisor, no record, the
adapter `PATH` for children, `GIT_OPTIONAL_LOCKS=0` and the existing refusal of
redirected `GIT_DIR`/`GIT_WORK_TREE`/`GIT_COMMON_DIR`/`GIT_INDEX_FILE`. Scan errors
still reach the Git panel. Direct Git matches
in native test modules are fixture setup, not production bypasses. Selection and
identity probes remain intentionally unrecorded; unsupported/non-checkout commands
still receive a record with unresolved repository identity. No selected workspace
means the shared store is unavailable, not that Git did not run.

Native selected workspace routes the store without inventing task ownership.
Background/inspection remove inherited task/session context; publication checklist
checks explicitly supply the available canonical task. `gh` remains direct, with
ordinary records for actual adapter-routed Git children. Native errors may carry
at most eight compact store/ID references; lookups can be unavailable, expired or
unspawned, and references do not prove which operation caused a high-level error.
Each native reference is explicitly an attempted reference, with additive
`availability: unverified`, `reason: persistence-unverified` and bounded recovery
text pointing to `git-record` and doctor. IDs are allocated before spawn/persistence;
this sideband does not promise a record exists. No per-command health lookup is
added, and current healthy storage cannot retroactively verify a particular write.
Older consumers safely ignore these additive fields. No canonical record payload,
argv or command output is copied into that sideband.
Bounded retained error strings may omit a truncated sideband; missing provenance
always stays unknown.

Read-only native background snapshots optionally include `lockObservation`:
observation ID, start/completion times (Unix milliseconds), physical checkout and
Git-selected index/lock paths, presence (`present`, `absent`, `unknown`), optional
physical device/inode/type/time facts, candidate references and explicit reasons.
The observer never opens the lock, writes Git state, deletes a lock or scans
processes. It rechecks descriptor-relative lock/parent identity around correlation;
nonregular, inaccessible or replaced objects are unknown. Git resolves index
symlinks for locking: stderr can name an alias even when its target lock is the
actual blocker. Do not infer the physical lock from that string alone.

Holder inspection is currently **unsupported** on all platforms
(`holder-inspection-unavailable`). Matching checkout, physical Git-directory and
index routing plus a fresh PID/birth/boot match can identify a **candidate operation**,
not a verified holder or historical creator. External holders and crash leftovers
remain unknown. Correlation examines at most 2052 store entries, the newest 64
snapshots within a 100ms read window, and eight references from the last 15 minutes;
truncation, malformed/pruned records and lookup failure are explicit. It is not an
exhaustive search. Use the canonical single-ID reader for details.

Snapshot reads reserve native sequence before IO and discard obsolete root,
preference-generation or ordered completions. Existing status-completion/native
subscription/reconnect lifetimes coalesce observation, including while automatic
sync is Off, without a timer or mutation permission. The Git selector binds current
facts to checkout, reported index path and diagnostic time. Fresh matching absence
relabels the old failure as history without success, pending-path clearing, navigation
or suppression of newer ahead/network/other errors. Unbound/alias/older diagnostics
remain historical/unknown. Missing optional fields support older producers safely.
Helper intervals use the same canonical owner and never upgrade candidate correlation
into verified ownership.

<a id="helper-held-index-lock-intervals-t1408"></a>

## Helper-held index-lock intervals

The [Pivan-taken index lock](git-workflows.md#managed-git-mutation-locking) records one attempted admission in the same store, with
producer `helper-index-lock`, category `index-lock`, ordinary repository/context/parent
fields and a `helper` object. Its closed `purpose` is `content-status`, `content-commit`,
`task-finalize`, `task-finalize-dry-run` or `unspecified`; content purposes remain readable historical values, not current producers. Explicit caller task and available
session/call context are facts, not authorization. `helper.process` contains the helper's
PID/birth/boot; `git` remains unobserved. Each actual adapter-routed Git child keeps its
own record and scoped `parentOperationId`. A context-local copied environment is reset
on nested/exceptional exit; no process-global current-task assignment is made.

The initial `intent` precedes exclusive open where diagnostics are available. Only the
original successful open/fstat permits `helper-held` with `acquiredAt` and physical
device/inode. `helper-ended` records observed interval exit, `endedAt`, and independent
`outcome: returned|raised|unknown`. It has no Git exit code and never certifies content
commit/finalizer success: refused and finalized-partial finalizers can return normally.
`helper-refused` means open was observed failing (`release: not-acquired`), not held.
Older readers reject unfamiliar helper lifecycle states as unavailable, not Git success.

`release` is `unlinked` only after the original same-inode unlink succeeds;
`index-replaced` only after a historical content reconciliation's successful replace was
explicitly observed (that producer is retired); `missing` when the path vanished without that evidence; `replaced`
when the path names a different object; otherwise `unobserved`. No final snapshot is
success by default. Intent/open/fstat/recording remain separate effects: interruption
can leave intent with an actual held lock, or helper-held after release. Failed writes
stop further updates to that writer and use the existing bounded health marker rather
than guessing the missed acquisition or replaying effects.

Fresh helper PID/birth/boot plus acquired device/inode matching the current stable lock
observation permits only a candidate reference. There is no fresh live-descriptor
inspector, so verified-holder remains unsupported. Replaced objects, missing process
identity and PID reuse cannot inherit a helper candidate. Ended/refused raised intervals
may remain historical-failure references after absence; they cannot revive a current
warning, assert release, hide an ahead refusal or authorize cleanup. Helpers never add
provenance bytes, another lock descriptor/protocol, acquisition retry, lifecycle writer,
content publication or broader release authority. Original close/inode-check/unlink and
historical private-index reconciliation retain their actual effect facts; retirement never rewrites history.

<a id="bounded-task-content-inspection-t1431"></a>

## Cumulative managed coverage and explicit limits

| Surface                                                                                                | Canonical recording / attribution                                                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Managed CLI and Pi Bash actual Git                                                                     | One managed-adapter process record per actual execution, except read-only queries below                        |
| Allowlisted lock-free read-only queries (adapter and native)                                           | Not recorded on exit 0/1; one after-the-fact record on exit ≥128, signal or spawn failure                      |
| Native Git status scan discovery and per-repository status queries                                     | Not recorded; discovery spawns no Git, queries run the selected Git directly                                   |
| Inherited gh/hook/nested Git                                                                           | Separate child record only when actually adapter-routed; parent references where available                     |
| Native sync/manual execution and diff/head inspection                                                  | Same embedded recorder, native producer; background operations do not invent task ownership                    |
| Native image/object/streaming, workspace initialization, task publication checks                       | Existing native Command boundary; publication supplies its known task                                          |
| Content status/commit and finalizer/dry-run/refused/partial helper intervals                           | One helper interval across distinct Git children, explicit object/process facts and candidate-only correlation |
| Selection/version/internal identity probes                                                             | Intentionally excluded; no recursion or caller Trace2 pollution                                                |
| Repositories resolved entirely outside the workspace, repositories and worktrees roots                 | Deliberately not recorded; Git runs unchanged                                                                  |
| External Git, explicit executable, replaced/scrubbed PATH, hook exec-path bypass                       | No guaranteed record; missing provenance is unknown                                                            |
| Unsupported routing, absent context/start/boot/holder inspection, pruned/corrupt/full/unwritable store | Explicit uncertainty/unavailable; neither exhaustive tracing nor creator/release authority                     |

This is identified managed coverage, not OS-wide interception or historical incident
attribution. Rollback preserves readable records.

## Atomicity, bounds and failure semantics

A bounded cross-process flock serializes snapshot replacement/pruning; lifetime
per-ID leases prevent eviction of current writers. An up-front record writes three
snapshots (intent, running, terminal) because each is reader-visible: intent shows a
pre-spawn crash, running carries the PID/birth that lock correlation needs, and the
terminal snapshot carries the result. An after-the-fact query record writes one
snapshot and no lease. Snapshot bytes are written to a
private temporary file, flushed/fsynced, atomically renamed, then the directory is
fsynced where supported. Readers see an old complete snapshot or a new complete
snapshot. Interrupted intent/spawn/identity/wait/finalization leaves incomplete
facts; nonterminal snapshots mean **unknown**, not live. The rename is not atomic
with Git's effect or index-lock creation. Filesystem/OS fsync semantics apply;
unsupported directory fsync and lack of device-level full-sync prevent a universal
power-loss durability guarantee.

The private store is 0700, files 0600; descriptor-relative no-follow directory and
regular-file checks reject symlinks, FIFOs, hardlinks and unsafe permissions.
The same user can still alter their own files; this is not protection against
malicious code running as that user. Limits are 1024 record/lease pairs, seven-day
age, 16 KiB per snapshot (at most 16 MiB canonical bytes), 2052 directory entries
examined, one-ID reads and 100 ms transaction-lock admission. Capacity held by
active writers degrades diagnostics instead of blocking Git. Pruning first expires
old records, then reclaims successful inspection-class snapshots before useful
causal records; within each priority it reclaims the oldest `updatedAt` first.
A routine snapshot must be from a known managed/native producer, `exited`, exit
zero with no signal, and an allowlisted inspection category (`status`, `rev-parse`,
`rev-list`, `ls-files`, `ls-tree`, `diff`, `log`, `show`, `cat-file`, `for-each-ref`,
`merge-base`, `ls-remote`, `check-ignore`, `check-attr`, `check-ref-format`, `describe`,
`blame`, `grep`, `show-ref`). This is a retention hint, **not proof of read-only
Git effects or index-lock ownership**; even status can refresh an index.

Helpers (held/ended/refused), mutations/mixed-use commands, failures/signals,
spawn failures, abandoned/nonterminal observations, unknown categories/producers
and older schema-v1 records without producer classification retain useful priority.
No new record fields, raw argv/output, journal or unlimited pinning are introduced.
Live leases always win, including a completed inspection whose writer still owns
its lease. The existing shared count/byte/age/entry bounds are unchanged: useful
records may borrow the entire capacity, but a full useful set must lose its oldest
eligible entry to admit a new operation. A flood of useful or simultaneously leased
operations can still displace evidence or exhaust admission. No seven-day minimum
retention or exhaustive historical attribution is promised. Routine completed churn
recycles its own eligible entries instead of repeatedly evicting useful records.

Pruning may remove expired incomplete records but never rewrites them successful.
Orphan temporary snapshots/leases are reclaimable under the same transaction/lease
rules. Canonical single-ID lookup remains available/unavailable under the same
schema-v1 contract; missing/pruned/unwritten records never mean no effect.

Managed Git retains argument boundaries, cwd, inherited streams and process
group. The requested CLI/Pi child defaults **unset** `GIT_OPTIONAL_LOCKS` to
`0`, not merely its internal identity probes. This suppresses Git's optional-lock-aware
refreshes even for mixed/unknown commands without claiming they are read-only.
Git 2.55.0's worktree `diff` refresh path does **not** consult optional locks. Native
read-only comparison and working-diff safety queries additionally pass
`-c diff.autoRefreshIndex=false` before the command. Arbitrary agent/user Git argv
is not rewritten; callers needing a non-refreshing diff should use that scoped option.
Required locks/writes (including add/commit) are unchanged and held required
locks still refuse normally; no lock is deleted. Explicit environment values
(including `1`, `0` or invalid values) retain Git's semantics, and explicit Git
`--no-optional-locks` still wins. Native builders retain their existing explicit
`0`; an explicit caller Command environment override remains effective. This is
the narrow inherited-environment exception, not an argv/alias safety classifier
or a guarantee for an explicit opt-in to optional writes.

The adapter supervises once, forwards INT/TERM/HUP/QUIT cancellation and
reproduces observed child signals. Group-delivered signals already reach Git;
forwarding can also deliver the signal to the direct child. Uncatchable supervisor
death may leave a child running and always leaves its outcome unknown. There is
no replay or timeout added to the actual Git execution. Diagnostic probes alone
have independent one-second/output bounds and cannot consume stdin or hooks.

Diagnostic failures do not change Git's result or interleave messages into its
parse-sensitive stdout/stderr. A monotonic bounded `unavailable` presence marker
in this store exposes observed degradation via `doctor.gitOperationRecords` when
writable; it is advisory fault state, not a second operation history. Doctor
reports inaccessible/unsafe stores unavailable. A total storage failure may also
prevent that marker; readable-store availability is never a completeness claim or
proof that a missing operation had no effect. Finite terminal recovery improves
observed-result persistence, not guaranteed terminalization: permanent contention,
full/unwritable/unsafe storage or supervisor SIGKILL can leave an older intent or
running snapshot. That is an incomplete observation, never current liveness or a
synthetic exit. A post-replace sync failure may leave readable terminal bytes but
still degraded durability/health. No repair populates historical missing outcomes. Rollback may disable producers but
must preserve readable records.

<a id="investigating-unexplained-lock-leftovers-t1424"></a>

<a id="explicit-index-lock-inspection-and-recovery-t1706"></a>

## Explicit index-lock inspection and recovery

Passive background snapshots, `git-record` and doctor never delete locks. The
separate supported CLI first inspects an exact physical checkout:

```bash
pivan-harness git-index-lock inspect --checkout /exact/physical/checkout
# Read target, evidence, expectedEffect and limitations before confirming.
pivan-harness git-index-lock recover --checkout /exact/physical/checkout \
  --expect '<fresh confirmation from inspect>' --confirm-remove-lock
```

`git-index-lock --help` leads with this purpose and two-step flow before the limitations; JSON is indented on a terminal and one line when piped. Inspection is read-only and allocates no confirmation store. Its short-lived
confirmation (60 seconds) binds checkout, Git/common directory, active physical
index, parent and lock device/inode/type/ownership/metadata. Linked worktrees and
in-root alternate indexes use Git's actual routing, including physical index
aliases; exotic external indexes and symlink checkout roots refuse. A missing
index may be observed; unsafe existing indexes/locks (symlink/nonregular/hardlink,
foreign ownership or group/world-write) refuse. Lock age/size/content and absent
records never establish staleness. Task Start or past incident consent is not
confirmation for a current real checkout.

Recovery joins [managed Git mutation locking](git-workflows.md#managed-git-mutation-locking)
without waiting (its standard lock file may be created), re-resolves routing,
collects bounded current macOS exact-path `lsof` and process-name evidence, then
rechecks target/routing/index/lock identities immediately before descriptor-relative
unlink. Any current Git process conservatively prevents eligibility, even if it
might belong to another checkout; any holder, unknown/denied/timed-out/oversized
inspection, replaced object or stale confirmation refuses. Linux/other platforms
currently refuse recovery; real macOS evidence is required, not a simulated pass.
Inspection can still report actual absence without running a holder probe.

**Residual race limit:** these are current observations, not historical creator
proof or an atomic compare-and-unlink operation. Unmanaged writers do not honor
the managed flock; a replacement after the final identity check can race unlink.
Do not confirm while uncontrolled writers might be active. Confirmation explicitly
accepts this disclosed bounded observation limit, not permission to kill processes,
ignore unavailable evidence or remove an unknown/live lock.

JSON distinguishes `present`, `already-absent` (no mutation), `removed`, `refused`
and `partial`. It reports the target, evidence/time, limitations, mutation and reason;
recovery also reports independent canonical recording health. An uncertain unlink
is `unlink-outcome-unknown`, never rollback or invented success. Post-unlink arrival,
index change or failed postcondition yields partial, with no second deletion. A
recording-health failure is not an undo of the filesystem effect. Output/exit state
is not Git synchronization: there is no automatic retry, sync, reset, stash, process
termination or change to old records. Reinspect before a new independently confirmed
attempt.

## Canonical package layout

- `tools/pivan-harness/cli.py` — standard-library dispatcher and diagnostics.
- `tools/pivan-harness/runtime/` — installed Python/Bash implementation, including canonical `worktree_paths.py` root/segment resolution.
- `tools/pivan-harness/tests/` — portable pytest suite and fixtures.
- `/Library/Pivan/harness/` — installer-owned CLI/runtime copy.
- `/Library/Pivan/python/bin/python3` — Pivan-managed harness Python 3.12 entrypoint written by installer prerequisite repair.
- `/Library/Pivan/prerequisites/` — packaged setup helper, path guard and pinned requirements.
- `/usr/local/bin/pivan-harness` — collision-checked Pivan-managed launcher.

The unified installer refuses to replace a non-Pivan launcher. Upgrade replaces only a launcher carrying the Pivan ownership marker. The `/usr/local/bin` launcher is a user convenience, not a trusted privileged installer input; hooks execute only their own package-archive helpers.

### Migration from 0.1.33 and earlier

The new layout does not depend on `/usr/local/share` ownership or permissions.
Both PKGs validate the new root and existing payload destinations **before payload
extraction**, rejecting symlinks, unexpected owners, writable contents and allow
ACLs on ancestors instead of recursively chowning/chmodding existing trees. The
privileged ancestor chain must be root-owned and non-writable by other users.
A rejected destination names its exact path/reason and needs explicit administrator
review; do not change shared Homebrew directories to satisfy this check.

Migration provisions a fresh venv at its final `/Library/Pivan` generation path.
Legacy `/usr/local/share/pivan-harness` and `pivan-prerequisites` contents are never
executed, copied, moved, or deleted by the new hooks, including broken links and
Python-only shims. They remain unreferenced for explicit later administrator
cleanup. No compatibility shim is installed through the unsafe shared ancestor.

Upgrade app, launcher and runtime together with a **new unified installer**.
The support prerequisite PKG repairs only the new runtime: it does not retrofit
older apps or launchers that still select the legacy path. App-only rebuilds do
not deliver this migration. Downgrading to an old PKG restores its old path
contract and can reproduce the original shared-directory failure; it is not a
supported repair. `doctor` reports the installed version/path pairing.

Retrying a failed new-layout provisioning attempt preserves a previously healthy
new-layout entrypoint and builds a fresh generation; healthy repeats download
nothing. This is not a globally atomic app-plus-Python transaction: a failed PKG
postinstall may already have installed the new app/payload. Retry the compatible
installer after resolving the reported dependency/path failure. Alternate-volume
PKG installs are rejected rather than accidentally provisioning the startup host.

## Create epic

`pivan-harness create-epic <slug> --title <title> --kind initiative|ongoing --goal-file <path> --why-file <path> --scope-file <path> [--repo-catalog-file <path>] [--json]` creates a canonical remote-visible epic on `origin/main`. The slug is lowercase kebab-case without the `E000N-` prefix; the helper fetches and fast-forwards from explicit `origin/main`, allocates the next unused E-number, writes `epic.md`, an empty canonical `INDEX.md`, the matching README row, and optional `repos.json`, commits only those owned paths, pushes, and returns metadata.

Rich Goal/Why/Scope Markdown and the optional versioned JSON repo catalog must come from UTF-8 files. `--kind initiative` inserts the row under `## Initiatives` with `□□□□□□□□□□   0%`, `🟡 In progress`, and `0 done`. `--kind ongoing` inserts under `## Ongoing` with `0 done` and sets epic status to `🔵 Active — ongoing`. `git config user.name` supplies the `**Owner:**` metadata and missing identity fails before mutation.

Failure semantics are fail-closed: the helper requires the primary workspace checkout on `main`, no unresolved conflicts, no helper-managed README/target-path dirt, and no pre-staged unrelated paths. It validates generated artifacts before staging, rolls back local helper-created files on failure, tolerates unrelated untracked files without staging them, and retries bounded remote movement by reconciling with fresh `origin/main` and allocating a new E-number. Use `--json` for machine-readable `epic_id`, paths, commit, push state, and attempt details.

## Initial task stub status

`create-task-stub <epic-path> <slug> --title "<title>" --work-type "<type>" --area "<area>" [--json] [--allow-pending]`
publishes an ordinary task stub for complete expansion and finalized Not started
intake, including improvement tickets when the [intake guidance](session-launch-workflows.md#improvement-intake-and-historical-review) calls for one. Stubs are always Not started;
the inert `--status` option was removed, so any `--status ...` is rejected as an
unknown argument before publication locking, reservation, fetch, filesystem/Git writes
or receipt effects, even in E0001. Exit codes: 0 published, 1 failed, 2 pending,
3 uncertain (2/3 only with `--allow-pending`; finish with `--reconcile`).

Creation refuses missing or blank classification values before reserving an ID.
Use [task classification suggestions](#task-classification-suggestions) or choose
free-text values. The stub writes them verbatim into its original schema-v1
`kanban.json` with Dispatcher-managed/A3 Intake/Ready defaults, null scheduler/owner,
and optional `createdWithPivanVersion`. Planning-cost enrichment only updates an
existing record. Retries and reconciliation preserve the original classification;
reconciliation does not accept replacement values.
No implementation version is inferred at creation. See
[Pivan version provenance](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#pivan-version-provenance-t1502)
for deterministic version sources, Unknown and first confirmed implementation capture.

Ordinary publication retains helper-owned creator/UTC timestamp/navigation,
creating-to-finalized expansion, existing JSON result keys, receipts, retry budgets,
identity/recovery and unrelated-state protections. A receipt is publication, not
approval or Start consent; this command never starts a worker. Task-state sweeps
record friction only; explicit intake uses canonical creation without mandatory
layer/cost tables, calculator or joint approval. Qualitative layer guidance lives
in bundled `task/task-lifecycle.md`.

Existing Proposed records remain visible/inspectable and non-startable, with saved
approval requirements read from their own packets (the legacy `e0001-proposals.md`
helper is retired).
There is no automatic conversion or historical rewrite. Older installed helpers
may still offer the retired production mode; report that compatibility limit,
never patch installed bytes or use a manual-writer fallback.

Before reservation or task/generated-file effects, task creation fetches current
main and inspects every unpublished parent edge. Non-operational, mixed,
unreadable, empty/ambiguous or merge ancestry refuses, retaining unrelated local
bytes/staging. Clean and supported operational-only ancestry remain eligible under
the native local-ahead allowlist (not the broader pending-path policy); epic status
requires status-only diff evidence. Fetch/tracking-ref movement is independently
reportable even when no task is created. Before push, expected HEAD, original
parent and tracking snapshot are revalidated; push names the verified commit SHA,
not mutable HEAD. Lost snapshots retain partial task/commit effects for inspection,
never automatic rollback/replay. An unrelated concurrent commit cannot ride along.
If a rejected push follows pre-existing operational ancestry, reset/retry is refused
so those original commits cannot be discarded; retain the stub and inspect the
remote/primary state before explicit reconciliation.
See [retained-content recovery](git-workflows.md#retained-content-publication-and-primary-reconciliation)
for existing local commits; another task stub is not a publication workaround.

### Deterministic repair formation

The explicit Remote CI Repair UI uses narrow [app operations](app-operations.md#deterministic-owning-remote-ci-repair-t1545),
not a new agent command or guided LLM planner. It expands the complete ordinary
packet at this same canonical reservation/publication boundary, classifies it as
`fix` / `ci`, and validates it before exposure. Protected-run-v2 logical records bind canonical workspace,
provider repository/numeric identity and run/positive attempt/whole-run scope across
concurrent clicks, epic choices, pending publication and restart. An original task
receipt is neither required nor fabricated. Active epic/catalog/declared clone and
saved-CI setup are explicit destination gates; old feature/task-bound creation and
Start refuse. Complete immutable failure facts and conservative legacy/different-attempt
overlap prevent new owners from bypassing uncertainty. Unknown allocation/Start cannot
replay. Create-only remains Not started/no worker at the typed boundary; the current
report UI offers one explicit Create and start gesture after epic choice, through
ordinary native Start rather than synthetic guided provenance. Normal source setup/scratch/PR/CI/finalization bind the new task. Existing
nonexclusive resources are not adopted. Matching app/helper/UI is required; source
merge performs no installed update, historical migration or live repair.

## Task creation index-lock recovery

Canonical creation, publication and native managed mutation share
[managed Git mutation locking](git-workflows.md#managed-git-mutation-locking),
which owns the acquisition order, wait budgets, identity checks and crash release.
Acquisition precedes mutable admission. Unmanaged Git writers remain subject to the
existing refusal/preservation guards. This does not enable sync or change its
historical whole-index commit policy.

`create-task-stub` waits for an existing Git index lock **before** its initial
fast-forward, and retries confirmed acquisition contention during path-scoped
staging and demonstrably safe commit preparation. Increasing backoff uses one
10-second recovery budget shared by initial-sync waiting, staging, commit recovery
and all publication attempts. Ordinary Git/network operations have no new timeout;
`--max-retries` still controls remote-movement publication attempts. Merge, push
and cleanup commands are not replayed for index-lock errors.

Initial sync fetches `origin/main`, pins that commit, and resolves the index path
through Git (including linked worktrees). If its lock already exists, the helper
waits before attempting the merge, then revalidates HEAD, branch, fetched target,
index bytes and tracked/nonignored untracked worktree contents. Changes refuse
continuation rather than overwriting another writer's work. No lock means no
sleep or full worktree snapshot. A persistent lock fails before reservation: no
new task files, publication commit or receipt. Cancellation does not proceed to
later stages. A lock appearing after preflight can still make the single merge
fail; disappearance or matching stderr never authorizes replay. Failed merge
observation can include partial effects: inspect HEAD, index and worktree first.

Diagnostics identify the stage and recovery disposition (waiting/continued,
exhausted, unsafe/not eligible or uncertain outcome), preserving the original
command error. The index is shared by other workspace Git operations, including
Pivan native sync **when enabled**; contention does not require another ticket.
Without independent evidence the lock owner is unknown, not inferred from age
or ticket frequency. No Git lock is removed.

Commit recovery requires a complete private Git Trace2 record proving a native
index-acquisition failure during read-only preparation, before hooks, child
processes or index writes. Matching stderr or unchanged HEAD alone is insufficient.
Missing, truncated or unfamiliar trace events refuse recovery, as do ordinary hook,
permission and other non-lock failures. Configured hooks still run normally through
Git's path-scoped (`commit --only`) behavior; they are not disabled or replayed after
an uncertain result.

The helper checks staged paths, snapshots HEAD/ref, the Git-resolved index and
helper-owned file contents, and rechecks them after failure and waiting. Changed
inputs refuse continuation; native path-scoped commits also keep unrelated staging
that races the last check out of the task commit. Retry diagnostics go to stderr;
successful JSON and post-push task-created notifications remain unchanged.

Persistent contention fails nonzero without removing the Git lock. Let the owning
Git operation finish. If cleanup reports retained helper files, inspect the named
paths and repository state before retrying; retained files are not evidence of a
published task. Cleanup unstages only helper-owned paths and preserves unrelated
staged content. Ambiguous commit results or changed inputs retain helper files
without attempting cleanup: inspect HEAD, index and task files before retrying.
An existing local commit is not proof of remote publication. No lock-age inference,
automatic lock repair, or session restart is performed. Apply [installed-helper compatibility](#pivan-harness-cli-and-command-manifest).

## Task publication recovery

If the helper reports a notification failure after a successful push, follow
[creator coordination](git-workflows.md#creator-coordination); do not republish.
Select by retained evidence: [known-commit pending request](#opt-in-recoverable-pending-publication),
[precommit attempt](#original-precommit-attempt-recovery) or
[legacy failed push](#legacy-failed-push-recovery). Attempt recovery can produce a
pending request or verified receipt, so it also reads the pending contract. Shared
creation/publication changes read every affected path. Handoff consumers additionally
use [receipt/Start contracts](integration-event-sources.md#explicit-guided-task-publication-receipts);
none of these recovery paths supplies new execution consent.

## Opt-in recoverable pending publication

`create-task-stub ... --json --allow-pending` preserves the legacy invocation by
opting into an additive `publication` result. Exit 0 / `published` is verified
remote publication; exit 2 / `pending` is independently verified local preparation,
not success or Start; exit 3 / `uncertain` retains unknown effects/identity for
reconciliation. Pre-creation errors remain exit 1. Legacy calls keep their existing
result keys and behavior below. Older helpers reject the flag before task effects;
upgrade app/runtime/guidance together, never patch an installed participant.

The result retains exact task ID/path, creator/time, known commit, original failure,
remote observation and separate local alignment. Remote proof never requires
resetting an independently advanced HEAD, staging concurrent work or overwriting
preparation. Unknown commits are not safe pending. Exposed pending IDs never get
silently re-reserved or renumbered; collisions/divergence require explicit repair.

An immutable `pending-<commit>.json` request binds workspace/origin, task directory
identity and original result. Live native channels advertise a separate
`pending-capability.json`; standalone CLI retains requests in Git-local private
storage. Submission/unknown is creator-owned, not acknowledged delivery. Native
receipt reconciliation can submit one exact effect to the existing selected-root,
preference/generation/dev-gated Git owner and shared mutex. It never enables sync,
uses a second scheduler, rebases mutable main or pushes unrelated local descendants.
Off/unavailable/refused remains creator-owned and visible. A fsynced exact claim
precedes the push; unknown effects only observe the same request, never replay it.
Known refusal retains its result even if the provider later recovers.

Continue safe plan/spec/checklist preparation after exit 2, retaining `requestPath`.
After preparation use `create-task-stub --reconcile <absolute-requestPath> --json`
for fresh remote proof. Standalone CLI (no native origin) may explicitly request
one effect with `--publish-pending`; native-origin requests must use their existing
admitted native owner, not that flag. Reconciliation never allocates an ID, resets
files or creates a worker. Only fresh exact-commit ancestry plus retained identity,
regular artifacts and a unique INDEX row emits the original publication-v1 receipt.
A pending request/claim is never that receipt, a success notice or task-start consent.
Persistent provider/protection/identity problems remain affected-action gates;
retain safe planning and report the exact owner/request and next action.

## Original precommit attempt recovery

The packaged descriptor's additive `creationAttempt: 1` identifies producer support.
With `--allow-pending`, an immutable `attempt-<uuid>.json` binds the allocation,
origin/workspace, creator/time and admitted/base objects **before directory exposure**.
Separate bound/prepared records retain device/inode and initial regular artifact
SHA-256 proof before summary generation. Records use a bounded `creation-attempts/`
child of private origin/Git-local storage (not the native pending/receipt scan root),
16 KiB limits and 64 attempts per origin; immutable fsynced writes never replace an
existing identity. A crash before binding/content proof remains uncertain.

Precommit interference returns exit 3 with `attemptId`/`requestPath`, null commit and
original failure, preserving helper and foreign bytes rather than cleaning exposed
preparation. Run the same `--reconcile <requestPath> --json` in the originating session;
no extra operator message is needed solely for routine recovery. This route observes,
never reserves/renumbers or pushes unknown history. Fresh remote/local Git proof must
identify one original added task object matching the recorded initial bytes, safe
operational ancestry, directory binding and current creation identity. An unrelated
manual ticket, changed original artifacts, replaced directory or ambiguous history
refuses; matching title/path/creator alone is insufficient.

An uncommitted attempt stays uncertain. A proven safe local commit becomes the existing
commit-keyed pending request only with the original admitted parent and helper-owned
changed paths. A generic commit containing unrelated operational work is not new push
authority; it can only be observed after independent publication. Native owner admission
is unchanged. A busy child exclusion returns exact known identity with `not-admitted`;
a later normal native snapshot may retry only without a retained claim. Native child
acquisition never waits across a stale root/preference/generation admission. An independently
published matching object emits the unchanged same-origin publication receipt while
preserving preparation, original failure and separate local alignment. Attempt records
are not native pending requests, consent or receipts; native readers see only the
existing known-commit protocol. Unknown claims never replay. Older helpers cannot
recover these records; [installed-helper compatibility](#pivan-harness-cli-and-command-manifest)
applies without historical-ticket migration.

## Legacy failed-push recovery

After a failed push, `create-task-stub` fetches fresh `origin/main` and checks
whether it contains the exact attempted commit. If the task still retains its
creation identity, required artifacts and generated INDEX row, recovery returns
the original task ID/path/commit, even on the last allowed attempt. A retained
descendant fast-forwards normally without regenerating newer task state. Success
keeps `push_status: pushed`; the attempt reports `already-published` and the
verified remote commit. Receipts keep the original publication commit as event ID.
Notification failure remains a warning, never a reason to republish.

A reconciliation failure retains the original push error plus the task path,
local commit and last observed remote commit. These diagnostics distinguish a
retained local commit from verified remote publication; do not blindly rerun the
whole invocation after partial or uncertain effects.

Unknown fetch/ancestry, removed/replaced task artifacts, changed local task or
summary files, and failed reconciliation stop with retained-path/commit diagnostics,
no receipt and no new reservation. Inspect that evidence before retrying; the
retained commit alone does not prove publication. Verified unlanded remote movement
can retry only with unchanged owned paths and no concurrent staging, using checked
Git reconciliation rather than directory deletion. Exhaustion retains the attempted
commit/files. Unrelated edits are preserved; overlapping changes refuse recovery.
This is failed-push recovery within one invocation, not cross-invocation request
deduplication. Normal installed delivery requires a later compatible installer.

A verified recovered receipt can feed [opted-in guided handoff](integration-event-sources.md#opt-in-verified-implementation-handoff)
with its original publication ID; recovery itself grants no launch consent.
A manually/externally persisted ticket without that same-origin receipt is refused
as `publication-missing`, not adopted or republished. Inspect recorded Kanban/session
evidence, Resume a preserved session, or use normal Kanban Start only after proving
no worker started. Never copy receipts, clear claims, or blindly retry an uncertain
launch. Missing/unsupported capability requires a coordinated app/runtime upgrade
(or supported manual recovery), not another launch API.

The `task-ready` command is retired and refuses without effects. A creator may use
`task-start <task>` for optional early handoff, not to enable autostart. The app’s
handoff and its read-only `task.ready-verify` operation retain the shared verifier.
`origin-channel-missing` means the creator
handoff channel is missing, not that an existing worker lacks authorization. Preserve
the refusal and reconcile the exact recorded session and current controls; manual
Kanban Start is only for established absence of a worker. Never fabricate channel
evidence, clear claims or relaunch to reauthorize an already-started session.

Guided `task-start` helper refusals preserve `status` and
`message`, adding fixed `reason`, `stage`, and `recovery` strings. Stages are `origin`,
`capability`, `publication`, `target`, `sync`, or `handoff`; recovery is `inspect-kanban`,
`upgrade-app-runtime`, or `inspect-session`. These are safe diagnostics, not consent
or incident-root-cause proof. Unknown internal/malformed failures use a sanitized
fallback; native outcome objects and operator-message authority remain unchanged.
Expected rejection remains nonzero at task-start, while unknown remains unknown.

## Trace append

`pivan-harness trace append <trace-path> [--note <text>] (--bullet <text>... | --body-file <path> | --stdin)` appends one canonical entry to a `trace.md` inside the selected workspace. A task trace must already exist. An epic trace, exactly `epics/<E####-…>/trace.md` beside an existing `epic.md` (neither a symlink), is created exclusively on its first append with a back link to `epic.md` and the heading `# Trace — <EPIC-ID> epic`; every other missing target is refused. The heading uses the machine's current local minute (`### YYYY-MM-DD HH:MM`) and includes ` — <note>` only for a supplied nonempty single-line note.

Cockpit Trace and editor trace preview recognize both named and timestamp-only headings as separate entries and render them newest-first (later source entry first for equal timestamps). Date-looking headings in fenced code examples remain markdown content; presentation never rewrites the trace.

Use repeated `--bullet` values for simple single-line text. Prefer explicit `--stdin` with a single-quoted heredoc for rich Markdown, without an intermediate narrative file:

```bash
pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin <<'TRACE_BODY'
- Reviewed `symbol`, literal $HOME and $(not-a-command), quotes ' " and a | b.
- Result: conclusions live in task/PR files; supporting raw artifacts stay in scratch.
TRACE_BODY
```

Exactly one of the three modes is required. `--stdin` reads the complete stream until EOF and decodes UTF-8 independently of locale; no other mode reads stdin. Both stdin and UTF-8 `--body-file` require each nonblank line to be a nonempty canonical `- ` bullet. Blank lines are ignored, CRLF is normalized like file input, and accepted bullet content is preserved. Repeated bullets and existing body-file callers remain supported.

The helper validates only the target and new entry. It preserves existing bytes, does not parse or repair historical content, and appends the actual current local minute even when an older clock value follows a later historical timestamp. Invalid paths, notes, modes, bullets, body lines, UTF-8 or input-read failures reject before append, with no partial entry from a malformed later line. No shell evaluation or automatic scratch-file fallback occurs. After `appended trace entry`, an In-progress Kanban task also gets the advisory [checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751) progress line (no warning).

Workspace guidance must use `--stdin` only after compatible runtime/guidance adoption: installed `trace append --help` must expose it. Source/copied-package proof is not installed readiness and grants no install/restart. Older helpers retain safely quoted bullet/file transport; never patch installed bytes or rewrite historical packets to adopt this preference. Necessary legacy transport is not a new evidence report.

## Retired terminal evidence command

The `terminal-evidence` command is retired and refuses without effects. Existing
`terminal-evidence.json` / `terminal-readiness.json` files are plain history that
nothing reads and completion does not depend on; validation, smoke and delivery
evidence belong in the task trace and PR.

<a id="explicit-workspace-maintenance-publication-t1740"></a>

## Explicit workspace maintenance publication

`workspace-publish` is explicit managed persistence for operator-approved exact-path
maintenance in the selected primary workspace. It needs no task, task lock,
worker, feature worktree or PR. The conversation-aware agent owns approval and
maintenance suitability; edit or install approval alone is not publication approval.
File extensions/keywords are not authorization. Maintenance includes an existing
custom skill/package installed as supplied, scripts and dependency metadata
included: name each file with `--path`; regular and executable files keep their mode.
Developing or changing source/scripts/config/workflows and policy/safety/visibility
decisions keep their task/PR and independent safety gates; publication never
authorizes running the installed scripts.

```bash
pivan-harness workspace-publish --message "Approved reference maintenance" --path epics/E0005-example/content/reference.md --path epics/E0005-example/content/.gitkeep
pivan-harness workspace-publish --observe <full-original-sha>
pivan-harness workspace-publish --resume <full-original-sha> --path epics/E0005-example/content/reference.md --path epics/E0005-example/content/.gitkeep
```

Repeat `--path` for concrete literal files, never directories/globs; use
`--path=-leading-name.md` for a leading dash. Spaces, Unicode and pathspec-looking
names are literal. Selection uses the **whole working file**, not just its staged
portion. Both rename endpoints must be approved. A repeated selection already equal
to HEAD (including an already deleted missing leaf) is a no-op, not a new commit.
Unselected index entries and staged/unstaged/untracked bytes remain intact; ignored
artifacts, symlinks/unsafe parents, nested Git roots and selected hidden index flags
refuse. A temporary HEAD-based index creates the selected tree; a separate copy of
the original index reconciles only selected entries after verified commit success.
Private indexes live only in the admitted Git directory for this bounded Git
interval; they are not task attachments or a shared mutable compiler cache.

Admission requires a physical primary `.git` directory, existing main HEAD, no
merge/rebase/unmerged state, safe Git environment/metadata, one matching origin
fetch/push URL and **HEAD equal to actual remote main**. Every unpublished ancestor
refuses, even operational-only history; this command never imports automatic-sync
eligibility. Native/task helpers share the common-directory mutation flock; the
real index lock remains held through commit, push and readback. Target/HEAD/index,
selected inputs, URL and remote ancestry are rechecked around effects. Same-user
unmanaged processes are not universally serialized; detected interference refuses,
not rollback. Ordinary hooks, non-force Git and provider protections remain intact.
Automatic sync admission/preferences are unchanged; explicit publication works
with automatic sync Off and never asks background sync to finish a partial result.

`workspace-publish --help` gives the purpose, approval responsibility, publish/observe/resume examples, result states and exit codes; JSON is indented on a terminal and one line when piped. JSON results carry `state`, `commit`, `paths`, `localCreated`, `pushAttempted`,
`indexReconciled`, `remote`, `ref`, `operationIds`, `failure` and `nextAction`:

- `no-op`: no commit/push created. `pathProvenance` lists each selected path's
  last-changing historical `commit` (full SHA), `subject` and `remoteConfirmed`;
  `nextAction` summarizes them. Confirmation follows from the admitted HEAD matching
  actual origin/main, not a tracking ref. Missing history or diagnostic failure gives
  null fields and an unavailable message. The top-level `commit` remains null; history
  does not prove approval. `refused`: no admitted publication effect.
- `local`: a local commit exists but a later safety/reconciliation step refused.
- `pending`: remote observation does not confirm the original commit; retain the
  original failure (e.g. a rejecting hook), SHA and ref.
- `unknown`: an effect/remote readback could not be settled. This never means no
  commit or safe-to-retry. Timeout settles the owned process group without claiming
  rollback; a kill/interruption can still leave private state or locks to inspect.
- `published`: actual remote main equals or demonstrably contains the original
  commit; a preceding client failure remains a separate fact. Exit 0 is only
  `published`/`no-op`; other structured outcomes exit 3. Invalid arguments exit 2.

New commits carry a unique `Pivan-Workspace-Publish: <id>` trailer, not an approval
ledger. After interruption inspect HEAD/history and the original
[managed operation records](#managed-git-operation-records); observe the full original
SHA before retrying. `--observe` performs no commit/push or index reconciliation.
`--resume` requires a marked single-parent commit, exact original changed paths,
unchanged local HEAD, and remote still equal to its parent; an already-published
commit returns confirmation without another push. Recovery never creates a duplicate
commit. Remote advancement/divergence, missing ancestry/records, changed inputs or
foreign locks require exact reconciliation, never reset/stash/history rewriting,
force push, hook suppression or lock deletion. Missing records prove no absence of
effects. Recovery preserves the current index: an interrupted original selected-entry
reconciliation can remain unfinished even after remote confirmation. Inspect it
without discarding newer staging. This is a bounded recovery interface, not a second
Git scheduler, approval store or task-content replacement.

This exception grants no manual protected/base push or protection bypass. A provider
refusal is real; use a separately authorized normal route when necessary. Source
and fixture evidence do not prove live authentication, service protection acceptance
or installed adoption. Apply [installed-helper compatibility](#pivan-harness-cli-and-command-manifest)
when older runtimes report unavailable; no manual-main fallback is permitted.
Retired task-content and local-only artifacts remain unchanged.

## Explicit local task-content commits

```bash
pivan-harness task-content status /absolute/workspace/epics/E0005-example/T0001-example
pivan-harness task-content commit /absolute/workspace/epics/E0005-example/T0001-example
```

Retired and handled inside the CLI dispatcher, not listed as a command;
this compatibility heading and both command spellings remain for old callers. Both return exit 3 with `RESULT: retired` and the canonical primary
workspace `artifacts/<epic>/<task>/` destination. They do not inspect attachments,
copy/migrate files, create directories, commit, reconcile staging or use the network.
A retirement response is not successful persistence. Invalid/aliased targets refuse.

Use [retained artifacts](workspace-artifacts.md) for all new task attachments,
including small text and submitted images. Ordinary artifact writes and close need
no content commit, feature worktree or PR. Root operational state and deliberate
source/tracked migration delivery keep their existing policies. Legacy content stays
readable; no automatic migration/deletion or operational eligibility expansion occurs.

Existing local-ahead content commits are still real history, not operational state.
Use the [reviewed ancestry-preserving reconciliation recipe](git-workflows.md#retained-content-publication-and-primary-reconciliation)
only under its explicit scope/ownership gates. No automatic reset, stash, push or
reclassification is introduced. Historical command results and partial effects remain
unchanged; an older installed runtime can still produce local commits until separately
authorized compatible adoption.

Matching installation is required. Source/package tests do not upgrade the app;
contributors can use `python3 <source>/tools/pivan-harness/cli.py --workspace
<workspace> task-content ...` on disposable fixtures. Do not patch installed bytes,
rewrite historical packets, or infer install/restart/release authority.

## Categorized task scratch

`task-scratch path <task> [--create] [--category evidence|disposable]` resolves
canonical scratch or its finite category children. [Scratch allocation and recovery](task-scratch.md#explicit-recovery-and-disposable-categories)
owns private creation, proof/refusals, task-inode coordination, bounded contention
handling and mixed-version adoption; root exports/source aliases remain compatible.

`task-scratch import-input-images <absolute-task> --image <absolute-path> [--image …] [--json]`
imports the supplied images into that task's registered `evidence/input-images/`.
Pass literal manifest paths, once per image. The command refuses noncanonical,
symlinked or non-regular inputs, or destinations it cannot prove ignored and
untracked in the workspace Git index. It uses safe, exclusive filenames, reuses
an identical collision after readback and chooses a fresh name for different bytes.

Each verified copy reports its source, destination, link relative to the task
folder, byte count and SHA-256. The default output includes Markdown links; `--json`
outputs an array with `source`, `destination`, `link`, `size` and `sha256` fields.
Stop on a nonzero exit: stderr names the blocker, and output reports only earlier
verified copies, which remain in place. The command verifies bytes, not image
meaning; it does not edit task files or establish readiness. See
[submitting guided Create images](task-scratch.md#explicit-recovery-and-disposable-categories).

`task-scratch preserve` is removed; select necessary failed/reproduction data into evidence with its purpose instead.

`task-scratch hygiene <task> [--json] [--recovery-justification <JSON>]` is bounded read-only exact-task inspection. Exit 0 allows warnings, 2 identifies positively proven substantial generated misplacement, and 3 reports unknown/incomplete scope or proof, not a blanket close veto. It never allocates, follows source aliases, clears historical markers or cleans data. See [warning-first hygiene](task-scratch.md#warning-first-pre-close-hygiene) for advisory rebuildable-bulk placement warnings, Cargo/Node tree and corroborated Mach-O exact-member group proof, shared budgets, placement-separated accounting and invocation-scoped recovery bindings. Declared binary hashes are not independently verified byte equality; unsupported or incomplete proof remains nonblocking unknown.

## Storage cleanup report and removal

`storage-report [--json] [--top N]` is the read-only report behind the [Files storage cleanup wrench](workspace-browsing.md#files-storage-estimates). It writes no files, stamps, locks or journals; it takes only the shared workspace admission that other inspectors use.

- **Scope.** The five categories match the Storage footer: Main repos (only ignored, untracked `target`, `node_modules`, `.next` and `dist` subtrees; a busy `target/` is split into its children), Worktrees, Artifacts, Disposable scratches and Other scratches. Task files (`epics/`) are excluded. Roots are the selected workspace plus the configured repositories and worktree roots.
- **Items.** Each has `path`, `category`, `kind` (`worktree`, `task-scratch`, `scratch-bulk`, `unowned-scratch`, `build-output`, `artifact`, `shared-tool`), `allocatedBytes`, `complete`, `owner` (epic, task, status, Closed at, age) or `unowned` (`no-epic`, `no-task`), `verdict` (`candidate` or `kept`), `reasons` and `inUse` (process IDs and commands from one `lsof` pass, or `unknown`). Each category lists the top N candidates and large kept items (default 5, at most 50).
- **Verdicts.** Worktrees need a terminal owner proven by their ownership receipt, a Closed at older than `effectivePolicy.worktreeSeconds`, a clean checkout, merged proof (the remote base contains HEAD, or a merged PR has that head) and no process use. Task scratch needs a terminal owner that passes [manual activity protections](task-scratch.md#activity-coordination-and-manual-separation): rebuildable bulk inside it (`node_modules`, `.next`, `target`, `dist`, `build`, `DerivedData`, `*.app` bundles, Python venvs and Cargo homes with a registry directory and package-cache marker) qualifies immediately, `disposable/` after its expiry and the rest after the evidence expiry. Unowned entries of the workspace scratch root (`scratch.noindex/`) qualify when no process uses them; Pivan's own state there is always kept. Artifacts listed in `artifacts/README.md`, or containing a listed entry, are kept as shared resources. Children of the hidden `.tools/` root are reported under Artifacts with kind `shared-tool` and are always kept ("shared tool environment in .tools/").
- **Gain.** Per-category and overall `gainBytes` count each candidate inode once and exclude artifacts and inodes also held by kept items. Allocated bytes are not reclaimable bytes.
- **Bounds.** Traversal is no-follow and same-device with per-item and total time and entry caps. A capped item is `complete: false`, listed in `incomplete[]` and shown with `+`; its size is a lower bound, never a complete total.
- **Closed but untracked worktrees** lists Done or Cancelled owners' worktrees that scheduler retention does not track or will not remove, with its reason.

Exit 0 on a report, 1 when the report cannot be built, 2 on usage errors. JSON carries `schemaVersion: 1`.

`storage-remove <exact-path>... [--dry-run] [--json]` removes only the exact paths named, each checked fresh with the report's classifier. It is the narrow operator-named exception to [scheduler-owned disposal](task-scratch.md#activity-coordination-and-manual-separation) and changes no retention period; there is no override flag.

- **Admission.** A path must be absolute and normalized (no globs, `..` or trailing slash), inside a resolved root, with no symlinked component and on its root's device. Roots and category roots, `epics/`, Git metadata, files tracked by the workspace, Main repos checkouts, epic scratch containers, Pivan's own scratch state, `artifacts/README.md`, listed shared artifacts and their ancestors, and everything in `.tools/` are kept. A target must still be a report candidate, contain no linked worktree (or, outside task scratch, nested repository) and be fully traversable within bounds.
- **Effects.** Under the workspace admission and the maintenance directory (a running retention sweep refuses), and for task scratch also the task's scratch lease, the command re-verifies the candidate, process use and the identities of the target and its ancestors. It then takes the [storage-change lease](git-workflows.md#maintenance-and-shared-store-coordination): ancestors shared, the measured root exclusive (both nonblocking), a same-owner writable check, an mtime advance of at least 1 ns and `fsync`, held through the effect. When the target is itself a measured root, its container is stamped. Worktrees go through the confirmed worktree-only removal (non-forced `git worktree remove`; branches, refs and scratch stay); everything else through descriptor-relative no-follow removal from the pinned parent. Lease contention or a changed identity keeps the path with no effect.
- **Result.** Each path is `removed`, `kept` (with reason), `partial` (error and what survives) or `absent` (never counted as removed); removed paths name the stamped measured root. `df` free bytes before and after are reported for affected volumes. `--dry-run` runs every check up to the lease and reports `wouldRemove`, with no lease, stamp or effect. Exit 0 when everything was removed, absent or would be removed, 1 when anything was kept or partial, 2 on usage errors.

## Attributed task completion

`task-finalize --capabilities` reports supported attributed lifecycle semantics.
`task-finalize <task> --close-authorized [--judgment <explanation>] [--next-action <text>]`
records the operator/authorized session's acceptance without certifying evidence,
checked boxes, PR state or worker success. It preserves original observations.
On a Kanban close it clears `ownerSession`. For an active dispatcher state it retains the prior scheduler once in `historicalExecutionEvidence`
and sets only `scheduler.runState` to `idle`; other scheduler states are unchanged.
New checklist attribution goes in the final Notes section, which is created if absent;
existing Notes content and already-Done recovery remain unchanged.

The capability `"nextAction": "caller-supplied"` advertises `--next-action`. It writes
nonblank text verbatim to `handoffNextAction` in the same Kanban write as the Done move,
including recovery of a missing Kanban close. Omit the option to preserve the saved
next action. Once the Kanban close is recorded, repeating the saved text leaves the
close unchanged and can still recover pending tails. Different text refuses before
writing; use `kanban-transition --bookkeeping` for later corrections. The option
requires `kanban.json` and cannot be combined with `--resolve-closure`. The close
transition records the supplied action so concurrent CI observations can distinguish
it from an unrelated edit.

`--dry-run` evaluates the same refusals with no lifecycle/enrollment/acknowledgment effects.
`--pr-json` is optional metadata for the separate post-completion base-CI enrollment tail, not admission.
Finalized and partial summaries (including already-Done recovery and successful dry runs) print `Friction entries: N` using the card and Cockpit rules: ignore fenced examples, print zero for missing `friction.md` and `unavailable` if it can't be read. The count never gates close.
After the `RESULT:` block, an In-progress Kanban task gets the advisory [checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751),
read before lifecycle is written; it never gates completion or changes the exit code.

The checklist owner co-persists `Closed at` / `Closure ID` with a new actual closure,
including non-Kanban tasks. Repeated close or tail recovery preserves it;
[reopening](#reopen-a-done-task) removes it so the next close records a new fact.
Kanban projects the same instant. Legacy already-terminal
close never fabricates a current timestamp. Explicit
`task-finalize <task> --close-authorized --resolve-closure` records only a provable
committed historical owner instant, preserving original attribution, status, board,
locks and tails; no cleanup, summary update or native acknowledgment occurs. Missing,
conflicting, future or unavailable evidence refuses. Commit the owner evidence before
retention. See [diagnostics and safe legacy actions](task-scratch.md#scratch-closure-diagnostics-and-explicit-legacy-resolution).

Completion acknowledgment reads task Kanban metadata with an explicit 1,048,576-byte
encoded budget, separate from original 16,384-byte Python context/binding records.
Shared-start request/snapshot publication retains 262,144 bytes and checks encoded
payload/replay sizes before publication. Actual reads stop at cap plus one sentinel
and refuse excess before parse; larger histories never manufacture completion authority.
See [record budgets and matching adoption](task-successors.md#encoded-record-budgets).

For each new close attempt, including dry-run, the finalizer runs [warning-first scratch hygiene](task-scratch.md#warning-first-pre-close-hygiene) once before lifecycle writes. Only positively proven substantial generated misplacement without justified recovery adds a refusal; ordinary warnings, unknown proof and incomplete/failed inspection do not certify or veto completion. Optional `--recovery-justification <JSON>` binds selected current reported trees or exact executable-member groups and their retained purposes, not an enclosing directory, blanket waiver or persistent bit. Group selectors/snapshots bind the complete current membership, identities, placement and observed build/provenance; unrelated positive misplacement still refuses. Prior accepted Done/tail recovery and `--resolve-closure` skip hygiene; closure clocks and independent gates are unchanged.

The finalizer checks canonical task identity, supported mutation shape, writer ownership
and concurrent changes. The completion owner retains exact primary/main Git-root,
HEAD/index, active-operation/conflict and real index-writer safety, with fresh rechecks
before lifecycle persistence. It no longer inventories or enforces cleanliness of task
`content/`. Dirty legacy attachments and artifact edits do not force publication;
close never commits, pushes, migrates or deletes them. Other tickets' dirt, unrelated
staging and ahead/unpushed commits do not alone veto completion. Unsafe Git state,
foreign task locks and competing writers still refuse their affected action. No remote
or evidence certificate is added. It atomically replaces individual files, not an entire transaction.
`RESULT: finalized` (exit 0) reports completed lifecycle/tail; `finalized-partial` (exit 2)
reports persisted lifecycle plus a named unresolved independent effect. Pre-write
representation/ownership failures report no completion. Inspect partial effects before
retry; preserve worktrees and actual failure history. Done grants no merge/start/cleanup.

Already-Done recovery uses the same explicit `task-finalize <exact-task> --close-authorized`
operation after the reported refusal is resolved under current controls/ownership.
It retains original acceptance and reports `Lifecycle preexisting`, newly written
lifecycle, completed tails and the pending/refused tail separately. Typed remote-CI
lock busy retains `finalized-partial`/exit 2 and prints the exact recovery command,
including supplied PR metadata. Wait for the holder to release, inspect current
controls/ownership, then explicitly recover; there is no automatic retry or lock
replacement. Recovery preserves closure ID/time and immutable request identity.
Base enrollment alone never retires an observed queued/running feature contract;
provider-proven successful retirement remains separate. A recovery refusal
never reports the prior accepted lifecycle as absent. Repeated completion does not
append another acceptance/current-lifecycle close or rewrite completed native publications;
a missing/foreign native binding remains a separately refused tail, never backfilled.

The [Kanban guard](git-workflows.md#managed-git-mutation-locking) excludes provider reads, enrollment and summaries. An old observation can preserve its
remote-CI update across only the exact canonical close projection; concurrent control,
reopen, owner or target edits retain refusal. Mixed/older writers follow
[installed-helper compatibility](#pivan-harness-cli-and-command-manifest). `kanban-json-validate` (also run by workspace
validation) warns about Done-checklist/non-Done-or-incomplete Kanban independently of
`.lock`, with task/lane/substate and the authorized recovery command. The warning is
read-only, non-certifying and nonblocking, including explicitly labeled out-of-scope
observations; existing schema/reverse-direction errors remain errors.

Retired `kanban-terminal-state` inspection is internal and read-only; its strict/soft
exit codes and `RESULT` spellings are unchanged. It does not interpret prose, query
providers or assess reports. Optional reporting APIs retain their wire behavior,
not lifecycle authority. See [completion authority, independent gates and compatibility](terminal-evidence.md#attributed-completion-t1229).

## Reopen a Done task

```bash
pivan-harness task-reopen <task> --reason "Review found more work" --item "Check the original result"
```

Pass a canonical task directory or its `checklist.md` in the selected workspace.
The reason and each repeatable `--item` are non-empty single lines. Supply item text
without a checkbox. The command requires a workspace `git config user.name` and a
Done task without a lock, an owner or an active scheduler. If an existing Kanban
record is not Done/Complete, reconcile
with the authorized [finalizer](#attributed-task-completion) first. Cancelled and
other non-Done tasks cannot be reopened.

Reopen removes the current closure fact, sets the checklist to In progress and
adds a phase of unchecked follow-up items. An existing Kanban card returns to
Implementation with an idle scheduler. The trace records the reason, items,
previous closure and workspace Git author name; generated progress is refreshed.
No Kanban file is created for a non-Kanban task. No worker starts, retained
resources are not restored, and PR history, saved controls and successor approval
are unchanged. A follow-up requested in the task's live session continues in that
session; otherwise Start or Resume is a separate action.

`--dry-run` reports the effects without writing them. `--json` returns the result
and each effect as an object. Successful `reopened` and `already-reopened` results
exit 0; `refused` exits 1 without changing task state. `partial` exits 2 and identifies
what remains; it does not roll back persisted effects. Inspect and resolve the
failure, then rerun with the same reason and items while the follow-up phase is
untouched. Keep the task scratch recovery record until the partial is resolved.

## Operational file manifest

`cli.py::COMMANDS` is the dispatch truth; this table maps each named command to its runtime path and any former workspace script.

| Previous workspace path                        | Pivan runtime path                                                              | Named command                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `scripts/bootstrap/bootstrap-pivan-machine.sh` | `runtime/bootstrap/bootstrap-pivan-machine.sh`                                  | `bootstrap`                                                      |
| `scripts/agent/rh-checklist.py`                | `runtime/agent/rh-checklist.py`                                                 | `checklist`                                                      |
| Repository catalog schema verifier             | `runtime/agent/rh-repo-catalog.py`                                              | `repo-catalog`                                                   |
| New canonical epic creation helper             | `runtime/agent/rh-create-epic.py`                                               | `create-epic`                                                    |
| `scripts/agent/rh-create-task-stub.py`         | `runtime/agent/rh-create-task-stub.py`                                          | `create-task-stub`                                               |
| `scripts/hygiene/rh-dev-process-audit.py`      | `runtime/hygiene/rh-dev-process-audit.py`                                       | `dev-process-audit`                                              |
| Schema-v1 Kanban validation                    | `runtime/agent/rh-kanban-json-validate.py`                                      | `kanban-json-validate`                                           |
| Task classification suggestions                | `runtime/agent/rh-kanban-classification-values.py`                              | `kanban-classification-values`                                   |
| Pivan-native command                           | `runtime/agent/kanban_pr_disposition.py`                                        | `kanban-pr-disposition`                                          |
| Pivan-native command                           | `runtime/agent/kanban_pr_record.py`                                             | `kanban-pr-record`                                               |
| Shared advisory, no command of its own         | `runtime/agent/checklist_reminder.py`                                           | used by `kanban-transition`, `trace`, `task-pr`, `task-finalize` |
| Former source compatibility entry point        | `runtime/agent/kanban_transition.py`                                            | `kanban-transition`                                              |
| `scripts/agent/rh-lock.py`                     | `runtime/agent/rh-lock.py`                                                      | `lock`                                                           |
| `scripts/agent/rh-pi-session-friction-scan.py` | `runtime/agent/rh-pi-session-friction-scan.py`                                  | `pi-session-friction-scan`                                       |
| `scripts/agent/rh-plan-checklist-lint.py`      | `runtime/agent/rh-plan-checklist-lint.py`                                       | `plan-checklist-lint`                                            |
| Pivan-native command                           | `runtime/agent/rh-task-creation-check.py`                                       | `task-creation-check`                                            |
| Former source compatibility wrapper            | `runtime/agent/rh-pr-smoke-assets.py`                                           | `smoke-evidence`                                                 |
| `scripts/agent/rh-sync-progress.py`            | `runtime/agent/rh-sync-progress.py`                                             | `sync-progress`                                                  |
| Pivan-native command                           | `runtime/agent/rh-task-ci-wait.py`                                              | `task-ci-wait`                                                   |
| Pivan-native command                           | `runtime/agent/rh-task-create-session.py`                                       | `task-create-session`                                            |
| Pivan-native command                           | `runtime/agent/rh-task-create-name.py`                                          | `task-create-name`                                               |
| Live GUI catalog                               | `runtime/agent/rh-models.py`                                                    | `models`                                                         |
| `scripts/agent/rh-task-finalize.py`            | `runtime/agent/rh-task-finalize.py`                                             | `task-finalize`                                                  |
| —                                              | `runtime/agent/rh-task-reopen.py`                                               | `task-reopen`                                                    |
| Pivan-native command                           | `runtime/agent/rh-task-pr-merge.py`                                             | `task-pr-merge`                                                  |
| `scripts/agent/rh-task-pr.sh`                  | `runtime/agent/rh-task-pr.sh`                                                   | `task-pr`                                                        |
| Pivan-native command                           | `runtime/agent/rh-task-retention.py`                                            | `task-retention`                                                 |
| Pivan-native command                           | `runtime/agent/rh-storage-report.py`                                            | `storage-report`                                                 |
| Pivan-native command                           | `runtime/agent/rh-storage-remove.py`                                            | `storage-remove`                                                 |
| Pivan-native command                           | `runtime/agent/rh-task-scratch.py`                                              | `task-scratch`                                                   |
| New task source setup helper                   | `runtime/agent/rh-task-source-setup.py`                                         | `task-source-setup`                                              |
| Pivan-native command                           | `runtime/agent/rh-task-base-sync.py`                                            | `task-base-sync`                                                 |
| Pivan-native command                           | `runtime/agent/rh-task-start.py`                                                | `task-start`                                                     |
| Manual trace entry composition                 | `runtime/agent/rh-trace.py`                                                     | `trace`                                                          |
| `scripts/ci/validate-harness.sh`               | `runtime/ci/validate-harness.sh`                                                | `validate-harness`                                               |
| Explicit approved workspace maintenance        | `runtime/agent/rh-workspace-publish.py` + `runtime/agent/git_mutation_lock.py`  | `workspace-publish`                                              |
| `scripts/hygiene/rh-worktree-audit.py`         | `runtime/rh-worktree-audit.py`                                                  | `worktree-audit`                                                 |

## Validation ownership

Pivan CI owns Ubuntu Python/pytest coverage for the portable package, Bash syntax plus macOS Bash 3.2 compatibility checks, Node/Rust guardrails, and package resource tests. macOS validation builds an unsigned local unified installer, verifies launcher collision behavior in an isolated prefix, installs the packaged command, and runs lifecycle fixtures with the Pivan source checkout unavailable.

Cutover order is strict: merge Pivan implementation, obtain explicit release publication authorization, publish/checksum/install-verify the compatible PKG, then merge workspace caller/removal changes. Before that release gate, the workspace-removal PR remains open. A compatible previous PKG plus the pre-removal workspace commit is the rollback pair.
