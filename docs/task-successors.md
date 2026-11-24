# Task chains and shared session starts

A declaration describes intent, **not permission**. Linear chains stay inside one workspace (cross-epic links are allowed). They never bypass concrete target/read-write safety, saved HITL gates, canonical completion or exclusive Start ownership. Mechanical readiness is not packet-quality approval or Start consent.

## Declare and start a chain

Each task may declare one successor in canonical `kanban.json`:

```json
{ "successor": "epics/E0005-product/T0124-next-task" }
```

This is an optional field in the full schema-v1 record, not a replacement for that record. Omit it at chain end; null, absolute paths, malformed references, missing tasks and cycles are rejected. Normal frontend/native/helper writes preserve it.

Manual **Start** previews the whole reachable chain. Choose **Approve this chain and start**, **Start this task only**, or Cancel. Task-only revokes pending continuation from the initial task without killing an already-started successor. Approval binds the displayed links and directory identities; changed snapshots require renewed approval. Blocked downstream tasks may be approved in advance, but only actually eligible tasks can launch.

An opted-in planner uses `pivan-harness task-start <absolute-created-task-path>` after its final creation sweep. This retains the existing immutable publication, directory-binding digest, cost attribution and autostart opt-in checks, adding a chain snapshot to the request. No second dialog is needed. Planner opt-out is not launch permission. The former `task-ready` command is retired; `task-start` is the only CLI handoff. Neither mode is coding-session authority. An already-started worker follows its current run contract, not a creator handoff to reauthorize itself. A missing creator channel alone does not determine worker authority: preserve the refusal, reconcile the exact existing session/current controls, and never fabricate channel evidence, clear claims or relaunch. Real Stop/Pause and execution gates remain binding.

Kanban and Cockpit details have no manual successor section, input or authorize/refresh/revoke buttons. Opening or refreshing details does not inspect successor readiness or change declarations, approvals or retained history. Manage declarations through canonical metadata and approve through Start or explicit operator chat. Whole-chain approval belongs to Start even when later links remain blocked on earlier members.

## Guided creation recipe

Dependency ordering, executable declarations and execution consent are separate decisions. During intake, clarify an ambiguous dependency-only request before claiming completeness; do not silently turn blockers into a chain. An explicit request for an executable linear chain authorizes its declarations without a second approval question, but grants no execution authority.

