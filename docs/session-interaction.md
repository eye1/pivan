# Session interaction

## Characterization and protected boundaries

Auth cancellation/unmount suppresses late frontend startup and disposes a listener
whose registration finishes afterward (an operator-approved lifetime protection).
Service doubles establish no native credential-write or cancellation guarantee.

- `PiSessionPanel.test.tsx`: real provider, input controller, transcript/questionnaire
  model/UI, reducers and draft owner. Native RPC and event ingress replaced. Connected
  compose/send → receive questionnaire → exact answer serialization → draft switch/back
  protects canonical entry identity and unchanged originating session state. Existing
  comment-only draft/rail/close cases remain. The baseline story corrected its initial
  serialization guess to the unchanged formatter contract and assigned distinct native
  session IDs before passing; no production expectation was weakened.
- `PiHarnessPanel.journey.test.tsx`: real session event routing and Redux facts reach
  the Session status bar; the connected feed also receives the stable inline-diff log.
  The typed session effect and hydration suites verify intent, publication and stale
  result guards without re-rendering the whole panel.
- `ActivityFeed`, `QuestionnaireToolWidget`, `questionnaire`, streaming regression and
  input-controller suites retain real policies with transport/environment substitutions.
  Protect Other/incomplete answers, confirmation distinction, queued/steering commands,
  history, disabled/busy states, canonical identity, focus and paused/resumed scrolling.
- `usePiAuthDialogController` and `PiAuthDialog` keep connected coverage of event aliases,
  cleanup, form state and gestures with the auth adapter replaced. `piAuthDialogOperations.flow.test.ts`
  covers late provider loads, one-shot outcomes and prompt settlement behind fake ports;
  `piAuthDialogModel.rules.test.ts` covers provider-reference resolution.
- `sessionFork.flow.test.ts` covers success, cancellation, stale results and errors.
  `forkConfirmation.rules.test.ts` owns confirmation kind and copy; the connected panel
  test covers confirm, cancel, focus and discard on unmount.
- Typed RPC/auth service tests check production serialization against mocked Tauri;
  those are adapter contracts, not native/durable integrity evidence.

## Auth response settlement

A prompt-response invoke acknowledges the write, not the next UI state. A provider
may emit the next prompt or completion before that acknowledgment returns. The
live auth workflow tracks the exact active prompt and operation ID synchronously,
independently of React renders. Only a response for both current identities publishes
settlement. A new prompt, terminal event, cancellation or replacement operation
wins over late success or failure. The hook applies current updates: success clears
prompt and input; failure shows the error and leaves both available to retry.
The workflow does not persist prompt values or change native prompt matching,
payloads or credential semantics.

## Remote CI and session input

