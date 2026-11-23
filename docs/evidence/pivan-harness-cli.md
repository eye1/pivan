# Evidence — Pivan harness CLI and command manifest

← [Pivan harness CLI and command manifest](../pivan-harness-cli.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Caller and dependency cutover

Current live callers are workspace `AGENTS.md`, `.agents/skills/**`, retained hygiene command docs, `.githooks/pre-push`, setup/schema/hygiene docs, Pivan startup readiness/local Check Rust callers, scaffold drift logic, and the workspace script-test workflow. They migrate to `pivan-harness`; historical task evidence remains untouched.

Workspace-bound runtime helpers may read/write only the selected workspace.
`smoke-evidence` (formerly `pr-smoke-assets`, still accepted as an alias) is explicitly source-worktree-bound as documented above. Sibling helper invocation resolves through `PIVAN_HARNESS_RUNTIME_ROOT`, never through `<workspace>/scripts`. Workspace validity is `AGENTS.md` + `README.md` + `epics/`; a scripts directory is not a marker.

`task-source-setup` is the preferred model-facing setup path for task source work. It resolves a single epic source repo from `repos.json` or an explicit `--repo`, calls `task-worktree`, creates/reuses the workspace-root `tmp/<epic-id>/<task-id>/source-worktree` alias, upserts canonical Kanban repository metadata, appends trace evidence, and prints a short copy-safe `git -C "$PIVAN_TASK_SCRATCH/source-worktree" ...` command.

`task-scratch path <task-path> [--create] [--category evidence|disposable]` resolves canonical root scratch and `task-scratch hygiene <task-path>` reports it read-only; the legacy migration subcommands and `preserve` were removed in T1743 (see [task scratch](../task-scratch.md)).

The internal worktree helper (reached through `task-source-setup`) is the sole creator contract for all repositories. It defaults to `~/Library/Application Support/com.pivan.app/worktrees/<normalized-repo>/<normalized-task-or-branch>`, honors `PIVAN_WORKTREE_ROOT`/`--root`, creates root and repository `.metadata_never_index` markers before descendant content. The legacy direct-parent override and leftover deletion were removed in T1743 (read-only `--list-leftovers` remains internal; disposal is scheduler-owned). The worktree audit requires a local `.git` marker and canonical Git registration, reports ignored/upstream/ahead/size facts, and is read-only (removal and migration-plan options were removed in T1743); it never treats parent-repository discovery as proof that an unregistered directory is a worktree.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/pivan-harness-cli.md — Offline reference documents (baseline L99)

``````````text
Retired by T1743. The checklist and Kanban schemas ship with the bundled `task`
skill: [`checklist-schema.md`](../src-tauri/harness-skills/.agents/skills/task/checklist-schema.md),
[`kanban-json-schema.md`](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md)
and [`kanban.schema.json`](../src-tauri/harness-skills/.agents/skills/task/kanban.schema.json).
Agents read them with the read tool next to the advertised `task/SKILL.md`, which
lists them under Helper refs. `workspace-hygiene.md` was retired: its advice to run
removal commands conflicted with scheduler-owned worktree disposal; use
`worktree-audit --help` and `dev-process-audit --help`.
``````````

### 2. docs/pivan-harness-cli.md — Offline reference documents (baseline L108)

``````````text
`pivan-harness docs ...` (any arguments) now prints that location on stderr and exits
1 without reading or changing anything, and is not offered as a typo suggestion.
`help docs` explains the retirement. Older installed harnesses still serve the
previous packaged copies until a compatible installer is adopted; workspace copies
are never touched.
``````````

### 3. docs/pivan-harness-cli.md — Protected-branch monitoring enrollment (T1625) (baseline L120)

``````````text
`task-pr` outcomes and `task-finalize` tails (through the internal remote-CI registration script; the public `kanban-remote-ci` command is retired in T1743) enroll a durable workspace-owned repository plus optional finite task/PR revision context. Their version-1 receipt names `monitoring: "protected-branches"`, repository, association ID, generation and whether registration changed state. It is not hosted coverage, merge approval or task success. Duplicate activity coalesces canonical provider identity; new task activity does not append an indefinite historical alarm.
``````````

### 4. docs/pivan-harness-cli.md — Exact delayed merge handoff (baseline L130)

``````````text
Retired by T1602; this heading is a compatibility anchor. Direct unattended execution
refuses without new effects, and the `task-merge` CLI command itself is retired (T1743).
Strict historical v1/v2 records stay readable through the app's native merge-control operation, preserving unknown/in-flight outcomes without replay or rollback
claims. Old running participants can still complete previously issued requests;
source delivery is not installed adoption or live revocation authority.
[Compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230).
``````````

### 5. docs/pivan-harness-cli.md — Installed command (baseline L251)

``````````text
`pivan-harness` is the stable command surface. Each session works in exactly one workspace: the Pivan session's `PIVAN_WORKSPACE_ROOT` (always set for Pi processes and Bash calls), otherwise the workspace selected in the app (`workspaceRoot` in the app's `workspace.json`). The current directory is never searched, and a configured but invalid source is refused rather than skipped. Without a workspace, commands that need one fail with `no Pivan workspace: run from a Pivan session (PIVAN_WORKSPACE_ROOT) or select a workspace in the Pivan app`. `bootstrap`, `task-ci-wait`, `task-create-session` and every `<command> --help`/`-h` run without a workspace (bootstrap then checks its current directory for first-time setup). An undocumented `--workspace <path>` override exists for tests, scripts and nested helper calls (T1743).
``````````

