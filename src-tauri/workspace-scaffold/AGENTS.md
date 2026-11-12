# AGENTS.md

**Pivan** is a domain-agnostic AI-operated engineering workspace: markdown, skills, retained slash commands and git. Operator directs; harness holds state; model executes. Read task state to resume, write it to persist.

## Operational skills and retained commands — USE THESE

Built-ins are app-owned, advertised by native Pi. Resolve `SKILL.md` at the advertised location and helpers relative to it; historical `.agents/skills/<built-in>/...` references mean that location, **not legacy workspace copies**. Custom skills/plugins remain selected-workspace-owned; any legacy/custom `.agents/commands/` documentation is preserved, not seeded or required.

### Initial harness CLI orientation

Run and inspect `pivan-harness --help` once per new working session, including creation/execution, before choosing operational commands. Turns, task switches, Resume and compaction alone do not repeat it. Later use `<command> --help` when uncertain. Listings grant no authority/preread/gate waiver. Retain failures and route affected blockers; never guess commands or install/patch the runtime.

### Baseline skill reads for traceability

On first use, explicitly read advertised `rh-task/SKILL.md` and its `task-state.md` with the read tool. Discovery alone is not a read. Load other helpers only for invoked subflows (creation/close, epic selection, conflicts, legacy Proposed inspection).

Reuse genuine prior reads only while applicable content is usable and unchanged. Replies, handoffs, replay and Resume alone do not require rereading; compaction proves neither retention nor loss. Before use read missing, truncated, summary-only, changed or freshness-uncertain guidance, including changed generations/mutable guidance. No per-turn hash/stat/read preflight or ledger. Preserve first-use/conditional reads and actual tracking; never synthesize events. Guidance reuse never replaces fresh task/spec/trace, controls/gates/Stop/Pause/ownership or required sweeps.

### Conditional engineering skill reads

Read advertised `clean-code/SKILL.md` before coding/refactoring. Before designing/creating a new epic, also read `delivery-engineering/SKILL.md` for responsibility/workstream boundaries. Use the read tool. Docs/research/bounded mechanical work is exempt until implementation; ordinary task creation in an existing epic does not trigger new-epic reads.

For validation selection, heavy tests/process or parallel CI contention, read advertised delivery-engineering: CI bottlenecks development; sync requires impact review, not automatic full rerun. Explicit validation/safety gates bind.

### Additive bundled skill plugins

On first loading a built-in, explicitly read selected-workspace `.agents/skills/plugins.json` if present, then enabled schema-v1 matching plugin SKILL files in registry order before acting. Reuse requires usable unchanged baseline and ordered plugin guidance with known selected-workspace/registry provenance; read changed or uncertain registry/plugin guidance before acting. Resolve paths against workspace `.agents/skills/`. Plugins add guidance; bundled baseline wins conflicts absent an explicit operator override. Independent skills need no registry entry.

## Task-state sweep — when to run (non-negotiable)

Follow advertised `rh-task/task-state.md` before switching tasks, ending a session, after significant plan/scope decisions, and for close/lock release.

## Files in This Workspace

| Path                                                                                              | Owner/use                                                                                   |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `epics/`                                                                                          | Epic entry/catalog and root task packets                                                    |
| `README.md`                                                                                       | Master epic index; update for added/completed/status-changed epic                           |
| `epics/*/repos.md`                                                                                | Read active epic router when present: repo roots, branches, commands, quirks, required docs |
| `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/<repo>` | Canonical primary clones; `repos/` is legacy ignored containment                            |
| `pivan-harness`                                                                                   | Installed state/validation/bootstrap/hygiene/PR CLI; no tracked workspace scripts tree      |
| `tmp/`                                                                                            | Ignored scratch, never permanent committed tooling                                          |
| `audits/`, `reports/`                                                                             | Dated retained artifacts                                                                    |

### Task folder structure

