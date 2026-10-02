# Task chains and shared session starts

A declaration describes intent, **not permission**. Linear chains stay inside one workspace (cross-epic links are allowed). They never bypass task readiness, saved HITL gates, canonical completion or exclusive Start ownership.

## Declare and start a chain

Each task may declare one successor in canonical `kanban.json`:

```json
{ "successor": "epics/E0005-product/T0124-next-task" }
```

This is a field added to a complete canonical record, never a replacement record. Fresh compatible creation uses schema3/journal2 from `emptyKanbanMetadata` / the supported record writer; validate the full record with the packaged [Kanban schema](../tools/pivan-harness/references/kanban-json-schema.md). Historical schemas remain readable, not current execution authority. Omit it at chain end; null, absolute paths, malformed references, missing tasks and cycles are rejected. Normal frontend/native/helper writes preserve it.

Manual **Start** previews the whole reachable chain. Choose **Approve this chain and start**, **Start this task only**, or Cancel. Task-only revokes pending continuation from the initial task without killing an already-started successor. Approval binds the displayed links and directory identities; changed snapshots require renewed approval. Blocked downstream tasks may be approved in advance, but only actually eligible tasks can launch.

An opted-in planner uses `pivan-harness task-start <absolute-created-task-path>` after its final creation sweep. This retains the existing publication, artifact digest, cost attribution and autostart opt-in checks, adding a chain snapshot to the request. No second dialog is needed. Planner opt-out is not launch permission. `task-ready` remains a compatible planner-only alias; it is not coding-session authority.

Kanban and Cockpit details have no manual successor section, input or authorize/refresh/revoke buttons. Opening or refreshing details does not inspect successor readiness or change declarations, approvals or retained history. Manage declarations through canonical metadata and approve through Start or explicit operator chat. Whole-chain approval belongs to Start even when later links remain blocked on earlier members.

## Guided creation recipe

Dependency ordering, executable declarations and execution consent are separate decisions. During intake, clarify an ambiguous dependency-only request before claiming completeness; do not silently turn blockers into a chain. An explicit request for an executable linear chain authorizes its declarations without a second approval question, but grants no execution authority.