[Protected-branch CI](monitoring-workflows.md#protected-branch-health) reports
observations without resuming sessions or sending prompts. Explicit repair and ordinary
Resume retain their independent native gates. Unknown slash commands are sent to Pi
as ordinary prompts.

<a id="questionnaire-detection-allocation-cost"></a>

## Assistant interaction blocks

Only assistant text is parsed. Ordinary history without a supported type literal
or a backslash skips fence extraction and JSON decoding, without a cache or extra
history truncation. Inline and fenced questionnaires, escaped JSON keys and type
values, and surrounding text still use the same decoder.

### Quick replies

A fenced `json` object with exactly `"type": "pivan-replies"` and a `replies`
array of one to four nonblank strings shows buttons in the block's place. Use one
button to confirm a single action, and at least two for a choice. Labels are
trimmed; a label starting with `/` invalidates the block. Invalid and partial
blocks render as normal message text. Pressing a button sends only its label as
ordinary input, with no draft text or attachments. While running it uses the one
follow-up slot; when unavailable, the buttons stay visible but disabled. A queued
press is not a recorded answer, and cancellation or rejection uses the normal
[queued-input return](#queued-operator-input).

Active blocks stay full and visible even in folded event turns. The next recorded
operator message or attributed coordinator or duty decision retires all earlier
quick replies; watch events and ordinary direction do not. This is derived from
transcript order, including after reopening. Native keep-awake and connection
recovery use the same lightweight assistant-text marker check and lifetime for
both quick replies and questionnaires; tab-close rules are unchanged.

### Open question

When the newer of the latest unanswered questionnaire and latest active quick
replies is above the visible feed, **Open question** jumps to it and focuses the
form or first button, leaving a few lines of context above it when there is room.
Jumping pauses follow until you return to the bottom. Quick
replies use the labels joined with `/` as their title; long titles are ellipsized
with the full title in the tooltip. Dismiss hides only that reminder in the open
session. The reminder hides while that interaction's reply is queued. A newer
quick-reply block does not change the questionnaire's answer matching or draft
protection. Reopening derives the reminder from the loaded transcript (up to 400
entries); dismissal and queue state are not saved. The jump outlines its target
for 1.5 seconds, without the fade under reduced motion.

### Forms answered in words

When the answering session accepts a reply in the operator's own words as
answering a whole form, it writes this on its own line, outside code fences, with
all of that form's question IDs:

`<!-- pivan-answered: scope, colours -->`

The newest earlier open form asking exactly those IDs is settled if an operator
message, or an attributed coordinator or duty decision, was recorded after it.
It reads **Answered in chat**, offers nothing to send and no longer counts as open
or as unsent input. As with an attributed answer, the form collapses without
folding the surrounding reply. Any other mark does nothing. The mark covers
confirmation forms but records no approval, and the feed never shows it. Code
reads only the mark and transcript order, never what the operator wrote; a
session that leaves it out leaves the reminder in place.

## Like assistant messages

Use the thumbs-up beside **Copy message** to like a finished assistant reply. A
click starts no turn and does not interrupt one. Click again to remove a pending
like. Pending likes go with your next ordinary message in that session, including
quick replies, questionnaire or confirmation answers, and queued or attachment-only
messages. Slash commands and answers to native dialogs leave the likes pending.

A queued like is locked until the message is delivered, rejected or returned to the
composer. Rejection or cancellation makes it pending again. When a disconnect drops
the queue, it also drops its unconfirmed likes without replaying them. Confirmed sent
likes stay marked until the conversation is closed or replaced. Pi receives short
excerpts as positive feedback, not as instructions, approval or answers. The feedback
asks for no reply and is not part of the text shown as your message in the app.

## Questionnaire answers, comments and multi-select

Source owners are listed in the [codebase guide](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing); the producer guidance and example are in `src-tauri/harness-prompts/questionnaire-clarification.md`; the stop-message wording they share is `operator-stop-messages.md`.

A form's title, when supplied, names its summary before and after it is answered.

**Submission.** Every question needs an answer, and nonblank text while Other is active. An ordinary form sends one `Questionnaire answers:` message. Without a recorded form identity, the answer lines must identify one form by its question labels and IDs. The same matching applies to an [attributed coordinator answer](session-event-workflows.md#epic-assistant-authority). Neither ordinary answers nor replies to other forms settle a confirmation. An answer line includes a bracketed value only when the value differs exactly from the label.

**Additional comments.** Ordinary questionnaires automatically show **Additional comments (optional)** below their questions, including native fallback widgets; no payload flag is needed. Nonblank commentary is outer-trimmed and appended as `\n\nAdditional comments:\n<comment>`, preserving internal line breaks. Blank commentary leaves the message unchanged. All questionnaire drafts are retained across tab/session switches and cleared on session close or restart. The latest unanswered form stays full as the feed grows and its draft survives manual collapse. Other forms keep the usual manual, container and age-based collapse and draft clearing. Confirmation questionnaires keep their separate confirm-or-comment behavior and do not display this field.

**Multi-select.** Questions are single-choice (radios) by default. A question accepts several answers only with an explicit boolean `"multiSelect": true`; strings, other truthy values and prompt wording never enable it, and confirmation questionnaires ignore it. Multi-select questions render independent checkboxes with a "Select all that apply" hint, may combine listed choices with Other, still require at least one selection, and require nonblank text while Other is checked. Unchecking Other keeps its text in the draft but never sends it. Multi-select drafts live in `QuestionnaireDraft.multiAnswersByQuestionId` beside the scalar `answersByQuestionId` and share its session/instance lifetime. The answers message lists a multi-select question as a bullet followed by one nested `  - user selected: <label> [<value>]` or `  - user wrote: <text>` line per active answer: listed choices in payload order, then Other. Single-choice lines are unchanged.

## Ownership invariants

Redux retains session facts and hydration settlement. React retains focus/scroll,
local disclosure, transient credential input and draft callbacks. The launch provider
is the single per-session draft owner. Moving between Cockpit and Kanban keeps the
session panel mounted. Only the selected and immediately previous sessions keep a
rendered transcript; hiding the previous transcript pauses its effects and releases
its compact-original claims. Older and closed sessions discard their transcript views.
A released compact entry rejects late hydration through reducer guards. Transient
Session/Debug disclosure leases keep the body until the last active consumer releases
it; claiming an existing original does not duplicate IO. Debug requests additionally
bind history/connection/path and selected-entry lifetime. These are publication and
retention guards, not native IO cancellation guarantees.

Initial prompts and follow-up operator messages use the same on-demand original
path as output entries. Ingestion assigns a SHA-256 key over exact displayed UTF-8
text before compaction; pure compaction retains the key/reference and known initial
launch provenance, not the full body. Saved user-message projection supplies the
same key after existing attachment-context redaction. Unique exact-key matches may
restore a missing reference; equal previews, timestamps and ambiguous identical
messages never choose an original. Native operator hydration checks every supplied
line/message identity fact. A saved user original can render with the live initial
card's known provenance, without inventing metadata on reopened histories.

`hooks/usePiActivityHydration.ts` adapts the shared application workflow to Session.
Request IDs plus history/connection/context generations prevent late reads from
repopulating released or replaced entries, including close/reopen during a read.
The recovered string remains available for ordinary text selection; last disclosure
release drops its full body from Redux/DOM.

## Queued operator input

While a turn runs, the operator can queue **one** message for that session, with text,
[attachments](#drop-files-into-chat), or both. Enter queues a **follow-up** (delivered when the model stops);
Option+Enter queues **steering** (delivered after the current tool calls, before the next
model call). The same two actions are visible as **Queue** and **Steer** buttons, and the
placeholder names both shortcuts. They replace Send only while a turn runs and the session
is not compacting; idle and compacting bars keep Send alone. Slash commands remain
unavailable during a turn, and a slash command with pasted images shows the existing
"Remove pasted image attachments…" error.

**Queue answers to Pi** sends an ordinary questionnaire as a follow-up, using the
same single queue and the same staged images as an idle answer. It leaves unrelated
composer text and non-image files alone. The form shows **Answers queued** while
it is in the queue, and **Answers sent** when delivery is recorded in the transcript.
If the answer is refused, cancelled, rejected or dropped on disconnect, the form
is editable again with its draft intact. Cancel and transport rejection still
return the queued text and images to the composer. Confirmation forms, including
their comment action, are disabled while a turn runs.

- **Transport.** `piRpcSendInput` passes an optional `streamingBehavior` (`"steer"` or
  `"followUp"`) to `pi_rpc_send_input`, which writes it on the `prompt` command only when
  present, so idle prompts keep their exact wire shape. Queued attachments use the same
  local-source preparation as an idle prompt. Cancel sends `clear_queue` with a request id.
- **State.** `piRpc.sessions[id].queuedInput` (`pending` → `queued` → `cancelling`) holds the
  single entry and its display counts; `queuedInputReturn` is a one-shot hand-back of text,
  with the entry's `requestId` when it is ours, to the composer. Pi's queue is the source
  of truth: the prompt disposition (`queued`, `started`, `handled`), `queue_update` counts
  and the `clear_queue` reply are the only inputs. Nothing is persisted; disconnect,
  reconnect, resume and session replacement drop the local entry, and only fresh queue facts
  may show a row again.
- **Attachments.** Queueing moves draft attachments to the queued entry (held by
  `useQueuedInput` per `requestId`; previews and file references stay out of Redux).
  Draft attachments are restored with the text or released after settlement, disconnect
  or unmount. Native prompts retain their own [reference to the snapshot](#drop-files-into-chat).
- **Transcript.** A queued message is not recorded when queued. It joins the transcript
  once, with its image count, when its mode's queue count falls after having been seen
  waiting (Pi removes it from its queue before it starts the user message), or when the
  prompt turns out to have started normally. An attachment-only message is recorded with
  its attachment counts. A cancelled message never appears.
- **Cancel and Edit.** The first Esc (or the row's Edit button) sends `clear_queue` and does
  not abort. The returned text goes back to the composer first, above any existing draft,
  with generated attachment and like context removed, and the entry's attachments return
  to the composer beside any already there. Rejection and `handled` restore the same way.
  An empty reply means Pi delivered the message first: the entry is recorded as sent and a
  quiet "Queued message was already sent" status is shown, with nothing restored. Esc and
  Edit are inert while the message is still pending or already cancelling. Any other text
  in the reply (a queue item from another client) is restored too, as text only. With
  nothing queued, Esc aborts as before.
- **Second message.** Queue, Steer, Enter or Option+Enter with a message already queued
  sends nothing, keeps the draft and its attachments and shows a short hint; the buttons are
  disabled.
- **Ctrl+C** still aborts. Pi delivers messages left in its queue after an abort, so the row
  stays until the queue facts say it was delivered.

## Model choices and authentication presentation

The shared model picker groups the known `claude-code` and `openai-codex` routes
as Subscription, presented first whenever nonempty. Incoming order within
each group and first-seen order among other groups are preserved, including late
arrivals and Refresh. Other OAuth routes remain separate without a billing claim;
explicit API-key metadata and missing/ambient auth retain their own groups.
Claude Code picker rows use the plain `Claude Code` label; Settings warnings are
unchanged. Provider/model IDs remain visible and filterable. Older/live Codex rows
without auth metadata still belong to Subscription, but their authentication stays
unknown; they never borrow a future-process snapshot's authentication facts.
Group headings are not options; keyboard highlight and focus follow provider/model
identity across insertion, regrouping and removal. No model is automatically
preferred or selected, and the source catalog is not mutated.

`adapters/modelChoices.ts` is the single imperative preparation-resource home for
future-process catalog facts and nonserializable native IO interests. Consumers read
it directly through `hooks/useModelChoices.ts`/`useSyncExternalStore`, without React
or Redux mirrors. Redux still owns the acknowledged integration setting and workspace;
selection, thinking/filter/focus remain local. The hook reads a missing saved native
setting once on demand (cached CLI presence only), never assumes unknown means Off,
and reports read failure without an automatic retry loop.

One workspace/integration-revision context is retained for the frontend app session
without elapsed-time expiry or persistence across frontend reset/app restart.
Successful per-source results, including empty catalogs, survive dialog close/reopen
and are shared across fieldsets/Settings. They remain presentation-only historical
choices, never proof of current access. No startup-wide discovery or polling is added.

| Supported signal                                                           | Reuse / recovery policy                                                                                                                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time, repeated opens, unchanged passive setting acknowledgement            | Reuse successful sources without discovery.                                                                                                                                         |
| Reopen after failure/cancellation                                          | Retry only incomplete/failed sources, once for the new interest; no automatic retry loop. Concurrent consumers share work.                                                          |
| Explicit Refresh                                                           | Refresh all enabled sources, replacing pending requests rather than queuing work; keep compatible previous rows and errors visible until successful replacement.                    |
| Pivan login/logout settlement or terminal live-auth uncertainty            | Immediately discard all access-derived facts; coalesce same-turn signals before preparing for current subscribers. Failure/cancellation is uncertainty, not authentication success. |
| Acknowledged integration revision/enabled change                           | Discard Claude rows/in-flight results; retain only same-workspace general-source facts. Stale acknowledgements cannot revive a retired revision.                                    |
| Workspace change                                                           | Discard all sources and fence late replies; no per-workspace cache map.                                                                                                             |
| External CLI account/login/config/runtime change without a supported event | Use explicit Refresh/targeted recovery; no automatic detection promise. Current launch/access checks stay independent.                                                              |

Compatible failed refreshes retain previous rows with cached/error status, whether
the transport rejects or resolves an error-bearing payload. Only a successful response
(including authoritative empty) replaces them. Refresh does not preserve access certainty.
Last-interest disposal cancels pending source requests after the same-turn subscriber
handoff, preserving completed unrelated sources; request IDs/context ownership fence
late replies. Frontend reset/module replacement may discard the volatile resource. Native async/blocking-worker commands independently
bound general/Claude catalog processes. Cancellation signals the helper to abort
its extension-owned detached children, allows at most one second for cooperative
settlement, then kills/reaps its own process group as a fallback. Only enabled
Claude Code may refresh its own provider catalog. General ModelRuntime discovery is
non-networking/non-refreshing; `getAvailable` initializes local availability before
reading the snapshot, and its auth projection never exports credentials/source labels.

**Refresh choices** invalidates the shared catalog and live lists. The initiating
session reloads in place; others reload from their own Pi process on next open.
Failure retains rows and offers retry. Reloading respects Pi offline mode and
never selects a model or sends a chat message.

Default/Resume/launch availability still performs fresh authoritative reads, not
UI-cache certification. A vanished explicit override keeps its provider/model
payload and a visible unverified warning; it cannot silently become an unset
override. Planning/implementation consent remains independent.

## Recent model filtering

Every **Select Model** picker opens with all its choices. **Recent** narrows that
picker to exact provider/model matches using the same seven-day task evidence as
the [delegated Create questionnaire](task-create-session.md#launch-questionnaire).
Ordinary chats and picker selections do not count. The toggle reads on demand
and turns off on reopen. Text filtering, grouping and keyboard selection still
work. Unavailable data never falls back to All; pending task refreshes show
confirmed matches with an incomplete notice.

## Screenshot paste and readable sources

Shared Sidebar/Cockpit chat suppresses accompanying clipboard paths and prose when
supported images are pasted; existing draft text and text-only paste remain unchanged.
Partial/late preparation cannot leak attachments into another session. Previews and
composer files stay disposable after send, including failed sends. Mixed text/image
submissions keep a display-only image count on their originating user-input activity;
inline questionnaire replies consume the same pending image snapshot without changing
the unrelated composer text. Prompt text, recall and native image transport stay unchanged. Image-only entries
retain their existing single count label; legacy/resumed entries need no count metadata.

Native sending creates independent validated source copies before adding structured
model-only context alongside unchanged inline images. Batches remain readable across
later turns of the same live logical session; close/EOF or identity-changing commands
dispose only generated sources. A failed/uncertain write retains sources until that
boundary, not automatic replay. Text-only payloads, human activity/history and original
operator-consent recording remain independent of generated metadata. Read-only history
projection hides only complete generated suffixes; raw Pi transcripts are not rewritten.
Guided initial sends reuse staged sources/the existing stronger retention contract;
later guided image messages use ordinary session batches.

Ordinary chat does not automatically write task inputs. On request, resolve the exact
canonical task and its own `task-scratch path ... --create`, then retain relevant images
under the returned `input-images/` with exclusive writes, no symlinks/escapes, byte/size/
SHA-256 readback, actual retained-image inspection, valid task-relative links and
ignored/untracked checks. Sources are temporary, local-only, not restart-durable;
missing sources require reattachment, never private-folder scanning/history recovery.
Verified task copies survive session disposal but expire with existing scratch cleanup.
Never commit/upload images; keep essential interpretation in durable task text and keep
submitted images separate from smoke `screenshots/`.

## Drop files into chat

On macOS, drag local files over the enabled composer in Sidebar AI Sessions or
Cockpit. The composer highlights under the pointer. Dropping stages a copy without
moving the original, changing the draft, or sending. Review the names and use
**Remove** on anything you don't want. Supported PNG, JPEG, GIF and WebP files use the
same preview and inline image submission as paste. Other files are available to Pi
as local snapshots, not provider-native document uploads. You can send attachments
with or without text. Ordinary slash commands don't take attachments; answering an
inline questionnaire can include staged images but leaves non-image files in the draft.
Switching tabs keeps staged files and pasted images with their original draft.
Changing conversations in the same tab, disconnecting, or closing it clears them.

Each file can be up to 32 MiB, with up to eight dropped attachments pending per
session and a shared temporary-storage limit. Regular files inside symlinked or
traverse-only parent folders stage normally, while folders, final-target symlinks,
pathless, missing or permission-denied items and unreadable image previews are
refused individually without exposing source paths. Permission-denied opens point
macOS folder denials to System Settings > Privacy & Security > Files and Folders
without adding bundle folder-access prompts. If strict tool-boundary mode prevents
Pi from reading the temporary copies, non-image files are refused without changing
that guard. Workspace tree drops still follow the
[Workspace transfer rules](workspace-browsing.md#drop-in-files-and-folders).

A native main-window drop issues a short-lived, single-use ticket for the current
live composer; the frontend checks the hit target and claims the ticket, never
supplying paths to read. Each dropped file has one private, read-only snapshot. An
admitted prompt keeps the same snapshot when the draft is cleared; it doesn't copy
the bytes again. Removing a draft attachment releases its reference only. Confirmed
rejection or cancellation releases the prompt's reference, while a delivered prompt
keeps the snapshot readable until close, disconnect, or identity change. Nothing is
retained as a task input or recovered on restart. Generated references don't appear
in the human draft or saved-history view.

## Per-session tool-boundary guard

The visibly labeled **Tool-boundary guard** toggle button at the far right of the outer
Cockpit header controls only the originating live string RPC identity, including
taskless sessions. Complete help and Copy open on 1000 ms widget hover or immediate focus,
without a separate info button, native-title duplication, focus theft or guard writes.
The unavailable button remains a keyboard help target. Copy/Close/Escape do not toggle it.
Its full accessible description retains next-call effects, macOS privacy prompts and
unchanged other permissions. Unknown/disconnected targets are unavailable, and unknown
state is not presented as confirmed. The session Redux owner
projects confirmed native state, pending desired value and retryable error; a
connection generation and originating cockpit mapping reject late results after
close, reconnect or remapping. Selection/task changes never write configuration.

Every native Start/Resume prepares a distinct enabled config before spawning Pi.
No choice is saved; there is no App Settings preference or hydration barrier. Legacy storage bytes are inert. Same-native frontend attachment reads the
surviving confirmed value without a write or replacement worker. Atomic config
replacement and extension next-call reads retain fail-protected classification;
disabling this guard does not authorize filesystem access or enable cache warming.

Baseline parses shell operands and blocks only protected locations and broad-parent
traversal; targeted non-protected app data and bundled guidance are allowed. Parser
failure uses a notified literal fallback, not the strict allow-list. Internal,
explicit per-live-session shadow/strict modes do not change this toggle. The
native-owned config and generated startup contract bind the existing Bash delegate
before execution; unknown/error strict decisions do not downgrade to baseline.
[Policy, support, replay, limits and rollback](tool-boundary-guard.md) own the location
table, finite strict envelope and nonvisual validation recipe.

## Thinking and global Pi configuration

The Session status-bar thinking indicator opens a dedicated model-aware picker for
that originating session. It uses correlated `set_thinking_level`, never a global
settings write. Effective indicators in Session and read-only General project the
existing session Redux owner from runtime state, model/cycle responses and bounded
state refreshes after thinking acknowledgments/events. Global defaults and capability
lists cannot set the current level. Capability request generations and model/identity
changes reject stale choices; failures retain the last confirmed runtime value.

`/settings` is a user navigation gesture to **App Settings → Pi configuration**, the
only editor for the six existing non-thinking global controls. It needs no connected
session and does not launch or broadcast to workers. The toolbar and command share
one nonpersisted App Settings route in `uiPrefs`; background events never open it.
The [AI session default pairs](preferences-diagnostics.md#model-and-thinking-defaults)
are separate from global Pi configuration and live session controls. See
[Resume precedence](session-launch-workflows.md#resume-restoration-and-picker) for how saved settings take priority.

Global controls use typed services and canonical pinned-Pi keys: `compaction.enabled`,
`retry.enabled`, `hideThinkingBlock`, `enableSkillCommands`, `images.autoResize` and
`images.blockImages`. Legacy flat compaction/retry/image keys are preserved but ignored
in the projection, as Pi ignores them. Future processes read these global values;
project configuration may override them. Already connected processes are unchanged.
Malformed/unreadable configuration, wrong types, busy locks and failed writes are
visible errors, never permission to erase the file or report success.

## Session interaction ownership

- `features/session-interaction/ui/`: session panel, input/status controls, transcript,
  questionnaire, quick-reply and picker rendering.
- `hooks/`: local focus/scroll/history/autocomplete and auth presentation lifetimes.
- `domain/`: assistant interaction protocols, auth provider/prompt model, transcript feed plan,
  markdown and prompt-history models. No React, Redux, Tauri or platform effects.
- `application/liveAuth.ts`: live-operation lifetime, subscription/start/cancel ordering,
  and [prompt response settlement](#auth-response-settlement). It does not own form state
  or native admission.
- `application/piAuthDialogOperations.ts`: provider-load lifetime and one-shot login/logout
  outcomes via injected ports. The domain model resolves a provider reference to a match
  or chooser. The hook renders outcomes and clears the API-key field on login settlement.
- `application/inputCommands.ts`: command effects and input-facts-before-transport.
  Callers surface prompt rejection, including questionnaire transport failures.
- `application/sessionFork.ts`: flushes session timing before forking history, then
  applies the returned path or reports an error only while the request is current.
  The panel owns picker dismissal and adapts the existing timing and history effects.
- `application/hydrateActivity.ts`: reference recovery → publish recovered references →
  hydrate; named public workflow reused by Session and Debug. It validates durable
  path/type/tool identity and admits an optional caller-current guard around async
  boundaries. Caller/reducer retains loading/release settlement.
- `state/`: session slice and selectors.
- `adapters/piAuth.ts`: native command names and payloads; inward types live in
  `domain/authTypes`. `adapters/piImageAttachments.ts` owns clipboard/native preparation.
- `shared/piActivity.ts`, `piRpcActivityLog.ts`, `pi.ts`, `piModel.ts` and
  `piSessionStatus.ts`: event/launch/cockpit/interaction shared contracts. Pure
  type-only consumers do not import the Redux slice. Launch preference decisions
  remain in launch; only model labels/filter values are shared.
- `src/features/session-interaction/state/piToolExecutionState.ts` records active
  tool executions; `src/features/session-interaction/ui/ResponseMeasurementIndicators.tsx`
  displays elapsed execution in the shared status UI.
- `session-launch/ui/PiSessionShellPresentation.tsx`: provider presentation stays with
  launch, retaining the single draft owner and using interaction public UI contracts.

`frontend-tooling/frontend-ownership.json` checks public modules and acyclic edges;
no barrel imports all features. Reuse the public event and launch APIs.

App composes the shared store/root contracts and cross-feature wiring; platform
owns typed RPC and shared owns reused UI utilities. Cockpit owns inspection and
selected-resume projection; Editor owns file navigation. The tool-boundary guard
service and thunk are frontend adapters. The event hook owns React lifecycle wiring,
not event ingestion. A13–A15, transport, React/JSX and complexity limits still apply.

## Evidence interpretation

`sessionInteractionWorkflows.flow.test.ts` exercises live auth cancellation/failure,
input/steering payload ordering, durable reference recovery/missing references and
real reducer rejection of a late released hydration while another session stays unchanged.
`piAuthAdapter.flow.test.ts` verifies actual native command/event serialization with Tauri
replaced; `piRpcService.flow.test.ts` retains RPC contracts. Neither implies native credential
writes.
