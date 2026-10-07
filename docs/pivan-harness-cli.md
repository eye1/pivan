# Pivan harness CLI and command manifest

Pivan owns and distributes the operational harness implementation. Workspaces own task/epic state, `.agents/`, root policy, and repo catalogs; they do not carry a `scripts/` implementation tree.

Task IDs use the strict **T0001–T9999** contract. See [four-digit identity](task-id-migration.md) for compatibility and retained evidence. The existing workspace conversion is a task-owned one-time operation, not a packaged CLI command.

## Offline reference documents

Generic Pivan references ship in the harness package, not the workspace scaffold:
`checklist-schema.md`, `kanban-json-schema.md`, `kanban.schema.json`, and `workspace-hygiene.md`.

```bash
pivan-harness docs list
pivan-harness docs show checklist-schema.md
pivan-harness docs path kanban.schema.json
```

`list` prints the four exact filenames; `show` prints UTF-8 content; `path` prints one
absolute readable path for an agent's read tool. These read-only commands work offline,
from any directory, without a workspace, source clone, Git or GitHub readiness.
Only the listed filenames are accepted, never arbitrary paths. Missing/unreadable
payload and unknown/unsafe names fail on stderr with nonzero status, with no fallback
to workspace copies. `list` verifies the complete payload before printing.

New scaffolds no longer seed these references or require them for drift checks.
Existing workspace docs are not automatically deleted: compare each copy with the
reviewed product baseline and preserve customized, uncertain and unrelated docs.
Prepare cleanup in a separate workspace PR only after source delivery; hold it until
an independently authorized runtime upgrade supports all three docs operations for
all four files and the new scaffold baseline. A staged fixture is not installed-version
proof. No source merge itself installs, upgrades or restarts the operator app.

## Independent application contract

Native app automation uses `pivan-harness app`, a versioned, allowlisted JSON interface, rather than agent command arguments or private script paths. See [App operational interface](app-operations.md) for the complete caller/effect matrix, wire schema, deadlines, cancellation and installer compatibility. Existing agent commands, help, exits and diagnostics remain supported. Legacy `kanban-remote-ci observe` retains combined delegation behavior; the new app uses separate observation and explicit delegated execution operations over shared domain logic.

## Installed command

`pivan-harness` is the stable command surface. It accepts `--workspace <path>` or discovers the nearest valid workspace from the current directory. The installed launcher uses Pivan's package-owned Python 3.12 entrypoint at `/Library/Pivan/python/bin/python3` and fails with reinstall/repair guidance if that managed runtime is missing or not Python 3.12. It does not search Homebrew, `PATH`, or old system/CLT Python as the normal runtime path. `pivan-harness --version` and `pivan-harness doctor` report the product version, runtime source, selected workspace, and Python/runtime paths.

Examples:

```bash
pivan-harness --workspace /path/to/pivan-workspace lock epics/E0007-task/T0001-task/.lock
pivan-harness checklist verify epics/E0007-task/T0001-task/checklist.md
pivan-harness checklist list epics/E0007-task/T0001-task/checklist.md
pivan-harness checklist check epics/E0007-task/T0001-task/checklist.md 2/2 2/3
pivan-harness trace append epics/E0007-task/T0001-task/trace.md --bullet "Recorded validation."
pivan-harness create-epic ai-training --title "AI Training" --kind initiative --goal-file /tmp/goal.md --why-file /tmp/why.md --scope-file /tmp/scope.md --json
pivan-harness task-source-setup /path/to/pivan-workspace/epics/E0007-task/T0001-task
pivan-harness task-worktree --repo km-payment --branch task/T0001-change
pivan-harness worktree-audit --migration-plan
pivan-harness validate-harness --scope E0007-task
pivan-harness task-pr --repo /path/to/source-worktree --title "T0001 — Change" --body-file /tmp/pr.md
pivan-harness run agent/rh-checklist.py verify epics/E0007-task/T0001-task/checklist.md
```

The `run <runtime-relative-path>` compatibility surface exposes every migrated operation while named aliases provide the normal operator/skill path. Child exit codes and stdout/stderr are passed through unchanged. The CLI exports `PIVAN_WORKSPACE_ROOT`, `PIVAN_WORKSPACE_ROOT`, `PIVAN_HARNESS_RUNTIME_ROOT`, and `PIVAN_HARNESS_PYTHON` for bundled helpers so nested Python helpers reuse the selected interpreter instead of falling back to ambient `python3`.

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

