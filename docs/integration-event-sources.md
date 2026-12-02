# Pi RPC, File Watcher, and Native Git Event Sources

**Purpose:** canonical reference for Pi RPC, file-watcher and native Git event sources. Embedded terminals, HTTP event ingestion, hook-driven GUI lifecycle and Pi CLI/non-RPC GUI support are intentionally absent; [Unsupported runtime paths](#unsupported-runtime-paths) states the exact boundary.

Read this introduction and Unsupported runtime paths for integration work, then select the matching source sections through the [quickstart](pivan-overview.md#behavior-routes-and-code-evidence). Watcher/native-sync work does not require publication receipts, successor or receipt-fixture smoke details unless those behaviors are touched. Pi RPC work uses the [event read map](#pi-rpc-cockpit-events); publication/handoff work uses the [receipt read map](#explicit-guided-task-publication-receipts), including the affected consent and replay rules. Cross-cutting/uncertain ownership expands conservatively to the full relevant contract. Removed HTTP event names are historical reference only. Current source/tests prove implemented mappings, never permission to change intent or opt-in boundaries.

The optional [Claude Code subscription integration](claude-code-subscription.md)
runs as a pinned provider **inside Pi**, loaded only for enabled future
processes. The official CLI is model transport/auth, not a GUI event source or tool
executor. Its upstream loopback relay does not restore any unsupported path below.
Default Off, explicit resources, Pi-owned tools/settlement and no-background-generation
boundaries remain. Subscription access and current billing require real-service proof,
not catalog size or fixture success.

Pivan has three native, supported runtime data sources:

| Source                | Transport                                                                                                       | Purpose                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pi RPC subprocess     | Tauri `pi-rpc:*` events from `src-tauri/src/pi_rpc_ops.rs`                                                      | Pi session activity, cockpit turn boundaries, edit/write cockpit diffs, question UI, session status                                                                                     |
| File watcher          | Tauri `file-changed` / `directory-changed` / `git-metadata-changed` events from `src-tauri/src/file_watcher.rs` | Open-tab refresh, workspace/task summary refresh, task artifact refresh, `.lock` task activation for live Pi RPC cockpit sessions, git status/diff refresh after commits/branch changes |
| Native git operations | Tauri commands from `src-tauri/src/git_ops.rs`                                                                  | Pull on Pi connect, commit/push on Pi lifecycle flush, manual commit/push, persistent failure notifications                                                                             |

User gestures remain the only source of UI intent actions such as active tab changes, cockpit visibility, sidebar selection, and live Pi session selection. Review submissions from the cockpit are sent as normal Pi RPC prompt input and are also recorded as visible Pi RPC user-input activity for the session.

---

## Unsupported runtime paths

These paths are intentionally absent and must not be reintroduced:

- embedded PTY/xterm terminals;
- local HTTP event ingestion from scripts, Claude Code, Pi CLI/non-RPC sessions, or shell processes;
- `.repohub-gui-bridge.json` / `.repohub-gui-bridge-dev.json` discovery files;
- `.claude/bin/rh-gui-emit`;
- `POST /api/harness/event` / `harness-activity` Tauri events;
- `RH_GUI_TERMINAL_SESSION_ID` environment threading;
- `.pi/extensions/repohub-gui-bridge.ts` GUI event emission;
- hook-spawned GUI git lifecycle notifications.

---

## Pi RPC cockpit events

For event-pipeline changes read this core, [errors/settlement](#error-visibility-and-run-settlement),
[conformance](#pi-rpc-conformance-matrix-current-bundle) and
[fact fidelity](#pi-150-fact-fidelity) and
[wake/network continuation](#wake-and-connectivity-recovery). Add [delivery measurements](#response-delivery-measurements)
and/or [model wait](#live-model-wait-projection) when their facts or consumers change;
bundle/runtime upgrades also require [current compatibility](#current-bundled-pi-compatibility).
The [session-event read map](session-event-workflows.md#public-api-and-state-ownership)
selects frontend lifetime details; union adjacent affected boundaries.

Frontend ingestion and reconciliation use the [session event workflow boundary](session-event-workflows.md).
Typed transport remains `services/piRpcEvents.ts`; React mounts/disposes one workflow,
and explicit adapters publish existing facts/effects without navigation authority.

Native Pi RPC mode emits GUI-internal Tauri events directly from `src-tauri/src/pi_rpc_ops.rs`.

Pi session naming follows the RPC state contract: `set_session_name` persists a proposed initial or operator-requested name, and `get_state.sessionName` confirms the value projected into Sidebar/Cockpit tab labels. Successful resume, switch, new, clone, fork, and rename responses trigger an authoritative state refresh. Task inference and Kanban metadata continue to own association/routing facts but cannot overwrite an existing resumed Pi name; unnamed legacy sessions are assigned and persist a generated `Pi N` default.

| Tauri event                                                                                                    | Source                                                                         | Frontend handling                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-rpc:status`                                                                                                | RPC connection/status changes                                                  | Pi session connection state; disconnected clears cockpit session facts for the numeric Pi RPC cockpit session. Backend `idle` status is advisory while an RPC run is active; `agent_settled` owns normal settlement.                                                       |
| `pi-rpc:agent-start` / `pi-rpc:agent-end`                                                                      | Pi `agent_start` / `agent_end`                                                 | Starts or keeps the canonical run active. `agent_end` records low-level completion/retry state only; it never closes the turn or emits Idle.                                                                                                                               |
| `pi-rpc:text` / `pi-rpc:thinking` / `pi-rpc:tool-use` / `pi-rpc:toolcall-update` / `pi-rpc:tool-output-update` | First activity and live stream updates in a run                                | Ensures Pi session running state and starts a cockpit turn when no turn is active. Tool-argument previews are emitted immediately, then at bounded accumulated-byte intervals; accumulated tool output replaces the live preview until final tool result authority.        |
| `pi-rpc:queue-update` / `pi-rpc:progress` / `pi-rpc:compaction-start` / `pi-rpc:compaction-end`                | Queue, retry, summarization retry, extension diagnostic, and compaction events | Records bounded progress/status facts while keeping the run active until settlement, abort, error, or disconnect. Compaction end is not a whole-run terminal event.                                                                                                        |
| `pi-rpc:done`                                                                                                  | Pi `agent_settled`                                                             | Flushes stream projections, sets Pi session idle once, closes the cockpit turn, refreshes stats/state, and triggers turn-done git sync.                                                                                                                                    |
| `pi-rpc:file-editing`                                                                                          | `tool_execution_start` for `edit` / `write`                                    | Sets cockpit `editingNowPath` for the numeric Pi RPC cockpit session.                                                                                                                                                                                                      |
| `pi-rpc:file-edited`                                                                                           | `tool_execution_end` for successful `edit` / `write`                           | Records deterministic before/after diff models plus hunk metadata, invalidates matching live Git comparisons once per new origin-bound captured edit identity, refreshes touched open tabs, and rereads matching task artifacts for the exact originating cockpit session. |

Quiet-run reconciliation uses correlated read-only `get_state` probes with finite
15-second deadlines and at most three uncertain attempts, spaced 15 seconds apart.
Only explicit complete inactive evidence from the current probe can recover a
missed settlement; partial snapshots, ordinary refreshes and prior-run replies
cannot. Active questions/tools/compaction remain nonterminal. Exhaustion preserves
Running and emits one visible manual-recovery diagnostic; it never restarts or
replays work. Fresh activity/new runs re-arm checks. See the workflow lifetime
contract in [Session event workflows](session-event-workflows.md).

Thinking changes are session facts. `thinking_level_changed` requests a
bounded originating-session state refresh without establishing a turn or navigation.
Successful set/cycle thinking and model commands reconcile effective state; wrapped
`cycle_model` data includes both model and clamped thinking. `get_state.thinkingLevel`
is authoritative; global `get_settings` and capability lists never publish it. The
legacy thinking setting alias preserves request IDs and uses the same live command,
not global storage. The dedicated picker uses the originating model's capabilities;
`/settings` is user-owned App Settings navigation, not an RPC event.

<a id="response-delivery-measurements-t1203"></a>

## Response delivery measurements

The native raw-receipt adapter emits bounded additive `response_measurement`
progress facts before preview/frame coalescing. Receipt times belong to underlying
stdout reads, not later per-line JSON/tokenizer processing; buffered records from
one read share a clock cut. Standard JSONL framing and event order are unchanged. Session Redux and the sibling
measurement selector supply the same shared General/Session indicators without
changing run liveness, wait projection or settlement. Native runtime-only
`modelOutput.rateBasis` comes from identified authoritative provider facts: Claude Code
admits `upstreamStream` only when existing events carry strictly validated
`streamTiming: { basis: anthropicSse, receivedMs }` from the pinned upstream-chunk
observer; CLI/final replay never carries it. Matched `upstreamChunks` token/time sums
remain valid across native batching and successive Claude calls. Missing/legacy
source facts stay `generationUnavailable`; other identified providers retain
`nativeDelivery`/`nativeChunks`, and missing/foreign identity is `unknown`.
The frontend validates the basis pair rather than promoting native receipt timing
into upstream evidence. Meaning switches discard mixed decode epochs, not
independent counters or Session liveness. Source timing is approximate observed
streaming, not exact remote compute; phase clocks remain independent.
Final output usage is
correlated independently of transcript projection; incremental usage is not a
live token count. See [measurement definitions and limits](response-measurements.md).

<a id="live-model-wait-projection-t1162"></a>

## Live model-wait projection

The existing `pi-rpc:agent-start` event preserves an additive `eventType` of
`agent_start` or `turn_start`. Both keep the canonical run active; the initial
agent start and subsequent response turn starts can establish a model-output wait.
Text/thinking starts emit typed `model_output_start` progress, and tool-argument
starts emit `pi-rpc:toolcall-update` even with empty arguments. These ordered,
session-scoped facts do not settle a run or acquire navigation/launch authority.

Session Redux owns transient response phase, exact executing/completed tool IDs
and compaction exclusion. The status snapshot projects `waitingForModel` for both
Cockpit Session and General. Streaming never becomes waiting merely through
silence; duplicate starts do not reset it. Only the last matched executing tool
result can establish a post-tool wait; retries/unknown progress, active questions,
compaction and terminal sessions exclude it. Completion-only boundaries remain
settlement pending. History/clear never reconstruct live facts, and absent phase
facts default to not waiting. Terminal/reconnect cleanup discards those facts.

## Error visibility and run settlement

Assistant `stopReason: error` is projected from authoritative message, turn and
agent envelopes, including empty content. The native boundary preserves partial
content and sanitizes diagnostic detail; Redux coalesces repeated envelopes with
the same Pi message/response/timestamp identity, but retains distinct attempts.
Missing identity does not authorize text-only deduplication. A successful later
assistant attempt clears the current failure while retaining its activity.
`agent_settled` ends the run and preserves its final error across idle/stat refresh.
History loading reconstructs retained assistant failures as activity only, without
live settlement, git sync or marking an old recovered error as currently failed.

| Error ingress                                                               | Disposition                                                                                                                                                                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assistant failure; retry start/exhaustion                                   | Visible immediately; await authoritative settlement/recovery. Retry reasons and attempt counts survive.                                                                                              |
| Failed prompt before a run starts                                           | Visible terminal rejection; acceptance is never mistaken for completion.                                                                                                                             |
| Failed prompt while a run is active; metadata/other command failures        | Visible command diagnostic; do not terminate unrelated accepted work, regardless of provider wording. Failed stats/tree responses retain failure and correlation metadata.                           |
| Explicit runtime error; malformed transport; unexpected process/stream exit | Visible terminal failure (context overflow retains the established compaction-recovery path). Malformed records never echo raw input.                                                                |
| Recognized stderr errors; unknown structured errors                         | Visible diagnostic, not proof of terminality. Ordinary unknown prose is not scanned for error words. Stderr failure remains available for final settlement; successful assistant recovery clears it. |
| Compaction failure                                                          | Visible diagnostic; await settlement or authoritative quiet-state reconciliation rather than stopping continuing work.                                                                               |
| Tool errors; extension exceptions; error-severity extension notify          | Existing recoverable tool/status activity; no focus change or global notification.                                                                                                                   |

Diagnostic text is capped at 600 characters after control/ANSI filtering and
credential-value masking within the existing 8192-unit input window (frontend
UTF-16 units; native Unicode characters). Complete credential fields with explicit
`:`/`=` values, Bearer values and standalone `sk-`/`ghp_`/`github_pat_` tokens are
masked; embedded ordinary words such as `task-worktree` and bare field mentions
remain readable. Labels, separators and safe text after value terminators survive,
including multiple credentials. Quoted values consume backslash escapes; an
unclosed quote or non-string structured value masks the uncertain region to
LF/input end, preserving independent later lines. Non-Bearer Authorization headers mask to comma/semicolon/brace/LF.
Already masked values remain masked across native/frontend projection. Arbitrary
provider metadata is not serialized into the UI. Assistant/tool content remains owned by the existing transcript
projection; failed tool diagnostic content uses the same bounded display rule.

For deterministic integration evidence, `src-tauri/test-fixtures/pi_error_rpc_driver.py`
replaces only the Pi subprocess. Prepare a **new** task-scratch root with
`--prepare <root>`, then launch the task dev app with isolated `HOME=<root>/home`,
`PIVAN_WORKSPACE_ROOT=<root>/workspace`, repository/worktree roots under that root,
`PATH=<root>/bin:$PATH` and `PIVAN_PI_RPC_SOURCE=system`. Preserve resolved Cargo and
Rustup homes for building. Use the normal [dev bridge](dev-bridge.md) to open a Pi
session and send `quota`, `auth` or `retry`. The fixture emits raw JSONL before
native mapping and writes normal Pi session entries; it never dispatches normalized
GUI errors or calls a provider. During `retry`, assert the session remains running,
then create `<root>/release-retry` to permit recovery. Reopen the recorded
`<root>/last-session-path` through the normal Resume UI and verify retained error
activity without a current failure. The `diagnostics` prompt additionally emits
the exact guard-denial wording and synthetic credential-bearing failed tools;
create `<root>/release-diagnostics` after verifying the tool failures remain
nonterminal to permit successful recovery and settlement. Reopen history and
verify safe context without rewriting the original JSONL. Capture and inspect
the app screenshot.
This is protocol-fixture evidence, not a reconstruction of an unavailable incident log.

## Wake and connectivity recovery

Native system-wake and network-restored hints reconcile all open live sessions,
including inactive tabs, independently of lifecycle journaling and frontend quiet
probes. Display wake, focus and timer gaps are not system-wake signals. macOS
NWPathMonitor availability is a hint, not proof of provider reachability; initial
availability does not count as restoration. Network.framework is weak-linked and
availability-guarded; systems without NWPathMonitor retain system-wake reconciliation
without connectivity-restored hints.

An already-authorized run must have a confirmed transient assistant/provider
connection failure and authoritative `agent_settled`, followed by a correlated
complete inactive `get_state`. Reset, unreachable/socket/fetch and SSE-header-timeout
classes qualify only in assistant error envelopes with unambiguous current-input
timestamps. Stderr, tool/command timeouts, auth/quota/configuration/policy errors,
healthy/idle/completed work and Pi retry-in-progress do not qualify. Missing identity,
questions/questionnaire markers, tools, compaction or queued input fail closed.

Each interruption has a 120-second hint window, at most three five-second admission
reads, one automatic continuation write and one bounded post-write acknowledgment
reconciliation read. Coalesced sweeps recheck at
0/5/15/30/60/120 seconds; offline sessions wait for availability rather than making
provider requests. Duplicate hints cannot extend a run's deadline or replenish its
budget. A genuinely new window during a sweep can schedule one finite follow-up.
Exhaustion becomes dormant until new explicit input; there is no perpetual retry.

At the effect boundary the same native handle, retained exclusive leases, generation,
history and model must still match. Task sessions additionally require their original
native task channel, same saved Running run, In progress checklist, current Stop/Pause
clear and no selected human gates. Unknown/changed authority uses manual recovery.
Manual input, Stop, identity/configuration changes, questions, closure, progress and
completion invalidate stale recovery. Recovery reads never displace frontend attachment.

The existing prompt writer sends a uniquely correlated **Automatic connection
recovery** instruction in the same process/history/model, not the original prompt
or tools. It grants no new consent and never enters the native operator-message
recorder or task Start path. Writes and acknowledgments are not completion; partial
writes, missing replies and refusal consume the one-write budget and are reconciled
without resending. Dead processes are not replaced. Existing Session status activity
shows waiting/recovering/accepted or a usable manual fallback, without inventing an
error, Running state, focus change or worker outcome; original errors remain inspectable.

Provider-free app assertions use the [wake/network fixture](dev-bridge/session-fixtures.md#wake-and-connectivity-recovery).
Native notification tests compile with `-framework Cocoa -framework Network`; they
post only isolated in-process notifications, never request host sleep.

## Pi RPC conformance matrix (current bundle)

Pivan's default bundled Pi runtime is `@earendil-works/pi-coding-agent` 1.7.0. [Pi upgrade history](pi-upgrade-history.md) retains the matrix's establishment and offline re-verification provenance. GUI RPC sessions execute that bundle with an external Node.js runtime; Node `>=22.19.0` is enforced by readiness/runtime diagnostics before a bundled session starts.

| Pi RPC event family                                                         | Pivan behavior                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent_start`, `turn_start`                                                 | Mark the session/run active and clear stale idle assumptions without dispatching UI intent.                                                                                                                                                                                                                                                                                                                                  |
| `agent_end`, `turn_end`, `message_end`                                      | Non-terminal boundaries. They may refresh stats or record progress, but they do not set Idle or run turn-done git sync.                                                                                                                                                                                                                                                                                                      |
| `agent_settled`                                                             | The normal terminal boundary. Emits `pi-rpc:done`, performs one Idle settlement, stats/state refresh, and turn-done git sync.                                                                                                                                                                                                                                                                                                |
| `message_update`                                                            | Text/thinking deltas and tool-call argument deltas stream through bounded existing projections. Pi 0.85.0 may include top-level cumulative `usage`; current Pivan projections treat it as non-terminal metadata and keep transcript assembly driven by `assistantMessageEvent`. `message_start` and metadata-only transcript events are explicit no-ops until authoritative message refresh/assembly owns richer projection. |
| `tool_execution_start`, `tool_execution_update`, `tool_execution_end`       | Tool start records authoritative name/args and edit/write preimage routing; accumulated `partialResult` replaces the live tool-output preview; final result/diff authority comes from `tool_execution_end` and remains non-terminal even when `isError` is true.                                                                                                                                                             |
| `bash_execution_update`                                                     | Routed through the same bounded live tool-output projection for direct-bash transport coverage.                                                                                                                                                                                                                                                                                                                              |
| `queue_update`, automatic retry, summarization retry, extension diagnostics | Stored as bounded status/progress facts and keep the run active. Queue status stores counts, not queued prompt bodies. Pi 0.85.0's `ui_prompt_start` / `ui_prompt_end` prompt-state events are covered by the same non-terminal progress handling unless a future Pivan-owned surface consumes them directly.                                                                                                                |
| `compaction_start`, `compaction_end`                                        | Concise success/cancellation/failure outcomes remain visible while routine start chatter stays filtered. End events clear only the compaction subphase, never continuing work. Manual end promptly requests correlated complete inactivity; automatic retry and cancellation retain normal settlement authority.                                                                                                             |
| Extension UI requests                                                       | `select`, `confirm`, `input`, and `editor` remain interactive question events. Error-severity `notify` requests become recoverable activity diagnostics; other fire-and-forget methods remain intentional no-ops unless Pivan has a durable surface owner.                                                                                                                                                                   |
| `response`                                                                  | Preserves `id`, `command`, `success`, `data`, and `error` for correlated diagnostics. `get_available_thinking_levels` is consumed only as selected-model capability data and never overwrites Pi's effective current thinking level. `get_state` uses `isStreaming`, `isCompacting`, and `pendingMessageCount` as active liveness facts.                                                                                     |
| JSONL framing                                                               | Records split on LF, strip at most one preceding CR, and preserve other whitespace/Unicode separators inside JSON strings.                                                                                                                                                                                                                                                                                                   |
| Unknown events                                                              | Bounded non-terminal progress diagnostic; never inferred as Idle.                                                                                                                                                                                                                                                                                                                                                            |

For successful `edit`, `diffPayload` is built from Pi's own `tool_execution_end.result.details.diff`, not from a parent-side filesystem preimage read. These hunk/context models use `source: "pi-rpc-tool-result-diff"`; cockpit displays individual edit diffs in Monaco and hides `All edits` because aggregate full-file comparison would be invalid. `write` uses the file-edit finalizer path and records write/new-file ranges. Deletion diffs are shown only when the Pi edit/write pipeline emits a truthful before/after payload (before non-empty, after empty); shell `rm`, watcher-only deletes, and non-Pi paths are intentionally unsupported for Cockpit Diff deletion rendering.

---

<a id="pi-150-fact-fidelity-t1440"></a>

## Pi 1.5.0 fact fidelity

The published 1.5.0 serializer and producer source are the wire authority. Successful
input disposition lives in `data.disposition` and already survives the generic
response adapter. Composer/questionnaire prompts carry unique request IDs through
native image staging without replacing original operator-input recording. Session
Redux retains only the pending input ID: matching `handled` releases that input's
optimistic Running state, not independently observed activity. Confirmed runtime
activity supersedes optimism; duplicate, foreign, malformed and late acknowledgments
cannot settle newer work. `started`/`queued` are acceptance, never completion or
queue arithmetic. Raw steer/follow_up have no pending composer state; existing
waiters retain exact session/command/ID matching and legacy responses remain valid.

`agent_settled.aborted` is an optional validated boolean through native done and
application settlement. Confirmed true uses both existing cancellation-aware channel
ports and the deduplicated frontend abort projection. False/absent follow ordinary
settlement, not task-success certification. Low-level ends, input replies, tool
results, retries and compaction remain nonterminal.

Early tool identity prefers the nested `toolcall_start.id/toolName` pair; indexed
legacy snapshots remain a fallback. Complete canonical `steering`/`followUp` string
arrays replace queue counts, including empty arrays; valid aliases/counts support
older producers. Incomplete malformed snapshots are ignored instead of inventing
zero counts. Bodies never enter the queue projection. Completed tool timing and its
separate observation bases are described in [response measurements](response-measurements.md#completed-tool-duration-t1440).

For deterministic app smoke, the disposable launcher accepts `--source-harness
--rpc-fixture pi-fidelity` only with `AGENTS.md` exactly `# Disposable Pi fidelity
smoke\n`. `/handled` emits no run; `stream` holds early arguments; `hold` holds
execution for Stop; other input completes a tool with explicitly synthetic 6000ms
timing. This source-only fixture replaces raw Pi JSONL, not frontend state or native
admission, and makes no provider calls. It supports exact-folder/header-validated
`switch_session`/`resume_session` and original `get_entries` replies for normal Resume
and same-native recovery smoke; persisted entry timestamps reflect actual fixture time.
No timing totals are injected by the fixture. Inspect current captures and stop only the
owned supervisor. Fixture duration is not a live-provider measurement.

<a id="pi-152-upgrade-dispositions-t1776"></a>

## Current bundled Pi compatibility

The bundled package uses Node >=22.19.0 and the external-Node RPC host model.
Mermaid rendering uses `lovely-mermaid` (Apache-2.0); the lockfile owns exact package,
parser and Claude Code pins. [Upgrade evidence](pi-upgrade-history.md) retains the
published-package/changelog comparison and offline verification limits.

| Bundle behavior                                                                             | Consumer / disposition                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cacheWarming` defaults to `"idle"`; `showCacheMissNotices` migrates to `notices.*`         | The guard's `cache_warming_decision` veto is independent of the default: only an explicit saved `streaming`/`idle` choice permits warming. Pivan reads no notice setting. The exact-package regression covers both modes. No settings rewrite. |
| Telemetry, `enableInstallTelemetry` and `PI_TELEMETRY` removed                              | No Pivan consumer; no settings rewrite.                                                                                                                                                                                                        |
| Extension `render()` returns readonly cached arrays                                         | Pivan extensions render nothing; the pinned Claude Code extension still loads in the offline probe.                                                                                                                                            |
| RPC session replacement runs `session_start` once and forwards its `entry_appended`         | The session catalog and `catalogEvents` probe keep correct names and identity from the single emission.                                                                                                                                        |
| Replacement, model-restore and invalid `models.json` problems go to RPC **stderr**          | `Warning:`-prefixed lines are not terminal: `terminal_error_message_from_stderr_line` ignores them (regression test). They are not shown in the feed.                                                                                          |
| `--no-extensions` still disables built-in `codemode`, MCP, tool search and llama.cpp        | Pivan passes `--no-extensions` and explicitly loads app-owned extensions; the compatibility probe confirms built-in discovery stays off.                                                                                                       |
| Default tool rules                                                                          | Pivan RPC removes read steering and uses descriptive edit/write wording without hiding any tools. Pi's hard-coded `Use bash for file operations like ls, rg, find` rule is unchanged.                                                          |
| Tool wording upgrade guard                                                                  | Vitest pins the reviewed Pi version. With `npm run bundled-pi:prepare`, it also checks the exact exported contributions and the rendered prompt.                                                                                               |
| `find` path patterns are relative to the search directory; bash `fullOutputError`           | The guard checks `path` fields only; tool-result `details` pass through untouched.                                                                                                                                                             |
| RPC large-line rescan fix, more transient retries, `after_provider_response` on HTTP errors | Benefit only; JSONL framing assertions are unchanged and Pivan has no response hook.                                                                                                                                                           |
| Provider default models and OAuth fixes                                                     | Provider-side; saved provider/model preferences are not rewritten. Not proven by offline probes.                                                                                                                                               |
| OSC 7577 terminal resume, `--agent-dir`, Copilot cache and TUI fixes                        | Interactive TUI or provider only; GUI RPC sessions are unchanged.                                                                                                                                                                              |

Historical upgrade dispositions are retained in [Pi upgrade history](pi-upgrade-history.md), not additional current prerequisites.

## Task assignment and activation

Cockpit task assignment is a per-Pi-RPC-cockpit-session fact stored in `sessionsSlice` and rendered from the selected live session. Explicit Kanban launch context remains a startup fallback, but once `sessionsSlice` has a current task assignment it is the rendered cockpit task for that session. Assignment events never open, hide, retarget, or activate UI surfaces.

Decision matrix:

| Evidence source                                                                  | Assign/switch behavior                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kanban Start/Resume explicit context                                             | Assigns the originating cockpit session before the first prompt and loads the task artifacts.                                                                                                                                         |
| Explicit same-session task activation/switch evidence                            | May replace that same session's previous assignment and clears/reloads task artifacts for the new task.                                                                                                                               |
| Watcher-only `.lock` write                                                       | Assigns only when exactly one registered Pi RPC cockpit session can own the event and there is no conflicting explicit Kanban context; otherwise no-ops rather than guessing.                                                         |
| Guided Create native publication receipt (legacy evidence only when unsupported) | Assigns only the originating guided Create Pi session to the created task, then refreshes artifacts as the stub is finalized.                                                                                                         |
| Resume persisted activity/session metadata                                       | Assigns only a single confident candidate from the resumed session's own initial prompt, validated guided-create evidence, session metadata, or unambiguous activity; conflicting or missing candidates leave the session unassigned. |
| Pi RPC/file-watcher artifact writes                                              | Refresh loaded artifacts only for sessions already assigned to the touched artifact paths; stale async reads are rejected if the session switched tasks.                                                                              |

Cockpit's framework-independent activation/read operations are documented in
[Cockpit projections](cockpit-projections.md). The app adapter revalidates originating
session registration and RPC mapping after the awaited workspace refresh, before
assignment/follow-up effects. This prevents late activation from recreating a removed
session or assigning another mapping; it does not cancel native work or change admission.

Watcher-only task activation flow:

```text
.lock file changes
  → file-watcher listener sees file-changed
  → derive epics/<epic>/<task> from the .lock path
  → continue only if a single registered Pi RPC cockpit session can own the watcher event
  → reject conflicting explicit Kanban context or guided Create ambiguity
  → refresh workspace summary
  → sessionsSlice.taskRemembered(sessionId, taskPath)
  → harnessSlice.taskActivated(sessionId)
  → load cockpit checklist/trace/friction/plan/tech-spec content with stale-read rejection
```

A `.lock` write outside a registered Pi RPC cockpit session, or one that is ambiguous across sessions, does not activate cockpit state.

For guided Create source owners (intake dialog, prompt templates, questionnaire rendering, and deterministic stub association), see [`agent-codebase-guide.md#guided-create-and-questionnaire-source-routing`](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing).

---

## Background guided creator requests

[Creator delegation](task-create-session.md) is a separate bounded request into
the normal guided launcher, not task publication or worker Start. Native live-channel
registration/invalidation owns caller/workspace provenance and durable at-most-once
attempts; frontend reconciliation writes background session facts and actionable
failure warnings, with no success readiness notification. No tab, live session or
cockpit selection changes until the user selects the creator in Sidebar AI Sessions.
Publication receipts below associate only the creator, never its caller.
After a Pi-confirmed identity change, native renews only a fresh
delegation-only creator capability, linked from the revoked origin. Pending
reconciliation reads every origin of a live session, isolated per origin; exact
requests settle and route in the origin that holds them, and nothing is copied or
replayed ([recovery](task-create-session.md#after-fork-new-clone-switch-or-resume-t1763)).

## Explicit guided task publication receipts

Publication changes read this wire/delivery core and [assignment and provenance](#publication-assignment-naming-and-provenance).
Add [pending recovery](#recoverable-pending-publication) for preparation/reconciliation,
[verified handoff](#opt-in-verified-implementation-handoff) for readiness/Start/consent,
and [successors](#explicit-successor-continuation) for continuation. Shared receipt
or origin changes affect these consumers too: read all affected contracts, not only
the wire schema. Choose [publishing](#executable-isolated-app-smoke),
[handoff](#verified-handoff-fixture) or [nonpublishing dispatch](#nonpublishing-guided-prompt-dispatch-smoke)
fixtures according to behavior under test; fixture reads do not grant execution.

New guided Create RPC launches provision a private native-owned receipt directory and an explicit Pi session path in the normal workspace session directory. `PIVAN_TASK_CREATED_CHANNEL` is inherited by the helper independently of mutable Bash task context. The canonical stub helper writes a receipt only after verified publication (a successful push or fresh remote proof recovering a failed push), with or without `--json`; [publication recovery](pivan-harness-cli.md#task-publication-recovery) retains the original commit identity. Notification errors remain post-publication warnings and never trigger reservation, rollback, or publication retry.

Wire v1 is shared in `tools/pivan-harness/tests/fixtures/task-created-v1.json`: schema/type, stable publication-commit event ID, native origin capability, canonical workspace root, relative task path and ID, commit, per-origin publication sequence, and publication timestamp. A per-origin publication lock orders concurrent helper invocations; atomic receipt replacement prevents partial reads. Native registration binds the capability to the exact workspace and originating Pi session path. An exclusive kernel lock prevents another app/session claiming that origin concurrently. Switching/forking the underlying Pi session invalidates the old creation channel.

The frontend reconciles through typed `pi_rpc_task_created_snapshot` after attaching a private native notification listener, then on `pi-rpc:publication-available` hints. One drain runs at a time with one coalesced dirty hint; there is no periodic receipt/readiness poll. macOS observes only the exact private directory vnode; other platforms use nonrecursive notifications. The source watches final atomic renames and pending/ready/result progression, never treating a hint as publication or Start authority. Native validation rejects malformed/oversized receipts, foreign origins/workspaces, invalid task paths, symlink escapes, expired receipts and unavailable publication objects. It does not parse commands, stdout, transcripts, or HTTP events. Receipt reads and Git object validation run off the UI thread, without holding the global RPC session lock.

Delivery is at least once, not an exactly-once crash transaction. Native retention is 24 hours after channel activity, at most 64 receipts per origin and 16 KiB per receipt; provisioning rejects capacity beyond 256 channel directories and removes expired inactive channels, never Pi history. Preselected Resume starts directly in the normal originating Pi session file, rebinding its retained channel before any helper can run. Redux accepts the latest sequence/event as a session fact retained across artifact clearing; the explicit `pi_rpc_task_created_acknowledge` tail atomically persists acknowledgment and prunes older consumed receipts while retaining the latest. A failed acknowledgment is retried without repeating assignment/cost/name effects. Frontend-reset baselines use inspection-only snapshots: no pending Git reconciliation, acknowledgment or ready claim. Reopening restores task/artifact facts without repeating acknowledged planning-cost effects; ordinary duplicate delivery reruns neither cost nor assignment. Later explicit task switching wins over stale creation. Known outstanding work (read/validation failure, pending publication or delayed visibility) has at most 30 drains per recovery episode, one second apart unless a dirty hint requests the coalesced follow-up. Unavailable channels, rejected receipts and exhausted recovery surface correlated notifications. New authoritative record changes or explicit reconnect/reattachment re-arm delivery; ordinary Pi/stat events do not. Settled idle sessions do no receipt IO. Silent notification loss without outstanding work recovers on the next supported attachment, not an unknowable instantaneous fallback. Directory replacement fails closed. Notification errors/overflow request a bounded rescan; no permanent polling fallback is introduced. No replay selects a task, changes a tab/live session, or opens Cockpit.

Legacy command inference is restricted to native-confirmed unsupported/historical sessions; unknown capability and rejected current receipts fail closed. The installer ships `runtime/task-created-protocol.json` with the helper. Native checks that receipt capability before provisioning a fresh channel. Separately, `task-identity-protocol.json` must declare the four-digit contract before any new Pi writer starts: app and packaged harness must be upgraded together. Retained origins remain event-authoritative within a compatible identity runtime, not a permission to run an old three-digit writer. Plain CLI publication without an app channel remains unchanged. Successful assignment shares shell-context, planning-cost and artifact-loading effects with historical assignment; existing watcher/Pi writes refresh finalized artifacts with stale-read protection.

## Publication assignment, naming and provenance

Read with the [receipt wire/delivery core](#explicit-guided-task-publication-receipts)
when changing assignment, identity, planning cost or automatic naming.

The task-owned one-time workspace conversion records [historical task identity associations](task-id-migration.md) in `.pivan/task-id-associations.json`. Native validates its exact epic/numeric/slug associations before exposing them as workspace evidence. Original receipt publication paths stay paired with their Git commits; only projected GUI facts change. Resumed-session inference can consult these historical associations without accepting old explicit selectors. File-watcher routing refreshes workspace facts when this sidecar changes.

Accepted explicit assignment also updates a provably app-owned guided Create name to `Create task · <ticket> · <slug>` for future accepted publications; existing saved names are not migrated. Startup establishes authority only after Pi confirms the initial name and session file; prefix resemblance alone grants no authority. Naming checks the accepted event, workspace, task and session identity across awaits, persists through correlated Pi RPC, then projects the confirmed registered label even for background sessions. Operator `/name` revokes automatic authority immediately and is serialized after any already-issued automatic write; underlying session changes invalidate pending naming. Duplicate receipts do not retry names or notifications. Naming failure leaves assignment/artifacts and acknowledgment intact and emits a bounded warning. Reopened/unknown ownership is preserved rather than backfilled; the already saved name survives Resume.

Planner provenance is captured before the original helper publication attempt, not by this asynchronous receipt consumer. Native provisioning publishes a narrow exact-context `planner-history.json` observation marker while owning the origin lock; session identity invalidation removes it before transport changes. The helper reads that exact bounded session history/current branch and stores the actual provider/model in the original task Git object. Missing/invalid/old/inactive binding remains Unknown without preventing ordinary creation. Receipts, acknowledgments, assignment/cost/naming and pending/Start authority are unchanged; delayed delivery never samples a later current model. See the [schema contract](../src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md#planner-model-provenance-t1509).

## Recoverable pending publication

The helper's opt-in [typed pending contract](pivan-harness-cli.md#opt-in-recoverable-pending-publication)
is separate from publication-v1 receipts. Immutable exact requests in the live
creation origin bind original commit/task/directory identity; they permit safe
preparation only. Native `pendingPublication: 1` capability and
`pending-capability.json` explicitly negotiate the new path. No old receipt or
sequence is reused for pending success.

The single-flight native snapshot reconciliation (initial attachment, notification or finite outstanding-work recovery) admits at most one
bounded effect per exact request through the existing workspace Git owner/mutex,
selected-root/preference/generation/resource/dev controls. It does not run broad
cleanup or a second queue/retry scheduler. Off/unavailable is creator-owned refusal;
submission/unknown is not acknowledgment. A fsynced exact claim precedes one pinned
push and is never cleared to retry an unknown effect. Reopened origins reconcile
that same claim; ordinary provider failure stays visible with retained ownership.
The app operation is `task.publication-reconcile`, not an arbitrary Git executor.

Snapshots expose typed `pendingPublications` as diagnostic facts. Frontend
consumption may warn about pending/uncertain delivery, but never assigns a task,
records planning cost, renames a session, selects UI or starts implementation from
pending evidence. Genuine fresh publication still emits and follows the unchanged
same-origin receipt/acknowledgment and separately consent-gated Start path. Creation
also retains original precommit attempt provenance before directory exposure. The
creator's exact attempt reconciliation observes initial artifact/directory/Git proof,
then emits only the existing known-commit pending request or verified receipt. Native
readers never infer publication from attempt files, matching paths or generic sync
commits. Helper/native managed mutation shares a Git-local flock; disabled native
sync remains disabled and unmanaged interference still refuses safely. Creator
reconciliation after safe preparation can observe later ordinary sync publication;
no request is resubmitted or task ID reallocated to recover it. Source fixtures do
not establish historical root cause or installed adoption.

## Opt-in verified implementation handoff

Guided Create offers **Autostart implementation**, unchecked by default and remembered immediately as one app-wide local preference across workspaces and restarts. Only a stored literal Boolean `true` restores the checked choice; restoring the preference never launches work. Create task also exposes independent **Planning session overrides** and **Implementation autostart overrides**. The implementation controls are disabled until autostart is checked; fresh dialogs begin unset. Each launch captures its own consent and strictly validated optional implementation selection in the live native origin before the creator prompt. Neither planning choices nor later checkbox/dialog changes affect that selection; it is not persisted or restored. Legacy or reopened channels without live captured consent cannot acquire new launch authority.

`pivan-harness task-start <absolute-task-path>` is a separate completion operation, not another publication. It finishes canonical progress sync, mechanically verifies the consumed canonical task/checklist and optional supported Kanban representation, then submits a directory-binding request referring to that origin's immutable publication. Packet lint, spec/exemption/navigation and generated progress are advisory diagnostics, not admission; incomplete packets may be explicit repair work. Active creator/lifecycle/lock exclusions and native worker/consent controls remain. Finish all creator writes and the creation sweep before calling it; afterward do not write the handed-off ticket. A bounded wait reports actual native outcome or unknown, never equating request submission with startup.

Final summary sync [runs once without the retired overlap-only admission/retry layer](pivan-harness-cli.md#summary-synchronization-and-guided-handoff). The retired workspace-overlap Busy source has no replacement retry path. Independent producer exclusion, pre-write target verification and target/chain comparison remain required before immutable request publication. Real parsing/validation/write failures and uncertain partial sync are not retryable; failure retains the same publication without a request. Existing retained requests never sync again. No replacement lock or new transient class is introduced. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

Protocol `taskReady: 1` extends the packaged capability descriptor without changing publication v1. Opted-in channels retain up to 64 publication receipts rather than pruning older assignment facts. Separate immutable `ready-<publication>.json` and native `outcome-<publication>.json` records track every ticket independently. Native revalidates publication/path/readiness, durably claims once, and rechecks the target digest under the shared startup exclusion before launch. Digests bind canonical directory path/device/inode, not checklist/plan/trace/spec editorial bytes or planning-cost Kanban projection. Optional files are not consumed; the dispatcher refreshes current Kanban eligibility under its startup claim. Old content-digest requests remain preserved but incompatible, without conversion or replay. Latest Cockpit assignment/cost/naming semantics remain unchanged.

Manual and automatic Start share exclusive `.pivan/kanban-start-claims/<epic>--<task>` startup claims. The normal dispatcher explicitly receives saved QA/review/deploy gates and suppresses all navigation. It uses only that live origin's implementation model/thinking selection returned by successful native claim and fresh verification under startup exclusion, never planning overrides. Each independently handed-off ticket uses the same captured selection. Unset choices sample implementation-time App Settings defaults; model and then actual-model-supported thinking are applied before the prompt with existing warning/fallback behavior. Operator-directed starts may carry independent explicit choices bound to the live native request; rejected or unconfirmed choices stop before task input, while omitted choices use defaults. Downstream successor starts remain default-only. Unique run IDs and a deterministic session path recorded before startup support recovery. Claims release after confirmed startup or a failure before RPC startup; after an uncertain RPC attempt or crash they remain fail-closed. Inspect recorded Kanban/session evidence and use normal Resume for a preserved session. If no session exists, an operator must establish that no worker started before clearing an orphan claim and manually starting; no background retry or ticket republication is performed. The ready ledger never relaunches a consumed request.

Producer refusals from `task-start` retain JSON `status`/`message` and add fixed, secret-safe `reason`, `stage`, and `recovery` fields. They distinguish missing/unavailable origin, unavailable/unsupported versus disabled capability, missing/ambiguous/invalid publication, target rejection and sync failure. Incidental errors use an unclassified fallback, never raw exception text or private channel contents. Early origin/capability/publication refusals perform no progress sync or request write; unsafe new targets are verified before creator writes. A retained request still reads its outcome without a second sync or verification.

Native results and correlated notifications distinguish started, rejected/skipped and uncertain. Missing capability is a coordinated app/runtime upgrade or manual recovery condition, not permission to use HTTP, the smoke bridge or prose parsing. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).

## Verified handoff fixture

Use with the complete [verified handoff contract](#opt-in-verified-implementation-handoff)
and [receipt core](#explicit-guided-task-publication-receipts).

`tools/pivan-harness/tests/fixtures/task_ready_rpc_driver.py --prepare <new-scratch-root>` extends the isolated receipt fixture with actual finalized helper handoff and normal dispatcher sessions. Only Pi transport/provider execution is substituted. Use rough ideas containing `multi` for two independent tickets or `incomplete` for rejection; every valid helper request is replayed to prove no second worker. The fixture records `handoff.jsonl`, `replay.jsonl` and `implementation.jsonl` under its disposable root, never the operator workspace. `scripts/smoke_task_creation_attempt.sh <fixture-root>` uses this same source-harness/task-ready launch to exercise actual precommit Git interference, exact-attempt recovery, preserved preparation/original failure, one receipt and a captured-consent handoff/replay with exactly one fixture worker. It explicitly sets the disposable remembered autostart preference Off before the real dialog opt-in gesture. Native automatic sync stays Off; the fixture independently publishes only its pinned local-bare-remote object. Git/receipt/worker assertions are nonvisual evidence, not real provider or installed-app certification. Launch that prepared fixture with the disposable launcher `--source-harness --rpc-fixture task-ready` (not `task-created`); the launcher retains the same marked-workspace/source-only admission and isolated HOME/ports.

## Explicit successor continuation

[Task chains and shared starts](task-successors.md) separate optional Kanban declarations from native snapshot-bound approval. Manual Start offers whole-chain or task-only; an already-authorized planner start approves its unchanged snapshot. Fresh task runs receive a completion channel even without an edge; successful finalizer-tail acknowledgment plus authoritative Pi settlement registers continuation automatically. App-level reconciliation reuses normal background Start and its exclusive claim.

Coding requests cite a native-recorded operator-message identity in the same live session. Only operator input/answer gestures set that provenance; generated initial/resume prompts and tool output do not. The coding model is trusted to interpret the explicit instruction into a named target/action, while native code owns message/session binding, directory/snapshot checks, immutable request claims and final RPC commitment. Publication assignment/cost tracking remains independent. Revoked/stopped/failed/uncertain requests fail closed; no background event changes navigation, and [runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies.

## Executable isolated app smoke

`tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py` replaces only Pi transport/model execution, not the producer, native consumer, workspace scan, Redux assignment, artifact watcher or Resume UI. It publishes through the actual source helper to a disposable local bare Git remote and emits **no Bash/tool metadata or publication output**. It never writes a receipt itself.

From the source worktree, prepare a **new absolute task-local scratch root** and launch with isolated workspace, HOME and repository roots (preserve resolved Cargo/Rustup homes for building):

```bash
ROOT=/absolute/workspace/tmp/E0005/T0123/receipt-smoke
python3 tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --prepare "$ROOT"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$ROOT" --workspace "$ROOT/scenario/ws" --instance receiptsmoke \
  --port 15866 --bridge-port 18866 --source-harness --rpc-fixture task-created --timeout 300
PIVAN_DEV_BRIDGE_PORT=18866 PIVAN_TASK_CREATED_SMOKE_HOME="$ROOT/receiptsmoke/home" \
  scripts/smoke_task_created.sh "$ROOT"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir "$ROOT/receiptsmoke"
```

The driver refuses publication unless the selected workspace has its disposable marker. The supervised fixture requires an explicit source-harness choice and never inherits a provider override. The executable smoke asserts real task headers, finalized Plan content, two independent origins, native acknowledgments and close/reopen recovery. It also verifies that no terminal evidence/selector was published or created across planning-cost writes (null scheduler/owner), artifact changes and Resume. Inspect its captured screenshot before accepting visual evidence. Keep logs under the task scratch root; stop only the task-owned dev instance afterward. This is deterministic integration evidence, not an LLM/provider or historical incident reproduction.

## Nonpublishing guided prompt dispatch smoke

For prompt-layout/attachment dispatch checks that must **not** publish a ticket,
select the separate `guided-prompt-capture` fixture. Unlike `task-created`,
`task-ready` and `task-create-session`, it records the entire observed RPC prompt
request and immediately emits normal settlement events without interpreting the
message, invoking a helper or using a provider. It also records only the native
append-system-prompt arguments and synthetic session path in a private startup
record for each process, including idle and resumed sessions. `complete`,
`finalize`, `replay`, questionnaire answers and helper-looking strings are inert
data. This proves compiled Create-dialog dispatch and startup arguments, not Pi's
interpretation, creator behavior, image decoding, publication, implementation
completion or autostart authority.

From a prepared source checkout, use a **new** absolute synthetic scratch child:

```bash
ROOT=/absolute/workspace/tmp/E0001/T0202/capture-smoke
python3 tools/pivan-harness/tests/fixtures/guided_prompt_capture_rpc_driver.py --prepare "$ROOT"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$ROOT" --workspace "$ROOT/scenario/ws" --instance captureapp \
  --port 15902 --hmr-port 15903 --bridge-port 18902 \
  --source-harness --rpc-fixture guided-prompt-capture --timeout 900
python3 scripts/smoke_guided_prompt_capture.py "$ROOT" --instance captureapp
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop --run-dir "$ROOT/captureapp"
```

Preparation initializes only an empty local Git scaffold/bare origin and one
synthetic literal template. The repeatable scenario uses the actual Create dialog
for General opt-out, literal template plus operator additions, synthetic PNG plus
autostart opt-in, an inert follow-up, and a later ordinary-composer image send.
Fixture setup explicitly seeds the disposable app's remembered autostart preference
Off through its bridge, then asserts the real opt-in gesture; fresh process HOME
alone is not proof of fresh WebView preferences. Native-generated guided and ordinary
source manifests are checked literally for canonical/no-symlink components, intact
inline bytes and independent source ownership. It checks exact payloads and unchanged
workspace/remote Git, no tasks, receipts, Start/delegation requests or worker
sessions. Native provisioning of an empty receipt channel and its
`ready-capability.json` descriptor is allowed, not a ready/Start request. The
scenario checks plain idle and selected Resume without a prompt, crosses the existing
second-precision guided-ID boundary between launches, retains three guided idle actors
until supervisor shutdown, and does not certify the
separate per-session Close UI. The fixture defers initial settlement until the existing post-subscription
`get_state` refresh, so real subscribers are attached without a fixed startup sleep.
Later prompts settle immediately; finite-stream CLI fixtures settle at EOF.
Always run owned `stop`, including after a failed scenario; never retry session-creating
commands blindly. Inspect retained `prompt-smoke.jsonl`, launcher logs and captures
on failure. Captured RPC/DOM/memory plus Git/channel evidence is stronger than a
screenshot for this nonvisual transport contract; it is not visual UI certification.

Private records live at `<run>/captures/<captureSessionId>/request-NNNN.json`,
mode 0600 inside mode-0700 directories, atomically visible without overwrite.
Schema v1 fields are `schemaVersion`, `fixture`, `sessionPath`, `sessionId`,
`captureSessionId`, `requestId` (null if absent), `sequence` (1-based) and the
**complete** `request` JSON object, including supplied image data. A separate
capture-session ID distinguishes process restarts/resumed session paths. Captures
are synthetic/local-only, never committed or uploaded. The marker is specific to
this fixture; launcher source-harness, path/symlink, fresh-instance, environment
and owned-shutdown admission remain unchanged. There is no inherited recorder
switch, arbitrary driver/output path or production recording feature.

Limits: 1 MiB per incoming RPC line, 1 MiB + 16 KiB per serialized envelope,
32 prompts and four envelope-maxima total bytes per capture session, at most
16 capture sessions per run. Overflow, malformed/nonfinite/nonserializable data
and artifact-write errors are rejected, never truncated or silently rolled over.
Failed capture emits an unsuccessful response/error and settlement then exits
nonzero; startup admission failures exit nonzero before RPC. No failure falls
back to publication or a provider. A successful settlement means capture only;
read the actual artifact and independent no-effect assertions before claiming a
successful smoke. Existing publishing smoke above remains independently required
when its behavior is affected.

## File watcher artifact and git metadata refresh

[Workspace browsing](workspace-browsing.md) owns the pure route snapshot and keyed
queue. `services/fileWatcher.ts` supplies typed native subscriptions;
`app/events/fileWatcher.ts` composes cross-feature refreshes. Disposal cancels that
instance's queued callbacks, not a replacement listener or already-started native work.

**Artifact refresh.** Task artifact writes need no agent events. The Rust watcher emits `file-changed` / `directory-changed`; the frontend listener coalesces them (keyed, bounded, so sustained events cannot starve selected-workspace work) and refreshes:

- clean open tabs whose files changed (dirty editor buffers are never touched);
- workspace/task summary when task artifacts change (scanned after the artifact refresh window);
- loaded Cockpit checklist/trace/friction/plan/tech-spec for every path-matched registered session and the live-session fallback, after a 250 ms quiet window, with load tokens rejecting stale completions;
- Git status/diff views when relevant files change.

Content writes to existing files do not reload Files listings; create/delete/unknown paths refresh the affected expanded directory. `artifacts/` has no backup subscription.

**What is watched.** On macOS the watcher uses explicit kqueue vnode registrations (no FSEvents ancestor stream): admitted Workspace files/directories, directory-only catalog topology and live-consumer Git metadata. It never recursively subscribes scratch/generated trees, source checkouts or Git objects; directory interest sees entry changes, not descendant content. Discovery never follows scratch aliases, and Git pointer resolution is limited to configured roots. Non-macOS uses notify with the same explicit plan. Each admitted file/directory costs one descriptor: before registering, macOS budgets the plan plus headroom and may raise Pivan's own soft descriptor limit within its hard limit (handling Finder's inherited 256); impossible capacity fails explicitly rather than observing partially.

**Interest.** `startFileWatcherScope` derives transient interest from the Diff sidebar, open git-diff tabs and active Cockpit Git comparison contexts. The selected task's badge keeps its bounded comparison metadata active even with Git closed; Details, Sources and task cleanup add no ongoing Git interest. The typed `set_file_watcher_interests` command takes `{ workspaceRoot, interests: { gitLive, liveWorkspaceFiles, shallowWorkspaceDirectories? } }` (directories default empty; a stopped/different workspace refuses) and replies `{ previewOnlyFiles, rejectedWorkspaceFiles, rejectedWorkspaceDirectories }` naming omitted candidates. Scratch paths are checked parent-first; existing regular external alias targets become preview-only without registration; broken/escaping aliases are rejected; genuine observer failures reject the command. The frontend reports rejected candidates once per unchanged scope, serializes requests and rejects obsolete ones. Interest changes reconcile descriptor deltas only. Switching or clearing the workspace retires the old owner first; re-selecting the same workspace recovers a stopped observer.

**Shallow `tmp` directories.** Only visibly expanded selected-workspace `tmp` directories in Files → Workspace get shallow interest: exact admitted directory inodes, no content enumeration, no recursive coverage, aliases/foreign paths refused. Events trigger a fresh, coalesced visible-directory read (one active read plus a dirty follow-up), never summary, Git status or harness checks. See [listing freshness](workspace-browsing.md#workspace-listing-freshness-t1694).

**Git surfaces.** Live Diff source freshness is mount/focus/manual-refresh driven, not continuous source observation. Details keeps its last observation until explicit Refresh Git context or a new opening. Metadata/topology changes refresh all live Git surfaces and the selected diff through bounded queues. Partial registration is not success: a failed observation retires resources and emits `file-watcher-failed` (`path` = workspace root, `kind` = diagnostic), shown as an error for the current workspace only. Diagnostics report counts, never file contents.

On macOS, access-time-only `NOTE_ATTRIB` hints are suppressed for admitted regular files and Git metadata, so reading comparison bytes cannot trigger a refresh loop; real writes, replacement, deletion, permission changes and unknown observations still count.

These `.git` paths emit `git-metadata-changed`: `.git/index`, `.git/HEAD`, `.git/packed-refs`, `.git/refs/**`, `.git/logs/HEAD`, and `.git/worktrees/<name>/{HEAD,index,logs/HEAD}`. The frontend debounces them for 1000 ms, then refreshes multi-repo Git status and the selected diff. Other `.git` internals (objects, hooks, config, worktree `gitdir`) and source-file churn are ignored.

---

## On-demand Sources browser

The [Sources browser](sources-browser.md) adds no subscriptions or event routes. Its catalog and shallow directories refresh only from browsing, explicit refresh and successful child mutations. Source tabs reread only on explicit open/revisit/refresh, preserving dirty buffers; ordinary watcher/Pi/global tab refresh does not read source tabs. Source operations never enqueue workspace native sync paths.

## Native git sync

[Frontend Git workflows](git-workflows.md) expose the public refresh/sync commands
used by explicit UI and session event adapters. The Git-local Rust owner coordinates
automatic startup, periodic and watcher cleanup/pull. Sync policy, explicit requests
and fact-only frontend presentation retain their separate owners.

Git behavior needed by the GUI is native and watcher-gated:

- **Settings → Workspace Git → Automatic workspace Git sync** controls Pivan-owned automatic commit/pull/push for the selected workspace. Fresh installations default Off; an upgrade preserves On for the valid previously selected workspace. Choices live locally in app-support `workspace-auto-sync.json`, never in tracked workspace files. Newly selected roots default Off; explicit saved choices win.
- Native initialization records migration before startup/onboarding can persist a selection (including supported RepoHub selection recovery). Malformed/unreadable preference storage denies automatic work and Settings shows an error rather than silently enabling. Repair local storage and use **Reload sync preference**; a save is acknowledged only after atomic native persistence.
- Dev builds additionally require `VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1`, so a dev app cannot consume production sync by default. This opt-in never overrides workspace Off; Settings displays the saved choice and explains the inactive dev gate.
- Pi RPC connect calls `sync_workspace_on_pi_start` to fetch/pull-rebase when safe, but only when native Pi git sync is enabled for the build/launch.
- File-watcher `file-changed` events classify changed paths as harness/control eligible, full-workspace eligible, or ignored when native Pi git sync is enabled. All paths outside the selected workspace—including canonical source clones and app-owned task worktrees—plus the legacy contained `repos/` directory, build outputs, git internals, and other noisy/generated paths are excluded from workspace-level native sync.
- Pi RPC turn completion, error, or disconnect dispatches `flushPendingGitSync`; it calls `sync_workspace_on_pi_turn_done` only when native Pi git sync is enabled and file-watcher-observed pending paths are eligible for native harness/control sync.
- While the native app is running with a selected root, the Rust background owner gives the same safe harness/control cleanup then pull a minimum opportunity to run about once per minute, independently of React mounts, JavaScript timers and WebView subscriptions. A scheduled tick is skipped when native Pi git sync is disabled, no workspace root is loaded, a sync is already in flight, or any relevant native sync attempt (cleanup or Pi turn-done flush) already ran within the last ~60 seconds. The scheduled path reuses the existing native harness cleanup and never broadens the selected-workspace ownership boundary or reviewed-deliverable exclusions. Behind `origin/main` states fast-forward automatically when Git can preserve local dirty files; generated-summary dirt in `README.md` / `epics/*/INDEX.md` can be regenerated after fast-forward. Pivan only warns when local commits, non-`main` state, untracked-overwrite risk, or true content conflicts require operator action.
- Epic-root `epics/E…/notes.md` is authored operational state, eligible for the same watcher/lifecycle/scheduled sync as `epic.md`. Task-local, nested, source and external notes gain no eligibility. Notes content conflicts are never regenerated as generated summaries; normal authored-conflict safety stops apply.
- Native GUI git sync passes only pending harness/control paths. Deleted/missing paths remain valid pending paths so tracked removals can be staged.
- The explicit task-optional [`workspace-publish`](pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740) request may publish approved exact-path maintenance even while automatic sync is Off. It shares managed writer exclusion, not watcher/background eligibility; it refuses unpublished ancestors and never enables or relies on automatic sync to finish publication. Existing GUI manual commit semantics are unchanged.
- This is **automatic workspace sync**, not globally disabled Git or broader source auto-commit. Status/diff inspection, explicit manual commit/push, source worktrees/PRs, agent-issued Git, CLI task publication and external hooks are unchanged. Missing-HEAD inspection errors remain real errors.
- Native selected-root/preference reconciliation gates automatic startup, watcher and periodic work; uiPrefs admission continues to gate explicit Pi requests. Off cancels queued cleanup/refresh; On resumes normal scheduling once. Captured root/revision and request identities reject stale workspace results and queued native requests after the Git lock. Already admitted Git operations finish safely; cleanup rechecks admission before its separate pull. A native skipped outcome is quiet and never treated as successful synchronization. Recorded Git failures remain owner-specific diagnostics while Off; no independent Network recovery timer or badge remains.
- `get_workspace_git_background` is a read-only snapshot; `workspace-git-background` events carry selected root, generation, preference revision, ordered sequence, running/attempt facts and bounded latest outcome. Subscribe-before-read projection rejects stale facts and rehydrates on remount without mutation. The independent frontend stale-process owner consumes eligible native `refreshOpportunity` facts without gaining deletion permission.
- Successful sync clears flushed pending paths and refreshes git status. Failed sync keeps paths pending for retry and surfaces a persistent GUI notification (`notificationPush`). Skipped no-op syncs are quiet.
- Unsafe local-ahead refusal retains the conservative two-tip path eligibility. Diagnostic-only history adds bounded escaped actual commit SHA/title/path context and canonical-path-derived task owners (or explicit unknown/non-task ownership). Explicit and retained-background cleanup display the native cause first; the unrelated watcher/cleanup trigger is secondary, never inferred ownership. Retry thresholds and pending error facts remain intact; network fallback errors retain their original messages in owner-specific Git diagnostics. Existing local-ahead legacy content history requires the [reviewed feature-worktree/PR and primary reconciliation recipe](git-workflows.md#retained-content-publication-and-primary-reconciliation), not automatic operational publication. New retained task attachments (small text included) use ignored primary-workspace artifacts without Git effects; task-content commit production and its close cleanliness prerequisite are retired. Root operational contracts retain their existing eligibility; no deliverable allowlist expansion or automatic migration occurs.

---

## Removed HTTP event names

These legacy names are retained here only as migration references; no supported GUI runtime path emits or accepts them.

| Removed event                                                                                                       | Final disposition                                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `agent-busy`                                                                                                        | Replaced for cockpit by Pi RPC-native turn start (`prompt` send / first RPC activity).            |
| `agent-idle`                                                                                                        | Replaced for cockpit by `pi-rpc:done`, idle, and disconnect handling.                             |
| `task-activated`                                                                                                    | Replaced by `.lock` file-watcher activation scoped to the live registered Pi RPC cockpit session. |
| `session-ended`                                                                                                     | Replaced by Pi RPC close/disconnect cleanup.                                                      |
| `auto-commit-error`                                                                                                 | Replaced by native Pi RPC git sync failure notifications (`notificationPush`).                    |
| `file-editing` / `file-edited`                                                                                      | Replaced by native `pi-rpc:file-editing` / `pi-rpc:file-edited`.                                  |
| `checkpoint-created`, `session-updated`, `files-updated`, `phase-updated`, `agent-awaiting-input`, `agent-retrying` | Retired stale integration events.                                                                 |

---

## Dev bridge smoke control

For manual/agent-driven smoke tests, Pivan exposes a local HTTP bridge that emits Tauri events into the live app. Dev builds enable the full bridge by default. Production builds expose a narrow capture-only endpoint by default for app-owned screenshots; full production UI-driving commands still require explicit opt-in with `PIVAN_SMOKE_BRIDGE=1`. Use the bridge to open cockpit, create Pi sessions, send Pi input, dispatch Redux setup actions, and capture targeted Tauri window screenshots. See [dev-bridge.md](dev-bridge.md).

---

## Test coverage

Moved to [evidence](evidence/integration-event-sources.md#test-coverage).
