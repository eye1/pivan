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
