# Task chains and shared session starts

A declaration describes intent, **not permission**. Linear chains stay inside one workspace (cross-epic links are allowed). They never bypass task readiness, saved HITL gates, canonical completion or exclusive Start ownership.

## Declare and start a chain

Each task may declare one successor in canonical `kanban.json`:

```json
{ "successor": "epics/E0005-product/T0124-next-task" }
```

This is a field added to the full schema-v1 record, not a replacement for that record. Omit it at chain end; null, absolute paths, malformed references, missing tasks and cycles are rejected. Normal frontend/native/helper writes preserve it.

Manual **Start** previews the whole reachable chain. Choose **Approve this chain and start**, **Start this task only**, or Cancel. Task-only revokes pending continuation from the initial task without killing an already-started successor. Approval binds the displayed links and directory identities; changed snapshots require renewed approval. Blocked downstream tasks may be approved in advance, but only actually eligible tasks can launch.

An opted-in planner uses `pivan-harness task-start <absolute-created-task-path>` after its final creation sweep. This retains the existing publication, artifact digest, cost attribution and autostart opt-in checks, adding a chain snapshot to the request. No second dialog is needed. Planner opt-out is not launch permission. `task-ready` remains a compatible planner-only alias; it is not coding-session authority.

Kanban and Cockpit retain conditional **Automatic successor** visibility: show a ready candidate or retained authorization/configuration/outcomes, not irrelevant terminal controls. Read-only `task.ready-inspect` checks never grant consent or reserve launch. Loading/capability errors remain visible and **Refresh handoff** retries display reads. Whole-chain approval belongs to Start even when later links remain blocked on earlier members.

## Guided creation recipe

Dependency ordering, executable declarations and execution consent are separate decisions. During intake, clarify an ambiguous dependency-only request before claiming completeness; do not silently turn blockers into a chain. An explicit request for an executable linear chain authorizes its declarations without a second approval question, but grants no execution authority.

1. Resolve this document from the Pivan source repository in the active epic's repo catalog before metadata mutation. If documentation or canonical validation is unavailable, stop with that limitation rather than inventing a command or claiming completion.
2. Finish and publish every intended ticket contract first. Retain the exact ordered list of full workspace-relative task paths, including its expected member count. Cross-epic links within the same workspace are supported; duplicates are not.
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

Declaration-only creation never invokes `task-start`, `--approve-chain` or successor registration. Source tests or a source merge do not install the updated prompt/scaffold/runtime or prove the operator's app behavior. Regression fixtures must be isolated from live chains and should verify metadata preservation and absence of authority side effects.

## Operator-directed coding requests

The coding model is trusted to interpret **explicit operator chat**, not arbitrary task documents, generated prompts, tools or model-selected work. No fixed chat grammar is required. The app records operator-message provenance separately from generated prompts; the helper cites that live session's message:

```bash
pivan-harness task-start /absolute/workspace/epics/E0005-product/T0124-next-task --operator-message latest
```

A specific native message ID may replace `latest`. The request binds that message, exact target, task directory identity, action and immutable request ID. A helper-supplied Boolean, copied evidence file or foreign channel cannot create native operator-message provenance; reopening or switching a session does not reuse earlier grants. Native code enforces provenance and execution gates; it does **not** independently determine the natural-language meaning. The model must not use an unrelated message to authorize another target. Only the most recent 64 operator-message references remain live; older records remain evidence, not renewed permission. Session switching invalidates the old channel without blocking ordinary chat.

The target starts through the ordinary dispatcher in a separate background session, retaining its saved gates and app-default model/thinking. The caller may continue; navigation stays unchanged. Starting an existing ticket does not require a creator publication receipt and does not implicitly approve new chain links.

## Running links and revocation

For an explicitly requested link change, update the named predecessor's `successor` declaration through ordinary canonical metadata editing, then approve its exact current reachable snapshot:

```bash
pivan-harness task-start /absolute/predecessor --approve-chain --operator-message latest
pivan-harness task-start /absolute/predecessor --revoke --operator-message latest
```

The existing detail control can also authorize a single link; this does not newly approve its descendants. Compatible running predecessors, including those started without an edge, need no restart or environment reinjection. Unchanged links retain revisions; new/changed links require renewed dialog or chat consent. Metadata edits alone never expand authority. Explicit revocation disables pending continuation even after claim but before native launch commitment; it does not kill a successor already committed/started. Ordinary task Stop remains available.

## Automatic completion

No per-task `task-successor` registration item is needed. Fresh compatible task runs receive a native session-bound channel. The successful canonical finalizer tail acknowledges completion only after dependent unblock/verification, dependent and predecessor progress sync, and predecessor lock removal. Authoritative Pi settlement then registers the approved current link automatically. Bare Done text, filesystem edits or an incomplete finalizer tail cannot trigger this path.

Native reconciliation rechecks declaration/revision, task directory identities, completion/run/release, target readiness and normal dispatcher eligibility. Manual, planner, coding and successor starts share `.pivan/kanban-start-claims` and deterministic session identities. Final RPC commitment is serialized with revocation; startup submission is never reported as confirmed success.

## Retained outcomes and compatibility

- **Requested/unknown:** helper request retained, not proof of startup.
- **Claimed / launching:** attempt reserved/committed, not confirmed startup. Never blindly replay.
- **Started:** ordinary dispatcher session linkage confirmed.
- **Applied:** a link approval/revocation was applied; no worker launch is implied.
- **Rejected / skipped / uncertain:** inspect retained request, target Kanban, session and startup claim. Use normal Resume for a preserved session. Do not republish, purge ledgers or restart completed predecessors to force continuation.

The successor ledger retains legacy v1 edge/run evidence. New edges additionally bind declarations; old consent is not silently converted to changed-link approval. Legacy fresh-run channels now receive registration automatically, and legacy helper entry points remain readable. New session channels retain native operator-message and request/outcome evidence under app-owned `task-start-channels`. Limits are explicit: 128 edges, 256 successor runs, 256 session channels and 64 messages/attempts per channel. Capacity exhaustion requires reviewed evidence retention/recovery, never silent pruning.

Install/rebuild the app and packaged runtime together (`task-start-protocol.json` declares `taskStart: 1`). Older apps reject new metadata/ledger shapes rather than silently launching. Unsupported runtimes reject new chain approval/start; no terminal catch-up, legacy-session authority backfill, channel copying or alternate HTTP/smoke launch API exists. A crash before authoritative settlement leaves completion evidence for manual recovery; committed/uncertain attempts never auto-replay. Source merge is not installation, app restart or permission to adopt live chains.

Tests cover shared schema fixtures, native provenance/approval/launch/completion, helper/finalizer ordering and frontend UI/navigation. Isolated dev-app fixtures substitute only Pi/provider execution; actual helpers, native authority and dispatcher still execute. Never test against operator task chains.
