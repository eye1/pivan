# Pivan harness CLI and command manifest

Pivan owns and distributes the operational harness implementation. Workspaces own task/epic state, `.agents/`, root policy, and repo catalogs; they do not carry a `scripts/` implementation tree.

Task IDs use the strict **T0001–T9999** contract. See [four-digit identity](task-id-migration.md) for compatibility and retained evidence. The existing workspace conversion is a task-owned one-time operation, not a packaged CLI command.

## Commands

Every command, grouped as `pivan-harness --help` shows them. For the options of one command, run `pivan-harness <command> --help`. The sections further down explain the contracts in detail.

**Task and epic lifecycle**

| Command               | What it does                                                     |
| --------------------- | ---------------------------------------------------------------- |
| `create-epic`         | Create and publish a canonical epic.                             |
| `create-task-stub`    | Create and publish a minimal task packet.                        |
| `lock`                | Acquire or refresh a task lock.                                  |
| `task-start`          | Request an operator-authorized task start or chain approval.     |
| `task-create-session` | Request a background guided Create session from the live GUI.    |
| `task-finalize`       | Persist attributed task completion and reconcile its close tail. |

**Task state and validation**

| Command               | What it does                                                                           |
| --------------------- | -------------------------------------------------------------------------------------- |
| `checklist`           | Inspect, verify or complete selected task checkboxes.                                  |
| `trace`               | Append a canonical entry to an existing task trace.                                    |
| `sync-progress`       | Regenerate task and epic summaries from checklists.                                    |
| `plan-checklist-lint` | Check one task for duplicated plan/checklist action steps.                             |
| `validate-harness`    | Run workspace harness consistency checks and audits.                                   |
| `workspace-publish`   | Commit and push approved exact files in the primary workspace to main; observe/resume. |

**Source and PR delivery**

| Command                 | What it does                                                                |
| ----------------------- | --------------------------------------------------------------------------- |
| `task-source-setup`     | Create the task's source worktree and record it in Kanban (one-step setup). |
| `task-pr`               | Open or inspect a task PR and register task-linked CI.                      |
| `task-pr-merge`         | Merge a specific checked PR and safely reconcile the primary checkout.      |
| `task-ci-wait`          | Observe exact-current-head required CI within a bounded foreground wait.    |
| `kanban-pr-disposition` | Record descriptive PR delivery intent without executing it.                 |
| `smoke-evidence`        | Record an inspected local smoke screenshot as task evidence (no upload).    |

**Kanban state and diagnostics**

| Command                | What it does                                                           |
| ---------------------- | ---------------------------------------------------------------------- |
| `kanban-transition`    | Update saved Kanban lane/state and handoff metadata.                   |
| `kanban-json-validate` | Check a new task's Kanban configuration (--creation-ready); read-only. |

**Artifacts and resources**

| Command          | What it does                                                                |
| ---------------- | --------------------------------------------------------------------------- |
| `task-scratch`   | Resolve a task's scratch folder (path) or report its contents (hygiene).    |
| `task-retention` | Show which closed tasks' resources the scheduler will clean up (read-only). |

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

## Offline reference documents

Retired by T1743. The checklist and Kanban schemas ship with the bundled `rh-task`
skill: [`checklist-schema.md`](../src-tauri/harness-skills/.agents/skills/rh-task/checklist-schema.md),
[`kanban-json-schema.md`](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md)
and [`kanban.schema.json`](../src-tauri/harness-skills/.agents/skills/rh-task/kanban.schema.json).
Agents read them with the read tool next to the advertised `rh-task/SKILL.md`, which
lists them under Helper refs. `workspace-hygiene.md` was retired: its advice to run
removal commands conflicted with scheduler-owned worktree disposal; use
`worktree-audit --help` and `dev-process-audit --help`.

`pivan-harness docs ...` (any arguments) now prints that location on stderr and exits
1 without reading or changing anything, and is not offered as a typo suggestion.
`help docs` explains the retirement. Older installed harnesses still serve the
previous packaged copies until a compatible installer is adopted; workspace copies
are never touched.

## Independent application contract

Native app automation uses `pivan-harness app`, a versioned, allowlisted JSON interface, rather than agent command arguments or private script paths. See [App operational interface](app-operations.md) for the complete caller/effect matrix, wire schema, deadlines, cancellation and installer compatibility. Existing agent commands, help, exits and diagnostics remain supported. `kanban-remote-ci observe --workspace <exact-Git-workspace>` is fact-only protected-branch observation; unattended handoff/execution is retired. Checked foreground delivery and explicit legacy inspect/revoke remain separate.

## Protected-branch monitoring enrollment (T1625)

`task-pr` outcomes and `task-finalize` tails (through the internal remote-CI registration script; the public `kanban-remote-ci` command is retired in T1743) enroll a durable workspace-owned repository plus optional finite task/PR revision context. Their version-1 receipt names `monitoring: "protected-branches"`, repository, association ID, generation and whether registration changed state. It is not hosted coverage, merge approval or task success. Duplicate activity coalesces canonical provider identity; new task activity does not append an indefinite historical alarm.