### 6. docs/pivan-harness-cli.md — Installed command (baseline L253)

``````````text
The launcher uses only Pivan's package-owned Python 3.12 at `/Library/Pivan/python/bin/python3` (never Homebrew, `PATH` or system Python) and fails with reinstall/repair guidance if it is missing or not 3.12. `pivan-harness --version` and `doctor` report the product version, runtime source, selected workspace and Python/runtime paths. `doctor` prints one line per area (version/source, package, Python, workspace, git/gh, git operation records) and a `Problems:` list with fixes, or `No problems found.`; it exits 1 when any problem is listed. `doctor --json` prints the full report with the same exit status; other options are refused (T1743).
``````````

### 7. docs/pivan-harness-cli.md — Installed command (baseline L257)

``````````text
Named commands are the only dispatch route (the former `run <path>` entry refuses, T1743). Child exit codes and output pass through unchanged. The CLI exports `PIVAN_WORKSPACE_ROOT`, `PIVAN_HARNESS_RUNTIME_ROOT`, `PIVAN_HARNESS_PACKAGE_ROOT`, `PIVAN_HARNESS_VERSION` and `PIVAN_HARNESS_PYTHON` so nested helpers reuse the selected interpreter.
``````````

### 8. docs/pivan-harness-cli.md — Installed command (baseline L259)

``````````text
**`validate-harness`.** Help wins over any mixed operational flags and runs no validation or writes. Repeatable `--scope <epic-or-task>` (`E0005`, `E0005-pivan`, `epics/...` or an absolute path) scopes INDEX/Kanban audits; each value resolves once, and unknown/ambiguous/non-epic values or unknown options exit 2 without validating. `--repair-generated-progress` repairs generated summaries then validates strictly; `--local-check-noise-policy` applies the Kanban local-check warning policy. Without scope, `CHANGED_EPICS`, then `CHANGED_DIRS`, then GitHub Actions change discovery select touched epics; otherwise audits are workspace-wide. The core pass always validates the full workspace (the standalone `validate-harness-core` is retired, T1743).
``````````

### 9. docs/pivan-harness-cli.md — Summary synchronization and guided handoff (baseline L315)

``````````text
`sync-progress <epic-slug> <task-id>` derives and writes summaries once. T1471
retires the workspace-effect admission owner and its T1470-only contention recovery;
there is no replacement lock, sleep/backoff or transient classification. Real
parsing/validation/storage/write failures and partial effects propagate without replay.
``````````

### 10. docs/pivan-harness-cli.md — Summary synchronization and guided handoff (baseline L330)

``````````text
Older installed T1470 participants may still perform their narrowly classified
admission recovery; source delivery does not upgrade them or authorize installation
or restart. Never classify a content/validation failure as transient merely because
an old workspace-effect Busy source has been retired.
``````````

### 11. docs/pivan-harness-cli.md — Explicitly create or reuse another allocation; this does not switch the default: (baseline L421)

``````````text
The internal worktree helper behind `task-source-setup` (the former public `task-worktree` command, retired in T1743) creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, creates `.metadata_never_index` at root/repo parent before content, supports `PIVAN_WORKTREE_ROOT`/`--root`, and prints branch/base/path. Legacy-root scans are bounded migration/cleanup only.
``````````