`sync-progress` and `index-audit` derive the complete INDEX status cell from the
root checklist lifecycle status plus canonical `Blocked by: E000N/TNNNN — reason`
lines. References keep first-occurrence order with duplicates removed. Audit
compares that entire rendered cell: missing, extra, wrong or reordered references
remain status mismatches. Explicit `index-audit --repair` uses the same rendering;
it changes generated INDEX rows, not checklist status or blocker lines.

Dependency decoration does not change lifecycle-based severity: In progress
progress drift remains warning-only unless `--strict-active-progress` is selected.
Use disposable fixtures for repair smoke; source validation does not update
installed tooling or authorize broad live repair.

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

Authoritative PR metadata is printed before remote-CI registration. Non-Kanban
tasks retain warning-success. For Kanban tasks, only the structured skip
`workflow identity unavailable and repository is not enrolled` for the intended
repository/task is warning-success, provided no existing enrollment/workflow
contract or explicit structured hosted-CI gate requires registration. This means
**PR operation succeeded; remote CI not enrolled/unavailable**, not CI passed.
Other skips, malformed/mixed results, missing persisted request evidence, or a
nonzero registrar exit remain hard failures. If registration fails after a PR
exists, use the printed URL to inspect/update that PR; do not repeat creation
blindly. The helper neither enrolls repositories automatically nor waives close,
merge, or hosted-CI policy gates.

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

## GUI prompt helper commands

`pivan-harness kanban-transition <task-path> --phase <phase> --next-action "..." --evidence "..."`
forwards the existing execution phase aliases, repository/PR flags and timestamps.
Manual execution requires all of `--lane`, `--substate` and a canonical `--run-state`;
omitting run-state or supplying unsupported `pending` refuses rather than guessing
or creating invalid state. Phase/manual execution still updates scheduler facts.

For descriptive creator bookkeeping, explicitly select:

```bash
pivan-harness kanban-transition <task-path> --bookkeeping --next-action "Packet ready." --evidence "Packet inspected."
```

This requires an existing valid schema-v1 record. Optional `--lane` and `--substate`
must exactly reaffirm its current values; neither lane movement nor terminalization
is permitted. Only `lastUpdated`, `handoffNextAction`, `handoffEvidence` and an
appended typed same-lane transition may change (`--timestamp` and
`--transition-note` customize descriptive history). Scheduler and owner remain
unchanged, including null scheduler and inert legacy deadline. Bookkeeping cannot
combine with phase/run-state, outcome/resume-prompt, repository or PR controls.
It grants no execution, launch, consent, migration or close authority.

Both modes admit the selected workspace and refuse targets in another workspace
(select the matching global `--workspace`). Existing input and complete candidate
are checked by the canonical validator with the sibling checklist's lifecycle
profile, without local-check-only relaxation, before resource-generation
invalidation or writes. Supported optional metadata and independent gates/Stop/Pause
controls are preserved; missing records, newer schemas, malformed input and invalid
candidates refuse without changing task/index bytes or admission-generation evidence.
`done` means Review/PR + Done evidence pending, not lifecycle finalization, chain
approval or session launch.

`pivan-harness pr-smoke-assets --source-worktree "/absolute/source worktree" --task T0123 --task-path "$PIVAN_TASK_PATH" --label "Scenario" --screenshot "$PIVAN_TASK_SCRATCH/screenshots/proof.png" --analysis "Actual inspected UI state and pass/fail rationale"`
retains inspected **local-only** evidence. The historical command name remains,
but it never stages, commits or uploads screenshots. Explicit absolute source Git
root and full canonical task/workspace identity are required; task-ID lookup is
forbidden. Relative inputs resolve in the source worktree. Inputs must be regular,
non-symlink PNG/JPEG/WebP/GIF files (16 MiB maximum) inside that worktree or task
scratch. Noncanonical inputs are copied atomically to unique canonical task scratch
`screenshots/` filenames; canonical images are reused without overwriting.

Inspect the image before supplying `--analysis`. Copy the printed `Local smoke
evidence: {...}` records verbatim into durable task/PR text. Records contain full
workspace-relative task identity, scenario, source revision/dirty fact, local image
reference, capture/inspection outcomes, visual analysis, inspection timestamp,
size/hash and temporary-storage declaration. Images are not remotely viewable and
expire under existing scratch retention; valid recorded inspection evidence does
not fail retrospectively after expiration. Malformed/foreign/failed evidence and
contradictory smoke failures still fail terminal verification. Legacy remote assets
remain readable and untouched. Deprecated `--repo`, `--head`, `--durable-ref` are
accepted with diagnostics but generate no Git links. `--dry-run` validates inputs
without writing or emitting success evidence. Both commands expose `--help`.

