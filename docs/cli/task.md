# CLI — Task lifecycle and state

← [Command index](../pivan-harness-cli.md)

Create, validate, start, finish or reopen a task; manage catalog and trace state.

## Task identity

Canonical task IDs are ASCII **T0001–T9999** and task folders are `TNNNN-slug`. `T001`, `T0000`, `T10000`, Unicode digits and trailing junk are invalid. Bare numeric selectors may normalize to four digits. Allocation preserves gaps, uses the greatest existing number and fails without mutation after T9999. Mixed or malformed workspaces produce diagnostics rather than silently omitting tasks.

Native Pi startup refuses a runtime without the matching `runtime/task-identity-protocol.json`; `pivan-harness doctor --json` reports it.

## Repository catalog verification

`pivan-harness repo-catalog verify <path>...` checks [Repository Catalog Schema v1](../repo-catalog-schema.md)
without writing. Success exits 0 silently; violations exit 1 with a bounded path/line
diagnostic; usage errors exit 2. Catalogs allow only versioned JSON repository facts/doc
links, reference links, saved CI setup and numbered advisory target objects. Keep
CI measurements in the task and living rules in epic.md/content. For an existing
catalog, see [manual migration](../repo-catalog-schema.md#manual-migration).
`validate-harness` hard-fails on every existing invalid epic catalog; absent catalogs
are valid. `create-epic --repo-catalog-file` verifies before any write/publication.
Saved CI semantics are unchanged; all consumers require the JSON catalog.

## Workspace validation command

**`validate-harness`.** All stages check the same selected workspace, printed as `Workspace: <path>` before the audits begin. The caller's directory does not redirect an audit. Help wins over any mixed operational flags and runs no validation or writes. Repeatable `--scope <epic-or-task>` (`E0005`, `E0005-pivan`, `epics/...` or an absolute path) scopes INDEX/Kanban audits; each value resolves once, and unknown/ambiguous/non-epic values or unknown options exit 2 without validating. `--repair-generated-progress` repairs only generated summaries then validates strictly; `--local-check-noise-policy` applies the Kanban local-check warning policy. Use `--show-out-of-scope-warnings` to expand individual warnings filtered by scope. Without `--scope`, audits are workspace-wide. The core pass always validates the full workspace (the standalone `validate-harness-core` is retired).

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

**`kanban-json-validate`.** `kanban-json-validate "<absolute-new-task-path>" --creation-ready` is a read-only new-creation check, separate from schema validation and Start admission. It needs one canonical non-symlink task directory with a finalized Not started or dependency-blocked checklist. A present schema-v1 record is fully validated, including [classification](../kanban-workflows.md#new-task-configuration-validation), and must have `modeType: "Dispatcher-managed"` and autonomy meeting the A1-or-higher Start policy; null/incompatible values fail with field diagnostics and the Dispatcher-managed/A3 defaults. A missing Kanban record is accepted, not created; unsafe/unreadable/malformed inputs fail. Creating, Proposed, active and terminal targets are not applicable. Do not combine it with scope flags. It writes nothing and grants no eligibility, consent or launch; creators run it before handoff.

Scoped `kanban-json-validate <workspace> --scope <task-or-epic> [...]` still validates every record and keeps all failures and exit codes, but prints only in-scope warning details plus an `out-of-scope warnings omitted` count; `warnings` remains the total. Omitted details do not use the 100-warning display limit; unknown/noncanonical paths stay visible; empty `--scope` keeps empty-selection semantics. `--show-out-of-scope-warnings` restores unrelated details (also forwarded by `validate-harness --scope`). This is reporting only, not narrowed validation.

`task-source-setup --repo-path` is owned by [source setup](source.md#source-setup-and-worktree-contracts).

## Checklist command

**`checklist`.** All subcommands take an explicit readable UTF-8 checklist **file**; a directory error suggests `<task>/checklist.md` without reading it. Missing, non-regular, unreadable or invalid UTF-8 inputs exit nonzero; `verify` never writes.

- `checklist list <file>` prints each phase/item address, checkbox state and source line.
- `checklist check <file> <phase>/<item> [...]` validates the whole selection before writing and prints each item as `changed` or `already-done`. Phase tokens are heading labels (`2`, `A`, `V3.1`), with trailing `:：.;,` stripped, case-sensitive; duplicate labels or labels containing `/` fail. Item positions start at 1 per phase, count all states and nesting levels in document order, and ignore plain bullets, fenced examples and sections outside the first `## Phases`. Addresses belong to the current snapshot: `list` before choosing. Repeated selectors deduplicate. Checking a parent never checks children; already-checked items are unchanged; selecting `[-]`, an invalid address or an invalid checklist rejects the whole batch without writing.
- Only selected pending state characters change; bytes, line endings, final newline and permissions are preserved, and no-op checks do not rewrite. A pinned parent, single-link checks, [ordered writer locks](../git-workflows.md#managed-git-mutation-locking) and atomic replacement protect writes (external editors need not honor the lock; this is not universal compare-and-swap). On error, inspect `list` before retrying. Checking items never marks Done, syncs progress, appends trace or declares lanes.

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
folder in the selected workspace (absolute, or [relative](runtime.md#relative-path-arguments));
from the task folder, use `sync-progress .`. Missing, ambiguous, malformed,
symlinked or mismatched targets and invalid or unreadable checklists fail before
summary writes. The selected task's row and contribution to epic counters use the
verified content. Checklist, trace and Kanban are not changed; use `checklist verify`
for verification without summary writes.

The legacy two-selector form `sync-progress <epic-slug> <task-id>` still syncs
without schema verification. Summaries are written once in either form; storage
failures and partial effects propagate without replay, contention recovery or a new lock.

Opted-in guided Create hands finalized tickets to the app when the creator goes idle.
[Creator coordination](../git-workflows.md#creator-coordination) defines admission and recovery.
`handoff-busy` means this call did not submit a request, not that another producer stopped.
Creator `task-start <task>` is optional early handoff; both paths use the same
[verified producer](../guided-publication-events.md#opt-in-verified-implementation-handoff).
Its sync subprocess has a 30-second timeout and verifies the bound target before writes;
the producer compares target and chain again before publishing the immutable request.
Once a request exists, `task-start` only observes its outcome: no more sync, publication
or launch retry. Unknown or claimed is not started.

Older installed workspace-overlap participants may still perform their narrowly classified
admission recovery; [installed-helper compatibility](runtime.md#installed-helper-compatibility)
applies. A content or validation failure is not a transient Busy result.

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
unchanged as the `model` in a [guided Create override](../task-create-session.md#public-helper).

Exit 1 returns `{status, message}`. `unavailable` means there is no compatible
channel or no usable catalog, or another read already occupies this session's slot.
`rejected` means the request was refused (for example, the session origin was
revoked). `unknown` means a response was not confirmed within the bounded read;
it is safe to retry this read-only command. Run from the current GUI session and
upgrade the app and runtime together if the capability is missing.

## Background guided Create session

Use `pivan-harness task-create-session --questionnaire` for unstated launch choices;
see the [questionnaire and answer mapping](../task-create-session.md#launch-questionnaire).

`pivan-harness task-create-session --input <UTF-8 JSON file|-> [--request-id <32 lowercase hex>]`
requests an attendable background creator from a supported live GUI session, without
publishing a ticket or changing selection. Required input: existing `epicId` and
nonblank `idea`. Include an optional proposed `slug` when possible so the tab is
recognizable from launch. Other optional inputs include `taskType`,
and independent planning and implementation overrides; autostart defaults off, implementation overrides require
explicit autostart true. See the [complete input/result/lifetime contract](../task-create-session.md).
Exact-ID replay reconciles retained status; claimed/unknown is not started. Missing
capability requires matching app/runtime or manual New AI Session → Create task,
never an alternate launch API. Malformed caller JSON instead reports a safe reason,
line/column and serializer guidance before submission. Local read/encoding/validation,
channel and publication/outcome diagnostics are separate; publication may have occurred
on a local transport failure, so retain the exact request ID/input for reconciliation.
Local `rejected` diagnostics are not native launch rejections; result fields and exit
behavior are unchanged. Notification Open alone changes navigation.

`pivan-harness task-create-name --slug <slug>` sends a [temporary tab name](../task-create-session.md#temporary-creator-name)
from the current guided Create session. It needs a compatible live creator channel
and does not change task state, publish or start work.

## Create epic

`pivan-harness create-epic <slug> --title <title> --kind initiative|ongoing --goal-file <path> --why-file <path> --scope-file <path> [--repo-catalog-file <path>] [--json]` creates a canonical remote-visible epic on `origin/main`. The slug is lowercase kebab-case without the `E000N-` prefix; the helper fetches and fast-forwards from explicit `origin/main`, allocates the next unused E-number, writes `epic.md`, an empty canonical `INDEX.md`, the matching README row, and optional `repos.json`, commits only those owned paths, pushes, and returns metadata.

Rich Goal/Why/Scope Markdown and the optional versioned JSON repo catalog must come from UTF-8 files. `--kind initiative` inserts the row under `## Initiatives` with `□□□□□□□□□□   0%`, `🟡 In progress`, and `0 done`. `--kind ongoing` inserts under `## Ongoing` with `0 done` and sets epic status to `🔵 Active — ongoing`. `git config user.name` supplies the `**Owner:**` metadata and missing identity fails before mutation.

Failure semantics are fail-closed: the helper requires the primary workspace checkout on `main`, no unresolved conflicts, no helper-managed README/target-path dirt, and no pre-staged unrelated paths. It validates generated artifacts before staging, rolls back local helper-created files on failure, tolerates unrelated untracked files without staging them, and retries bounded remote movement by reconciling with fresh `origin/main` and allocating a new E-number. Use `--json` for machine-readable `epic_id`, paths, commit, push state, and attempt details.

## Initial task stub status

`create-task-stub <epic-path> <slug> --title "<title>" --work-type "<type>" --area "<area>" [--brief "<outcome>"] [--json] [--allow-pending]`
publishes an ordinary task stub for complete expansion and finalized Not started
intake, including improvement tickets when the [intake guidance](../session-launch-workflows.md#improvement-intake-and-historical-review) calls for one. Stubs are always Not started;
`--status ...` is rejected as an unknown argument before publication locking, reservation, fetch, filesystem/Git writes
or receipt effects, even in E0001. Exit codes: 0 published, 1 failed, 2 pending,
3 uncertain (2/3 only with `--allow-pending`; finish with `--reconcile`).

`--brief` sets the checklist Goal visible in the Cockpit while the task is still
`creating`. Supply nonblank, single-line text without control characters, up to
320 UTF-8 bytes. Invalid briefs are refused before ID reservation. Omitting the
option keeps the generic stub Goal. Retries keep the brief, and `--reconcile`
retains the original published content rather than accepting a replacement.

Creation refuses missing or blank classification values before reserving an ID.
Use [task classification suggestions](kanban.md#task-classification-suggestions) or choose
free-text values. The stub writes them verbatim into its original schema-v1
`kanban.json` with Dispatcher-managed/A3 Intake/Ready defaults, null scheduler/owner,
and optional `createdWithPivanVersion`. Guided Create can also capture
[planner provenance](../../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance).
Retries and reconciliation preserve the original values; reconciliation does not
accept replacements.
No implementation version is inferred at creation. See
[Pivan version provenance](../../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#pivan-version-provenance)
for deterministic version sources, Unknown and first confirmed implementation capture.

Ordinary publication retains helper-owned creator/UTC timestamp/navigation,
creating-to-finalized expansion, existing JSON result keys, receipts, retry budgets,
identity/recovery and unrelated-state protections. A receipt is publication, not
approval or Start consent; this command never starts a worker. Task-state sweeps
record friction only; explicit intake uses canonical creation without mandatory
layer/cost tables, calculator or joint approval. Qualitative layer guidance lives
in bundled `task/task-create.md`.

Existing Proposed records remain visible/inspectable and non-startable, with saved
approval requirements read from their own packets, without automatic conversion. Older installed helpers
may still offer the retired production mode; report that compatibility limit,
never patch installed bytes or use a manual-writer fallback.

Before reservation or task/generated-file effects, task creation fetches current
main and inspects every unpublished parent edge. Non-operational, mixed,
unreadable, empty/ambiguous or merge ancestry refuses, retaining unrelated local
bytes/staging. Clean and supported operational-only ancestry remain eligible under
the app's [unpushed-commit path policy](../backend-architecture.md#git-sync-capability-contract);
epic status requires status-only diff evidence. Fetch/tracking-ref movement is independently
reportable even when no task is created. Before push, expected HEAD, original
parent and tracking snapshot are revalidated; push names the verified commit SHA,
not mutable HEAD. Lost snapshots retain partial task/commit effects for inspection,
never automatic rollback/replay. An unrelated concurrent commit cannot ride along.
If a rejected push follows pre-existing operational ancestry, reset/retry is refused
so those original commits cannot be discarded; retain the stub and inspect the
remote/primary state before explicit reconciliation.
See [retained-content recovery](../git-workflows.md#retained-content-publication-and-primary-reconciliation)
for existing local commits; another task stub is not a publication workaround.

### Deterministic repair formation

The explicit Remote CI Repair UI uses narrow [app operations](../app-operations.md#deterministic-owning-remote-ci-repair),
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
[managed Git mutation locking](../git-workflows.md#managed-git-mutation-locking),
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

Paths staged by others are reported as a warning, stay staged and never enter the
task commit, which is path-scoped and checked afterwards for its paths and parent.
The helper snapshots HEAD/ref, the Git-resolved index and helper-owned file
contents, and rechecks them after failure and waiting. Changed inputs refuse
continuation. Retry diagnostics go to stderr;
successful JSON and post-push task-created notifications remain unchanged.

Persistent contention fails nonzero without removing the Git lock. Let the owning
Git operation finish. If cleanup reports retained helper files, inspect the named
paths and repository state before retrying; retained files are not evidence of a
published task. Cleanup unstages only helper-owned paths and preserves unrelated
staged content. Ambiguous commit results or changed inputs retain helper files
without attempting cleanup: inspect HEAD, index and task files before retrying.
An existing local commit is not proof of remote publication. No lock-age inference,
automatic lock repair, or session restart is performed. Apply [installed-helper compatibility](runtime.md#installed-helper-compatibility).

## Task publication recovery

If the helper reports a notification failure after a successful push, follow
[creator coordination](../git-workflows.md#creator-coordination); do not republish.
Select by retained evidence: [known-commit pending request](#opt-in-recoverable-pending-publication),
[precommit attempt](#original-precommit-attempt-recovery) or
[legacy failed push](#legacy-failed-push-recovery). Attempt recovery can produce a
pending request or verified receipt, so it also reads the pending contract. Shared
creation/publication changes read every affected path. Handoff consumers additionally
use [receipt/Start contracts](../guided-publication-events.md#explicit-guided-task-publication-receipts);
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
generation- and dev-gated Git owner and shared mutex. It never enables sync,
uses a second scheduler, rebases mutable main or pushes unrelated local descendants.
Unavailable or refused native admission remains creator-owned and visible. A fsynced exact claim
precedes the push; unknown effects only observe the same request, never replay it.
Known refusal retains its result even if the provider later recovers.

Continue safe plan/spec/checklist preparation after exit 2, retaining `requestPath`.
After preparation use `create-task-stub --reconcile <absolute-requestPath> --json`
for fresh remote proof. Standalone CLI (no native origin) may explicitly request
one effect with `--publish-pending`; native-origin requests must use their existing
admitted native owner, not that flag. Reconciliation never allocates an ID, resets
files or creates a worker. Only fresh ancestry of the recorded commit, or of its
[replayed copy](#replayed-and-already-published-tickets), plus retained identity,
regular artifacts and a unique INDEX row emits the publication-v1 receipt.
A pending request/claim is never that receipt, a success notice or task-start consent.
Persistent provider/protection/identity problems remain affected-action gates;
retain safe planning and report the exact owner/request and next action.

## Original precommit attempt recovery

The packaged descriptor's additive `creationAttempt: 1` identifies producer support.
For `--allow-pending` or a first planner session link, an immutable
`attempt-<uuid>.json` binds the allocation, origin/workspace, creator/time and
admitted/base objects **before directory exposure**.
Separate bound/prepared records retain device/inode and initial regular artifact
SHA-256 proof before summary generation. Records use a bounded `creation-attempts/`
child of private origin/Git-local storage (not the native pending/receipt scan root),
16 KiB limits and 64 attempts per origin; immutable fsynced writes never replace an
existing identity. A crash before binding/content proof remains uncertain.

With `--allow-pending`, precommit interference returns exit 3 with `attemptId`/`requestPath`, null commit and
original failure, preserving helper and foreign bytes rather than cleaning exposed
preparation. Run the same `--reconcile <requestPath> --json` in the originating session;
no extra operator message is needed solely for routine recovery. This route observes,
never reserves/renumbers or pushes unknown history. Fresh remote/local Git proof must
identify one added task object matching the recorded initial bytes, directory binding
and current creation identity; a commit not yet on `origin/main` also needs safe
operational ancestry after the admitted parent. An unrelated
manual ticket, changed original artifacts, replaced directory or ambiguous history
refuses; matching title/path/creator alone is insufficient.

An uncommitted attempt stays uncertain. A proven safe local commit becomes the existing
commit-keyed pending request only with the original admitted parent and helper-owned
changed paths. A generic commit containing unrelated operational work is not new push
authority; it can only be observed after independent publication. Native owner admission
is unchanged. A busy child exclusion returns exact known identity with `not-admitted`;
a later normal native snapshot may retry only without a retained claim. Native child
acquisition never waits across a stale selected-root generation. An independently
published matching object emits the unchanged same-origin publication receipt while
preserving preparation, original failure and separate local alignment. Attempt records
are not native pending requests, consent or receipts; native readers see only the
existing known-commit protocol. Unknown claims never replay. Older helpers cannot
recover these records; [installed-helper compatibility](runtime.md#installed-helper-compatibility)
applies without historical-ticket migration.

## Replayed and already-published tickets

A ticket already on `origin/main` needs no push, so reconcile does not judge the
other files in the commit that carried it. Sync may also have replayed the ticket
commit under a new ID. For both attempt and pending records, when the recorded
commit is not on `origin/main`, reconcile accepts the one commit after the recorded
base that added this task's checklist there, if its original task files are
byte-identical to the recorded ones. None falls back to the local state; several or
differing commits refuse. The receipt names the commit on `origin/main`; a pending
result keeps the original `requestId`.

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

A verified recovered receipt can feed [opted-in guided handoff](../guided-publication-events.md#opt-in-verified-implementation-handoff)
with its original publication ID; recovery itself grants no launch consent.
A manually/externally persisted ticket without that same-origin receipt is refused
as `publication-missing`, not adopted or republished. Inspect recorded Kanban/session
evidence, Resume a preserved session, or use normal Kanban Start only after proving
no worker started. Never copy receipts, clear claims, or blindly retry an uncertain
launch. Missing/unsupported capability requires a coordinated app/runtime upgrade
(or supported manual recovery), not another launch API.

A creator may use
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

`pivan-harness trace append <target> [--note <text>] (--bullet <text>... | --body-file <path> | --stdin)` appends one canonical entry to `trace.md` or a task's `review.md` inside the selected workspace. A task trace must already exist. An epic trace, exactly `epics/<E####-…>/trace.md` beside an existing `epic.md` (neither a symlink), is created exclusively on its first append with a link to `epic.md` and the heading `# Trace — <EPIC-ID> epic`. A task review is created exclusively beside a regular `checklist.md` in its task folder, with a link to the checklist and the heading `# Review — <task folder name>`. Other missing targets are refused. Each entry uses the machine's current local minute (`### YYYY-MM-DD HH:MM`) and adds ` — <note>` only for a supplied nonempty single-line note.

Cockpit Trace and editor trace preview recognize both named and timestamp-only headings as separate entries and render them newest-first (later source entry first for equal timestamps). Date-looking headings in fenced code examples remain markdown content; presentation never rewrites the trace.

Use repeated `--bullet` values for simple single-line text. Prefer explicit `--stdin` with a single-quoted heredoc for rich Markdown, without an intermediate narrative file:

```bash
pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin <<'TRACE_BODY'
- Reviewed `symbol`, literal $HOME and $(not-a-command), quotes ' " and a | b.
- Result: conclusions live in task/PR files; supporting raw artifacts stay in scratch.
TRACE_BODY
```

Choose exactly one mode. Repeated `--bullet` works for both targets. `--stdin` alone reads stdin, decoding UTF-8 through EOF regardless of locale. Both stdin and `--body-file` take nonblank UTF-8 and normalize line endings. `trace.md` requires canonical `- ` bullets and ignores blank lines. `review.md` preserves blank lines and indentation for Markdown paragraphs and lists. Use bold titles; `#`-style headings are reserved for the helper.

The helper validates only the target and new entry. It preserves existing bytes, does not parse or repair historical content, and appends the actual current local minute even when an older clock value follows a later historical timestamp. Invalid paths, notes, modes, bullets, body lines, UTF-8 or input-read failures reject before append, with no partial entry from a malformed later line. No shell evaluation or automatic scratch-file fallback occurs. After `appended trace entry`, an In-progress Kanban task also gets the advisory [checklist progress reminder](../kanban-workflows.md#checklist-progress-reminders) progress line (no warning).

Use `--stdin` only when installed `trace append --help` exposes it; follow the [runtime adoption boundary](../components-overview.md#runtime-dependencies-and-delivery). On older helpers, use safely quoted bullet or file input. Do not patch installed bytes, rewrite historical packets or create a separate evidence report for transport.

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
They then print `LLM turns: N`, the number of assistant messages in the session saved as `scheduler.piSessionPath`, or `LLM turns: unavailable` when it is unrecorded, missing, not a regular `.jsonl` file under 64 MiB or not readable. The read is bounded, streaming and read-only; a partial last line of a live file and turns after the finalizer runs are not counted, and the line never gates close. The phase split and verdict come from the closing session, not the finalizer.
After the `RESULT:` block, an In-progress Kanban task gets the advisory [checklist progress reminder](../kanban-workflows.md#checklist-progress-reminders),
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
retention. See [diagnostics and safe legacy actions](../task-scratch.md#scratch-closure-diagnostics-and-explicit-legacy-resolution).

See also [Finalization admission and recovery](#finalization-admission-and-recovery).

## Finalization admission and recovery

Completion acknowledgment reads task Kanban metadata with an explicit 1,048,576-byte
encoded budget, separate from original 16,384-byte Python context/binding records.
Shared-start request/snapshot publication retains 262,144 bytes and checks encoded
payload/replay sizes before publication. Actual reads stop at cap plus one sentinel
and refuse excess before parse; larger histories never manufacture completion authority.
See [record budgets and matching adoption](../task-successors.md#encoded-record-budgets).

For each new close attempt, including dry-run, the finalizer runs [warning-first scratch hygiene](../task-scratch.md#warning-first-pre-close-hygiene) once before lifecycle writes. Only positively proven substantial generated misplacement without justified recovery adds a refusal; ordinary warnings, unknown proof and incomplete/failed inspection do not certify or veto completion. Optional `--recovery-justification <JSON>` binds selected current reported trees or exact executable-member groups and their retained purposes, not an enclosing directory, blanket waiver or persistent bit. Group selectors/snapshots bind the complete current membership, identities, placement and observed build/provenance; unrelated positive misplacement still refuses. Prior accepted Done/tail recovery and `--resolve-closure` skip hygiene; closure clocks and independent gates are unchanged.

The finalizer checks canonical task identity, supported mutation shape, writer ownership
and concurrent changes. The completion owner retains exact primary/main Git-root,
HEAD/index, active-operation/conflict and real index-writer safety, with fresh rechecks
before lifecycle persistence. Task `content/` and artifact edits are outside the
close-time inventory and publication checks; see [workspace artifacts](../workspace-artifacts.md). Other tickets' dirt, unrelated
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

The [Kanban guard](../git-workflows.md#managed-git-mutation-locking) excludes provider reads, enrollment and summaries. An old observation can preserve its
remote-CI update across only the exact canonical close projection; concurrent control,
reopen, owner or target edits retain refusal. Mixed/older writers follow
[installed-helper compatibility](runtime.md#installed-helper-compatibility). `kanban-json-validate` (also run by workspace
validation) warns about Done-checklist/non-Done-or-incomplete Kanban independently of
`.lock`, with task/lane/substate and the authorized recovery command. The warning is
read-only, non-certifying and nonblocking, including explicitly labeled out-of-scope
observations; existing schema/reverse-direction errors remain errors.

Terminal-state inspection is internal and read-only; its strict/soft
exit codes and `RESULT` spellings are unchanged. It does not interpret prose, query
providers or assess reports. Optional reporting APIs retain their wire behavior,
not lifecycle authority. See [completion authority, independent gates and compatibility](../terminal-evidence.md#attributed-completion).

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

## Earlier terminal evidence files

Existing `terminal-evidence.json` / `terminal-readiness.json` files are plain history
that nothing reads and completion does not depend on; validation, smoke and delivery
evidence belong in the task trace and PR.