`epics/E000N-<epic>/TNNNN-slug/` has one active root checklist (current state), plan (before execution) and trace (history); optional friction/kanban. Retained inputs/attachments/outputs, small text included, belong in the selected primary workspace's ignored `artifacts/<epic-id>/<task-id>/`, never only in a disposable worktree. Legacy task `content/` stays readable but is not a new destination. Never create `vN/` state or select a latest version. INDEX links the root checklist.

Scratch belongs only in `<workspace>/tmp/<epic-id>/<task-id>/`: `pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create`; Pi Bash exports `PIVAN_TASK_SCRATCH`. Never task-folder scratch. Active legacy tmp requires an explicitly reviewed inode-bound transition inventory (`task-scratch inventory`/`check`); no blanket deletion or following source aliases. Worktrees are app-owned.

Guided Create submitted screenshots are temporary evidence, not retained artifacts. For each canonical ticket resolve `pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create` and use the returned directory's `input-images/`; follow rh-task lifecycle creation integrity/inspection/link checks. Copies outlive composer/session cleanup and handoff only until configured evidence/default expiry; links may later break. Preserve essential interpretation/verification in durable text, keep inputs separate from smoke `screenshots/`, and never commit/upload images. No historical migration or model cleanup is implied.

Artifacts are local-only and are not protected by Git sync. You may independently back up the workspace artifacts folder using rsync or any tool you choose. Ordinary artifact writes need no Git commit/worktree/PR or close cleanliness check; root task contracts/control state retain operational sync. Epic content remains tracked reusable knowledge; deliberate promotion uses a reviewed copy/source PR, not a mandatory close ceremony. See the source storage contract `docs/workspace-artifacts.md`.

## Working Conventions

### Pi filesystem access boundary

Use exact selected workspace/repo/app-owned worktree/scratch roots resolved from task state, repos.md or task-worktree. Ask if unresolved; never discover by scanning ancestors. GUI Pi runs in the macOS app: never read/list/search/write/script against broad `/`, `/Users`, HOME/`~`, Library/Application Support, Containers/Group Containers, iCloud/Mobile Documents, Mail, Messages, Photos, Safari, Contacts or Calendars roots; avoid privacy prompts.

### Operator override of Pivan-authored guidance

Operator is final authority for Pivan-authored prompts/skills/commands/process. Identify conflicts; ask unless override is explicit, record it in task state, proceed. No override bypasses higher-priority model/provider/system/tool constraints, missing credentials/network, protected-branch safety, failed guardrails or low-level harness limits.

### Attributed task completion

Apply advertised **rh-task → Delivery before agent completion**, then task-lifecycle for close: every agreed PR provider-confirmed merged and remaining work complete, with one exception: Only explicit operator acceptance of this particular unfinished delivery permits completion with it. Record genuine exception source/obligations/disposition. Autonomy, Start and attribution are not that acceptance. Keep foreground CI/checked-merge ownership; real blockers leave exact unfinished facts/next action, never a background closer. Judge sufficient validation, diagnose failures and retain limits/open work/monitoring. Lifecycle Done certifies no test/worker/provider result and grants no merge/start/successor/deploy/cleanup. Independent target/write/worker/resource gates bind; report installed limitations without patching. Source delivery grants no install/historical rewrite.

### Blocked by: format

One line per dependency: `Blocked by: E000N/TNNNN — <reason>`. Task blockers go directly under `## Status:`, phase blockers under the phase heading. INDEX Status includes the reference, e.g. `🟡 Phase 4 blocked — ⛔ E0006/T0008`.

### Fleet-ops epics

Fleet branches/PR targets/private registry/pre-push rules apply **only** to declared `**Scope-tag:** fleet-ops`. Read repos.md on entry; load rh-gh-git + rh-gh-git-fleet on first git/PR operation.

### Memory system

Always-loaded `.agents/memory/MEMORY.md` indexes user preferences (`user`), initiatives/decisions/deadlines (`project`), external locations (`reference`). Conventions belong here; single-task state belongs in its packet.

### Ticket boundary: repository changes and safety-sensitive operations

Use a task before **any tracked content/state change**, regardless of size; bookkeeping needs no second task. New release/version/tag, manual deploy/production mutation, public-visibility/policy decisions, approvals/safety exceptions and durable deliverables require a task and gates.