### 12. docs/pivan-harness-cli.md — Intentional opt-out, with no deferred/background sync: (baseline L483)

``````````text
This additive **foreground** command does not grant merge authority. Apply current
caller/task/repository gates first. Unattended merging is retired; the `task-merge` command is retired too (T1743). This command neither changes historical
controls, scheduler state, task lifecycle nor CI enrollment. Source
publication does not install the command: compatible installer adoption is separate.
``````````

### 13. docs/pivan-harness-cli.md — Installer-managed pytest (baseline L635)

``````````text
Pivan-launched local CI captures the managed interpreter before scrubbing session
routing, then uses a scratch Python-only adapter for probes and nested tests.
A stale managed runtime fails actionably, never via ambient fallback. Validation
and readiness do not provision dependencies. Normal operators receive this change
through a later released installer upgrade/repair, not an app-only rebuild.
``````````

### 14. docs/pivan-harness-cli.md — Reader and downstream producer contract (baseline L734)

``````````text
A stable reference is **physical store path + operationId**, not a PID or a task
copy of the record. One collision-resistant 32-hex operation ID identifies one actual Git process
or one attempted helper index-lock interval (T1408 below); never both.
Adapter-routed nested children receive distinct IDs and optional parent references.
Use the installed read-only single-ID route:
``````````

### 15. docs/pivan-harness-cli.md — Reader and downstream producer contract (baseline L745)

``````````text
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
``````````

### 16. docs/pivan-harness-cli.md — Helper-held index-lock intervals (T1408) (baseline L877)

``````````text
`task_completion.index_lock` records one attempted admission in the same store, with
producer `helper-index-lock`, category `index-lock`, ordinary repository/context/parent
fields and a `helper` object. Its closed `purpose` is `content-status`, `content-commit`,
`task-finalize`, `task-finalize-dry-run` or `unspecified`; content purposes remain readable historical values, not new producers after T1717. Explicit caller task and available
session/call context are facts, not authorization. `helper.process` contains the helper's
PID/birth/boot; `git` remains unobserved. Each actual adapter-routed Git child keeps its
own record and scoped `parentOperationId`. A context-local copied environment is reset
on nested/exceptional exit; no process-global current-task assignment is made.
``````````

### 17. docs/pivan-harness-cli.md — Bounded task-content inspection (T1431) (baseline L915)

``````````text
Historical implementation reference only: T1717 removes these attachment inspections and commit production; current completion retains independent Git/HEAD/index/writer safety in `task_completion`. The following describes older participants, not current close prerequisites.
``````````

### 18. docs/pivan-harness-cli.md — Bounded task-content inspection (T1431) (baseline L917)

``````````text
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
``````````

### 19. docs/pivan-harness-cli.md — Bounded task-content inspection (T1431) (baseline L928)

``````````text
Hidden index flags, symlinks/gitlinks, clean-filter byte hashes, HEAD/index/content
snapshots, foreign writer exclusion and both inspections are unchanged. Completion
tails remain under the original lock; no live-lock deletion, timeout-based recovery
or process termination is added. Nonignored global untracked candidates and owned
content can still be large; Git calls retain their existing timeouts.
``````````

### 20. docs/pivan-harness-cli.md — Bounded task-content inspection (T1431) (baseline L934)

``````````text
Disposable actual-finalizer measurement with 200,000 unrelated ignored files
reduced each global status result from 3,669,014 to 14 bytes and the observed
lock-held interval from 3.190 to 2.639 seconds. These are workload-specific samples,
not timing guarantees or an explanation of every second of the earlier live
73.311/51.547-second finalizer intervals. Those helpers released normally. The
original partial-index stale writer remains unidentified; faster inspection is not
proof that all future leftovers are eliminated. Source delivery alone does not
change an installed helper or running app.
``````````

### 21. docs/pivan-harness-cli.md — Cumulative managed coverage and explicit limits (baseline L945)

``````````text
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
``````````

### 22. docs/pivan-harness-cli.md — Atomicity, bounds and failure semantics (baseline L1004)

``````````text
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
``````````

### 23. docs/pivan-harness-cli.md — Investigating unexplained lock leftovers (T1424) (baseline L1043)