The package includes both implementations and required imports; neither command
needs a Pivan source clone. The old source scripts remain compatibility entry
points, not separately maintained implementations. Upgrade the app and harness
runtime together through a later authorized compatible unified installer before
using the new generated instructions. Source/package tests do not prove the
operator's installed runtime was upgraded; these commands authorize no installation.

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

## Task creation index-lock recovery

`create-task-stub` retries confirmed Git index-lock acquisition contention during
path-scoped staging and demonstrably safe commit preparation. Increasing backoff
uses one 10-second recovery budget shared by staging, commit recovery and all
publication attempts. Ordinary Git/network operations have no new timeout;
`--max-retries` still controls remote-movement publication attempts. Merge, push
and cleanup commands are not replayed for index-lock errors.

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

After a failed push, `create-task-stub` fetches fresh `origin/main` and checks
whether it contains the exact attempted commit. If the task still retains its
creation identity, required artifacts and generated INDEX row, recovery returns
the original task ID/path/commit, even on the last allowed attempt. A retained
descendant fast-forwards normally without regenerating newer task state. Success
keeps `push_status: pushed`; the attempt reports `already-published` and the
verified remote commit. Receipts keep the original publication commit as event ID.
Notification failure remains a warning, never a reason to republish.

Unknown fetch/ancestry, removed/replaced task artifacts, changed local task or
summary files, and failed reconciliation stop with retained-path/commit diagnostics,
no receipt and no new reservation. Inspect that evidence before retrying; the
retained commit alone does not prove publication. Verified unlanded remote movement
can retry only with unchanged owned paths and no concurrent staging, using checked
Git reconciliation rather than directory deletion. Exhaustion retains the attempted
commit/files. Unrelated edits are preserved; overlapping changes refuse recovery.
This is failed-push recovery within one invocation, not cross-invocation request
deduplication. Normal installed delivery requires a later compatible installer.

## Trace append

`pivan-harness trace append <trace-path> [--note <text>] (--bullet <text>... | --body-file <path>)` appends one canonical entry to an existing `trace.md` inside the selected workspace. The heading uses the machine's current local minute (`### YYYY-MM-DD HH:MM`) and includes ` — <note>` only for a supplied nonempty single-line note.

Cockpit Trace and editor trace preview recognize both named and timestamp-only headings as separate entries and render them newest-first (later source entry first for equal timestamps). Date-looking headings in fenced code examples remain markdown content; presentation never rewrites the trace.

Use repeated `--bullet` values for simple single-line text. For Markdown containing backticks, shell variables, pipes, or other shell-sensitive text, prefer a UTF-8 `--body-file`; every nonblank line in that file must already be a nonempty canonical `- ` bullet. The two body modes are mutually exclusive.

The helper validates only the target and new entry. It preserves existing bytes, does not parse or repair historical content, and appends the actual current local minute even when an older clock value follows a later historical timestamp. Invalid paths, notes, modes, bullets, or body-file lines fail without mutation. Workspace agent guidance must adopt this command only after a normal Pivan release containing it is published and installed.

## Draft terminal evidence declarations

`pivan-harness terminal-evidence capabilities|record|validate` exposes additive
protocol-v1 draft recording at `<task>/terminal-evidence.json`. It never selects
readiness or changes Kanban/lifecycle authority. The writer binds session reports
to selected Git/source identity and actual confined receipt bytes, rejects stale
updates, and distinguishes reports from helper byte observations. Read-only
validation retains failed/unknown/skipped outcomes as unresolved and never parses
explanation text for success. See the [wire/CLI contract and executable fixtures](terminal-evidence.md)
for exact keys, update tokens, exit codes, local screenshot retention and capability
boundaries. Existing legacy tasks/consumers remain unchanged; source delivery is
not installed adoption.

