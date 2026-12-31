# Delegated GUI task creation

Non-Create GUI sessions delegate authorized new tickets to an attendable background
**guided Create** session. Successful startup is quiet and the caller remains
selected; attend clarification by selecting the creator in **Sidebar → AI Sessions**.
This launches a creator, not a finalized ticket or worker.
Dedicated Create keeps the normal questionnaires, packet/specification, publication
receipts, naming/association and verification. The planner never starts implementation. A watching epic assistant checks the plan and starts it under its normal authority; otherwise Autostart is evaluated by Duty. See [Autostart authority](guided-publication-events.md#autostart-authority).

## Launch questionnaire

```bash
pivan-harness task-create-session --questionnaire --omit planning-model
```

Send the helper's fenced JSON questionnaire and wait for answers. Repeat `--omit planning-model` and `--omit autostart` for choices already stated. It asks for the planning model and whether Autostart is allowed. No remaining choices means empty stdout. The planning row uses confirmed models from tasks used in this workspace in the last seven days, plus App default and Other. It uses the existing summary cache rather than scanning transcripts. Catalog or cache failures report a brief diagnostic on stderr and never guess a model.

App default omits `planningOverrides.model`; a confirmed ref supplies it. Autostart **Yes** sends `autostartImplementation: true`; **No** or no choice sends false. Ask for a valid ref if Other is rejected. Questionnaire mode submits nothing and cannot be combined with `--input`, `--observe` or `--request-id`.

## Public helper

```bash
pivan-harness task-create-session --input /absolute/scratch/idea.json
# Reconcile the exact submitted input/identity; do not choose a new ID after unknown:
pivan-harness task-create-session --input /absolute/scratch/idea.json --request-id 0123456789abcdef0123456789abcdef
# Read-only: observe that exact retained request's outcome; never submits:
pivan-harness task-create-session --input /absolute/scratch/idea.json --request-id 0123456789abcdef0123456789abcdef --observe
# --input - reads bounded UTF-8 JSON from stdin.
```

Write rough-idea text as JSON data using a file-writing tool, not shell interpolation.
The helper publishes no task packet and accepts no workspace/caller identity flags.
It requires a compatible live native GUI channel. Help is available without one.

Serialize strings (including newlines, quotes and backslashes) with a JSON serializer,
for example Python `json.dumps`, and validate the file before submission. Caller JSON
syntax errors identify a safe reason and line/column before any channel access; input
read, UTF-8 encoding, size and field-validation failures have separate local messages.
These failures publish no request in that invocation and never echo input excerpts,
private paths, capabilities or arbitrary exception text. UTF-8 BOM is accepted.

```json
{
  "epicId": "E0005",
  "idea": "Show pending invoices by customer. Keep exports and permissions unchanged; use the billing examples the operator supplied.",
  "brief": "Let operators see pending invoices by customer.",
  "slug": "improve-billing-workflow",
  "taskType": "general",
  "autostartImplementation": false
}
```

| Field                     | Contract                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `epicId`                  | Required existing, unambiguous epic in the caller's selected workspace: use its ID (`E0005`) or exact folder name (`E0005-pivan`). Both are stored as the ID. No new epic creation.        |
| `idea`                    | Required detailed input for the guided creator: nonblank text, preserved as data; at most 24000 UTF-8 bytes.                                                                               |
| `brief`                   | Optional outcome sentence written by the caller, for Cockpit display only. Nonblank, single-line text without control characters; at most 320 UTF-8 bytes. Omit or use `null` if unknown.  |
| `slug`                    | Optional, recommended: 1–64 lowercase ASCII letters or digits, with optional single hyphens between groups. No task ID, edge hyphens or double hyphens. Omit or use `null` if unknown.     |
| `taskType`                | Omitted → `general`; existing built-in types or a currently discoverable `epic:E0005:preset` ID. Preset guidance is resolved through trusted discovery, never supplied by the caller.      |
| `planningOverrides`       | Optional `{model:"provider/id",thinkingLevel}` or `{model:{provider,id},thinkingLevel}`; either choice may be omitted/null. A requested model must be confirmed before sending the prompt. |
| `autostartImplementation` | Omitted → false, **regardless of remembered manual-dialog preference**. True opts in to coordinator or Duty Start after plan review; it grants no bypass of saved gates.                   |

A hint names the Sidebar tab `Create · <slug>` from launch. Guided Create receives
it as separate launch metadata and can refine it. Without a hint, launch keeps
`Create task · <type label>` until [the creator sets a temporary slug](#temporary-creator-name). Publication uses the final task ID and slug if the
app still owns the name. If the live app doesn't support hints, the helper
refuses a supplied hint before submitting; upgrade the app/runtime together or
omit `slug`. A supplied `brief` also requires live-app support; if unavailable,
the helper refuses before submission. Upgrade the app and runtime together or
omit `brief`. It is not creator prompt context. Include the outcome in `idea`
if the creator should reuse it as the [stub brief](cli/task.md#initial-task-stub-status).

Besides `general`, built-in IDs are `epic-retrospective`, `improve-code-abstraction-refactoring`,
`improve-documentation`, `improve-architectural-guardrails`, `optimize-ci`,
`remove-dormant-code` and `dependency-audit`. To review recent friction, [ask an epic assistant](features.md#epic-assistant).
For a default [Epic retrospective](epic-task-templates.md#epic-retrospective),
set `taskType` to `epic-retrospective` and use a nonblank `idea` such as
`Review this epic`; add a question or focus only if wanted.

Unknown fields, malformed types, unsupported types/presets, unavailable/foreign
epics and invalid identifier/size bounds reject before launch. Thinking-only or
unset-model choices retain the normal App Settings/Pi default semantics. A string
model must match an entry in the [live catalog](cli/task.md#discover-models-for-task-sessions);
the helper uses the longest matching provider prefix and submits the same `{provider,id}`
shape as the object form. If Other does not identify a listed ref, ask again instead of
guessing. If discovery is unavailable during reconciliation, inspect the exact creator
session or use the same request ID with the original normalized model object if known;
never guess the split or resubmit with a new request ID.

## Temporary creator name

In a fresh guided Create session (delegated or manual), run
`pivan-harness task-create-name --slug <slug>` as soon as the intent is clear if
there is no caller hint. Use the same slug rule as the [delegation input](#public-helper)
and run the command again when the slug changes. It names only that creator's tab;
it accepts no task, workspace or session selector. Zero exit means the update was
sent or was unchanged, not that the app renamed the tab. Operator `/name` wins, and
the published task name takes over if the app still owns the name. Don't run the
command after publication. If the command is unavailable, continue clarification
and creation normally. Saved and resumed sessions are not renamed retroactively.

## Correlation, lifetime and recovery

Wire v1 uses `{version:1,id,input}` with a 32-lowercase-hex request ID. Retained
requests without `brief` remain valid; a supplied brief is part of the exact input
for reconciliation. Records are bounded to 32768 encoded bytes; one live origin
accepts at most 64 requests. The helper waits at most 15 seconds and returns JSON
with `status`, `requestId` and optional `message`. It passes native results through
unchanged, including `creatorSessionId` when available. Local input errors use
`rejected` but are not native launch rejections. `unavailable` means identity changed
without a confirmed fresh capability; this invocation published nothing. `not-found`
(only with `--observe`) means no such request in this conversation's origins.
`rejected`, `model-refused`, `unavailable` and `not-found` exit 1; other returned statuses exit 0.
`started` confirms native startup and initial prompt transport, **not** a model reply,
ticket publication, implementation startup or provider authentication. When a requested
model cannot be confirmed after one delayed retry, `model-refused` means no prompt
was sent and the unprompted creator was closed. Pi's reason is visible in the app,
and the original live caller receives a status notice even after the helper times
out. The exact outcome is retained for `--observe`.

Separate creator records and a capability descriptor isolate this API from Start
and publication schemas. Domain `task_authority/creation.rs` owns input policy;
native observes workspace/epic roots, retains immutable attempts, and revalidates
the live caller and unchanged input at spawn. Frontend uses the existing guided launcher with
background landing and a workspace-lifetime guard. Attempts stay native imperative
facts; successful startup emits no readiness notification. For delegated Create
and task-start requests, a recorded refusal before launch stays in the asking
session if it lands within the helper's wait, with a one-second margin. Pivan
compares the request file's modification time with when the outcome was recorded;
it does not track a receipt. Late or unreadable timing keeps the warning, as do uncertain or
unrecorded outcomes and failures after a launch attempt. Legacy typed Open targets
remain supported in transient Redux notifications.

- Same ID + unchanged input reads retained state; changed input under that ID rejects.
  An explicitly new ID can intentionally create another session for the same idea.
- Claim/launch commitment is durable before spawn. Duplicate/reconnected readers do
  not relaunch consumed attempts. `claimed`, `launching`, timeout/`unknown` and
  `uncertain` are not startup confirmation. Inspect the returned exact session and
  retained outcome; never blindly retry with a new ID or republish a ticket.
- Caller close/underlying session switch invalidates future launch authority.
  Workspace replacement rejects stale delivery/follow-ups. An already admitted
  creator is not automatically closed when its advisory caller stops.

## After fork, new, clone, switch or resume

Every identity-changing command revokes the conversation's creator capability
**before** it reaches Pi. Native writes a private revocation marker, so the helper
answers new requests with `unavailable` rather than publishing and timing out.
When Pi confirms that the command succeeded (its own `response`, for the newest
outstanding identity command only), native provisions a **fresh, delegation-only**
capability for the resulting conversation and links it from the revoked origin.
The helper follows that link, so a new request from the continuing Bash/helper
works without restarting the session. No old authority or request transfers. [Epic assistant authority](session-event-workflows.md#epic-assistant-authority)
follows the resulting conversation's saved type. Failed, cancelled-before-success, superseded, duplicate or unconfirmed
identity changes never renew. The caller's current Stop/Pause still binds launches.
Reopening the same saved Create session is distinct from changing its conversation;
[Autostart authority](guided-publication-events.md#autostart-authority)
owns that session's autostart consent.

Requests published before or racing the change stay in their **original** origin:

| Native state when revoked                                | Result for that exact ID                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Unclaimed, or claimed without launch commit              | Settled `rejected`: "no creator was launched for this request". Proven, because claim/launch need the live origin.       |
| `launching`/`uncertain`, or no outcome yet               | Unchanged: startup unconfirmed. `unknown` is not refusal. Inspect the creator session `guided-create-task-request-<id>`. |
| `started` or `model-refused` (including late settlement) | Original identity and outcome; never relaunched. The notice goes only to the same live caller conversation.              |

Reconcile an old ID with `--observe` (or the same ID and unchanged input): it is
observed only in its origin, never moved, copied or resubmitted into the fresh
capability. Only after a conclusive `rejected` or `model-refused` (or `not-found` in
the expected conversation, after you have inspected AI Sessions) may you submit the idea again,
as a deliberately **new** request. If delegation stays `unavailable`, or the app
or runtime is older, use **New AI Session → Create task** after reconciliation,
or upgrade the app and runtime together. A new runtime with an older app sees no
marker and keeps the old timeout behavior.

- Stale/missing/foreign notification Open targets warn without selecting a guessed
  session or creating a replacement. Publication association remains creator-only.
- Local channel/context diagnostics are distinct from malformed caller JSON. A local
  publication failure (including a conflicting immutable request) may occur **after**
  the request was linked. An outcome read/correlation failure follows publication.
  Neither proves startup or that nothing was submitted: retain the returned request
  ID and unchanged input, inspect/reconcile that exact request and its session, and
  never blindly retry with a fresh ID. Private-record corruption is not an instruction
  to rewrite the input or retained records. No automatic retry is added.
- Missing/old helper or app capability requires a coordinated compatible update or
  manual **New AI Session → Create task** after reconciliation. No HTTP ingestion,
  smoke-bridge fallback, alternate worker API or installed-runtime patching.

## Guidance and authority

The caller watches its creator from launch unless it passes `--no-subscribe`.
Keep that choice when reconciling the request. The caller can receive planning questions
before a task exists. An [epic assistant](session-event-workflows.md#epic-assistant-authority)
can [message the live creator by request ID](session-event-workflows.md#watch-a-task-and-message-its-session). Confirmed publication and task assignment replace the temporary
link with the task watch; the same settlement is not sent through both routes.
With Autostart, a caller that is not an epic assistant
[stops receiving reports](session-event-workflows.md#quiet-watches)
once Duty has the ticket. The app-owned guidance tells it so, that it cannot pass
answers on, and to leave later steps to Duty.

App-owned common GUI context applies to ordinary/epic, task worker, harness/CI
repair and workspace analysis sessions. The explicit standard guided-create launch contract,
not channel presence or a name prefix, identifies the dedicated creator exception.
A generic request to create a ticket delegates. An explicit operator instruction to
create directly **in this session** can override this Pivan-authored guidance; record
it and follow canonical formation/verification. This is guidance-only, not a new
filesystem/publication sandbox. Standalone operator CLI behavior is unchanged.

Existing read-only/no-task outcomes, existing-task authority, record-only friction
sweeps remain binding. No request grants release, install,
merge, successor or implementation authority outside existing explicit consent.
[Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

A prepared patch, a settled implementation plan, or both use the same request:
pass the retained handoff path and a compact summary inside `idea`. There are no
handoff fields, and nothing in the handoff is interpolated into shell. For
confirmation, artifact retention and worker responsibilities see
[task creation → Prepared change, bookkeeping delivery](../src-tauri/harness-skills/.agents/skills/task/task-create.md#prepared-change-bookkeeping-delivery).

## Evidence

For opening assistant and task tabs in the fixture, see the [session-opening recipe](dev-bridge/session-fixtures.md#open-assistant-and-task-sessions).

Focused producer, native claim/concurrency/lifetime and real guided-thunk/Open tests
protect bounds, default-off and independent choices, duplicate/uncertain handling,
trusted presets and unchanged manual Create. Disposable app smoke uses
`task_create_session_rpc_driver.py --prepare <new-task-scratch-root>` and
`launch_dev_smoke.sh ... --source-harness --rpc-fixture task-create-session`.
Only Pi/provider transport is substituted: the actual helper, native channel,
guided launch, questionnaire UI, canonical publication and independent Start run
normally against disposable Git/workspace roots. To check a late model refusal,
add `session-watch-smoke` and `delay-model-refusal` at the prepared fixture root.
Send `delegate model-refused` from the caller. Verify the helper times out as
`unknown`, two model attempts reach Pi, no creator prompt reaches Pi, the caller
gets the later notice, and no creator remains open. `delegate replay` reconciles
the refused request without starting another creator. `delegate model-accepted`
should still start on `fixture/worker`, not the fixture default.

From the fixture caller, send
`delegate brief` and `delegate no-brief` to exercise the same long, literal request
with and without a short brief. Select each background Create tab to inspect its
collapsed and expanded request before assignment. For launch choices, run the fixture
script with `--prepare-catalog <ready-run-dir>` before opening the caller. This seeds
the Node catalog probe beside the disposable Pi shim, without changing the app or using
credentials. Once the caller is connected, send `launch questionnaire` and inspect
the planning row with no recent matches. Run the fixture script with
`--seed-task-models <ready-run-dir>`, wait for the fixture cards to appear, then
request `launch questionnaire` again. The planning row should now offer `worker`, but not
the old, unused or removed models. Select worker and Autostart No,
then confirm the fixture creator received provider `fixture`, model `worker` and no
autostart. For session-watch scenarios, add `session-watch-smoke` at the prepared fixture root before launch. The caller can send `watch list`, `watch subscribe <task>` and `watch unsubscribe <task>`; the creator can send `watch settle <fixture reply>`. Against a watched live task, send `watch message <task>` from a plain caller and confirm `watch-commands.jsonl` records a refusal and the receiver gets no input. Send it again from an epic assistant caller that watches the task; confirm a queued receipt and the decision label in the receiver. Hold a receiver with `watch hold` and release it by creating `release-watch` at the fixture root. Check `watch-commands.jsonl` for the acceptance route. Before releasing a busy receiver, verify its message appears in `watch-steers.jsonl`, `watch-deliveries.jsonl` and the receiver's Session feed. An event to a held subscriber appears in `watch-followups.jsonl` but is delivered only after release. An idle message uses neither queue capture. Captures are inspected/local-only; this proves integration, not live-model compliance or installed adoption.

For a side-session smoke, seed `--seed-review-tasks <ready-run-dir>` and subscribe an
epic assistant to `T9991-review-done`. Send `watch review <task>` and `watch friction <task>`.
Check that both rows are open, the caller gets an idle reply from each role, and
`watch close-friction <task>` closes only Friction. Resume the saved Friction
conversation to check its row type. Do not copy fixture transcripts or PNGs into Git.

For an epic assistant without an epic, prepare the root with `--prepare-shaping` (it numbers the fixture epics low enough for `create-epic`), start one in the fixture app and send `epic create shaped-smoke`: it runs the real `create-epic` and then `session-epic`. `epic decision [line]` appends to the attached epic's decision log, `epic attach <id>` repeats the attach and `delegate attached` creates a ticket in the attached epic. To exercise a linked Brief, put a Markdown file in the fixture epic's `briefs/`, send `epic brief <path>` in the attached assistant and check the `ok` receipt and Cockpit Brief.

For the coordinator loop, also add `coordinator-smoke` and `coordinator-loop-smoke`.
Start the fixture caller as an epic assistant and use `delegate loop-questionnaire`.
Check the question in the caller's notice before any ticket exists; `watch answer-creator <requestId>`
drives the attributed answer and publication. Use a disposable running predecessor with
its `successor` pointing to the new ticket. After removing the new ticket's watch,
`watch approve-chain <predecessor>` restores it, and `watch finalize <predecessor>`
messages the worker to finalize through the canonical helper. Assert the new worker's
implementation event reaches the caller without a separate Start.