The internal observe entry (`rh-kanban-remote-ci.py observe`, used by the app's `remote-ci.observe`) accepts `--workspace`, not a task selector. Its explicit version-2 result contains task-reference eligibility, actual protection anchors and definition-led latest non-PR workflow/ref executions, retained frozen/pending finite contexts, scoped evidence/attempt times, summary and diagnostics. Legacy audit history remains unchanged in the Git-private store, not replayed into current rows. Registration receipts remain version 1. Routine provider reads require an open or canonically closed-within-72h task reference; missing/invalid/future Closed at does not qualify a closed task. Expiry preserves evidence and frozen results, not current archival-unavailable alarms. Exact trusted saved CI=no is omitted from normal monitoring rows/totals/copy, never a passed check or an inference from empty/API-refused results. Undated terminal packets are authoritative cached exclusions; feature/PR contexts stay historical and never trigger routine detail/recovery reads. Protected-ref scope is shared by provider scheduling and all current summaries. Empty enrollment/proof is not passed. State lives under the exact selected workspace Git directory at `pivan-branch-health/state.json`; validated v1 state is upgraded without resetting facts, while malformed/unsupported/unavailable identity refuses. Archival seed is read-only repository input, not retrospective task settlement. See [monitoring ownership](monitoring-workflows.md#protected-branch-health-t1625) for budgets, aliases, persistence and adoption limits.

Normal monitoring uses bounded 30-minute private protected-scope/metadata reuse across
helper processes, fresh latest workflow/ref manifests, without run-age/event/HEAD/job/ancestry or
historical failure-debt auditing. Non-PR triggers replace each other within one
workflow/ref; no execution is omitted. Separate external check/status reporting
and new automatic finite certification are retired. Pending finite contexts stay
Unassessed; stored frozen results and independent fresh merge/Repair/explicit
hosted proof remain intact. Empirical newest-first API ordering is an explicitly
accepted limitation, not a documented provider guarantee. This is not saved merge
setup or finite delivery proof. The app's observe operation with `refreshMetadata`
(internally `observe --workspace <root> --refresh-metadata`) explicitly invalidates eligible metadata under the same single-flight
and provider/time bounds; deferred siblings refresh on their next fair opportunity.
The existing native requested-run entry coalesces that intent at its next admitted
start (default/minimum 180 seconds start-to-start), without another sweep/service/UI.
No flag bypasses observation ownership or certifies a check. See the monitoring owner
for expiry, identity, integrity, fairness, cold/finite costs and failure limits.

Explicit saved hosted-CI gates keep their independently provider-bound workflow/per-job requirements. A repository monitoring receipt cannot satisfy them; missing coverage contract refuses even if monitoring enrollment succeeded. Protection discovery never overwrites saved checked-merge setup below. No live migration, notification replay, worker start, install or release follows from source delivery.

## Exact delayed merge handoff

Retired by T1602; this heading is a compatibility anchor. Direct unattended execution
refuses without new effects, and the `task-merge` CLI command itself is retired (T1743).
Strict historical v1/v2 records stay readable through the app's native merge-control operation, preserving unknown/in-flight outcomes without replay or rollback
claims. Old running participants can still complete previously issued requests;
source delivery is not installed adoption or live revocation authority.
[Compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230).

## Saved repository CI setup

Repository setup is saved in the selected epic `repos.md`, not rediscovered during
normal waits/merges. Refresh only on operator request. Keep exactly one inert fenced
`pivan-ci-expectations` JSON document (schema v1); each repository/base occurs once:

````markdown
```pivan-ci-expectations
{
  "schemaVersion": 1,
  "repositories": [
    {
      "repository": "example/project",
      "base": "main",
      "hostedCi": true,
      "checks": [{ "context": "Required CI", "appId": 15368 }],
      "origin": "operator-declared",
      "acquiredAt": "2026-11-05T00:00:00Z",
      "source": "Operator confirmed the repository completion check and producer",
      "limitations": "Saved setup may not describe later remote changes; refresh on request"
    }
  ]
}
```
````

`hostedCi` is strictly boolean. Yes requires nonempty unique completion contexts and
producer bindings: positive `appId`, or positive `statusCreatorId` for legacy REST
statuses. Provider-discovered any-source requirements retain `appId: null`; operator
declarations must pin a producer. No optional-CI mode. Explicit no uses `hostedCi: false`
and `checks: []` with the actual operator decision/source, never inferred workflow
absence, an empty rollup or HTTP 403. Acquisition timestamps are informational, not TTLs.
Unknown/duplicate fields, malformed provenance or conflicting/wrong targets refuse.

For explicit initial setup or an **operator-requested refresh**, run:

```bash
pivan-harness task-ci-wait --discover-setup --repository owner/name --base main
```

This separately reads classic protection/active inherited requirements and prints a
candidate, never persists or changes remote settings. Empty/unsupported/inaccessible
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
changes; GitHub's ordinary merge gate remains authoritative. Source delivery requires
separate compatible installed adoption; never use unreviewed merge code for bootstrap.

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
budget and has a 30-second maximum. Incomplete deadline evidence cannot be green.
SIGINT/SIGTERM terminates the owned provider process group, not unrelated processes.

JSON stdout binds repository/PR/head/base and reports `outcome`, elapsed/budget,
observation count/final flag, applicable checks, pending/failures, job/run/attempt
identities/URLs and incomplete-observation diagnostics. Flushed stderr progress is
compact. Exit codes: ready 0, terminal failed/cancelled CI 1, pending-timeout 2,
changed-target 3, unknown-scope 4, provider/auth/network/budget error 5, user
cancellation 130. A bound provider-required failure remains primary if later discovery fails.
Other workflow-job failures stay raw diagnostics; a pending repository verdict
cannot be replaced by the installed app's guess about upstream applicability.
Changed head/base never silently rebinds; revalidate the new delivery target.

When complete Actions identity is verified but only pending/success result snapshots
straddle a transition, the foreground wait may reobserve at its existing cadence and
within the same deadline. The original bounded result differences remain in
`resultTransitionHistory` (with `transitionHistoryTruncated` when capped). A changed
run, attempt, source or target, known required failure, unverified identity or other
unknown is not retried away. Persistent inconsistency ends as unknown scope, not a
normal pending timeout. Only a fresh internally consistent observation can become
ready; checked merge independently reads fresh provider evidence.

A progressing timeout permits another useful bounded invocation with no task-wide
attempt cap, compulsory operator action, session end or background fallback.
Diagnose failures, stalls and repeated infrastructure/auth/unknown-scope refusals
instead of blind indefinite loops. Waiting never merges, mutates task lifecycle,
registers delegation or reruns workflows. Retain foreground ownership through
checked merge, provider confirmation and normal completion; post-merge main CI
remains registered asynchronous monitoring, not this command's default target.

## Installed command

`pivan-harness` is the stable command surface. Each session works in exactly one workspace: the Pivan session's `PIVAN_WORKSPACE_ROOT` (always set for Pi processes and Bash calls), otherwise the workspace selected in the app (`workspaceRoot` in the app's `workspace.json`). The current directory is never searched, and a configured but invalid source is refused rather than skipped. Commands that need a workspace fail with `no Pivan workspace: run from a Pivan session (PIVAN_WORKSPACE_ROOT) or select a workspace in the Pivan app` when neither exists. `bootstrap`, `task-ci-wait` and `task-create-session` run without a workspace (bootstrap then checks its current directory for first-time setup), and every `<command> --help`/`-h` runs without workspace, identity validation or admission. An undocumented `--workspace <path>` override remains for tests, scripts and nested helper calls; it is not part of help (T1743). The installed launcher uses Pivan's package-owned Python 3.12 entrypoint at `/Library/Pivan/python/bin/python3` and fails with reinstall/repair guidance if that managed runtime is missing or not Python 3.12. It does not search Homebrew, `PATH`, or old system/CLT Python as the normal runtime path. `pivan-harness --version` and `pivan-harness doctor` report the product version, runtime source, selected workspace, and Python/runtime paths. Plain `doctor` prints one short line per area (version and source/installed mode, package, Python, workspace, git/gh, git operation records) followed by a `Problems:` list with a suggested fix, or `No problems found.`. It exits 1 when any problem is listed: missing runtime or task-identity protocol, unsupported Python, no valid workspace, an unavailable git/gh tool, or git operation records that are neither available nor simply not created yet. `doctor --json` prints the unchanged full report with the same exit status. `doctor --help`/`-h` and `help doctor` need no workspace; other options are refused (T1743).

