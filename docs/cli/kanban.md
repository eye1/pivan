# CLI — Kanban and evidence helpers

← [Command index](../pivan-harness-cli.md)

Update lane or PR facts, find classification suggestions, and record smoke evidence.

## Task classification suggestions

`pivan-harness kanban-classification-values <epic-path> [--json]` reads existing task records directly in one epic, without following symlinks. `area` comes from the epic; `workType` combines epic values with global suggestions (count 0 if unused). Each list is sorted by descending count, then by exact value. JSON output contains `workType` and `area` arrays of `{ "value": "…", "count": 0 }` objects.

Folders without a Kanban record are ignored. Unreadable or invalid records are skipped with bounded stderr warnings. This command never writes, and the suggestions never restrict the free-text values accepted by [task creation](task.md#initial-task-stub-status).

## GUI prompt helper commands

### `kanban-transition`

`pivan-harness kanban-transition <task-path> --phase <phase> --next-action "..." --evidence "..."`
moves stages (`implementation`/Coding, `validation`/QA, `delivery`/Review/PR; aliases `coding`/`qa`/`review-pr`) or sets operational presets that keep the saved lane. [Stage semantics](../../src-tauri/harness-skills/.agents/skills/task/kanban-stages.md) own selection and non-authority. After `updated ...` it may print the advisory [checklist progress reminder](../kanban-workflows.md#checklist-progress-reminders). Manual execution needs all of `--lane`, `--substate` and a canonical `--run-state` (`pending` or a missing run-state refuses). `done` keeps the stage with Done evidence pending; it is not lifecycle finalization, chain approval or launch. Moving into `Cancelled` is refused; use [the finalizer with `--cancel`](task.md#attributed-task-completion).

`--bookkeeping --next-action "..." --evidence "..."` is descriptive only: it needs an existing valid schema-v1 record, `--lane`/`--substate` may only reaffirm current values, and it changes only `lastUpdated`, `handoffNextAction`, `handoffEvidence` and one appended same-lane transition (`--timestamp`, `--transition-note` customize it). It also works on a Done/Complete task whose checklist agrees (history reason prefixed `bookkeeping —`, attribution kept); Cancelled, Done-evidence-pending and disagreeing states refuse. It cannot combine with phase, run-state, outcome, resume-prompt, repository or PR flags, and grants no execution or close authority.

**PR identity.** PR writes need an explicit positive `--pr-number` and/or canonical `--pr-url` (`https://github.com/<owner>/<repo>/pull/<number>`); repository context alone never supplies one. Both must agree with each other and with the selected repository's existing PR, otherwise the write refuses before any change. Scalar updates are patches (omitted URL/state/CI/taskLink stay; URL-only derives the number; new PRs get null defaults). Scalar branch/PR flags need one `--repo` or the sole saved repository. Example: `--repo pivan --pr-number 959 --pr-ci success` updates only that PR's CI; `--pr-ci success` alone refuses. `--pull-request-json` needs `repository` plus all canonical PR keys (`number`, `url`, `state`, `ci`, `taskLink`); `--repository-json` needs a complete repository object and replaces PR membership/order (an empty list clears it). Duplicate identities refuse; legacy identity-less records stay untouched.

**Validation and writes.** Unknown root/nested keys are opaque JSON, kept across updates; they never grant actions or relax known controls ([compatibility limits](../kanban-workflows.md#schema-v1-additive-compatibility)). Targets in another workspace refuse. Input and the complete candidate pass the canonical validator with the checklist's lifecycle profile before any write; missing records, newer schemas, malformed input and invalid candidates refuse without changing bytes. Writes use the task-directory writer lease, snapshot checks and atomic replacement; competing or stale writes refuse. Gates and Stop/Pause controls are preserved.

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
cleanup authority. [Feedback semantics and compatibility](../kanban-workflows.md#recorded-pr-delivery-feedback).
