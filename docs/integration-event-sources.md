# Pi RPC, File Watcher, and Native Git Event Sources

**Purpose:** entry guide for Pivan's event sources, and the Pi RPC event contract. Read this introduction and [Unsupported runtime paths](#unsupported-runtime-paths) for any integration work, then only the guide for the source you touch:

| Work on                                                                                            | Read                                                                  |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Pi RPC events, run settlement, wake/network recovery, bundled Pi compatibility                     | The sections below                                                    |
| Task assignment, guided Create receipts, publication, handoff, successors and their smoke fixtures | [Guided publication and handoff events](guided-publication-events.md) |
| File watcher refresh, the Sources browser, native Git sync                                         | [Watcher and native Git sync](watcher-native-sync.md)                 |

The [quickstart](pivan-overview.md#behavior-routes-and-code-evidence) selects sections within these guides. Cross-cutting or uncertain ownership expands conservatively to the full relevant contract. Current source and tests prove implemented mappings, never permission to change intent or opt-in boundaries.

Pivan's core workspace and session data sources are:

| Source                | Transport                                                                                                       | Purpose                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pi RPC subprocess     | Tauri `pi-rpc:*` events from native Pi stream adapters                                                          | Pi session activity, session status, edit/write tool-result diffs, question UI                                                                                                          |
| File watcher          | Tauri `file-changed` / `directory-changed` / `git-metadata-changed` events from `src-tauri/src/file_watcher.rs` | Open-tab refresh, workspace/task summary refresh, task artifact refresh, `.lock` task activation for live Pi RPC cockpit sessions, git status/diff refresh after commits/branch changes |
| Native git operations | Tauri commands from `src-tauri/src/git_ops.rs`                                                                  | Pull on Pi connect, commit/push on Pi lifecycle flush, manual commit/push, persistent failure notifications                                                                             |

User gestures remain the only source of UI intent actions such as active tab changes, cockpit visibility, sidebar selection, and live Pi session selection. Review submissions from the cockpit are sent as normal Pi RPC prompt input and are also recorded as visible Pi RPC user-input activity for the session.

The optional [Claude Code subscription integration](claude-code-subscription.md) runs as a pinned provider inside Pi and is model transport only, not a GUI event source or tool executor; it restores no unsupported path below.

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

The HTTP-era event names `agent-busy`, `agent-idle`, `task-activated`, `session-ended`, `auto-commit-error`, `checkpoint-created`, `session-updated`, `files-updated`, `phase-updated`, `agent-awaiting-input` and `agent-retrying` are neither emitted nor accepted. Their replacements are Pi RPC turn start/`pi-rpc:done`/disconnect handling in the cockpit, `.lock` watcher activation for task assignment, and `notificationPush` for native Git sync failures.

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

Native Pi RPC emits GUI-internal Tauri events through the stream workers in `src-tauri/src/pi_rpc_ops/live_process.rs` and the projection in `src-tauri/src/pi_live/events.rs`.

Pi session naming follows the RPC state contract: `set_session_name` persists a proposed initial or operator-requested name, and `get_state.sessionName` confirms the value projected into Sidebar/Cockpit tab labels. Successful resume, switch, new, clone, fork, and rename responses trigger an authoritative state refresh. Task inference and Kanban metadata continue to own association/routing facts but cannot overwrite an existing resumed Pi name; unnamed legacy sessions are assigned and persist a generated `Pi N` default.

| Tauri event                                                                                                    | Source                                                                         | Frontend handling                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-rpc:status`                                                                                                | RPC connection/status changes                                                  | Pi session connection state; `disconnected` means the worker is gone: it reads **ended** and its cockpit session facts clear. Backend `idle` is advisory during the RPC run; `agent_settled` owns normal settlement. |
| `pi-rpc:agent-start` / `pi-rpc:agent-end`                                                                      | Pi `agent_start` / `agent_end`                                                 | Starts or keeps the canonical run active. `agent_end` records low-level completion/retry state only; it never closes the turn or emits Idle.                                                                         |
| `pi-rpc:text` / `pi-rpc:thinking` / `pi-rpc:tool-use` / `pi-rpc:toolcall-update` / `pi-rpc:tool-output-update` | First activity and live stream updates in a run                                | Ensures Pi session running state. Tool-argument previews are emitted immediately, then at bounded accumulated-byte intervals; accumulated tool output replaces the live preview until final tool result authority.   |
| `pi-rpc:queue-update` / `pi-rpc:progress` / `pi-rpc:compaction-start` / `pi-rpc:compaction-end`                | Queue, retry, summarization retry, extension diagnostic, and compaction events | Records bounded progress/status facts while keeping the run active until settlement, abort, error, or disconnect. Compaction end is not a whole-run terminal event.                                                  |
| `pi-rpc:done`                                                                                                  | Pi `agent_settled`                                                             | Flushes stream projections, sets Pi session idle once, refreshes stats/state, and triggers turn-done git sync.                                                                                                       |

Quiet-run reconciliation of a missed settlement (correlated read-only `get_state` probes, bounded attempts, manual-recovery diagnostic on exhaustion, never a restart or replay) is owned by [Session event workflows](session-event-workflows.md#streams-and-quiet-settlement); only explicit complete inactive evidence recovers a run, and active questions, tools or compaction stay nonterminal.

Thinking changes are session facts. `thinking_level_changed` requests a
bounded originating-session state refresh without establishing a turn or navigation.
Successful set/cycle thinking and model commands reconcile effective state; wrapped
`cycle_model` data includes both model and clamped thinking. `get_state.thinkingLevel`
is authoritative; global `get_settings` and capability lists never publish it. The
legacy thinking setting alias preserves request IDs and uses the same live command,
not global storage. The dedicated picker uses the originating model's capabilities;
`/settings` is user-owned App Settings navigation, not an RPC event.

## Keep-awake status

`keep-awake:status-changed` is a payload-free native invalidation when the enabled,
holding, lid or error value changes. The toolbar subscribes before reading
`get_keep_awake_status`, refreshes on this event and does not poll. The event
changes no UI selection or Pi/session state. See the [preference contract](preferences-diagnostics.md#keep-mac-awake-while-sessions-run).

## Response delivery measurements

The native raw-receipt adapter publishes additive `response_measurement` facts before preview/frame coalescing, without changing JSONL framing, event order, run liveness or settlement. [Response measurements](response-measurements.md) owns definitions, ownership and limits.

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
| Assistant failure; retry start/exhaustion                                   | Await authoritative settlement/recovery. The first connection error stays visible; later connection errors and retry details go to Debug. Other failures stay visible.                               |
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
The `wasted-tools` prompt emits one failing call per Wasted tool calls kind plus expected
non-zero exits, for Indicators widget smoke.

This is protocol-fixture evidence, not a reconstruction of an unavailable incident log.

## Wake and connectivity recovery

Native system-wake and network-restored hints reconcile all open live sessions,
including inactive tabs, independently of lifecycle journaling and frontend quiet
probes. Display wake, focus and timer gaps are not system-wake signals. macOS
NWPathMonitor availability is a hint, not proof of provider reachability; initial
availability does not count as restoration. Network.framework is weak-linked and
availability-guarded; systems without NWPathMonitor retain system-wake reconciliation
without connectivity-restored hints.

Typed input authorizes a run, and so does a message Pivan delivers that starts a
turn: a session event, app notice, or coordinator, Duty or operator message. A
delivery into a running turn leaves that run's recovery unchanged. An
already-authorized run waits at authoritative `agent_settled` when its last
assistant failure is an unambiguous transport failure. That last failure decides:
an earlier one of another kind does not end recovery. DNS, socket, connection,
fetch, WebSocket error or idle timeout, premature stream and SSE header failures
qualify across providers; relay retry-count wording is not permission denial.
Server WebSocket close codes, HTTP errors, auth/quota/configuration/policy failures,
stderr, tool/command timeouts, completed work and Pi retry-in-progress do not qualify.

Waiting has no time or attempt limit. Wake, path restoration or a successful
provider-host lookup can admit a check while the path is available. A transient
continuation failure returns to waiting: a fresh signal and a 15-second to
five-minute exponential backoff gate the next try. A real offline-to-online transition
can reset the backoff. Duplicate signals coalesce into one in-flight check or prompt
per session. Model progress ends an outage; a later outage can recover independently.

While sessions wait, the app uses the system resolver off the main thread with a
short timeout, one scheduled lookup per host. The interval grows from 15 seconds to
five minutes and resets on wake/path events. The host comes from the bound model's
`baseUrl`, or `api.anthropic.com` when Claude Code reports no network URL (including
its `process://claude-code` identifier). Local addresses
and models without a host rely on events. Lookups send no HTTP, TLS, credentials or
feed events. A cached DNS answer is a hint, not proof the provider can be reached.

Before every write, a correlated complete inactive `get_state` and the same native
handle, exclusive leases, generation, history and model must still match. Task
sessions also need the original native channel and the same run with `runState`
`running`, whatever its working substate, outside the Done and Cancelled lanes,
with an In progress checklist, clear Stop/Pause and no selected human gates. Manual
input, Stop, closure, identity/configuration changes, questions, queued input and
non-transient failures invalidate pending recovery. Recovery reads never displace
frontend attachment.

The uniquely correlated **Automatic connection recovery** prompt uses the same
process, history and model; it does not replay the original prompt or tools, record
operator consent or start a task. An uncertain or refused write is reconciled with
a bounded read, never blindly resent. Lost ownership, dead transport or unresolved
acknowledgment uses manual fallback, not a replacement process. See the [Session event
projection](session-event-workflows.md#streams-and-quiet-settlement) for status and Debug.

Provider-free app assertions use the [wake/network fixture](dev-bridge/session-fixtures.md#wake-and-connectivity-recovery).
Native notification tests compile with `-framework Cocoa -framework Network`; they
post only isolated in-process notifications, never request host sleep.

## Pi RPC conformance matrix (current bundle)

Pivan's bundled Pi runtime is `@earendil-works/pi-coding-agent` 1.11.0. GUI RPC sessions execute that bundle only on Pivan's [bundled Node](installer.md#bundled-node); Node `>=22.19.0` is enforced by readiness/runtime diagnostics before a bundled session starts.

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

For successful `edit`, `diffPayload` is built from Pi's own `tool_execution_end.result.details.diff`, not from a parent-side filesystem preimage read. These hunk/context models use `source: "pi-rpc-tool-result-diff"`. `write` uses the file-edit finalizer path and records write/new-file ranges. The payload travels on the `pi-rpc:tool-result` event, and the Session feed renders it inline under the tool call; there is no separate edit event or store. Deletion diffs are shown only when the Pi edit/write pipeline emits a truthful before/after payload (before non-empty, after empty); shell `rm`, watcher-only deletes, and non-Pi paths are intentionally unsupported.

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
separate observation bases are described in [response measurements](response-measurements.md#completed-tool-duration).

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

## Current bundled Pi compatibility

The bundled lockfile owns the exact Pi, parser and Claude Code pins. Mermaid rendering
uses `lovely-mermaid` (Apache-2.0).

| Bundle behavior                                            | Pivan behavior                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening a session by absolute path                         | Resume opens the original in place. Without a custom session directory, New, Fork and Clone use the recorded working directory’s default folder even if the original was stored elsewhere. The Resume picker searches the session tree, not just the original folder. Guided Create receipt identity stays with the original session. Pivan does not add `--session-dir`. |
| Session replacement and warnings                           | The catalog publishes the session’s current name and identity from `session_start`. RPC stderr lines prefixed `Warning:` are diagnostic, not terminal, and do not appear in the feed.                                                                                                                                                                                     |
| Built-in extensions and image API                          | `--no-extensions` keeps built-in codemode (including its `reachesTools` and pending-namespace behavior), MCP, tool search and llama.cpp off; Pivan loads only its explicit extensions, each once. Pivan does not consume either OpenRouter image API.                                                                                                                     |
| Model catalog and system-prompt model section              | Pivan reads `get_available_models` as untyped JSON by exact `provider`/`id` and ignores extra fields such as `label` and `rank`; saved model refs are never rewritten or fuzzy-matched. The tool-wording override changes only tool guidelines, so Pi’s `model` prompt section is untouched.                                                                              |
| Default tool wording and guard                             | Pivan removes read steering and describes edit/write without hiding tools. With `npm run bundled-pi:prepare`, Vitest checks the reviewed upstream contributions and the rendered prompt, including Pi’s bash rule. The guard checks path inputs independently of Pi’s glob implementation; tool-result details pass through unchanged.                                    |
| Windows shell transport and updated dependency glob limits | Pivan does not consume Windows `getShellConfig()` or pass `--models` glob filters. macOS launches are unchanged.                                                                                                                                                                                                                                                          |
| Prompt queuing, skill loading and provider updates         | The first idle prompt starts a run; a same-tick second prompt queues in Pi. RPC acceptance is not settlement. Skill discovery and saved preferences retain their existing paths. Only an explicit saved `streaming` or `idle` choice permits cache warming. Offline probes do not prove live retries or provider availability.                                            |