``````````text
A recording admission failure is not evidence that the recorder created a Git
lock: that store never opens the Git lock. Disposable helper crash fixtures prove
that death after exclusive acquisition (including before the acquired snapshot)
can leave an empty lock; normal same-inode release and foreign replacement
preservation remain separately tested. Killing an actual backing Git while
`update-index --index-info` awaits stdin can also leave its empty lock. A subsequent
contending add fails without changing that object, HEAD, index bytes or remote ref.
Killing only the managed supervisor is different: the Git child can continue and
release normally when input closes. Neither experiment attributes a past incident.
``````````

### 24. docs/pivan-harness-cli.md — Investigating unexplained lock leftovers (T1424) (baseline L1053)

``````````text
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
``````````

### 25. docs/pivan-harness-cli.md — Investigating unexplained lock leftovers (T1424) (baseline L1066)

``````````text
T1479's 2026-10-31 follow-up found retained operation
`6034d22708c5414aae197f1a737f9323` at revision 1/running, category diff, without
caller context or a terminal outcome. Its start was temporally near the reported
empty lock creation; this does not prove creator, purpose or interruption. The
operator-reported exact-inode recovery is separate historical evidence and was
not repeated. Disposable tests now prove the Pi context gap, optional-refresh
policy and finite terminal recovery mechanisms; they cannot recover the original
argv/environment or explain that historical lock. Original attribution remains
unresolved; no historical record is rewritten.
``````````

### 26. docs/pivan-harness-cli.md — Read target, evidence, expectedEffect and limitations before confirming. (baseline L1088)

``````````text
`git-index-lock --help` leads with this purpose and two-step flow before the limitations; JSON is indented on a terminal and one line when piped (T1743). Inspection is read-only and allocates no confirmation store. Its short-lived
confirmation (60 seconds) binds checkout, Git/common directory, active physical
index, parent and lock device/inode/type/ownership/metadata. Linked worktrees and
in-root alternate indexes use Git's actual routing, including physical index
aliases; exotic external indexes and symlink checkout roots refuse. A missing
index may be observed; unsafe existing indexes/locks (symlink/nonregular/hardlink,
foreign ownership or group/world-write) refuse. Lock age/size/content and absent
records never establish staleness. Task Start or past incident consent is not
confirmation for a current real checkout.
``````````

### 27. docs/pivan-harness-cli.md — Initial task stub status (baseline L1177)

``````````text
`create-task-stub <epic-path> <slug> --title "<title>" [--json] [--allow-pending]`
publishes an ordinary task stub for complete expansion and finalized Not started
intake, including E0001 improvement/friction-scan tasks. Stubs are always Not started;
the inert `--status` option was removed (T1743), so any `--status ...` is rejected as an
unknown argument before publication locking, reservation, fetch, filesystem/Git writes
or receipt effects, even in E0001. Exit codes: 0 published, 1 failed, 2 pending,
3 uncertain (2/3 only with `--allow-pending`; finish with `--reconcile`).
``````````

### 28. docs/pivan-harness-cli.md — Initial task stub status (baseline L1201)

``````````text
Existing Proposed records remain visible/inspectable and non-startable, with saved
approval requirements read from their own packets (the legacy `e0001-proposals.md`
helper was retired in T1736).
There is no automatic conversion or historical rewrite. Older installed helpers
may still offer the retired production mode; report that compatibility limit,
never patch installed bytes or use a manual-writer fallback.
``````````

### 29. docs/pivan-harness-cli.md — Deterministic repair formation (baseline L1226)

``````````text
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
``````````

### 30. docs/pivan-harness-cli.md — Task creation index-lock recovery (baseline L1244)

``````````text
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
``````````

### 31. docs/pivan-harness-cli.md — Legacy failed-push recovery (baseline L1415)

``````````text
The `task-ready` command is retired (T1743) and refuses without effects: creators use
`task-start <task>` (the same handoff), and read-only target inspection is the app's
`task.ready-verify` operation. The internal `rh-task-ready.py` logic remains for both.
`origin-channel-missing` means the creator
handoff channel is missing, not that an existing worker lacks authorization. Preserve
the refusal and reconcile the exact recorded session and current controls; manual
Kanban Start is only for established absence of a worker. Never fabricate channel
evidence, clear claims or relaunch to reauthorize an already-started session.
``````````

### 32. docs/pivan-harness-cli.md — Draft terminal evidence declarations (baseline L1455)

