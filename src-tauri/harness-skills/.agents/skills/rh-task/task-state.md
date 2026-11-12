# rh-task helper — task-state sweep

Run before task switches, session end, lock release, after significant plan/scope decisions, and first in close. Read current task/control truth before writing. Reuse [loaded guidance](SKILL.md#reusing-loaded-guidance), never mutable checks or execution of this sweep. Existing Kanban work also reads/reuses [stage semantics](kanban-stages.md); non-Kanban work gains no scheduler.

## 0. Friction + learning scan (mandatory)

Review conversation since the latest timestamped trace entry, including hidden overhead. Capture only **evidenced avoidable harness/process drag with a plausible reusable remedy**. A supported remedy hypothesis suffices; a completed fix is unnecessary.

### What counts as friction

Operator input, failures/retries, scanner counts and historical labels are candidate signals, not findings. Inspect bounded context: what happened, why avoidable, and which reusable mechanism could prevent it. Task-specific incidents may reveal general defects. Without that evidence, keep consequential failures/decisions in ordinary task state, not a friction entry.

Use the dominant type in Finding: Operator disruption, Tooling breakdown, Hidden overhead, Duplicated work, Stale assumptions, or Reusable learning. These describe drag, not severity/scope/destination; overlapping types need no duplicate entries. Category describes the symptom using the schema below. For repeated shell failures record unsafe construction + safer form (`bash-cli`); for large dumps record why bounded reads/excerpts suffice and any known output-budget owner.

Append qualified findings only to task-local `friction.md`. With none, leave any existing file unchanged; do not create one. Preserve fields/categories/history; never relabel old entries.

```markdown
← [checklist](checklist.md)

# Friction — <task title>

### YYYY-MM-DD HH:MM — <short label>

- Scope: task | epic | harness
- Category: correction | retry | tool-failure | ambiguity | learning | other
- Finding: <dominant type; generalized avoidable drag and plausible reusable remedy>
- Evidence: <bounded incident/context and command/prompt/task reference, no secrets>
- Routed to: none | <existing owner reference>
```

### Non-examples

Requests/preferences, deliberate scope changes, normal clarification, ordinary coding/test/debugging uncertainty, bounded validation, one-off corrected typos and transient external failures are not findings by themselves. Repetition or operator correction alone proves no reusable defect; preserve actual adverse facts without logging every message or blaming the operator.

### Record-only boundary

Capture stays here regardless of severity or recurrence. A sweep must not publish a ticket, reserve an ID, modify epic policy, invoke proposal/cost helpers or stop authorized work for improvement approval. Record an existing owner without creating or modifying that owner; otherwise use `none`. Historical routing stays unchanged.

Explicit operator-invoked wrench/friction intake separately uses ordinary complete Not started creation under the [creation flow](task-lifecycle.md#create-a-new-task). Sweeps invoke none of it and grant no unrelated implementation authority. Continue authorized work/eligible repair; with no finding, skip silently.

## 1. Append `trace.md`

Persist meaningful deltas: outcome/decision, current state, actual validation and concrete next action—not a transcript. The installed helper owns timestamp/heading/spacing/newline:

```bash
pivan-harness trace append <task>/trace.md --note "<optional note>" --bullet "<delta>" --bullet "Next: <action>"
```

For rich Markdown/backticks/variables/pipes/quotes, prefer explicit stdin through a **single-quoted heredoc**, with one nonempty `- ` bullet per nonblank line:

```bash
pivan-harness trace append "$PIVAN_TASK_PATH/trace.md" --stdin <<'TRACE_BODY'
- Reviewed `symbol`, literal $HOME and $(not-a-command), quotes ' " and a | b.
- Record meaningful results and limitations here, without a second scratch narrative.
TRACE_BODY
```

Use this mode only with a compatible installed helper (`trace append --help` exposes `--stdin`); source/package tests alone do not prove adoption. Older helpers retain safely quoted `--bullet` or `--body-file` transport when necessary. Existing UTF-8 body files remain supported; do not create one just to duplicate a trace/sweep narrative when stdin is available. Never interpolate rich prose into shell commands or manually date trace headings; shell-sensitive notes also need safe quoting.

Put concise conclusions, decisions, results and durable evidence references directly in their existing task files/PRs/code owners. Do not manufacture parallel scratch narratives, reports or certificates of the same facts. Scratch still holds supporting raw logs, submitted attachments, inspected captures, necessary provider JSON/receipts and reproduction inputs under existing placement/retention rules. A necessary legacy transport file is not another required evidence deliverable.

## 2. Sync `checklist.md` to reality

Update lifecycle status, work, blockers and relevant repo/PR/revision facts. Mark completed phase bodies; do not leave unchecked work in a completed phase. History belongs in trace; current operational next action belongs only in existing Kanban metadata. No legacy What's left maintenance, stored percentages/bars or replacement summaries. Apply [Checklist shape](SKILL.md#checklist-shape) for editing/list/check semantics.

Use the existing Kanban writer for current operational state when a record exists; trace may record historical transitions. Never duplicate current operational declarations in checklist Notes or create a scheduler for non-Kanban work. After every checklist edit:

```bash
pivan-harness checklist verify <path>
```

Verification is read-only schema checking, not engineering completeness or close authority. Unchecked accepted work needs truthful disposition, not fabricated completion. Requested executable-chain/link changes first read catalog-source `docs/task-successors.md` → Guided creation recipe; verify full schema, canonical blockers/order/count against root discovery. Declaration/validation/approval/start remain separate; missing capability is a blocker, never consent.

## 3. Independent lifecycle, worker and delivery facts

Apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion) and [foreground delivery](SKILL.md#unified-run-contract). Record actual worker/test/provider results separately from lifecycle judgment; retain failures, open work and monitoring/disposition. Never rewrite a worker to `succeeded`, infer merge/approval from prose/percentages, or treat pending/skipped/unavailable as green.

Optional structural inspection:

```bash
pivan-harness kanban-terminal-state --soft-exit <task-path> [--pr-json <task-scratch>/pr-<number>.json]
```

`close-eligible` describes saved shape, not approval/evidence; `safe-to-continue` grants no worker Start; structural `failed` is not a product-test failure. Optional reports assess themselves: missing/damaged/stale/adverse reports neither grant nor veto attributed completion. Protection/check/review/credentials, Stop/Pause, native settlement/ownership and resource gates remain independent; notifications/Done grant no repair/start/merge/deletion. Close/partial effects use both lifecycle [judgment](task-lifecycle.md#close-judgment-and-independent-obligations) and [ceremony](task-lifecycle.md#close-ceremony); report installed limitations without evasion.

## 4. Sync generated progress

After checklist verification run one sync; never manually edit generated INDEX/README rows or canonical epic status:

```bash
pivan-harness sync-progress <epic-slug> <task-id>
```

Report verifier-derived eligible phase-leaf progress, rounded nearest integer/ties up; empty 0%, Done 100%, Cancelled 0%. `[-]` cancels only that item, not eligible children. Grouping parents, cancelled leaves, other sections and fenced examples do not count. No percentage grants Done; sync writes summaries only. Live legacy-metadata migration needs installation approval and proven compatible readers/writers.

## 5. Retained artifacts and optional promotion

Retained task inputs/attachments/outputs, including small text, belong in selected-primary-workspace `artifacts/<epic>/<task>/`, not task `content/` or expiring scratch. Guided Create submitted screenshots are the temporary-evidence exception: independently resolve each canonical ticket's evidence category and verified `input-images/` copies under lifecycle creation step 11. They survive composer/session cleanup and handoff only until configured evidence/default expiry; preserve essential interpretation/verification in durable text, disclose eventual broken links, and never classify them as smoke. Ordinary artifact edits need no Git commit or close cleanliness inspection. Leave legacy content readable and unchanged absent explicit migration. Epic `content/` remains tracked reusable knowledge: deliberately promote accepted cross-task outputs with a verified copy and normal source/worktree/PR policy only when agreed, not a mandatory close ceremony. Keep task links/provenance current; scratch stays workspace-root `tmp/<epic>/<task>/`. The source `docs/workspace-artifacts.md` owns integrity, optional backup and migration recovery.

## 6. Auto-verify when PR evidence exists

Skip if the checklist has no PR references or the last `## YYYY-MM-DD HH:MM — /rh-verify` trace entry is under 10 minutes old. Otherwise run the active task's verification flow. Offline: append `verify skipped — no network` and continue; this auto-verify alone must not block.

## Rules

Read before writing and persist meaningful deltas immediately. Sweeps do not run `git add`, `git commit` or `git push`: operational persistence is separate from feature delivery. Never manually commit task state/locks/Kanban/generated progress into feature PRs.