1. Resolve this document from the Pivan source repository in the active epic's repo catalog before metadata mutation. If documentation or canonical validation is unavailable, stop with that limitation rather than inventing a command or claiming completion.
2. Finish and publish every intended ticket contract first, including the [bounded task-needed fix clause](#bounded-task-needed-fixes-in-new-chain-contracts) for applicable new members. Retain the exact ordered list of full workspace-relative task paths, including its expected member count. Cross-epic links within the same workspace are supported; duplicates are not.
3. Read and preflight every full schema-v1 `kanban.json` and intended edge before writing any link. Use canonical record writers/parsers to add only `successor` pointing to the next intended member. Omit it on the terminal member (including a one-member chain); `null` is invalid. The field example above is never a replacement record. Preserve all other valid metadata, including gates, scheduler, repositories, costs and existing correct declarations. Stop rather than silently removing an unexpected live edge or changing approval-bearing metadata outside the request.
4. Each downstream checklist must have the agreeing task-level `Blocked by: E000N/TNNNN — <reason>` directly under its status, using its predecessor's epic/task IDs. Preserve unrelated legitimate blockers. Blockers express dependencies; they do not substitute for successor metadata.
5. Before reporting completion, validate every **complete record** through the canonical Kanban schema (`pivan-harness kanban-json-validate <task>/kanban.json`) as well as ordinary checklist verification. Compare declarations and read-only root traversal against the exact intended order and count: every target exists inside the same workspace; no duplicate member, cycle/self-link, malformed/absolute/escaping path, missing edge, wrong order, unexpected tail or predecessor mismatch is allowed. A root with no successor discovers only itself, even if thirteen checklists describe a sequence. Partial records and partial chains fail completion verification.
6. The existing source helper `tools/pivan-harness/runtime/agent/rh-task-start.py::snapshot(task, workspace)` provides read-only root traversal; it is not a public validation CLI and does not validate full records or checklist predecessors. Pair it with the schema and predecessor checks above, not with a call to its start/approval entry point. Source/fixture discovery proves metadata reachability, not the installed Start UI. If a compatible read-only inspection is unavailable, report verification as incomplete. Never approve, register, claim or launch merely to validate a declaration.
7. Finish verification, navigation, progress sync and final creator sweep for **all** members before any separately authorized opt-in handoff. Manual Start remains the approval point absent separate execution consent. With supported planner opt-in, hand off only the initial task of the validated chain; do not independently launch downstream tickets. Preserve saved gates and existing autostart provenance checks.

Report these facts separately:

- **Links declared:** exact order and link/member counts (a one-member chain has zero links).
- **Chain validated:** schema, predecessor and exact root-discovery evidence; state any unsupported/unverified installed-runtime or UI limitation. Static prompt tests cannot prove model adherence.
- **Approval granted:** none unless independently evidenced through a supported authorization path.
- **Execution started:** none unless startup is confirmed; requested/claimed/unknown is not started.

Declaration-only creation never invokes `task-start`, `--approve-chain` or successor
registration. Apply [guidance adoption](bundled-harness-skills.md#bundled-harness-skills)
to prompt/scaffold changes. Regression fixtures stay isolated from live chains and
verify metadata preservation and absence of authority side effects.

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
pivan-harness task-start /absolute/workspace/epics/E0005-product/T0124-next-task --operator-message latest --model provider/model --thinking-level high
```

A specific native message ID may replace `latest`. The request binds that message, exact target, task directory identity, action and immutable request ID. A helper-supplied Boolean, copied evidence file or foreign channel cannot create native operator-message provenance; reopening or switching a session does not reuse earlier grants. Native code enforces provenance and execution gates; it does **not** independently determine the natural-language meaning. The model must not use an unrelated message to authorize another target. Only the most recent 64 operator-message references remain live; older records remain evidence, not renewed permission. Session switching invalidates the old channel without blocking ordinary chat.

The model and thinking flags are independently optional; omit either to use its normal App Settings/Pi default. Model identity is `provider/model`, and model IDs may contain further slashes. Thinking uses Pi's `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` vocabulary; actual support depends on the active model. These flags apply only to operator-message immediate starts, not creator handoff or chain approval/revocation. The flags are choices, not Start consent.

The target starts through the ordinary dispatcher in a separate background session, retaining its saved gates. Explicit choices must be acknowledged and confirmed in the target session before task input; unavailable or unconfirmed choices stop without sending the task prompt. If a session was already allocated, preserve its request, session and claim and use normal recovery; never blindly retry. The caller may continue; navigation stays unchanged. Starting an existing ticket does not require a creator publication receipt and does not implicitly approve new chain links. Explicit targeted repair may proceed with missing/empty optional plan, trace, spec/exemption, navigation or stale/absent generated INDEX. The consumed checklist must be a safe readable regular file; optional Kanban JSON must use supported mutation representation. Active creation, explicit lifecycle exclusions, task locks, native claims and current Stop/Pause remain separate controls. A missing trace is created through exclusive native bookkeeping creation, never by overwriting an unreadable/nonregular or concurrently added file. Ready/start CLI validation is target-scoped; unrelated generated summaries do not authorize or veto it.

## Running links and revocation

For an explicitly requested link change, update the named predecessor's `successor` declaration through ordinary canonical metadata editing, then approve its exact current reachable snapshot:

```bash
pivan-harness task-start /absolute/predecessor --approve-chain --operator-message latest
pivan-harness task-start /absolute/predecessor --revoke --operator-message latest
```

Compatible running predecessors, including those started without an edge, need no restart or environment reinjection. Unchanged links retain revisions; new/changed links require renewed dialog or chat consent. Metadata edits alone never expand authority. Explicit revocation disables pending continuation even after claim but before native launch commitment; it does not kill a successor already committed/started. Ordinary task Stop remains available.

## Automatic completion

No per-task registration step is needed; the former `task-successor` CLI command is retired and refuses without effects. Fresh compatible task runs receive a native session-bound channel. The successful canonical finalizer tail acknowledges completion only after dependent unblock/verification, dependent and predecessor progress sync, and predecessor lock removal. Authoritative Pi settlement then registers the approved current link automatically. Acknowledgment does not require rewriting the scheduler to succeeded: running/failed worker facts survive lifecycle completion. Native settlement, cancellation and scoped approval remain independent launch controls. Bare Done text, filesystem edits or an incomplete finalizer tail cannot trigger this path.

Native reconciliation rechecks declaration/revision, task directory identities, completion/run/release, target readiness and normal dispatcher eligibility. Manual, planner, coding and successor starts share `.pivan/kanban-start-claims` and deterministic session identities. Final RPC commitment is serialized with revocation; startup submission is never reported as confirmed success.

### Encoded record budgets

Completion, shared-start snapshot and native provision/control metadata readers allow
1,048,576 UTF-8 encoded bytes for task `kanban.json`. Category selection is explicit,
not inferred from a filename. Python original contexts/completion bindings and native
successor bindings retain their 16,384-byte limit. Shared-start request/snapshot
publication and other native task-start protocol records retain 262,144 bytes.

Readers retain no-follow/regular-file checks, read at most the category limit plus
one sentinel byte and refuse actual overflow before JSON parsing, even after file
growth. Python publication checks encoded bytes before creating/linking a record;
immutable replay uses the same declared budget and never replaces conflicting bytes.
Ordinary transition histories do not widen capability records or grant settlement,
Start or continuation. Genuine overflow and existing authority refusals remain failures.
Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery);
no live acknowledgment replay or historical completion repair occurs.

## Local state and Git

The workspace `.pivan/task-successors/` subtree holds the successor ledger, owner lock and per-run request/context/completion evidence. `.pivan/kanban-start-claims/` holds exclusive startup claims. Both are durable **local launch/recovery state**, not task scratch. The workspace scaffold ignores only these root-anchored subtrees; unknown `.pivan` siblings remain visible, and [task-ID associations](task-id-migration.md#retained-evidence) remain tracked migration evidence.

Ignoring these paths removes untracked Git-status noise, not files or startup authority. They remain excluded from automatic operational Git sync; ignored data is neither remotely backed up nor safe to copy to another machine as launch authority. No automatic deletion, expiry, pruning or ledger compaction is introduced. Normal owner-token claim release is unchanged. Inspect retained evidence and use normal Resume/recovery for uncertain launches or capacity exhaustion; never purge state to force a start.

New workspaces receive these ignore defaults. Existing workspaces need reviewed `.gitignore` alignment; startup does not rewrite their rules. Gitignore cannot untrack already committed runtime files: if any are tracked, stop for a scoped preservation/untracking decision rather than deleting files or rewriting history. Apply [scaffold adoption](bundled-harness-skills.md#scaffold-ownership-and-drift).

## Retained outcomes and compatibility

Request/Start/continuation work reads this outcome/compatibility contract.
Channel capacity, archival, failed preflight and recovery also require
[native channel retention and supported recovery](#native-channel-retention-and-supported-recovery).
Changes to shared channel ownership read both; an outcome label alone never
establishes inactivity or permission to retry.

- **Requested/unknown:** helper request retained, not proof of startup.
- **Claimed / launching:** attempt reserved/committed, not confirmed startup. Never blindly replay.
- **Started:** ordinary dispatcher session linkage confirmed.
- **Applied:** a link approval/revocation was applied; no worker launch is implied.
- **Rejected / skipped / uncertain:** inspect retained request, target Kanban, session and startup claim. Use normal Resume for a preserved session. Do not republish, purge ledgers or restart completed predecessors to force continuation.

The successor ledger retains legacy v1 edge/run evidence. New edges additionally bind declarations; old consent is not silently converted to changed-link approval. Legacy fresh-run channels receive registration automatically, and legacy helper entry points remain readable. New session channels retain native operator-message and request/outcome evidence under app-owned `task-start-channels`. Limits are explicit: 128 edges, 256 successor runs, 256 **protected** session channels and 64 live messages/attempts per channel. Closed channel history no longer consumes a lifetime startup quota; the native storage policy below does not compact successor ledgers or delete startup claims.

Install/rebuild the app and packaged runtime together (`task-start-protocol.json` declares `taskStart: 1`). Option-bearing requests additionally require the live native channel's selection capability; a newer helper refuses an older app before publication, and older strict native readers reject option-bearing requests rather than silently dropping them. No-option requests retain their existing behavior. Older apps reject new metadata/ledger shapes rather than silently launching. Unsupported runtimes reject new chain approval/start; no terminal catch-up, legacy-session authority backfill, channel copying or alternate HTTP/smoke launch API exists. A crash before authoritative settlement leaves completion evidence for manual recovery; committed/uncertain attempts never auto-replay. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) does not adopt live chains.

## Native channel retention and supported recovery

Each new channel holds a private kernel lease that its own Pi child and every outgoing task-start child inherit. Only a native context-bound closed marker **and** an exclusive lease acquisition permit archival. An idle/old timestamp, lost UI, app crash, filesystem presence or scheduler label never proves worker exit. Active workers, unresolved requests, claimed/launching/uncertain attempts, unacknowledged completion, malformed/unknown records, aliases and legacy channels without the new marker/lease remain protected. A confirmed started outcome can retire only with its native in-memory-confirmed request/session binding in the closed marker and after **all** origin/outgoing lease owners have exited; an old editable started outcome alone remains protected. Marking a channel closed does not restore its operator-message authority; archived evidence is never loaded as consent.

Before provisioning, a serialized native transaction moves positively closed flat-file channels into private `.archive/`. The archive retains at most 64 channels / 16 MiB / 30 days (whichever bound is reached first), pruning only validated closed evidence. These are diagnostic-history bounds, not worker expiry. Both store and archive directories are private (0700), files are private, and the versioned `retired.json` marker keeps original context and closure time locally. Protected or unknown archive entries, interrupted cleanup and collisions refuse further mutation with a recovery diagnostic rather than becoming an unbounded replacement leak. Raw operator messages, request contents and manifests must not be uploaded to Git/PR assets.

The existing native `task_start_operation` supports `operation: "inventory"` from a currently registered, non-invalidated session in the selected workspace (`requestId` is an empty string; no request is claimed). It returns only `protected`, `eligible`, `archived`, `archiveBytes` and `unknownArchived` counts, without private text or launch permission. Capacity errors state the protected/archived counts and recovery action. This is a native observation path, **not** an alternate launch API or permission to bypass a tool filesystem guard.

For an existing saturated store, use that diagnostic/inventory and preserve every unknown/legacy record. Review original ownership and outcomes through supported app recovery before any external archival. Where old records lack positive inactivity proof, obtain an allowed reviewed recovery path; do not infer safety from age, delete locks/claims or replay uncertain requests. A reviewed external archive is private evidence, never a consent channel, and must stay outside the active store. Restore evidence only for inspection; the app does not rehydrate authorization from copied channels. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

A native admission/preparation error carries an invocation-bound definite-pre-spawn rejection. Normal Start records a failed preflight, retains its original run/session/error evidence and releases only the token acquired by that attempt. After correcting the error, the operator can use normal Start; no automatic retry occurs. Uncommitted operator requests may finish `skipped`, while consumed requests still cannot replay. Older/unrecognized errors, mismatched RPC identities and any post-launch error remain uncertain with exclusive claims intact; use exact-session Resume/reconciliation. No existing uncertain claim is cleared retroactively by this update.

Regression evidence includes more than 256 closed sessions, active/uncertain/completion protection, worker-inherited leases, bounded bytes/count/age, alias/interruption/concurrency refusal and pre-spawn rollback without duplicate launch. Provider-free real-app coverage: `python3 scripts/smoke_simple_kanban.py --retention --scratch <fresh-task-scratch-child> --instance <name> --port <vite-port> --bridge-port <bridge-port>`; it uses only a marked disposable HOME/workspace and synthetic transport, verifies protected-capacity refusal and owned-claim release, reversibly archives its own inert fixtures and performs normal Start/Resume. Inspect its screenshots separately.

Tests cover shared schema fixtures, native provenance/approval/launch/completion, helper/finalizer ordering and frontend UI/navigation. Isolated dev-app fixtures substitute only Pi/provider execution; actual helpers, native authority and dispatcher still execute. Never test against operator task chains.