``````````text
Retired in T1743 together with "Opt-in structured terminal readiness": the
`terminal-evidence` command refuses without effects. See
[retired terminal evidence reports](terminal-evidence.md#retired-terminal-evidence-reports-t1743).
``````````

### 33. docs/pivan-harness-cli.md — Opt-in structured terminal readiness (baseline L1461)

``````````text
Retired in T1743 (see above); these headings remain only as link anchors.
``````````

### 34. docs/pivan-harness-cli.md — Explicit workspace maintenance publication (T1740) (baseline L1465)

``````````text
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
``````````

### 35. docs/pivan-harness-cli.md — Explicit workspace maintenance publication (T1740) (baseline L1506)

``````````text
`workspace-publish --help` gives the purpose, approval responsibility, publish/observe/resume examples, result states and exit codes; JSON is indented on a terminal and one line when piped (T1743). JSON results carry `state`, `commit`, `paths`, `localCreated`, `pushAttempted`,
`indexReconciled`, `remote`, `ref`, `operationIds`, `failure` and `nextAction`:
``````````

### 36. docs/pivan-harness-cli.md — Explicit local task-content commits (baseline L1549)

``````````text
Retired by T1717 (and handled inside the CLI dispatcher since T1743, no longer listed);
this compatibility heading and both command spellings remain for old callers. Both return exit 3 with `RESULT: retired` and the canonical primary
workspace `artifacts/<epic>/<task>/` destination. They do not inspect attachments,
copy/migrate files, create directories, commit, reconcile staging or use the network.
A retirement response is not successful persistence. Invalid/aliased targets refuse.
``````````

### 37. docs/pivan-harness-cli.md — Categorized task scratch (baseline L1577)

``````````text
`task-scratch preserve` was retired earlier and removed in T1743; select necessary failed/reproduction data into evidence with its purpose instead.
``````````

### 38. docs/pivan-harness-cli.md — Attributed task completion (baseline L1651)

``````````text
The former `kanban-terminal-state` command is retired (T1743); its read-only structural
inspection stays internal (used by other helpers) with compatible
strict/soft exit and RESULT spellings. `close-eligible` is not approval or proof of validation.
It no longer classifies success/failure prose, queries PR providers or consumes optional
report assessment. Finalizer and foreground merge have no report-based admission edge; unattended merging is retired.
Missing, expired or damaged selectors/reports cannot veto supported completion.
``````````

### 39. docs/pivan-harness-cli.md — Operational file manifest (baseline L1668)

``````````text
| Previous workspace path                        | Pivan runtime path                                                              | Named command                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `scripts/bootstrap/bootstrap-pivan-machine.sh` | `runtime/bootstrap/bootstrap-pivan-machine.sh`                                  | `bootstrap`                                                      |
| `scripts/agent/rh-checklist.py`                | `runtime/agent/rh-checklist.py`                                                 | `checklist`                                                      |
| Repository catalog schema verifier             | `runtime/agent/rh-repo-catalog.py`                                              | `repo-catalog`                                                   |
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
``````````

### 40. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1701)

``````````text
Historical record of the original scripts/ test migration; some listed files were later removed (e.g. the proposal-cost calculator tests in T1743).
``````````

### 41. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1703)

``````````text
The original 20 paths moved from `scripts/tests/` to `tools/pivan-harness/tests/`:
``````````

### 42. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1705)

``````````text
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
``````````

### 43. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1726)

``````````text
Five more joined that migrated set (adding task in brackets):
``````````

### 44. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1728)

``````````text
21. `test_worktree_paths.py` (T560)
22. `agent/test_rh_worktree_audit.py` (T560)
23. `agent/test_rh_trace.py` (T560)
24. `agent/test_rh_create_epic.py` (T161)
25. `agent/test_rh_task_source_setup.py` (T825)
``````````

### 45. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1734)

``````````text
Later suites outside the numbered record:
``````````

### 46. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1736)

``````````text
- `agent/test_workspace_operational_publish.py` and `agent/test_workspace_publish_recovery.py`
  (T1740): source/copied public CLI, real bare-origin publication/isolation, literal paths,
  hook/race refusals and original-commit recovery.
- `agent/test_checklist_reminder.py` (T1751): the advisory checklist reminder; per-command
  regressions live in the existing trace, task-pr, finalize and prompt-helper suites.
``````````

### 47. docs/pivan-harness-cli.md — Test and fixture manifest (25 files) (baseline L1742)

``````````text
Policy tests read the still-app-maintained workspace scaffold copies of workspace-owned rules. CLI/package tests add explicit/cwd workspace discovery, source-clone independence, dispatch/exit parity, resource discovery, launcher collision, and version diagnostics coverage.
``````````
