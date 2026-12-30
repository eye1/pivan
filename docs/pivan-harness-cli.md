# Pivan harness CLI command index

Pivan owns and distributes the operational harness implementation. Workspaces own task and epic state, `.agents/`, root policy and repo catalogs; they do not carry a `scripts/` implementation tree.

## Guides by reader

<a id="repository-catalog-verification"></a>
<a id="workspace-validation-command"></a>
<a id="creation-readiness-and-scoped-diagnostics"></a>
<a id="checklist-command"></a>
<a id="dependency-aware-index-audit-and-repair"></a>
<a id="summary-synchronization-and-guided-handoff"></a>
<a id="discover-models-for-task-sessions"></a>
<a id="background-guided-create-session"></a>
<a id="create-epic"></a>
<a id="initial-task-stub-status"></a>
<a id="deterministic-repair-formation"></a>
<a id="task-creation-index-lock-recovery"></a>
<a id="task-publication-recovery"></a>
<a id="opt-in-recoverable-pending-publication"></a>
<a id="original-precommit-attempt-recovery"></a>
<a id="legacy-failed-push-recovery"></a>
<a id="trace-append"></a>
<a id="attributed-task-completion"></a>
<a id="reopen-a-done-task"></a>
<a id="retired-terminal-evidence-command"></a>

[Task lifecycle and state](cli/task.md): create, validate, start, finish or reopen a task; manage catalog and trace state.

<a id="source-setup-and-worktree-contracts"></a>
<a id="recovering-and-selecting-allocations"></a>
<a id="worktree-allocation-and-primary-safety"></a>
<a id="pre-pr-task-base-sync"></a>
<a id="recover-a-workspace-task-state-refusal"></a>
<a id="task-pr-selection-and-remote-ci-outcomes"></a>
<a id="saved-repository-ci-setup"></a>
<a id="bounded-foreground-ci-observation"></a>
<a id="foreground-pr-merge-and-primary-sync"></a>
<a id="pr-change-size-breakdown"></a>
<a id="exact-delayed-merge-handoff"></a>

[Source, PR and CI delivery](cli/source.md): allocate and sync a worktree, publish a PR, wait for required CI and merge safely.

<a id="task-classification-suggestions"></a>
<a id="gui-prompt-helper-commands"></a>
<a id="kanban-transition"></a>
<a id="smoke-evidence"></a>
<a id="pr-metadata-record"></a>
<a id="pr-delivery-disposition"></a>

[Kanban and evidence helpers](cli/kanban.md): update lane or PR facts, find classification suggestions, and record smoke evidence.

<a id="categorized-task-scratch"></a>
<a id="storage-cleanup-report-and-removal"></a>

[Artifacts, scratch and storage](cli/storage.md): place or import task evidence, and inspect cleanup candidates.

<a id="installed-command"></a>
<a id="relative-path-arguments"></a>
<a id="managed-python-readiness-and-recovery"></a>
<a id="session-python-defaults-and-project-overrides"></a>
<a id="installer-managed-pytest"></a>
<a id="canonical-package-layout"></a>
<a id="offline-reference-documents"></a>
<a id="operational-file-manifest"></a>
<a id="validation-ownership"></a>
<a id="pivan-harness-cli-and-command-manifest"></a>
<a id="migration-from-0133-and-earlier"></a>

[Installation and runtime](cli/runtime.md): resolve workspace and Python, check compatibility, and find runtime command paths.

<a id="independent-application-contract"></a>
<a id="protected-branch-monitoring-enrollment"></a>

[App and machine interface](cli/app.md): find the app JSON contract and protected-branch monitoring enrollment.

<a id="managed-git-operation-records"></a>
<a id="reader-and-downstream-producer-contract"></a>
<a id="native-coverage-and-current-index-lock-observations"></a>
<a id="helper-held-index-lock-intervals"></a>
<a id="cumulative-managed-coverage-and-explicit-limits"></a>
<a id="atomicity-bounds-and-failure-semantics"></a>
<a id="explicit-index-lock-inspection-and-recovery"></a>
<a id="explicit-workspace-maintenance-publication"></a>

[Managed Git and workspace publication](cli/managed-git.md): inspect operation records and index locks, or publish approved workspace maintenance.

## Commands

Use `pivan-harness <command> --help` for options.

**Task and epic lifecycle**