New Pivan LLM working sessions inspect `pivan-harness --help` once before choosing
operational commands; subsequent command-specific help is conditional on need.
Top-level help groups named commands by purpose, with short summaries rather than
implementation paths. No arguments, `-h`, `--help` and `help` show the same catalog
without workspace discovery, operational dispatch or a runnable runtime tree.
Use `pivan-harness <command> --help` (or `pivan-harness help <command>`) for one
command; every command's help names itself `pivan-harness <command>`, never an internal script path, and a test enforces this for the whole catalog (T1743). `help <command>` prints a short usage for `help`, `version`, `doctor`
and `app` (and explains the retired `docs`/`run`) without a workspace; for other commands it is exactly
`<command> --help`, which keeps that command's normal workspace resolution and
admission. An unknown command exits 1 with up to three close-match suggestions
and a pointer to `--help`, not the full catalog. Built-in `doctor` and
version/help entry points are listed separately; the retired `docs`, `run`, `reserve-task-id`, `task-ready`, `task-successor`, `index-audit`, `validate-harness-core`, `task-worktree`, `task-merge`, `kanban-remote-ci`, `kanban-terminal-state`, `terminal-evidence`, `scan-open-kanban`, `task-content`, `script-tests` and `calc-proposal-cost` commands are not
listed (`reserve-task-id` refuses and points to `create-task-stub`, which still uses the reservation logic internally); `app` is the
[machine-facing JSON interface](app-operations.md), not an `app --help` workflow.
Help is static presentation:
it does not change dispatch, command arguments, safety admission or authority.
Technical script mappings remain in the source `cli.py` dispatch map and the
[operational file manifest](#operational-file-manifest) below.
See [session boundaries and adoption limits](bundled-harness-skills.md#initial-cli-orientation).

`validate-harness --help` / `-h` returns
command-specific usage without validation, Git scope discovery, repair or generated
writes. Help wins even when mixed with operational flags in either order. Real (non-help)
commands retain workspace resolution and identity/resource admission;
direct runtime entry points also support help (the shell entry handles it before
changing directory).

`validate-harness` supports repeatable `--scope <epic-or-task> [...]` (also
`--scope=<value>`) for INDEX/Kanban audits. Each value (`E0005`, `E0005-pivan`, `epics/...` or an absolute epic/task path) is resolved once and the same set is passed to both audits; unknown, ambiguous or non-epic values, and any unknown option, exit 2 without validating (T1743). It also takes `--repair-generated-progress` for
restricted generated-summary repair followed by strict validation, and
`--local-check-noise-policy` for the Kanban local-check warning policy. Without
explicit scope, `CHANGED_EPICS`, then `CHANGED_DIRS`, then GitHub Actions change
discovery may select touched epic audits; otherwise audits are workspace-wide.
The core pass always validates the full workspace. The former standalone
`validate-harness-core` command is retired (T1743); its checks run only as this core pass. Source delivery does not update an installed runtime.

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
pivan-harness task-pr --repo /path/to/source-worktree --title "T0001 — Change" --body-file /tmp/pr.md
```

`kanban-json-validate "<absolute-new-task-path>" --creation-ready` is an explicit
read-only new-creation configuration check, separate from generic schema validation
and native Start admission. It requires one canonical non-symlink task directory
with a finalized Not started or dependency-blocked checklist. A present regular
schema-v1 record is fully validated, then must have `modeType: "Dispatcher-managed"`
and autonomy satisfying the existing A1-or-higher Start policy. Null/blank or
incompatible values fail with field diagnostics and normal Dispatcher-managed / A3
defaults; explicit supported choices and saved gates/controls remain unchanged.
Missing Kanban is supported without creating it; unsafe/unreadable/malformed
present inputs fail. Creating, Proposed, active and terminal targets are not
applicable, not converted. Dependency-blocked status/blockers remain intact.
Do not combine this exact-task mode with workspace scope/noise flags. Both success
and refusal write nothing and grant no eligibility, consent, worker launch or
installed-readiness certificate. Creators run it before verification success or
handoff, leaving implementation unstarted through lifecycle/consent, not null
configuration. Older installed tools require a compatible update; source delivery
never patches installed participants.

Scoped `kanban-json-validate <workspace> --scope <task-or-epic> [...]` still
validates every discovered record and preserves all failures and exit codes. By
default it prints in-scope warning details plus an `out-of-scope warnings omitted`
count (when nonzero), without unrelated task paths or recovery prose. `warnings`
remains the total warning count, including omitted warnings; omitted details do
not consume the existing 100-warning display limit. Unknown/noncanonical paths
remain visible. Repeated scopes are combined; explicit empty `--scope` retains
its existing empty-selection semantics. No scope retains ordinary warning output.

Use `--show-out-of-scope-warnings` to restore unrelated warning details under the
existing display limit. The named command, source/copied package and aggregate
`validate-harness --scope ...` support the same option; the aggregate wrapper
forwards it only to the Kanban validator. This is read-only reporting, not narrowed
validation, severity changes, or historical task repair.

`task-source-setup --repo-path <absolute-primary>` requires an explicit nonempty `--repo <name>`. The name remains the alias/metadata identity; the path overrides the default application clone and is passed as one argument to the canonical `task-worktree` helper. This works without catalog inference, including a selected-workspace primary with no application clone or a same-named decoy clone. Empty/relative paths and missing names fail; missing/non-Git or unsafe primaries retain the worktree helper's refusal diagnostics, with no fallback to another clone. Existing aliases are not repointed. Calls without the flag retain existing catalog/name-only behavior and worktree safeguards. Source delivery does not update installed helpers; older installations may reject the option until separately authorized compatible adoption.

Named commands are the only dispatch route: the former `run <runtime-relative-path>` compatibility entry is retired (T1743) and refuses without executing anything. Child exit codes and stdout/stderr are passed through unchanged. The CLI exports `PIVAN_WORKSPACE_ROOT`, `PIVAN_HARNESS_RUNTIME_ROOT`, `PIVAN_HARNESS_PACKAGE_ROOT`, `PIVAN_HARNESS_VERSION`, and `PIVAN_HARNESS_PYTHON` for bundled helpers so nested Python helpers reuse the selected interpreter instead of falling back to ambient `python3`.

`checklist verify` accepts an explicit readable UTF-8 checklist **file**, not a task directory. Directory errors suggest `<task>/checklist.md` without selecting or reading it automatically. Missing, non-regular, unreadable, and invalid UTF-8 inputs exit nonzero with corrective diagnostics; verification never writes files and schema violations retain their existing exit status.

`checklist list <file>` validates a read-only snapshot and prints each phase/item
address, original checkbox state, and full source item line. `checklist check <file>
<phase>/<item> [...]` validates the complete selection and candidate before writing,
then prints each selected item with `changed` or `already-done`. Phase tokens identify
heading labels (e.g. `2`, `A`, `V3.1`), not phase ordinals. The reviewed token
normalization strips trailing `:：.;,`; labels remain case-sensitive. Duplicate
normalized headings and labels containing `/` fail clearly.

Item positions start at 1 per phase, include all checkbox states and nesting levels
(including parents and cancelled items), and follow document order. Plain bullets,
fenced examples, unnamed bodies and sections outside the first canonical `## Phases`
have no addresses. Checking a parent never checks its children. Addresses belong to
the current snapshot, not permanent IDs: inspect `list` before choosing a batch.
Repeat selectors (including equivalent numeric/normalized forms) are deduplicated
in first-request order. Already-checked `[x]`/`[X]` bytes remain unchanged; selecting
`[-]`, any malformed/unknown/out-of-range address or an invalid checklist rejects
the entire batch without mutation or success output.

Only selected pending state characters change. UTF-8 bytes, LF/CRLF, final-newline
state and permissions are preserved; no-op checks do not rewrite. A pinned parent,
single-link regular-file checks, nonblocking writer inode lock and same-directory
atomic replacement protect against partial writes, unsafe target/parent aliases and
detected stale snapshots. External editors need not honor the lock; this is not a
universal compare-and-swap guarantee. File/permission/conflict errors fail nonzero;
inspect the current file/list before retrying. These operations retain dispatcher
identity/admission gates and never write other task artifacts. Checking items does
not mark Done, sync progress, append trace or declare lanes: callers still verify,
maintain task state and run the canonical sweep. Source delivery requires a later
approved compatible installer adoption; it does not upgrade the running harness.

Successful verification preserves `✅ valid` and reports canonical derived progress:

```text
✅ valid
Checklist completion: 12/19 (derived 63%; eligible phase-leaf checkboxes)
Progress is derived from status and phase leaves; it does not authorize Done.
```

Only checkbox leaves in Phases count, matching Cockpit nesting semantics. Parent/group
items and other sections (including What's left, Dependencies, Outputs, and Notes) do
not inflate the total. Percentages round to the nearest whole number, with ties rounded
up; no eligible leaves yields 0%. `[-]` cancels only that item, not its descendants;
cancelled leaves and fenced examples are excluded. Done yields 100%, Cancelled 0%,
without changing the raw fraction. Legacy Progress metadata is ignored, never required
or repaired. What's left summaries are likewise inert: new stubs omit them,
verification does not require or synchronize them, and checklist previews hide them
without changing historical raw Markdown. Independent phase/evidence gates remain. Authors maintain status/work items, not percentages or milestone weights.
Even 100% does not authorize task close. The command never updates task state. Invalid
or unreadable inputs emit failure diagnostics without the success summary.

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

`sync-progress <epic-slug> <task-id>` derives and writes summaries once. T1471
retires the workspace-effect admission owner and its T1470-only contention recovery;
there is no replacement lock, sleep/backoff or transient classification. Real
parsing/validation/storage/write failures and partial effects propagate without replay.

Guided `task-start` retains its 30-second sync subprocess
timeout and independent producer exclusion. Internal sync verifies the bound initial
target digest and consumed-file safety before writes; the producer compares target
and chain again before publishing the immutable request. Native owners still reread
current controls, Stop/Pause and worker eligibility. Complete creator writes,
verification, sync and sweep before handoff. Failure preserves the finalized ticket
and publication without submitting a request. Once a request exists, replay only
reads its actual outcome: no more sync, publication or launch retry, and
unknown/claimed is not started.

Older installed T1470 participants may still perform their narrowly classified
admission recovery; source delivery does not upgrade them or authorize installation
or restart. Never classify a content/validation failure as transient merely because
an old workspace-effect Busy source has been retired.

## Source setup and worktree contracts

These optional managed-workflow helpers are not prerequisites for ordinary source
contribution. Workspace AGENTS and advertised skills own task procedure; the active
task/epic/run contract owns authority. The helper contracts below grant none.

`task-source-setup <task-path> [--repo <name>]` resolves catalog/`--repo` source, delegates worktrees, upserts `kanban.json.repositories[]`, appends trace and prints the next command. Aliases are `tmp/<epic-id>/<task-id>/source-worktree` (first/one repo) and `source-worktrees/<repo>` (explicit selection). Pass `--repo <name>` for ambiguous catalogs. Use quoted `$PIVAN_SOURCE_WORKTREE` when set; otherwise select and name a concrete indexed `PIVAN_SOURCE_REPO_<N>_NAME`/`_WORKTREE`, never guess an unset default.

Without `--repo`, inference recognizes legacy `| **Repo** |` rows with a backticked logical name and compact `| Source |` rows whose value is a backticked logical name, a colon, and a separate backticked clone expression. Fenced examples, prose, bare paths/URLs and malformed or unsafe logical names are not declarations. Clone expressions remain inert: setup neither expands them nor infers identity from paths. Repeated identities (including a `.git` suffix) deduplicate; zero or multiple distinct recognized identities require `--repo <name>`. Explicit `--repo` takes precedence.

For an explicitly authorized primary outside the application clone catalog, pass both the logical name and absolute primary path:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan-workspace --repo-path /authorized/selected/workspace
```

`--repo-path` requires explicit nonempty `--repo`; it does not infer identity from the path or consult catalog declarations. The canonical worktree helper validates the primary and retains all safety refusals, without falling back to a same-named application clone. Setup retains existing ownership, aliases and repository metadata behavior; a conflicting named alias is never repointed. Missing/non-Git primaries and empty/relative paths fail. Explicit selection and delegated worktree safety remain unchanged. A compatible installed helper is required; source delivery alone is not adoption.

New default branches use verified canonical epic/task identity: `epics/E0001-tools/T0208-example` produces `e0001-t0208-example`, independent of selected epic or repository name. Source setup passes the full task path to allocation and ownership binding. Explicit branches and prefixes retain their supported semantics; established current feature records, exclusively owned registered worktrees and repository-verified source aliases are reused unchanged. Missing PR-associated branch identity, duplicate same-branch allocations, ambiguous defaults and unknown/nonexclusive reuse refuse rather than adopting ownership. Multiple distinct branches for the same task/repository are supported with explicit selection below. Repeat source setup also preserves the saved repository base unless `--base` is supplied; PR/CI metadata and aliases are not renamed or repointed. Use a full task path when the same short selector exists across epics.

### Recovering and selecting allocations (T1791)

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

Matching app/runtime adoption is required: older allocators reject multiplicity and
older source-context readers do not understand repeated repository identities.
Source delivery neither upgrades installed participants nor authorizes live recovery,
cleanup, restart or installation. Preserve metadata/receipts and use a coordinated
upgrade rather than mixing writers or manually removing safety evidence.

Without canonical context, bare-selector compatibility may still create an unbound worktree; names alone cannot claim a task. Explicit `--branch-prefix` remains a caller choice (prefix plus task basename), not a second inferred epic. Existing branches, worktree paths and receipts are never migrated automatically.

The internal worktree helper behind `task-source-setup` (the former public `task-worktree` command, retired in T1743) creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, creates `.metadata_never_index` at root/repo parent before content, supports `PIVAN_WORKTREE_ROOT`/`--root`, and prints branch/base/path. Legacy-root scans are bounded migration/cleanup only.

Primary dirt is classified without staging, cleanup or content inheritance. Unrelated untracked files (including task inputs/outputs) proceed automatically; exact root checklist/plan/trace/tech-spec/friction/Kanban/lock files under existing committed task packets and generated-only README/epic INDEX rows or epic status changes also proceed. Both staged and unstaged summary boundaries must be generated-only; human prose, deletes/renames and arbitrary tracked source/config/docs remain explicit classification gates. Diagnostics show category counts and at most ten escaped, width-bounded path entries; source setup preserves these diagnostics, including on success. The feature checkout starts from the requested committed base, never primary dirt.

`--allow-dirty-primary` remains an explicit, policy-bound acceptance of explained unrelated tracked changes, not automatic recovery. It cannot bypass unmerged indexes, ongoing merge/rebase/cherry-pick/revert operations, wrong/detached primary branches, missing bases, repository/branch/target collisions, ownership or canonical write-root/marker safety. Overrides resolving inside the primary are refused before marker/worktree allocation, including symlink aliases. Existing dirty feature content remains untouched on reuse; `--check` still requires a clean existing feature checkout and never fetches/allocates. `--dry-run` remains non-mutating. Packaged-source delivery requires a separately authorized compatible app/helper update before installed consumers gain this behavior.

See [checkout preparation](development-testing.md#prepare-a-checkout) for the separate
repository development step, [legacy task-content retirement](#explicit-local-task-content-commits)
for narrowly scoped operational content, [starts/chains](task-successors.md) and
[scheduler resource ownership](task-scratch.md#automatic-terminal-task-retention).
Source delivery alone neither installs behavior nor authorizes app restart.

## Task PR selection and remote-CI outcomes

`task-pr --repo <worktree>` scopes publication to that worktree's GitHub repository,
head and base. It reuses one matching **OPEN** PR. If only **MERGED** predecessors
exist, creation mode can create a follow-up and queries its returned URL rather
than the historical branch selector. Closed-unmerged history without an open
follow-up, ambiguous/truncated metadata, and authentication/query failures stop
before mutation. Creation failures are never blindly retried.

`--view-only` remains non-creating and may report historical PRs; merged/closed
history is not registered as a new feature-CI request. `--dry-run` performs no
GitHub calls. Relative task/body paths remain relative to the invocation directory;
`--task` accepts either a task folder or its `kanban.json`.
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

Authoritative PR metadata is printed before remote-CI registration. Non-Kanban
tasks retain warning-success. For Kanban tasks, only the structured skip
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
merge, or hosted-CI policy gates. Sufficient targeted local checks/current smoke permit publication while hosted CI is pending; no full-local or completed-hosted certificate is added to this helper. Unresolved substantive targeted failures and required smoke failures remain publication gates.

## Foreground PR merge and primary sync

```bash
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --base main --squash
# Intentional opt-out, with no deferred/background sync:
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --squash --skip-main-sync
```

This additive **foreground** command does not grant merge authority. Apply current
caller/task/repository gates first. Unattended merging is retired; the `task-merge` command is retired too (T1743). This command neither changes historical
controls, scheduler state, task lifecycle nor CI enrollment. Source
publication does not install the command: compatible installer adoption is separate.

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
alarm/coverage policy stays separate. A compatible separately authorized installation
is still needed to replace an older installed evaluator; source delivery grants no
installation, release, merge bypass or other-repository onboarding.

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

Output is one JSON object with `repository`, `pr`, `url`, independent `merge`
(`status`, provider `state`, `commit`, optional `reason`/`requestError`) and `sync`
(`status`, `reason`, `primary`, `base`, `before`, `after`, `fetched`, optional
`recovery`). Unknown fields/revisions are null or omitted, never fabricated.

- Exit **0**: confirmed `merged`/`already-merged` plus `updated`, `already-current`
  or intentional `skipped-by-option` sync.
- Exit **1**: refused/unconfirmed `not-merged` or `unknown` merge; sync
  `not-attempted`. Parser errors exit **2** before any provider effect.
- Exit **2** after a valid invocation: confirmed remote merge but `blocked`/`failed`
  sync. The remote success remains real; it was not rolled back.

For partial sync, preserve local work, resolve the reported primary issue explicitly
and reinvoke for the same provider-confirmed already-merged PR. For an unknown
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
`scripts/pivan-python-requirements.txt`. Fresh installation and repair provision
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
and readiness do not provision dependencies. Normal operators receive this change
through a later released installer upgrade/repair, not an app-only rebuild.

## Background guided Create session

`pivan-harness task-create-session --input <UTF-8 JSON file|-> [--request-id <32 lowercase hex>]`
requests an attendable background creator from a supported live GUI session, without
publishing a ticket or changing selection. Required input: existing `epicId` and
nonblank `idea`. Optional `taskType`, category lookback, independent planning and
implementation overrides; autostart defaults off, implementation overrides require
explicit autostart true. See the [complete input/result/lifetime contract](task-create-session.md).
Exact-ID replay reconciles retained status; claimed/unknown is not started. Missing
capability requires matching app/runtime or manual New AI Session → Create task,
never an alternate launch API. Malformed caller JSON instead reports a safe reason,
line/column and serializer guidance before submission. Local read/encoding/validation,
channel and publication/outcome diagnostics are separate; publication may have occurred
on a local transport failure, so retain the exact request ID/input for reconciliation.
Local `rejected` diagnostics are not native launch rejections; result fields and exit
behavior are unchanged. Notification Open alone changes navigation.

## GUI prompt helper commands

`pivan-harness kanban-transition <task-path> --phase <phase> --next-action "..." --evidence "..."`
forwards execution phase aliases, repository/PR flags and timestamps. After its
`updated ...` line it may print the advisory [checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751). Intentional
stage selection uses implementation (Coding), validation (QA), or delivery
(Review/PR), retaining coding/qa/review-pr aliases. Operational presets preserve the
saved lane while updating substate/run-state; [stage semantics](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-stages.md)
owns selection, compatibility and non-authority boundaries.
Manual execution requires all of `--lane`, `--substate` and a canonical `--run-state`;
omitting run-state or supplying unsupported `pending` refuses rather than guessing
or creating invalid state. Phase/manual execution still updates scheduler facts.

For descriptive creator bookkeeping, explicitly select:

```bash
pivan-harness kanban-transition <task-path> --bookkeeping --next-action "Packet ready." --evidence "Packet inspected."
```

This requires an existing valid schema-v1 record. Optional `--lane` and `--substate`
must exactly reaffirm its current values; neither lane movement nor terminalization
is permitted. An already-Done/Complete canonical root task with an agreeing Done
checklist also accepts this descriptive update, including after finalization removes
its execution lock. Done bookkeeping appends evidence without replacing completion
attribution or prior history; its history reason is prefixed `bookkeeping —`, not a
new close event. It performs no finalizer, evidence certification or Done/index sync.
Cancelled, pre-close Done-evidence-pending and disagreeing lifecycle states refuse;
this command never repairs lifecycle state. Only `lastUpdated`, `handoffNextAction`, `handoffEvidence` and an
appended typed same-lane transition may change (`--timestamp` and
`--transition-note` customize descriptive history). Scheduler and owner remain
unchanged, including null scheduler and inert legacy deadline. Bookkeeping cannot
combine with phase/run-state, outcome/resume-prompt, repository or PR controls.
It grants no execution, launch, consent, migration or close authority.

Schema-v1 validation checks required known fields and their recognized values;
unknown root/nested keys are opaque JSON, including arbitrary extra gate values.
They neither grant actions nor relax known controls. Ordinary same-identity
repository/PR updates retain extensions, including across reordering. Cost,
remote-CI and finalization writes likewise retain unaffected objects. No read-side
rewrite occurs; retired deadline omission and non-Kanban strict contracts remain.
See [matching-participant and rollback limits](kanban-workflows.md#schema-v1-additive-compatibility-t1281).

PR writes require an explicit positive `--pr-number` and/or canonical GitHub
`--pr-url` (`https://github.com/<owner>/<repo>/pull/<number>`). Repository context
alone, even with one saved PR, never supplies PR identity. Both identifiers must
agree with each other and the selected repository's existing PR; conflicting or
multiple matching records refuse before invalidation or any task/index write.
Number-only and URL-only scalar updates are patches: omitted URL/state/CI/taskLink
fields remain unchanged, and URL-only input derives the number. New identified PRs
receive null defaults for omitted canonical fields. Scalar branch/PR flags require
one `--repo` target or the sole saved repository; equal numbers in other repositories
are independent. For example, `--repo pivan --pr-number 959 --pr-ci success` updates
only that PR's CI without clearing its URL, state or task link; `--pr-ci success`
alone refuses with an identity diagnostic.

`--pull-request-json` still requires `repository` plus all canonical PR keys
(`number`, `url`, `state`, `ci`, `taskLink`); explicit nulls retain complete-object
meaning rather than scalar omission. `--repository-json` still requires a complete
repository object and explicitly replaces PR membership/order (an empty list clears
membership), retaining opaque fields for kept identities. Incoming PRs in both JSON
paths require coherent identity; duplicate replacement identities refuse. Unrelated
legacy identity-less records remain readable and untouched by identified scalar or
PR-JSON updates, not auto-selected, migrated or globally invalidated. No new clear
sentinel, schema or execution/provider authority is introduced.

Both modes admit the selected workspace and refuse targets in another workspace
(select the matching global `--workspace`). Existing input and complete candidate
are checked by the canonical validator with the sibling checklist's lifecycle
profile, without local-check-only relaxation, before resource-generation
invalidation or writes. Supported optional metadata and independent gates/Stop/Pause
controls are preserved; missing records, newer schemas, malformed input and invalid
candidates refuse without changing task/index bytes or admission-generation evidence.
Canonical root bookkeeping uses the maintained task-directory writer lease,
pre-write snapshot checks and atomic metadata replacement; competing/stale writes
refuse without overwriting them or creating an execution lock. Resource admission
and selected-workspace checks remain independent of completion judgment.
`done` preserves the stage with Done evidence pending, not lifecycle finalization, chain
approval or session launch.

`pivan-harness smoke-evidence --source-worktree "/absolute/source worktree" --task T0123 --task-path "$PIVAN_TASK_PATH" --label "Scenario" --screenshot "$PIVAN_TASK_SCRATCH/screenshots/proof.png" --analysis "Actual inspected UI state and pass/fail rationale"`
retains inspected **local-only** evidence. The historical command name remains,
but it never stages, commits or uploads screenshots. Explicit absolute source Git
root and full canonical task/workspace identity are required; task-ID lookup is
forbidden. Relative inputs resolve in the source worktree. Inputs must be regular,
non-symlink PNG/JPEG/WebP/GIF files (16 MiB maximum) inside that worktree or task
scratch. Noncanonical inputs are copied atomically to unique canonical task scratch
`evidence/screenshots/` filenames through the finite category resolver; canonical images are reused without overwriting. Saved legacy root `screenshots/` records remain valid without backfill.

Inspect the image before supplying `--analysis`. Copy the printed `Local smoke
evidence: {...}` records verbatim into durable task/PR text. Records contain full
workspace-relative task identity, scenario, source revision/dirty fact, local image
reference, capture/inspection outcomes, visual analysis, inspection timestamp,
size/hash and temporary-storage declaration. Images are not remotely viewable and
expire under existing scratch retention; valid recorded inspection evidence does
not fail retrospectively after expiration. Malformed/foreign input refuses this
utility only. The session assesses actual smoke failures for delivery; terminal
inspection and lifecycle completion do not certify evidence. Legacy remote assets
remain readable and untouched. Deprecated `--repo`, `--head`, `--durable-ref` are
accepted with diagnostics but generate no Git links. `--dry-run` validates inputs
without writing or emitting success evidence. Both commands expose `--help`.

The package includes both implementations and required imports; neither command
needs a Pivan source clone. The old source scripts remain compatibility entry
points, not separately maintained implementations. Upgrade the app and harness
runtime together through a later authorized compatible unified installer before
using the new generated instructions. Source/package tests do not prove the
operator's installed runtime was upgraded; these commands authorize no installation.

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
ignore or explicitly route diagnostics outside their Git inputs. No producer adds
Git ignores/configuration or changes the target repository. No global discovery,
hooks, daemon, content logging or Git-lock mutation is introduced.

The shared namespace may already be owner-controlled 0755 (for example from
local-CI history) or 0700. Both recording and reading admit it only when it is
owned by the effective user, non-symlink and not group/world writable. Existing
namespace permissions and sibling history bytes are never changed. Fresh
namespaces are created 0700; the child `git-operations` must remain private 0700,
with files 0600, including when explicitly routed. Unsafe objects are refused,
not adopted or repaired with chmod.

### Reader and downstream producer contract

A stable reference is **physical store path + operationId**, not a PID or a task
copy of the record. One collision-resistant 32-hex operation ID identifies one actual Git process
or one attempted helper index-lock interval (T1408 below); never both.
Adapter-routed nested children receive distinct IDs and optional parent references.
Use the installed read-only single-ID route:

```bash
pivan-harness git-record <32-hex-operation-id>
pivan-harness doctor --json
```

`git-record` returns JSON `{availability: "available", store, record, observation}` and exit 0. Output is one compact line when piped and indented on a terminal or with `--pretty` (same document); `git-record --help` explains where IDs come from (T1743).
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

### Native coverage and current index-lock observations (T1407)

`managed_git_tools::command("git")` preserves native Command configuration and
streaming through the same signal-aware supervisor, using the already selected
backing executable. Native sync/manual/run helpers (`git_ops.rs`, `git_ops/sync.rs`),
read-only inspection (`git_ops/inspection.rs`), image object/size/streaming reads
(`git_image.rs`), workspace initialization (`workspace_ops.rs`) and task publication
checks (`task_created/publication.rs`) all join this boundary. Direct Git matches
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

### Helper-held index-lock intervals (T1408)

`task_completion.index_lock` records one attempted admission in the same store, with
producer `helper-index-lock`, category `index-lock`, ordinary repository/context/parent
fields and a `helper` object. Its closed `purpose` is `content-status`, `content-commit`,
`task-finalize`, `task-finalize-dry-run` or `unspecified`; content purposes remain readable historical values, not new producers after T1717. Explicit caller task and available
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

### Bounded task-content inspection (T1431)

Historical implementation reference only: T1717 removes these attachment inspections and commit production; current completion retains independent Git/HEAD/index/writer safety in `task_completion`. The following describes older participants, not current close prerequisites.

Content inspection and its immediately-before-write recheck remain inside the
same exclusive index-lock interval. Global `status --porcelain=v1 -z
--untracked-files=all --ignored=no` keeps tracked/staged rename pairs and ordinary
untracked destinations on both sides of the task-content boundary. A separate
`status --porcelain=v1 -z --untracked-files=all --ignored -- <owned-content>`
inventories owned ignored files, including a wholly ignored content directory.
It is unnecessary when the no-follow content snapshot contains no working files;
global tracked evidence still includes deletions from missing content directories.
Neither query recursively inventories unrelated ignored scratch. A pathspec-only
replacement for global move evidence would be unsafe and is not used.

Hidden index flags, symlinks/gitlinks, clean-filter byte hashes, HEAD/index/content
snapshots, foreign writer exclusion and both inspections are unchanged. Completion
tails remain under the original lock; no live-lock deletion, timeout-based recovery
or process termination is added. Nonignored global untracked candidates and owned
content can still be large; Git calls retain their existing timeouts.

Disposable actual-finalizer measurement with 200,000 unrelated ignored files
reduced each global status result from 3,669,014 to 14 bytes and the observed
lock-held interval from 3.190 to 2.639 seconds. These are workload-specific samples,
not timing guarantees or an explanation of every second of the earlier live
73.311/51.547-second finalizer intervals. Those helpers released normally. The
original partial-index stale writer remains unidentified; faster inspection is not
proof that all future leftovers are eliminated. Source delivery alone does not
change an installed helper or running app.

### Cumulative managed coverage and explicit limits

| Surface                                                                                                | Canonical recording / attribution                                                                                      |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Managed CLI and Pi Bash actual Git                                                                     | One managed-adapter process record per actual execution (T1406)                                                        |
| Inherited gh/hook/nested Git                                                                           | Separate child record only when actually adapter-routed; parent references where available                             |
| Native sync/manual execution and read-only inspection                                                  | Same embedded recorder, native producer (T1407); background operations do not invent task ownership                    |
| Native image/object/streaming, workspace initialization, task publication checks                       | Existing native Command boundary; publication supplies its known task                                                  |
| Content status/commit and finalizer/dry-run/refused/partial helper intervals                           | One helper interval across distinct Git children, explicit object/process facts and candidate-only correlation (T1408) |
| Selection/version/internal identity probes                                                             | Intentionally excluded; no recursion or caller Trace2 pollution                                                        |
| External Git, explicit executable, replaced/scrubbed PATH, hook exec-path bypass                       | No guaranteed record; missing provenance is unknown                                                                    |
| Unsupported routing, absent context/start/boot/holder inspection, pruned/corrupt/full/unwritable store | Explicit uncertainty/unavailable; neither exhaustive tracing nor creator/release authority                             |

This is identified managed coverage, not OS-wide interception or historical incident
attribution. Source delivery does not install the producer/native reader/helper changes;
compatible app/runtime adoption is separate. Rollback preserves readable records.

### Atomicity, bounds and failure semantics

A bounded cross-process flock serializes snapshot replacement/pruning; lifetime
per-ID leases prevent eviction of current writers. Snapshot bytes are written to a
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
group. The requested CLI/Pi child now defaults **unset** `GIT_OPTIONAL_LOCKS` to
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
must preserve readable records. Source delivery does not install this behavior.

#### Investigating unexplained lock leftovers (T1424)

A recording admission failure is not evidence that the recorder created a Git
lock: that store never opens the Git lock. Disposable helper crash fixtures prove
that death after exclusive acquisition (including before the acquired snapshot)
can leave an empty lock; normal same-inode release and foreign replacement
preservation remain separately tested. Killing an actual backing Git while
`update-index --index-info` awaits stdin can also leave its empty lock. A subsequent
contending add fails without changing that object, HEAD, index bytes or remote ref.
Killing only the managed supervisor is different: the Git child can continue and
release normally when input closes. Neither experiment attributes a past incident.

For the 2026-10-26 reported lock, the original creator and recurring root cause
remain unresolved: historical operation IDs/raw logs were unavailable, and an
unchanged inode plus no current holder cannot identify a historical creator.
No automatic cleanup or sync recovery is established. On recurrence, retain the
exact operation references and canonical single-ID/doctor results, observation
ID/time and physical lock identity, and already-available process exit/crash facts
before any separately authorized recovery. Compare recorded PID/birth/boot and
helper acquired object facts only as candidates. Keep external/unrecorded Git,
interrupted acquisition/release and pruned/unwritten records explicitly unknown.
If that evidence is insufficient, reproduce a specific interruption scenario in a
disposable repository; do not add global tracing, infer ownership from age, or
remove a live lock. A fresh absence observation is history, not sync success.

T1479's 2026-10-31 follow-up found retained operation
`6034d22708c5414aae197f1a737f9323` at revision 1/running, category diff, without
caller context or a terminal outcome. Its start was temporally near the reported
empty lock creation; this does not prove creator, purpose or interruption. The
operator-reported exact-inode recovery is separate historical evidence and was
not repeated. Disposable tests now prove the Pi context gap, optional-refresh
policy and finite terminal recovery mechanisms; they cannot recover the original
argv/environment or explain that historical lock. Original attribution remains
unresolved; no historical record is rewritten.

## Explicit index-lock inspection and recovery (T1706)

Passive background snapshots, `git-record` and doctor never delete locks. The
separate supported CLI first inspects an exact physical checkout:

```bash
pivan-harness git-index-lock inspect --checkout /exact/physical/checkout
# Read target, evidence, expectedEffect and limitations before confirming.
pivan-harness git-index-lock recover --checkout /exact/physical/checkout \
  --expect '<fresh confirmation from inspect>' --confirm-remove-lock
```

`git-index-lock --help` leads with this purpose and two-step flow before the limitations; JSON is indented on a terminal and one line when piped (T1743). Inspection is read-only and allocates no confirmation store. Its short-lived
confirmation (60 seconds) binds checkout, Git/common directory, active physical
index, parent and lock device/inode/type/ownership/metadata. Linked worktrees and
in-root alternate indexes use Git's actual routing, including physical index
aliases; exotic external indexes and symlink checkout roots refuse. A missing
index may be observed; unsafe existing indexes/locks (symlink/nonregular/hardlink,
foreign ownership or group/world-write) refuse. Lock age/size/content and absent
records never establish staleness. Task Start or past incident consent is not
confirmation for a current real checkout.

Recovery joins the existing common-directory managed creation-mutation flock
(nonblocking; its standard admission file may be created), re-resolves routing,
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
attempt. Source delivery does not install/update the running app or CLI.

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

`pivan-harness create-epic <slug> --title <title> --kind initiative|ongoing --goal-file <path> --why-file <path> --scope-file <path> [--repo-catalog-file <path>] [--json]` creates a canonical remote-visible epic on `origin/main`. The slug is lowercase kebab-case without the `E000N-` prefix; the helper fetches and fast-forwards from explicit `origin/main`, allocates the next unused E-number, writes `epic.md`, an empty canonical `INDEX.md`, the matching README row, and optional `repos.md`, commits only those owned paths, pushes, and returns metadata.

Rich Goal/Why/Scope/Repo catalog Markdown must come from UTF-8 files. `--kind initiative` inserts the row under `## Initiatives` with `□□□□□□□□□□   0%`, `🟡 In progress`, and `0 done`. `--kind ongoing` inserts under `## Ongoing` with `0 done` and sets epic status to `🔵 Active — ongoing`. `git config user.name` supplies the `**Owner:**` metadata and missing identity fails before mutation.

Failure semantics are fail-closed: the helper requires the primary workspace checkout on `main`, no unresolved conflicts, no helper-managed README/target-path dirt, and no pre-staged unrelated paths. It validates generated artifacts before staging, rolls back local helper-created files on failure, tolerates unrelated untracked files without staging them, and retries bounded remote movement by reconciling with fresh `origin/main` and allocating a new E-number. Use `--json` for machine-readable `epic_id`, paths, commit, push state, and attempt details.

## Initial task stub status

`create-task-stub <epic-path> <slug> --title "<title>" [--json] [--allow-pending]`
publishes an ordinary task stub for complete expansion and finalized Not started
intake, including E0001 improvement/friction-scan tasks. Stubs are always Not started;
the inert `--status` option was removed (T1743), so any `--status ...` is rejected as an
unknown argument before publication locking, reservation, fetch, filesystem/Git writes
or receipt effects, even in E0001. Exit codes: 0 published, 1 failed, 2 pending,
3 uncertain (2/3 only with `--allow-pending`; finish with `--reconcile`).

Creation also writes a complete schema-v1 `kanban.json` with Dispatcher-managed/A3
Intake/Ready defaults, null scheduler/owner and the creating distribution's optional
`createdWithPivanVersion`. It is enrolled with the task directory before publication;
planning-cost enrichment and exact publication retries/reconciliation preserve it.
No implementation version is inferred at creation. See
[Pivan version provenance](../src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md#pivan-version-provenance-t1502)
for deterministic version sources, Unknown and first confirmed implementation capture.

Ordinary publication retains helper-owned creator/UTC timestamp/navigation,
creating-to-finalized expansion, existing JSON result keys, receipts, retry budgets,
identity/recovery and unrelated-state protections. A receipt is publication, not
approval or Start consent; this command never starts a worker. Task-state sweeps
record friction only; explicit intake uses canonical creation without mandatory
layer/cost tables, calculator or joint approval. Qualitative layer guidance lives
in bundled `rh-task/task-lifecycle.md`.

Existing Proposed records remain visible/inspectable and non-startable, with saved
approval requirements read from their own packets (the legacy `e0001-proposals.md`
helper was retired in T1736).
There is no automatic conversion or historical rewrite. Older installed helpers
may still offer the retired production mode; report that compatibility limit,
never patch installed bytes or use a manual-writer fallback. Source delivery alone
is not installed adoption.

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
packet at this same canonical reservation/publication boundary and validates it
before exposure. T1663's protected-run-v2 logical records bind canonical workspace,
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

Canonical creation and native managed mutation share the Git-common-directory
`pivan-creation-mutation.lock` advisory flock (T1533), in addition to the native
app mutex and per-origin publication lock. Acquisition precedes mutable admission;
workspace/lock identity and native root/preference/generation are rechecked after
waiting. Helper acquisition is bounded to ten seconds; native interactive waits
retain three seconds and background work skips a busy owner. Kernel release on
exit/crash requires no stale-file deletion. Native pending reconciliation delegates
the flock to its child helper rather than deadlocking on nested acquisition.
Unmanaged Git writers remain subject to the existing refusal/preservation guards.
This does not enable sync or change its historical whole-index commit policy.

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
automatic lock repair, or session restart is performed. Normal operators receive this packaged behavior through a later
released installer/reinstall, not a source merge alone.

## Task publication recovery

### Opt-in recoverable pending publication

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

### Original precommit attempt recovery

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
recover these records; source delivery does not upgrade installed participants or
migrate historical tickets.

### Legacy failed-push recovery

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

A verified recovered receipt can feed the ordinary opted-in creator `task-start`
handoff with its original publication ID; recovery itself grants no launch consent.
A manually/externally persisted ticket without that same-origin receipt is refused
as `publication-missing`, not adopted or republished. Inspect recorded Kanban/session
evidence, Resume a preserved session, or use normal Kanban Start only after proving
no worker started. Never copy receipts, clear claims, or blindly retry an uncertain
launch. Missing/unsupported capability requires a coordinated app/runtime upgrade
(or supported manual recovery), not another launch API.

The `task-ready` command is retired (T1743) and refuses without effects: creators use
`task-start <task>` (the same handoff), and read-only target inspection is the app's
`task.ready-verify` operation. The internal `rh-task-ready.py` logic remains for both.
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

`pivan-harness trace append <trace-path> [--note <text>] (--bullet <text>... | --body-file <path> | --stdin)` appends one canonical entry to an existing `trace.md` inside the selected workspace. The heading uses the machine's current local minute (`### YYYY-MM-DD HH:MM`) and includes ` — <note>` only for a supplied nonempty single-line note.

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

## Draft terminal evidence declarations

Retired in T1743 together with "Opt-in structured terminal readiness": the
`terminal-evidence` command refuses without effects. See
[retired terminal evidence reports](terminal-evidence.md#retired-terminal-evidence-reports-t1743).

## Opt-in structured terminal readiness

Retired in T1743 (see above); these headings remain only as link anchors.

## Explicit workspace maintenance publication (T1740)

`workspace-publish` is explicit managed persistence for operator-approved exact-path
maintenance in the selected primary workspace. It needs no task, task lock,
worker, feature worktree or PR. The conversation-aware agent owns approval and
maintenance suitability; edit or install approval alone is not publication approval.
File extensions/keywords are not authorization. Maintenance includes an existing
custom skill/package installed as supplied (T1767), scripts and dependency metadata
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

`workspace-publish --help` gives the purpose, approval responsibility, publish/observe/resume examples, result states and exit codes; JSON is indented on a terminal and one line when piped (T1743). JSON results carry `state`, `commit`, `paths`, `localCreated`, `pushAttempted`,
`indexReconciled`, `remote`, `ref`, `operationIds`, `failure` and `nextAction`:

- `no-op`: no commit/push created; `refused`: no admitted publication effect.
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
or installed adoption. Older runtimes report unavailable; separately authorize a
compatible update, never patch installed bytes or manually push main as fallback.
Retired task-content and local-only artifacts remain unchanged.

## Explicit local task-content commits

```bash
pivan-harness task-content status /absolute/workspace/epics/E0005-example/T0001-example
pivan-harness task-content commit /absolute/workspace/epics/E0005-example/T0001-example
```

Retired by T1717 (and handled inside the CLI dispatcher since T1743, no longer listed);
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

`task-scratch path <task> [--create]` and root exports/source aliases stay compatible. Add `--category evidence|disposable` for finite canonical children. Creation exclusively registers new private directories with exact scoped inode/type/birth and marker proof; existing unclassified named data refuses adoption. Read-only resolution never creates metadata. Unknown categories/escapes/foreign or redirected identities refuse. Allocation/reuse uses a short exclusive canonical task-inode lease, shared with scratch deletion, rather than maintenance single-flight; unrelated tasks remain concurrent. Temporary task contention waits internally for at most five seconds (capped 50ms intervals); exhaustion reports operation/resource, elapsed/budget and holder unknown. Permanent proof/filesystem errors are not retried and interrupts release descriptors. Both categories share the root transaction domain; verification grants no indefinite use lease or age extension. Matching allocator/cleanup adoption with old operations settled is required; concurrent mixed-version scratch operations are unsupported, without receipt migration or installed patch authority.

`task-scratch preserve` was retired earlier and removed in T1743; select necessary failed/reproduction data into evidence with its purpose instead.

`task-scratch hygiene <task> [--json] [--recovery-justification <JSON>]` is bounded read-only exact-task inspection. Exit 0 allows warnings, 2 identifies positively proven substantial generated misplacement, and 3 reports unknown/incomplete scope or proof, not a blanket close veto. It never allocates, follows source aliases, clears historical markers or cleans data. See [warning-first hygiene](task-scratch.md#warning-first-pre-close-hygiene) for signatures, budgets, accounting and exact invocation-scoped recovery bindings.

## Attributed task completion

`task-finalize --capabilities` reports supported attributed lifecycle semantics.
`task-finalize <task> --close-authorized [--judgment <explanation>]` records the
operator/authorized session's acceptance without certifying evidence, checked boxes,
PR state or worker success. It preserves original observations and pending next actions.
New checklist attribution goes in the final Notes section, which is created if absent;
existing Notes content and already-Done recovery remain unchanged.
`--dry-run` performs no lifecycle/enrollment/acknowledgment effects. `--pr-json` is
optional metadata for the separate post-completion base-CI enrollment tail, not admission.
After the `RESULT:` block, an In-progress Kanban task gets the advisory [checklist progress reminder](kanban-workflows.md#checklist-progress-reminders-t1751),
read before lifecycle is written; it never gates completion or changes the exit code.

The checklist owner co-persists `Closed at` / `Closure ID` with a new actual closure,
including non-Kanban tasks. Repeated close/tail recovery preserves the fact; genuine
reopen/reclose replaces it. Kanban projects the same instant. Legacy already-terminal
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

For each new close attempt, including dry-run, the finalizer runs [warning-first scratch hygiene](task-scratch.md#warning-first-pre-close-hygiene) once before lifecycle writes. Only positively proven substantial generated misplacement without justified recovery adds a refusal; ordinary warnings, unknown proof and incomplete/failed inspection do not certify or veto completion. Optional `--recovery-justification <JSON>` binds one current reported tree and its retained purpose, not a blanket waiver or persistent bit. Prior accepted Done/tail recovery and `--resolve-closure` skip hygiene; closure clocks and independent gates are unchanged.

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

Matching finalizer and observer writers share a short Kanban commit boundary, outside
provider reads and enrollment/summary/native tails. An old observation can preserve its
remote-CI update across only the exact canonical close projection; concurrent control,
reopen, owner or target edits retain refusal. Mixed/older installed writers do not gain
this protocol from source delivery. `kanban-json-validate` (also run by workspace
validation) warns about Done-checklist/non-Done-or-incomplete Kanban independently of
`.lock`, with task/lane/substate and the authorized recovery command. The warning is
read-only, non-certifying and nonblocking, including explicitly labeled out-of-scope
observations; existing schema/reverse-direction errors remain errors.

The former `kanban-terminal-state` command is retired (T1743); its read-only structural
inspection stays internal (used by other helpers) with compatible
strict/soft exit and RESULT spellings. `close-eligible` is not approval or proof of validation.
It no longer classifies success/failure prose, queries PR providers or consumes optional
report assessment. Finalizer and foreground merge have no report-based admission edge; unattended merging is retired.
Missing, expired or damaged selectors/reports cannot veto supported completion.

The session still owns engineering sufficiency and explains explicitly accepted unfinished
delivery. Report failed/unknown/skipped observations truthfully; native settlement,
independent successor consent, checked-merge controls and resource fences remain separate.
See [participant compatibility, retirement and rollback](terminal-evidence.md#attributed-completion-t1229).
Optional reporting APIs above retain their wire behavior, never lifecycle authority.

## Operational file manifest

`cli.py::COMMANDS` is the dispatch truth; this table maps each named command to its runtime path and any former workspace script.

| Previous workspace path                        | Pivan runtime path                                                              | Named command                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `scripts/bootstrap/bootstrap-pivan-machine.sh` | `runtime/bootstrap/bootstrap-pivan-machine.sh`                                  | `bootstrap`                                                      |
| `scripts/agent/rh-checklist.py`                | `runtime/agent/rh-checklist.py`                                                 | `checklist`                                                      |
| New canonical epic creation helper             | `runtime/agent/rh-create-epic.py`                                               | `create-epic`                                                    |
| `scripts/agent/rh-create-task-stub.py`         | `runtime/agent/rh-create-task-stub.py`                                          | `create-task-stub`                                               |
| `scripts/hygiene/rh-dev-process-audit.py`      | `runtime/hygiene/rh-dev-process-audit.py`                                       | `dev-process-audit`                                              |
| Schema-v1 Kanban validation                    | `runtime/agent/rh-kanban-json-validate.py`                                      | `kanban-json-validate`                                           |
| Pivan-native command                           | `runtime/agent/kanban_pr_disposition.py`                                        | `kanban-pr-disposition`                                          |
| Shared advisory (T1751), no command of its own | `runtime/agent/checklist_reminder.py`                                           | used by `kanban-transition`, `trace`, `task-pr`, `task-finalize` |
| Former source compatibility entry point        | `runtime/agent/kanban_transition.py`                                            | `kanban-transition`                                              |
| `scripts/agent/rh-lock.py`                     | `runtime/agent/rh-lock.py`                                                      | `lock`                                                           |
| `scripts/agent/rh-pi-session-friction-scan.py` | `runtime/agent/rh-pi-session-friction-scan.py`                                  | `pi-session-friction-scan`                                       |
| `scripts/agent/rh-plan-checklist-lint.py`      | `runtime/agent/rh-plan-checklist-lint.py`                                       | `plan-checklist-lint`                                            |
| Former source compatibility wrapper            | `runtime/agent/rh-pr-smoke-assets.py`                                           | `smoke-evidence`                                                 |
| `scripts/agent/rh-sync-progress.py`            | `runtime/agent/rh-sync-progress.py`                                             | `sync-progress`                                                  |
| Pivan-native command                           | `runtime/agent/rh-task-ci-wait.py`                                              | `task-ci-wait`                                                   |
| Pivan-native command                           | `runtime/agent/rh-task-create-session.py`                                       | `task-create-session`                                            |
| `scripts/agent/rh-task-finalize.py`            | `runtime/agent/rh-task-finalize.py`                                             | `task-finalize`                                                  |
| Pivan-native command                           | `runtime/agent/rh-task-pr-merge.py`                                             | `task-pr-merge`                                                  |
| `scripts/agent/rh-task-pr.sh`                  | `runtime/agent/rh-task-pr.sh`                                                   | `task-pr`                                                        |
| Pivan-native command                           | `runtime/agent/rh-task-retention.py`                                            | `task-retention`                                                 |
| Pivan-native command                           | `runtime/agent/rh-task-scratch.py`                                              | `task-scratch`                                                   |
| New task source setup helper                   | `runtime/agent/rh-task-source-setup.py`                                         | `task-source-setup`                                              |
| Pivan-native command                           | `runtime/agent/rh-task-start.py`                                                | `task-start`                                                     |
| Manual trace entry composition                 | `runtime/agent/rh-trace.py`                                                     | `trace`                                                          |
| `scripts/ci/validate-harness.sh`               | `runtime/ci/validate-harness.sh`                                                | `validate-harness`                                               |
| Explicit approved workspace maintenance        | `runtime/agent/rh-workspace-publish.py` + `runtime/agent/workspace_mutation.py` | `workspace-publish`                                              |
| `scripts/hygiene/rh-worktree-audit.py`         | `runtime/hygiene/rh-worktree-audit.py`                                          | `worktree-audit`                                                 |

## Test and fixture manifest (25 files)

Historical record of the original scripts/ test migration; some listed files were later removed (e.g. the proposal-cost calculator tests in T1743).

The original 20 paths moved from `scripts/tests/` to `tools/pivan-harness/tests/`:

1. `agent/test_merge_triggered_deploy_policy.py`
2. `agent/test_rh_calc_proposal_cost.py`
3. `agent/test_rh_checklist_verify.py`
4. `agent/test_rh_create_task_stub.py`
5. `agent/test_rh_dev_process_audit.py`
6. `agent/test_rh_index_audit.py`
7. `agent/test_rh_kanban_json_validate.py`
8. `agent/test_rh_kanban_terminal_state.py`
9. `agent/test_rh_lock.py`
10. `agent/test_rh_pi_session_friction_scan.py`
11. `agent/test_rh_plan_checklist_lint.py`
12. `agent/test_rh_reserve_task_id.py`
13. `agent/test_rh_sync_progress.py`
14. `agent/test_rh_task_finalize.py`
15. `agent/test_rh_task_pr.py`
16. `agent/test_rh_validate_harness.py`
17. `agent/test_ticket_boundary_policy.py`
18. `ci/test_harness_workflow.py`
19. `ci/test_validate_harness_generated_progress_repair.py`
20. `fixtures/rh-calc-proposal-cost-example.json`

Five more joined that migrated set (adding task in brackets):

21. `test_worktree_paths.py` (T560)
22. `agent/test_rh_worktree_audit.py` (T560)
23. `agent/test_rh_trace.py` (T560)
24. `agent/test_rh_create_epic.py` (T161)
25. `agent/test_rh_task_source_setup.py` (T825)

Later suites outside the numbered record:

- `agent/test_workspace_operational_publish.py` and `agent/test_workspace_publish_recovery.py`
  (T1740): source/copied public CLI, real bare-origin publication/isolation, literal paths,
  hook/race refusals and original-commit recovery.
- `agent/test_checklist_reminder.py` (T1751): the advisory checklist reminder; per-command
  regressions live in the existing trace, task-pr, finalize and prompt-helper suites.

Policy tests read the still-app-maintained workspace scaffold copies of workspace-owned rules. CLI/package tests add explicit/cwd workspace discovery, source-clone independence, dispatch/exit parity, resource discovery, launcher collision, and version diagnostics coverage.

## Caller and dependency cutover

Current live callers are workspace `AGENTS.md`, `.agents/skills/**`, retained hygiene command docs, `.githooks/pre-push`, setup/schema/hygiene docs, Pivan startup readiness/local Check Rust callers, scaffold drift logic, and the workspace script-test workflow. They migrate to `pivan-harness`; historical task evidence remains untouched.

Workspace-bound runtime helpers may read/write only the selected workspace.
`smoke-evidence` (formerly `pr-smoke-assets`, still accepted as an alias) is explicitly source-worktree-bound as documented above. Sibling helper invocation resolves through `PIVAN_HARNESS_RUNTIME_ROOT`, never through `<workspace>/scripts`. Workspace validity is `AGENTS.md` + `README.md` + `epics/`; a scripts directory is not a marker.

`task-source-setup` is the preferred model-facing setup path for task source work. It resolves a single epic source repo from `repos.md` or an explicit `--repo`, calls `task-worktree`, creates/reuses the workspace-root `tmp/<epic-id>/<task-id>/source-worktree` alias, upserts canonical Kanban repository metadata, appends trace evidence, and prints a short copy-safe `git -C "$PIVAN_TASK_SCRATCH/source-worktree" ...` command.

`task-scratch path <task-path> [--create] [--category evidence|disposable]` resolves canonical root scratch and `task-scratch hygiene <task-path>` reports it read-only; the legacy migration subcommands and `preserve` were removed in T1743 (see [task scratch](task-scratch.md)).

The internal worktree helper (reached through `task-source-setup`) is the sole creator contract for all repositories. It defaults to `~/Library/Application Support/com.pivan.app/worktrees/<normalized-repo>/<normalized-task-or-branch>`, honors `PIVAN_WORKTREE_ROOT`/`--root`, creates root and repository `.metadata_never_index` markers before descendant content. The legacy direct-parent override and leftover deletion were removed in T1743 (read-only `--list-leftovers` remains internal; disposal is scheduler-owned). The worktree audit requires a local `.git` marker and canonical Git registration, reports ignored/upstream/ahead/size facts, and is read-only (removal and migration-plan options were removed in T1743); it never treats parent-repository discovery as proof that an unregistered directory is a worktree.

## Validation ownership

Pivan CI owns Ubuntu Python/pytest coverage for the portable package, Bash syntax plus macOS Bash 3.2 compatibility checks, Node/Rust guardrails, and package resource tests. macOS validation builds an unsigned local unified installer, verifies launcher collision behavior in an isolated prefix, installs the packaged command, and runs lifecycle fixtures with the Pivan source checkout unavailable.

Cutover order is strict: merge Pivan implementation, obtain explicit release publication authorization, publish/checksum/install-verify the compatible PKG, then merge workspace caller/removal changes. Before that release gate, the workspace-removal PR remains open. A compatible previous PKG plus the pre-removal workspace commit is the rollback pair.