The optional `gate-facts/1` capability extends that same draft with finite adverse
facts, scoped existing smoke-omission reports and canonical PR/hosted references.
It does not activate lifecycle readers or clear any saved controls. See the exact
[kind/precedence/authority matrix](terminal-evidence.md#operational-facts-and-references-gate-facts1).
Unsupported hosted-exception provenance is explicitly unavailable, never inferred
from explanatory text or presented as new consent.

## Opt-in structured terminal readiness

`terminal-evidence activate|adopt|assess` uses the explicit compatible consumer contract
and the existing single draft envelope; see [exact admission, results and fixture
commands](terminal-evidence.md#structured-consumer-admission-t1206). Draft presence
is never adoption. Selected mode does not scan explanatory narrative and does not
fall back when data/capability is unsupported. Canonical provider/CI, saved controls,
merge/close authority and legacy behavior for unselected tasks remain independent.
Source capability does not prove installed adoption; no release/install is authorized.

Compatible `create-task-stub` initializes structured selection plus unresolved evidence
before publication. The matching app/runtime descriptor and app-channel handshake are
required; incompatible participants refuse rather than creating legacy tasks silently.
Existing tasks are unchanged. Explicit single-task `adopt` reuses completed-evidence
activation, reports adopted/unchanged/refused and grants no execution authority.
See [defaults, participant admission and rollback limits](terminal-evidence.md#future-task-defaults-and-explicit-adoption-t1207).

## Terminal failure evidence

This section describes the **legacy, unselected** narrative compatibility path.
Structured selected tasks use the declaration assessment above, not these sentences.

`kanban-terminal-state` recognizes complete local assertions such as `No failed checks`,
`no known failed checks`, `offline failure smoke passed`, and `healthy/failure smoke passed`
as non-failures. Recognition is case-insensitive and bounded by punctuation, newlines, or
conjunctions; unsupported qualifications remain conservative. Only the benign failure word
is excluded, not neighboring assertions or other evidence fields.

The recorded passing list `Final smoke passed: isolated Tauri normal/narrow/wrapped/error`
also supplies positive smoke evidence without treating its `error` scenario label as an
execution error. This finite form permits optional `Final` and `isolated Tauri`, and the
ordered list `normal[/narrow][/wrapped]/error` (brackets denote optional segments).
Case, surrounding whitespace, bullet prefixes and assertion-ending punctuation follow the
same rules above. Unknown labels or qualifiers are not exempt. Only `error` is masked:
`Final smoke passed: normal/error but failed` and a neighboring `runtime error` or
`final smoke failed` remain failures. Missing, conditional, negated or uncertain passing-list
assertions do not establish success; a scenario list never supplies validation or release evidence.

The complete prohibition `no manual release/install/restart, direct protected pushes or
failed-guardrail bypass` is also recognized (case-insensitive, with surrounding whitespace,
optional bullet and assertion-ending punctuation). Its list is finite: qualifiers, mixed
positive actions, adjacent affirmative violations and structured failures remain authoritative.
A prohibition supplies no passing validation or smoke evidence.

T1197 adds two complete recorded lists:

- `No manual release/deploy/install/restart, protected push/bypass, secret capture, historical rewrite or runtime redesign.`
- `No live bulk mutation, session termination, worktree deletion, app restart/install/release, protected direct push or failed-guardrail bypass authorized.`

The complete recorded requirement `Explicit hosted/remote-coverage requirements, failed local checks/smoke, independent guardrails, Stop/Pause, session/consent and protection/human/production gates remain binding.`
is policy, not an observed failure. Only named action/failure words are masked; the rest of each assertion is retained.
These finite forms support case, surrounding whitespace, bullets, slash spacing and terminal punctuation, not qualifications or arbitrary policy lists.
Neighboring affirmative violations, local failures, `runtime error` and independent structured failures remain blocking.
Standalone `runtime error` is explicit execution-failure evidence, even without a nearby validation/smoke label.
Shared local-sufficient readiness also rejects performed protected/admin bypasses without requiring a smoke-omission declaration.

The complete affirmative `validation/smoke and release note passed` supplies validation and smoke proof.
Its finite list owns the internal `and`; negated, conditional, uncertain or qualified forms do not supply proof.
A separate release-note decision/fragment declaration is still required. Contradictory local failure remains authoritative;
release-only success or an omitted current smoke assertion cannot manufacture smoke proof.

A truthful `Smoke: skipped — explicit operator override in plan.md` assertion can satisfy
only the omitted smoke portion of local-sufficient readiness. Authority comes exclusively
from the same task root's non-symlink canonical `plan.md`, with checklist H1 matching the
directory task ID. Under `## Constraints and explicit operator override`, the verifier
recognizes the retained sentence `The operator explicitly says “<instruction>”; this ticket
records that scoped Pivan-process override:`. The quoted instruction must contain an
unconditional `skip smoke` clause; foreign task IDs, conditional/uncertain instructions,
missing/malformed authority and arbitrary PR/trace/document prose cannot authorize omission.
This verifies existing recorded operator consent; helpers never create it. The verifier
reports the quoted reason and `plan.md` source as **skipped**, never passed.

Terminal verification, finalizer and delegated readiness share this narrow contract.
Actual local validation and release-note evidence remain required, as do PR merge/provenance,
applicable policy and hosted-CI registration. Required-smoke failures, local failures,
explicit hosted/remote-coverage failures, independent structured failures, unregistered hosted/history evidence, Stop/Pause and human/open-PR gates remain stops.
A smoke omission cannot enable the separate hosted-failure override path.

Negation alone supplies no passing validation or smoke evidence. `smoke not passed`,
`local validation not passed` and `no evidence that smoke passed` do not satisfy requirements. Affirmative failures,
failed scheduler/request/check/history records, PR/HITL gates, CI provenance and explicit
hosted-CI override prerequisites remain authoritative. The [registered asynchronous
failure contract](monitoring-workflows.md#registered-asynchronous-failure-lifecycle-t1192)
separates truthful hosted red from default local-complete lifecycle: canonical per-contract
ownership is required, and only an authorized finalizer reconciles CI-only scheduler
failure while retaining its historical receipt and unresolved remote enrollment. No schema or close-authority change
is introduced; installed operators receive this runtime behavior through a compatible Pivan
installer update, not by editing task history.

## Operational file manifest (26 commands)

| Previous workspace path                        | Pivan runtime path                                                         | Named command              |
| ---------------------------------------------- | -------------------------------------------------------------------------- | -------------------------- |
| `scripts/agent/rh-calc-proposal-cost.py`       | `runtime/agent/rh-calc-proposal-cost.py`                                   | `calc-proposal-cost`       |
| `scripts/agent/rh-checklist.py`                | `runtime/agent/rh-checklist.py`                                            | `checklist`                |
| New canonical epic creation helper             | `runtime/agent/rh-create-epic.py`                                          | `create-epic`              |
| `scripts/agent/rh-create-task-stub.py`         | `runtime/agent/rh-create-task-stub.py`                                     | `create-task-stub`         |
| `scripts/agent/rh-index-audit.py`              | `runtime/agent/rh-index-audit.py`                                          | `index-audit`              |
| Schema-v1 Kanban validation                    | `runtime/agent/rh-kanban-json-validate.py`                                 | `kanban-json-validate`     |
| Source `scripts/kanban_session_transition.py`  | `runtime/agent/kanban_transition.py`                                       | `kanban-transition`        |
| Source `scripts/pr_smoke_assets.sh`            | `runtime/agent/rh-pr-smoke-assets.py` + `runtime/agent/pr-smoke-assets.sh` | `pr-smoke-assets`          |
| `scripts/agent/rh-kanban-terminal-state.py`    | `runtime/agent/rh-kanban-terminal-state.py`                                | `kanban-terminal-state`    |
| `scripts/agent/rh-lock.py`                     | `runtime/agent/rh-lock.py`                                                 | `lock`                     |
| `scripts/agent/rh-pi-session-friction-scan.py` | `runtime/agent/rh-pi-session-friction-scan.py`                             | `pi-session-friction-scan` |
| `scripts/agent/rh-plan-checklist-lint.py`      | `runtime/agent/rh-plan-checklist-lint.py`                                  | `plan-checklist-lint`      |
| `scripts/agent/rh-reserve-task-id.py`          | `runtime/agent/rh-reserve-task-id.py`                                      | `reserve-task-id`          |
| `scripts/agent/rh-sync-progress.py`            | `runtime/agent/rh-sync-progress.py`                                        | `sync-progress`            |
| `scripts/agent/rh-task-finalize.py`            | `runtime/agent/rh-task-finalize.py`                                        | `task-finalize`            |
| `scripts/agent/rh-task-pr.sh`                  | `runtime/agent/rh-task-pr.sh`                                              | `task-pr`                  |
| New task source setup helper                   | `runtime/agent/rh-task-source-setup.py`                                    | `task-source-setup`        |
| Repo-specific/manual worktree creation         | `runtime/agent/rh-task-worktree.sh` + `runtime/worktree_paths.py`          | `task-worktree`            |
| Manual trace entry composition                 | `runtime/agent/rh-trace.py`                                                | `trace`                    |
| `scripts/agent/rh-validate-harness.py`         | `runtime/agent/rh-validate-harness.py`                                     | `validate-harness-core`    |
| `scripts/bootstrap/bootstrap-pivan-machine.sh` | `runtime/bootstrap/bootstrap-pivan-machine.sh`                             | `bootstrap`                |
| `scripts/ci/run-script-tests.sh`               | `runtime/ci/run-script-tests.sh`                                           | `script-tests`             |
| `scripts/ci/scan-open-kanban.sh`               | `runtime/ci/scan-open-kanban.sh`                                           | `scan-open-kanban`         |
| `scripts/ci/validate-harness.sh`               | `runtime/ci/validate-harness.sh`                                           | `validate-harness`         |
| `scripts/hygiene/rh-dev-process-audit.py`      | `runtime/hygiene/rh-dev-process-audit.py`                                  | `dev-process-audit`        |
| `scripts/hygiene/rh-worktree-audit.py`         | `runtime/hygiene/rh-worktree-audit.py`                                     | `worktree-audit`           |

## Test and fixture manifest (25 files)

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

T560 adds:

21. `test_worktree_paths.py`
22. `agent/test_rh_worktree_audit.py`
23. `agent/test_rh_trace.py`

T161 adds:

24. `agent/test_rh_create_epic.py`

T825 adds:

25. `agent/test_rh_task_source_setup.py`

Policy tests read the still-app-maintained workspace scaffold copies of workspace-owned rules. CLI/package tests add explicit/cwd workspace discovery, source-clone independence, dispatch/exit parity, resource discovery, launcher collision, and version diagnostics coverage.

## Caller and dependency cutover

Current live callers are workspace `AGENTS.md`, `.agents/skills/**`, retained hygiene command docs, `.githooks/pre-push`, setup/schema/hygiene docs, Pivan startup readiness/local Check Rust callers, scaffold drift logic, and the workspace script-test workflow. They migrate to `pivan-harness`; historical task evidence remains untouched.

Workspace-bound runtime helpers may read/write only the selected workspace.
`pr-smoke-assets` is explicitly source-worktree-bound as documented above. Sibling helper invocation resolves through `PIVAN_HARNESS_RUNTIME_ROOT`, never through `<workspace>/scripts`. Workspace validity is `AGENTS.md` + `README.md` + `epics/`; a scripts directory is not a marker.

`task-source-setup` is the preferred model-facing setup path for task source work. It resolves a single epic source repo from `repos.md` or an explicit `--repo`, calls `task-worktree`, creates/reuses the workspace-root `tmp/<epic-id>/<task-id>/source-worktree` alias, upserts canonical Kanban repository metadata, appends trace evidence, and prints a short copy-safe `git -C "$PIVAN_TASK_SCRATCH/source-worktree" ...` command.

`task-scratch path <task-path> [--create]` resolves canonical root scratch; `inventory`, `check`, `register-exceptions` and explicit `cleanup --apply` own the bounded transition described in [task scratch rollout](task-scratch.md).

`task-worktree` is the sole creator contract for all repositories. It defaults to `~/Library/Application Support/com.pivan.app/worktrees/<normalized-repo>/<normalized-task-or-branch>`, honors `PIVAN_WORKTREE_ROOT`/`--root`, creates root and repository `.metadata_never_index` markers before descendant content, and accepts an explicit legacy direct-parent override only for migration compatibility. The worktree audit requires a local `.git` marker and canonical Git registration, reports ignored/upstream/ahead/size facts, and offers a read-only `--migration-plan`; it never treats parent-repository discovery as proof that an unregistered directory is a worktree.

## Validation ownership

Pivan CI owns Ubuntu Python/pytest coverage for the portable package, Bash syntax plus macOS Bash 3.2 compatibility checks, Node/Rust guardrails, and package resource tests. macOS validation builds an unsigned local unified installer, verifies launcher collision behavior in an isolated prefix, installs the packaged command, and runs lifecycle fixtures with the Pivan source checkout unavailable.

Cutover order is strict: merge Pivan implementation, obtain explicit release publication authorization, publish/checksum/install-verify the compatible PKG, then merge workspace caller/removal changes. Before that release gate, the workspace-removal PR remains open. A compatible previous PKG plus the pre-removal workspace commit is the rollback pair.