| Command | What it does |
| --- | --- |
| `create-epic` | Create and publish a canonical epic. |
| `create-task-stub` | Create and publish a minimal task packet. |
| `lock` | Acquire or refresh a task lock. |
| `task-start` | Request an [authorized session or chain action](task-successors.md#operator-directed-coding-requests). |
| `task-create-session` | Request a background guided Create session from the live GUI. |
| `task-subscribe` | Watch a task for idle events. |
| `task-unsubscribe` | Stop watching a task. |
| `task-subscriptions` | List conversation watches and whether Duty is on. |
| `task-message` | Message [one live task session or delegated creator](session-event-workflows.md#watch-a-task-and-message-its-session). |
| `notify` | [Ask for attention](session-event-workflows.md#needs-you-notifications) with a macOS notification. |
| `session-epic` | [Attach an epic assistant](session-event-workflows.md#attach-an-epic-assistant-to-its-epic) started without an epic. |
| `session-brief` | [Link the brief](session-event-workflows.md#link-a-brief) for the calling epic assistant or duty session. |
| `task-session-close` | [Close one helper or replaced worker tab](session-event-workflows.md#close-a-helper-tab) as coordinator. |
| `task-create-name` | Set the temporary slug for the current guided Create tab. |
| `duty` | List [Duty work](session-event-workflows.md#duty) or decide on a failed run. |
| `models` | List the live GUI model catalog as JSON (read-only). |
| `task-finalize` | Persist attributed task completion and reconcile its close tail. |
| `task-reopen` | Reopen a Done task with follow-up work without starting a worker. |

**Task state and validation**

| Command               | What it does                                                         |
| --------------------- | -------------------------------------------------------------------- |
| `checklist`           | Inspect, verify or complete selected task checkboxes.                |
| `repo-catalog`        | Verify versioned JSON repository catalogs (read-only).               |
| `trace`               | Append a dated entry to a trace or task review.                       |
| `sync-progress`       | Verify a task checklist and sync summaries, or use legacy selectors. |
| `plan-checklist-lint` | Flag duplicate plan/checklist steps and Goals over 50 words.         |
| `task-creation-check` | Check one new task packet, including relative links; read-only.      |
| `validate-harness`    | Run workspace harness consistency checks and audits.                 |
| `workspace-publish`   | Publish approved workspace files to main; observe or resume.         |

**Source and PR delivery**

| Command                 | What it does                                                                |
| ----------------------- | --------------------------------------------------------------------------- |
| `task-source-setup`     | Create the task's source worktree and record it in Kanban (one-step setup). |
| `task-base-sync`        | Sync a clean task worktree with its saved origin base.                      |
| `task-pr`               | Open or inspect a PR and register task-linked CI.                           |
| `task-pr-merge`         | Merge a specific checked PR and safely reconcile the primary checkout.      |
| `task-ci-wait`          | Observe required CI on the exact current PR head within a bounded wait.     |
| `kanban-pr-disposition` | Record descriptive PR delivery intent without executing it.                 |
| `kanban-pr-record`      | Record or correct PR URL, state or CI without changing task execution.      |
| `smoke-evidence`        | Record an inspected local smoke screenshot as task evidence (no upload).    |

**Kanban state and diagnostics**

| Command                        | What it does                                                           |
| ------------------------------ | ---------------------------------------------------------------------- |
| `kanban-transition`            | Update saved Kanban lane/state and handoff metadata.                   |
| `kanban-json-validate`         | Check a new task's Kanban configuration (--creation-ready); read-only. |
| `kanban-classification-values` | List an epic's task classification suggestions (read-only).            |

**Artifacts and resources**

| Command          | What it does                                                               |
| ---------------- | -------------------------------------------------------------------------- |
| `task-scratch`   | Resolve scratch (path), import screenshots, or report its hygiene.         |
| `task-retention` | Show scheduler cleanup plans for closed tasks (read-only).                 |
| `storage-report` | Report storage cleanup candidates and kept items per category (read-only). |
| `storage-remove` | Remove exact named storage-report candidates after fresh checks.           |
| `window-capture` | [Picture one named window](dev-bridge/screenshots.md#another-apps-window). |

**Setup, testing and hygiene**

| Command                    | What it does                                                          |
| -------------------------- | --------------------------------------------------------------------- |
| `bootstrap`                | Bootstrap or check a Pivan workstation.                               |
| `dev-process-audit`        | Report local dev processes and why each is kept or stale (read-only). |
| `worktree-audit`           | Report task worktrees and why each is kept or removable (read-only).  |
| `pi-session-friction-scan` | Scan bounded Pi-session and task-friction evidence.                   |

## Read hotspots

`pi-session-friction-scan` ranks normalized paths by returned characters, not file size. The aggregate `top_reads` JSON rows contain `path`, `reads` (attempts), `returned_chars` and `sessions` (distinct sessions with a matched, successful result). Partial reads count the text actually returned; failed or unmatched results add no per-path characters. The per-session `top_reads` shortlist still reports call counts.

Output shares use all recorded tool-result text in the included sessions, including command output without file attribution. Images and context loaded at session start are not measured. The hotspot figures contain no returned text.

With `--session-file`, the report also lists the largest individual text results, including shell results, without printing their bodies. JSON places `largest_tool_results` under the session, with `returned_chars`, `tool`, `result` (1-based position among all tool results in that session) and `input_hint` (redacted first-line command or path prefix, empty if unknown). `--max-snippets` limits the list; `--snippet-chars` limits the hint. Ties keep session order. Use `--min-tools 0` to include short sessions. The list does not attribute command output to files or determine whether the session used it.

## Built-in commands

| Command          | What it does                                              |
| ---------------- | --------------------------------------------------------- |
| `help`           | Show the command list, or the help of one command.        |
| `version`        | Print the harness version.                                |
| `doctor`         | Report harness, runtime and workspace readiness.          |
| `git-record`     | Read one canonical managed Git operation snapshot.        |
| `git-index-lock` | Inspect or explicitly confirm exact-target lock recovery. |
| `app`            | App JSON interface (see [app guide](cli/app.md)).         |