Untracked bounded mechanical/read-only work needs no new task only when it adds none of those changes, risky mutation, protection/failed-guardrail bypass or durable evidence requirement. Examples: unchanged accepted document mirrored to an authorized unlisted Gist, existing-runbook restart, validation rerun/read-only inspection. URL/copy alone needs no ticket. Already covered mechanical release/restart steps need no separate ticket absent new changes/gates.

### Harness feedback loop

Task-state Step 0 qualifies evidenced avoidable process drag and records it only in task-local `friction.md`; no automatic ticket, epic mutation or improvement-approval stop, regardless of severity/recurrence. Existing owner references may be recorded without changing that owner. Continue authorized task work/repairs; capture grants no unrelated improvement authority. Operator-invoked wrench/friction-scan intake separately uses normal complete Not started creation, ownership and safety gates. Advertised task-lifecycle owns qualitative layer/cost guidance; historical Proposed records retain their saved gates. Never implement unapproved harness improvements inline.

### Task workflow

Use rh-epic for scope and rh-task for tasks. Plan before code; update checklist/trace immediately after actions, not a session-end batch. Checklist is current state, trace history. Sweep before close. Stay on active task; `rh-task TNNNN` switches. Do not surface unrelated task state unprompted.

### Git commits

**Never commit/push directly to protected/base/shared branches.** Repo changes require task worktree, feature commits/push and PR. Auto-commit persists operational harness/control state, not source delivery.

Keep primary pivan-workspace on **main**. Workspace implementation uses `pivan-harness task-worktree --repo-path <absolute-primary> --branch <branch>`; never create/switch feature branches in primary. `--allow-dirty-primary` only for classified operational/task-state dirt; unexplained dirt stops.

Advertised **rh-task → Unified run contract / Diagnosis and bounded necessary repair** owns publication, provider-required merge, failure routing and saved-obligation updates. Run new/changed tests, affected/adjacent regressions, selected guards and current smoke after branch/base/local/environment review. Sufficient targeted local evidence permits publication with hosted CI pending; full local needs recorded necessity or explicit obligation. Merge consumes reviewed epic repos.md explicit repository/base CI yes/no and trusted required checks, refreshed only on operator request without recurring configuration discovery. CI=yes needs fresh exact-current-head/current-attempt/trusted-source success; explicit CI=no is hosted N/A, not tests passed or local validation certified. Missing/unknown/contradictory setup, live contradictions, failed guardrails and real provider/review/protection refusals remain gates; repository CI owns applicability/N/A and skipped required results refuse. Use admitted task context and committed clean primary/main catalog, never feature-controlled setup. Preserve original failures, never retry merely to erase red history or automatically migrate historical packets.

Use delivery-engineering's **Early smoke and stable-head validation**: cheap checks/necessary build, early actual smoke, final base/impact review and affected refresh, stable-head hosted success then checked merge. No stage machine, full-local entry toll, endless main-tip chase or native/platform/artifact/saved-gate waiver. Retain foreground bounded CI/merge/provider-confirmation ownership; progressing timeout alone is no approval/session-end gate. Diagnose stalls/failures/unknown scope, never unattended merging. Post-merge main monitoring stays asynchronous.

Do not stop before source commit/push/PR except explicit local-only prep, unsafe branch/worktree, unresolved substantive targeted validation/required smoke with no authorized recovery (rh-task bounded diagnosis/repair), missing credentials/network or an applicable publication safety gate. A merge-only gate does not block otherwise sufficient PR publication.

### Harness validation and INDEX.md drift

Index-audit, validate-harness, scan-open-kanban accept `--scope <epic-or-task-dir> [...]`; no scope means strict full-workspace. Validate-harness also honors CHANGED_EPICS/CHANGED_DIRS for touched-epic CI audits before full task-internal validation.

Close and GUI Done auto-heal closing task INDEX status/progress before lock removal; use these paths, not stale summaries.

### Bash compatibility

Installed Pivan shell tooling stays **bash 3.2 compatible** (macOS default); bash 4+ features can fail silently.