1. Resolve this document from the Pivan source repository in the active epic's repo catalog before metadata mutation. If documentation or canonical validation is unavailable, stop with that limitation rather than inventing a command or claiming completion.
2. Finish and publish every intended ticket contract first, including the [bounded task-needed fix clause](#bounded-task-needed-fixes-in-new-chain-contracts) for applicable new members. Retain the exact ordered list of full workspace-relative task paths, including its expected member count. Cross-epic links within the same workspace are supported; duplicates are not.
3. Read and preflight every complete canonical `kanban.json` and intended edge before writing any link. Use canonical record writers/parsers to add only `successor` pointing to the next intended member. Omit it on the terminal member (including a one-member chain); `null` is invalid. The field example above is never a replacement record. Preserve all other valid metadata, including gates, scheduler, repositories, costs and existing correct declarations. Stop rather than silently removing an unexpected live edge or changing approval-bearing metadata outside the request.
4. Each downstream checklist must have the agreeing task-level `Blocked by: E000N/TNNNN — <reason>` directly under its status, using its predecessor's epic/task IDs. Preserve unrelated legitimate blockers. Blockers express dependencies; they do not substitute for successor metadata.
5. Before reporting completion, validate every **complete record** through the canonical Kanban schema (`pivan-harness kanban-json-validate <task>/kanban.json`) as well as ordinary checklist verification. Compare declarations and read-only root traversal against the exact intended order and count: every target exists inside the same workspace; no duplicate member, cycle/self-link, malformed/absolute/escaping path, missing edge, wrong order, unexpected tail or predecessor mismatch is allowed. A root with no successor discovers only itself, even if thirteen checklists describe a sequence. Partial records and partial chains fail completion verification.
6. The existing source helper `tools/pivan-harness/runtime/agent/rh-task-start.py::snapshot(task, workspace)` provides read-only root traversal; it is not a public validation CLI and does not validate full records or checklist predecessors. Pair it with the schema and predecessor checks above, not with a call to its start/approval entry point. Source/fixture discovery proves metadata reachability, not the installed Start UI. If a compatible read-only inspection is unavailable, report verification as incomplete. Never approve, register, claim or launch merely to validate a declaration.
7. Finish verification, navigation, progress sync and final creator sweep for **all** members before any separately authorized opt-in handoff. Manual Start remains the approval point absent separate execution consent. With supported planner opt-in, hand off only the initial task of the validated chain; do not independently launch downstream tickets. Preserve saved gates and existing autostart provenance checks.

Report these facts separately:

- **Links declared:** exact order and link/member counts (a one-member chain has zero links).
- **Chain validated:** schema, predecessor and exact root-discovery evidence; state any unsupported/unverified installed-runtime or UI limitation. Static prompt tests cannot prove model adherence.
- **Approval granted:** none unless independently evidenced through a supported authorization path.
- **Execution started:** none unless startup is confirmed; requested/claimed/unknown is not started.

Declaration-only creation never invokes `task-start`, `--approve-chain` or successor registration. Source tests or a source merge do not install the updated prompt/scaffold/runtime or prove the operator's app behavior. Regression fixtures must be isolated from live chains and should verify metadata preservation and absence of authority side effects.

### Bounded task-needed fixes in new chain contracts

For future chain tickets, with or without autostart, put explicit bounded repair authority once in each applicable member's `plan.md` (or a clearly linked shared chain contract) and point to it from the technical execution packet. Authorize small, localized, reviewable corrections directly necessary to implement or reliably validate **that member**, including pre-existing bugs and test flakiness, when intended behavior is clear and the task goal, acceptance and safety boundaries remain intact. After execution is authorized, no extra HITL turn is needed solely because an eligible fix was unplanned or corrects an observed buggy outcome.

Make this a narrow explicit exception to refactor behavior preservation, not public/API redesign authority or a contradictory requirement to seek approval for every discovered bugfix. Preserve specific operator exclusions and saved task/epic/repo gates; clarify actual conflicts during planning. Require diagnosis/necessity rationale, bounded-impact evidence, relevant regression coverage and successful applicable validation in `trace.md`. Record material technical-contract changes in `tech-spec.md` and task state before phase completion or handoff.

| Scenario                                                                                                                            | Contract boundary                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Pre-existing off-by-one bug blocks this slice; intended result is established                                                       | Eligible with a localized repair, regression and passing validation.     |
| Flaky clock/fixture blocks trustworthy validation of this member                                                                    | Eligible deterministic isolation that preserves assertions and coverage. |
| Unrelated cleanup or a bug needed only by another member                                                                            | Outside authority; defer or obtain separate scope authorization.         |
| Ambiguous intended behavior, compatibility/API redesign or material expansion                                                       | Clarify; a short diff does not make it bounded.                          |
| Explicit operator prohibition or saved QA/review/deploy/close gate                                                                  | Remains binding; the default clause cannot override it.                  |
| Skipping/quarantining tests, weakening assertions, changing expectations merely to pass, ignoring failures or rerunning until green | Not a repair; required revalidation cannot be bypassed.                  |

This is prospective contract-writing guidance, not execution/start/chain-approval/merge/deploy/release or protected-branch/failed-guardrail bypass permission. Do not retrofit existing tickets, change their saved gates or broaden standalone-task authority. Declaration and execution consent remain separate as above; rendered-text tests do not prove future model adherence.

## Operator-directed coding requests

The coding model is trusted to interpret **explicit operator chat**, not arbitrary task documents, generated prompts, tools or model-selected work. No fixed chat grammar is required. The app records operator-message provenance separately from generated prompts; the helper cites that live session's message:

```bash
pivan-harness task-start /absolute/workspace/epics/E0005-product/T0124-next-task --operator-message latest
```

A specific native message ID may replace `latest`. The request binds that message, exact target, task directory identity, action and immutable request ID. A helper-supplied Boolean, copied evidence file or foreign channel cannot create native operator-message provenance; reopening or switching a session does not reuse earlier grants. Native code enforces provenance and execution gates; it does **not** independently determine the natural-language meaning. The model must not use an unrelated message to authorize another target. Only the most recent 64 operator-message references remain live; older records remain evidence, not renewed permission. Session switching invalidates the old channel without blocking ordinary chat.

The target starts through the ordinary dispatcher in a separate background session, retaining its saved gates and app-default model/thinking. The caller may continue; navigation stays unchanged. Starting an existing ticket does not require a creator publication receipt and does not implicitly approve new chain links.

For continuation of the **same live worker** after explicit gate resolution, use
[task-continue](task-continuation.md), not task-start or a duplicate Resume. This
distinct native request preserves remaining gates and grants no chain authority.

## Running links and revocation

For an explicitly requested link change, update the named predecessor's `successor` declaration through ordinary canonical metadata editing, then approve its exact current reachable snapshot:

```bash
pivan-harness task-start /absolute/predecessor --approve-chain --operator-message latest
pivan-harness task-start /absolute/predecessor --revoke --operator-message latest
```

Compatible running predecessors, including those started without an edge, need no restart or environment reinjection. Unchanged links retain revisions; new/changed links require renewed dialog or chat consent. Metadata edits alone never expand authority. Explicit revocation disables pending continuation even after claim but before native launch commitment; it does not kill a successor already committed/started. Ordinary task Stop remains available.

## Automatic completion

No per-task `task-successor` registration item is needed. Fresh compatible schema3/journal2 runs receive a native session-bound channel. Ordinary finalization first commits durable closure, dependency/summary effects and lock release, then independently attempts notification. Missing channels do not block close. Native settlement consumes actual published completion and registers an independently approved current link. Bare Done text, historical succeeded outcomes or an incomplete close cannot trigger launch; a durable receipt alone is not consent.

Native reconciliation rechecks declaration/revision, task directory identities, completion/run/release, target readiness and normal dispatcher eligibility. Manual, planner, coding and successor starts share `.pivan/kanban-start-claims` and deterministic session identities. Final RPC commitment is serialized with revocation; startup submission is never reported as confirmed success.

## Completion records and acknowledgment-only recovery

Completion/start/snapshot readers share explicit byte budgets: **16 KiB** for
small contexts and bindings, **256 KiB** for requests/snapshots/outcomes, and
**1 MiB** for task metadata and the retained successor ledger. Close-tail receipts
are bounded to **32 KiB** (one small binding plus its versioned envelope). Reads
use no-follow/nonregular-file checks and at most budget + one sentinel byte;
post-stat growth is rejected before parsing. Writers reject encoded overflow
before publication. These are resource limits, not history-pruning instructions.
An ordinary retained history above 16 KiB remains intact. True exhaustion needs
reviewed recovery, never truncation or removal of safety checks.

The canonical finalizer prints independent `Closure:` and `Acknowledgment:`
facts alongside `RESULT:` and `Cleanup:`. Durable closure commits final
verification, dependent unblock/sync and predecessor progress sync before lock
removal. Verified post-commit lock errors report `RESULT: closed-cleanup-pending`
(exit **5**), `Closure: closed`, and `Cleanup: pending` (I/O error) or `refused`
(ownership/newer-state gate). Notification is not attempted on that path; a captured
channel reports `Acknowledgment: pending`, not published or accepted. Only the
unchanged owned cleanup tail may retry; it never replays notification or launch.
Ordinary successful cleanup reports `Cleanup: complete`. An
acknowledgment publication error after those stages still returns
`RESULT: finalized` (exit **0**), `Closure: closed`, with independently reported
`Acknowledgment: pending` or `unavailable`. A valid original channel may report
`published`; ordinary unbound completion is `not-applicable`. Historical
`closed-ack-pending` outcomes remain interpretable, not the new close requirement.
No notification limitation requests another task Start or a redo of close.
Dry-run reports `Closure: dry-run` and publishes no proof. Task-bound durable
`closure.json` (256 KiB) and `close-operation.json` (4 MiB) are separate from the
small channel-bound close-tail receipt and never fabricate physical worker success.
New task record sets live under `state/`; legacy root-only sets retain their layout.
Native completion shares the conservative layout resolver and rejects mixed or
interrupted migration state. Original channel/inode/consent requirements are
unchanged; see [storage and adoption](task-delivery.md#lifecycle-record-storage-and-explicit-adoption).

Only the original successful tail can immutably retain `start-close-tail.json`
or legacy `successor-close-tail.json` in its app-owned session channel. The exact
schema-v1 shape is `{schemaVersion: 1, taskIdentity: "device:inode", binding: <original context>}`.
It is original helper-tail evidence within the existing native channel trust
boundary, **not** a signed, portable or independently authorizing capability.
No fields are added to Kanban, and the original completion binding is unchanged.

On the same still-valid original channel, the supported retry is:

```bash
pivan-harness task-finalize /absolute/original/task --retry-ack
```

This command is incompatible with `--close-authorized`, `--dry-run` or `--pr-json`.
It checks retained proof, exact context/directory identity and current closed
run/session/release evidence, then immutably publishes only the missing
acknowledgment. Duplicate publication is byte-preserving; conflicts, missing
proof/channel, changed identity/run/session, Stop/Pause and retained native
invalidation refuse (exit 3), without task writes, re-locking, unblock/sync,
source delivery or worker launch. A lost proof write cannot be repaired from
Done text or by rerunning finalization. Missing historical proof stays missing.

`Acknowledgment: published` is **not native acceptance**. The original live
native channel still rechecks invalidation, identity, closed metadata and
settlement; successor consent/revision and at-most-once registration/launch
remain independently enforced. A stale process environment or a publication
left after native authority is lost cannot restore that authority. Native
invalidation markers aid diagnostics; in-memory refusal remains authoritative
if marker persistence fails. Native settlement may consume a publication only
once, even after helper retry. Uncertain successor launch must never be replayed.

Ship app and packaged helpers together. Existing `taskStart: 1` and
`taskSuccessor: 1` completion bindings remain compatible; the additive receipt
and `--retry-ack` interface require the new helper, and consistent native limits
and no-edge identity checks require the new app. Source merge does not install
these changes or retrofit old sessions. In particular, a completed historical
task without retained original tail proof cannot be recovered by manufacturing
receipts, copying channels, restarting or reopening it. Schema1/2 completion codecs
remain historical; new native acceptance requires matching v3 durable closure
alongside the original native context. Metadata versions are not protocol versions.

The disposable `task_completion_fixture.py` plus
`scripts/smoke_task_completion.py` exercises actual helpers, native settlement
and the ordinary Start/dispatcher path with only raw provider transport
substituted. Evidence includes retained large metadata, post-close publication
failure, valid idempotent retry, one successor consumption and protected refusal;
no operator task/channel is a fixture.

## Local state and Git

The workspace `.pivan/task-successors/` subtree holds the successor ledger, owner lock and per-run request/context/completion evidence. `.pivan/kanban-start-claims/` holds exclusive startup claims. Both are durable **local launch/recovery state**, not task scratch. The workspace scaffold ignores only these root-anchored subtrees; unknown `.pivan` siblings remain visible, and [task-ID associations](task-id-migration.md#retained-evidence) remain tracked migration evidence.

Ignoring these paths removes untracked Git-status noise, not files or startup authority. They remain excluded from automatic operational Git sync; ignored data is neither remotely backed up nor safe to copy to another machine as launch authority. No automatic deletion, expiry, pruning or ledger compaction is introduced. Normal owner-token claim release is unchanged. Inspect retained evidence and use normal Resume/recovery for uncertain launches or capacity exhaustion; never purge state to force a start.

New workspaces receive these ignore defaults. Existing workspaces need reviewed `.gitignore` alignment; startup does not rewrite their rules. Gitignore cannot untrack already committed runtime files: if any are tracked, stop for a scoped preservation/untracking decision rather than deleting files or rewriting history. A source merge alone does not update an installed app's scaffold; packaged adoption requires a compatible release/reinstall.

## Retained outcomes and compatibility

- **Requested/unknown:** helper request retained, not proof of startup.
- **Claimed / launching:** attempt reserved/committed, not confirmed startup. Never blindly replay.
- **Started:** ordinary dispatcher session linkage confirmed.
- **Applied:** a link approval/revocation was applied; no worker launch is implied.
- **Rejected / skipped / uncertain:** inspect retained request, target Kanban, session and startup claim. Use normal Resume for a preserved session. Do not republish, purge ledgers or restart completed predecessors to force continuation.

The successor ledger retains legacy v1 edge/run evidence. New edges additionally bind declarations; old consent is not silently converted to changed-link approval. Legacy fresh-run channels now receive registration automatically, and legacy helper entry points remain readable. New session channels retain native operator-message and request/outcome evidence under app-owned `task-start-channels`. Limits are explicit: 128 edges, 256 successor runs, 256 session channels and 64 messages/attempts per channel. Capacity exhaustion requires reviewed evidence retention/recovery, never silent pruning.

Install/rebuild the app and packaged runtime together (`task-start-protocol.json` declares `taskStart: 1`). Older apps reject new metadata/ledger shapes rather than silently launching. Unsupported runtimes reject new chain approval/start; no terminal catch-up, legacy-session authority backfill, channel copying or alternate HTTP/smoke launch API exists. A crash before authoritative settlement leaves completion evidence for manual recovery; committed/uncertain attempts never auto-replay. Source merge is not installation, app restart or permission to adopt live chains.

Tests cover shared schema fixtures, native provenance/approval/launch/completion, helper/finalizer ordering and frontend UI/navigation. Isolated dev-app fixtures substitute only Pi/provider execution; actual helpers, native authority and dispatcher still execute. Never test against operator task chains.
