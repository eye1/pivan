<a id="shared-response-delivery-indicators-t1203"></a>

# Shared response delivery indicators

Session's CLI status bar retains `ResponseMeasurementIndicators` beside its left
status label and `SessionIndicatorSet` on the right, with unchanged model/settings,
context, turns, cost and Elapsed interactions. Cockpit Indicators has compact statistics with a timing donut/legend, not a live-status row. Its `general`
tab identity and widget grid/inspection are unchanged. Cockpit consumes originating
RPC-session selectors; it never ingests or owns measurements.

<a id="hint-and-detail-presentation-t1530"></a>

## Hint and detail presentation

Incidental hover hints are short authored explanations, not clipped definitions.
Indicators retains concise metric/timing hints, but no Measurement details or Timing
details disclosure or replacement help control. Measurement definitions and
coverage remain documented below.
Response delivery chips similarly open their full definition deliberately, retaining
live BPE versus final provider-usage distinctions and the full execution identity.
No calculation, eligibility, refresh, saved/current-connection lifetime or unavailable
versus zero semantics change. Numeric updates do not announce help on every tick.

## Observations, not provider benchmarks

- Native stdout reads timestamp arriving bytes with `Instant`, before JSONL
  parsing, tokenization, tool-preview accumulation or frontend batching. All records
  already available in one underlying read share that receipt; a fragmented record
  uses its final bytes' receipt. Local work between buffered lines is not delivery time.
  The selected Pi runtime (verified on 1.5.0)
  emits `turn_start` before request preparation; this is the observation start.
  Assistant `message_start` may occur only when provider streaming starts and is
  used for correlation, **not** to discard first-output wait.
- `Live N tok/s` counts only matching `text_delta` text using offline
  cl100k BPE (`tiktoken-rs` 0.7, MIT). Its bundled vocabulary requires no runtime
  downloads. Different model tokenizers, hidden reasoning and fixed-block boundaries
  mean this is an approximation, never an exact provider token counter. Only one
  UTF-8-safe 4096-byte block is retokenized; sealed blocks retain counts, not content.
  The recent window is five seconds of eligible output time with 100ms cumulative-count
  buckets (at most 53 samples including the baseline). Matching `text_start` opens timing;
  `text_end` closes it on the same native receipt clock. Time before the first chunk and
  within-block silence count; gaps between blocks, thinking and tool arguments/execution do not.
  Block indices prevent overlap/repeated boundaries from adding time. Missing, unmatched or
  backwards boundaries invalidate the text estimate rather than infer an interval.
  While eligible output is active, silence ages/decays the numerator; neither
  final provider usage nor repeated accumulated tool previews enter it. The Session
  CLI shows Live only when this numeric estimate is available, including valid or
  rounded zero during silence; it never shows an empty `Live —` chip.
- No Last chip, disclosure or empty slot is projected, even when numeric
  Live is unavailable. Completed text token counts and matching positive text
  start/end intervals remain collected independently for compatible saved-summary
  recovery, not the corrected Indicators Output denominator. Initial wait before
  text_start, thinking and tools are excluded from Live; text-start-to-first-chunk
  wait is included. Provider-combined output is never substituted. Thinking-only attempts provide neither a text rate nor a
  First sample; tool arguments can establish First without text throughput.
  Wait and First remain independent. The last-output receipt remains an internal
  fact; no Gap badge or tooltip is projected either. A group with no current labels
  or valid execution timer renders nothing; execution-only groups retain Executing.
- `Wait` grows through thinking until the first supported nonempty text/tool-argument
  delta; `First` then freezes. Thinking and empty starts do not count. The retained last-output time remains available to the
  completed measurement model but is not presented as a live gap. Receipt-calibrated
  frontend display ages add to native relative offsets, never subtract epochs from
  native clocks. Backwards or greater-than-60-second extrapolation is unavailable
  until new facts. This conservative suspension bound is not a provider timeout.
- Tools, retry backoff, questions and compaction invalidate the active observation.
  Only a credible subsequent `turn_start` restarts it. Tools/Retrying/Compacting
  replace current rates, not a fabricated zero. Generic retry is not rate limiting;
  the existing native diagnostic classifier supplies the explicit rate-limit flag.

Same-millisecond or upstream-buffered receipt can provide no positive interval, so its
rate is unavailable, not padded, capped or claimed as provider generation speed. A
measured positive empty text block is known zero; missing evidence is not zero. Each
block's token count is sealed separately, using the existing bounded estimator.

## Identity, ownership and ordering

The pure domain accumulator accepts supplied times and tokenization. The native
adapter recognizes the existing wire shape, correlates assistant identity (timestamp,
then message/response ID) and projects only typed numeric/state facts. It does not
forward output text or arbitrary provider metadata. Duplicate finals cannot change
elapsed duration; a correlated late final usage may fill a missing count once.
Error/aborted/incomplete attempts never replace the last completed result.

Measurement facts travel as additive `response_measurement` progress payloads.
Streaming snapshots are latest-only in the existing frontend frame/16ms buffer,
with original receipt calibration and immediate boundary flushes. Every native
countable delta is observed, including a trailing burst packet before silence. Session event
routing publishes one measurement action without setting run phase or settling.
Redux owns one transient observation per connected session; history/clear cannot
create measurements, reconnect/removal/identity replacement discard them. Same-native
frontend reset reads the existing native owner at the attachment cut without recounting
or loading disk state over live contributions; the native generation and sequence
preserve identity and ordering. Sequence
checks reject stale facts. The sibling selector avoids status-snapshot cache churn.
Live observations remain transient. The separately bounded numeric session summary below
adds local metadata persistence, not a provider request, telemetry upload, retry or navigation.

The shared indicator child owns only a 250ms presentation clock. Intersection and
page visibility stop it for hidden docks/windows; clocks never dispatch provider
facts. Both status regions wrap; labels retain units/approximation and tooltips
explain bases. There are no per-tick live-region announcements.

<a id="live-tool-execution-timer-t1268"></a>

## Live tool execution timer

Session's left-hand status region also shows one `Executing Ns` timer, even when model
measurement facts are absent. When both are present, execution precedes the response
measurement labels in DOM and visual reading order; measurement labels retain their
existing relative order. Session Redux retains the first frontend receipt of
confirmed `tool_execution_start` per tool ID independently of transcript timestamps.
The selector chooses the earliest still-executing receipt (tool-ID order breaks ties).
Argument preparation and output-only receipts never start a clock; output and
duplicate starts never reset one. Success/error results remove the exact tool,
switching to the next oldest or hiding the timer when none remain. Completed IDs
reject late starts within the run. Terminal/reconnect/session-identity changes
clear live facts; history, clear and retention do not reconstruct execution timing.

The shared visibility-aware presentation clock never dispatches or changes liveness.
Elapsed seconds are nonnegative frontend-observed wall time, not CPU/provider compute,
whole-turn elapsed or detailed historical tool duration. Tooltips identify the chosen
tool and this basis. Feed tool rows have no live timers and no time-based STALE state;
actual running/streaming/result/error routes and AI Trace inspection remain intact.
Existing model-rate formulas and completed timing statistics are unchanged.

<a id="completed-tool-duration-t1440"></a>

## Completed tool duration

Completed tool rows prefer Pi 1.5.0 `durationMs`: monotonic elapsed time around the
tool's `execute()` call, including thrown failures but excluding argument preparation
and before/after hooks. The raw execution-end event and persisted toolResult message
carry the same optional field. Tool validation/blocked calls may omit it. Only finite,
nonnegative safe JSON numbers are accepted; zero is meaningful, not missing.

Existing live-result and compact/history projections retain an optional basis.
Without valid native timing, the existing observed preparation/start-to-result
interval remains the fallback; missing/backward clocks remain unavailable. The
Longest lasting tool calls tooltip and optimization evidence identify native versus
observed timing; neither means CPU time or model time. Legacy retained durations
remain observed. Hydration can improve observed timing to native, but cannot downgrade
retained native evidence. Duplicate result representations contribute once to timing.

This does not backdate live executing timers, sum parallel durations into session
wall-clock totals, replace response measurements, alter ranking thresholds or change
cost accounting. History reads preserve original transcript bytes. Synthetic fixture
smoke proves mapping/presentation, not real execution latency or installed adoption.

<a id="numbers-only-session-statistics-t1223"></a>

## Numbers-only session statistics

**Layout.** Indicators (not the compact Session status bar) shows metrics in compact three-column tracks: Cost/Cache hit/Calls, then Avg first/Output/Nohup calls, then optional Compactions and Operator replies (sharing a row when they fit). A coordinated timing region centers reported Total in a five-category donut with the legend Model wait → Model stream → Tool execute → Operator wait → Unknown. Regions sit side by side when wide and reflow as whole regions when narrow; values stay on one line. Operator wait appears only in timing. Total first, Response, measurement-coverage counts, pending annotations and Retries/Failures are collected but not rendered. Short hints are available on pointer/focus, without per-tick announcements or a storage-status caption.

**Definitions.**

- **Calls**: distinct observed response attempts, including pending work.
- **Avg first**: known request-preparation-to-first-text/tool-argument waits (including preceding thinking) divided by their count. Old any-output samples never enter it. Below an hour it shows tenths (`37.6s`, `1m 08.4s`), from an hour whole minutes (`1h 00m`); measured zero is `0s`, none measured is `—`. Total first-output wait is a subset of model-response time, which stops before tools, backoff, questions or compaction and is not session elapsed time.
- **Output**: the aggregate tok/s of all measured non-thinking output (text plus raw tool-call arguments), as a ratio of sums, never a mean of call rates: 60 tokens over 3 s plus 40 over 1 s is `(60 + 40) / (3 + 1) = 25 tok/s`. Thinking, model wait and tool execution are excluded; it covers accumulated live measurements, not the whole saved transcript. Unmeasurable output is never counted as zero.

**Output basis.** For **Claude Code**, the pinned producer stamps each upstream SSE chunk on receipt (`streamTiming: { basis: anthropicSse, receivedMs }`), so identified text/tool streams can give an **approximate upstream-stream rate** (`upstreamChunks`); without these facts Output is `—`. **Other identified providers** use native chunk receipts (`nativeChunks`). Missing or uncorrelated provider identity is `unknown` and unavailable. The basis is `modelOutput.rateBasis` (`upstreamStream`, `nativeDelivery`, `generationUnavailable`, `unknown`), decided from the identified assistant start and validated source facts, never from labels or plausibility; a basis change starts a fresh, explicitly partial epoch without resetting Calls, First or Live.

**Measured population.** Per content block, tokens present at the first nonempty receipt are excluded, and the remaining bounded cl100k estimate is divided by the first-to-last receipt interval (estimates 5 at 1000 ms, 9 at 1500 ms, 15 at 2000 ms give 10 tokens / 1 s). Single-chunk or same-timestamp blocks contribute nothing, so no eligible interval shows `—`; several deltas from one upstream chunk cannot manufacture an interval, while source-tagged chunks keep their real interval even when batched later. There is no cap, padding, smoothing or minimum duration, so closely spaced receipts can give high rates. Reliably observed failed/cancelled/interrupted output counts; repeated finals or late usage never recount. Broken boundaries, identity, backwards time or incomplete population invalidate the affected epoch; for qualified upstream streams a temporarily negative estimate is excluded (tokens and time together) rather than clamped. An unchanged trustworthy estimate over a positive interval is known `0 tok/s`.

**Sampling and storage.** The existing 10-second visibility-aware sampler samples the token/time pair and its basis together; render batching and phase clocks do not change it. DEV builds expose `data-output-tokens`, `data-output-receipt-ms` and `data-output-sampled-at`. Output decode pairs are runtime-only: legacy/restored histories give `—`, never an old-arithmetic fallback, and same-native attachment can reuse a validated snapshot. Counters update at semantic boundaries without history scans; the latest 200 numeric records are kept in a FIFO, and eviction never subtracts lifetime totals. Retry ordinals deduplicate within a cycle.

**Persistence.** Native `response-measurements/v1/` holds versioned atomic numeric snapshots keyed by a SHA-256 of transcript path, workspace and session-header ID. Text-only rates use envelope v3 in `<identity-hash>.text.json`; the legacy `<identity-hash>.json` is left unchanged and read only when the v3 file is absent. Corrupt or unsupported data stays unavailable and is never overwritten. Only explicit saved-session associations restore snapshots, after validating paths, schema, bounds and consistency; unsaved sessions get no invented history. One native worker serializes restore and coalesced writes; epoch checks reject stale restores, and a pending attempt saved at shutdown becomes incomplete on reopen. New/switch/fork identities stay isolated; clearing activity keeps statistics; deleting a provider session leaves no reconstructed summary. All counts are observations since collection began.

<a id="recorded-nohup-calls-t1534"></a>

## Recorded Nohup calls

Nohup calls counts unique recorded Bash tool identities whose string `command`
contains the case-sensitive bounded marker `(^|[^A-Za-z0-9_.-])nohup(?=$|[^A-Za-z0-9_.-])`.
Repeated markers in one command count once; different IDs with the same command
count separately. Absolute paths and quoted mentions count; `NOHUP`, `my_nohup`,
`nohup-helper` and `nohup.log` do not. This is command-input evidence, not proof of
execution, success, a background job, its duration or its running state.

Only available selected-session input is inspected. Final input takes precedence
over streaming previews; streams must decode to an actual string command. Results,
output and display summaries never establish a match. Frontend compaction tags the
existing complete command detail with provenance; retained and hydrated copies use
the same canonical identity. Untagged legacy compact inputs, missing/malformed input
and incomplete JSON remain unknown without eager hydration or new IO. Clear/reload
replaces this observation rather than preserving a lifetime counter.

Full-session coverage is always unknown: saved activity is a bounded tail with no
completeness flag. The concise hint states this, including unavailable inputs when
present. A positive number is the known available match count; no proven match with
unknown inputs renders `—`, while known empty available activity renders `0`.
Missing selected-session data also renders `—`. Only a positive count is a native
button: it explicitly inspects the most recent proven exact ID through existing AI
Trace. Previous/Next stays unfiltered; new activity never pins automatically.
Session/path/history-generation guards reject obsolete gestures. There is no replacement Measurement details UI.

<a id="session-wide-cache-hit-rate-t1320"></a>

## Session-wide cache hit rate

Indicators shows **Cache hit** immediately after Cost; the compact Session bar
is unchanged. It is `100 × cacheRead / (input + cacheRead + cacheWrite)`, using Pi's
`get_session_stats.tokens` aggregate recorded usage for the selected session,
including available saved usage on resume. Here `input` is uncached input; output
and `tokens.total` are excluded. This is a ratio of session token sums, not an
average of per-call percentages or the fraction of requests that hit a cache.

Snapshots replace totals with Cost at existing connection, session-change,
completed-step (assistant message/thinking end and tool result) and settlement
refresh boundaries, including while a multi-step run remains active; this is not
a streaming counter. All three components must be
finite nonnegative numbers and their sum finite. A positive denominator with zero
cache reads shows **0.0%**; missing/invalid usage or a zero denominator shows **—**.
The focusable pill has a concise cache-input hint; the formula, basis and refresh cadence remain documented here.

Usage is one transient Redux session fact, independent of display-activity clearing
and native call-statistics retention. Pi session ID/path checks reject known foreign
stats; the native stats adapter preserves Pi identity separately from the outer
RPC transport identity. Identity changes and disconnect clear availability
until matching stats arrive. The Redux path guard also rejects a late old-path callback after a resume
path update. Workflow disposal prevents late publication. Older/missing usage stays
unavailable rather than fabricating zero or deriving cache counts from cost.

Unlike Calls/Output and saved native timing summaries, this percentage covers Pi's
available recorded session usage, not "since measurement collection began". It
neither proves complete provider accounting nor measures cache effectiveness as a
provider benchmark. No extra polling, provider requests or persistence are added.

<a id="saved-session-compactions-t1339"></a>

## Saved-session compactions

Indicators groups **Compactions** with the scalar metrics, before timing, only for a known positive integer;
zero, invalid and unavailable evidence adds no entry. The compact Session bar and
all existing measurements/storage badges are unchanged. A concise saved-session hint
remains; lifetime and snapshot freshness are defined here, not in an inline disclosure.

The total counts distinct successfully persisted manual and automatic structural
`compaction` IDs throughout the exact selected Pi session file, including retained
tree branches and previous connections/reopens. Failed/cancelled attempts, retry
without a new entry, display status text and activity retention do not contribute.
Successful compaction end requests the existing read-only snapshot refresh, even
when automatic recovery continues the run. Snapshots replace totals; duplicate end
receipts never increment or settle work.

Native projection streams metadata without transferring transcript bodies, validates
the version-3 session header against Pi's stats identity and requires complete readable
JSONL. Partial/malformed/foreign/unsupported evidence is unavailable, never a partial
total. Reads are bounded to 64 MiB per file and 8 MiB per line; over-limit histories
hide the counter. A worker-local scalar cache reuses unchanged file observations and
invalidates on append/truncation/replacement metadata, rechecking file identity and
metadata before publication. No transcript mutation, provider request, polling or
second persistence store is added.

The independently validated Redux scalar uses the existing Pi ID/path correlation
plus current path/restoration/disconnect guards. Legacy stats without the field hide
the pill; count validity does not depend on token-usage validity. Connection,
session-change, completed-step, successful-compaction and settlement snapshots
refresh this observation; it is not a continuously live counter.

<a id="saved-session-operator-messages-t1487"></a>

## Saved-session operator messages

Indicators groups **Operator replies** with the scalar metrics, after Compactions when present, only when
`sessionUserMessageCount - 1 > 0`. The optional wire scalar is raw **U**, the count
of distinct saved `type: message` entry IDs with `message.role: user` across the
entire selected file, including retained branches. Only the shared pill subtracts
one assumed initial prompt, for every session type including plain Pi. This is an
arithmetic proxy, not human-origin attribution: automated user messages count too.
Text, image-only, multiblock and serialized questionnaire answers each count once
per saved message, not per text block, image or questionnaire field. Extension
answers without a saved user message do not count.

This scalar shares the bounded read-only native scan/cache and snapshot refresh
boundaries described above for Compactions. It does not use active-branch Pi totals,
bounded display history, Calls, optimistic frontend increments or new polling.
Clearing/trimming display history and compaction do not reset the saved total.
Malformed message envelopes make this new scalar unavailable without changing the
existing compaction projection. Missing/invalid/unavailable or legacy omitted values
hide the pill; only safe nonnegative integers are accepted. Current Pi ID/path and
Redux path/restoration/disconnection guards reject stale/foreign snapshots; duplicate
refreshes replace, never accumulate. Reopen and same-native UI recovery obtain new
authoritative matching saved snapshots rather than persisting a second counter.
Selected saved-session startup requests a new state/stats snapshot **after** history
and preference restoration completes; startup snapshots rejected during restoration
cannot be the only observation. This also applies to a fresh app/native process.

<a id="current-connection-exclusive-timing-totals-t1292"></a>

## Current-connection exclusive timing totals

Idle, Model wait, Model stream and Tool execute remain canonical session Redux facts,
shared through a sibling selector and a pure supplied-clock transition/projection.
They use frontend-observed wall-clock application boundaries (the same reducer
Date.now basis as stream updates and confirmed tool receipts), not native relative
offsets or provider/CPU compute. Accepted response measurements can establish
wait/first output at application time, but do not change native statistics, run
liveness or Session status. Buffered measurements keep their original receivedAt
for rate/Wait/First calibration only; replaying that earlier receipt into phase
accounting would falsely signal a backwards clock after stream publication.
Batching latency is not provider timing precision, and consecutive batches never
backdate phase transitions across already-applied facts. No transcript scans or
hot-path IO are added. Streaming snapshots/chunks do not accumulate again within the same phase.

- Idle counts completed connected operator waits only. Initial connection
  readiness is excluded. Settlement/abort starts a pending between-run wait, committed
  once on the next canonical run. The user-input activity receipt records intent,
  not a correlated accepted RPC response, so it is not itself a completion boundary.
  An actual question commits only on its matching answer; replacement/unmatched answers
  discard pending portions. Confirmed tool overlap contributes tool time, not Idle.
  Current/open and final unanswered waits remain excluded even after disconnect/error.
  Silence and terminal errors are not idle evidence.
- Model wait includes known pre-output/post-response waits during an active run,
  explicit retry/backoff and compaction. Unknown progress pauses observed coverage.
- Raw compatible Model stream starts on nonempty text, visible thinking/tool arguments or a validated
  native first-output observation, and includes silent gaps until response end.
  Empty output-start metadata, tool preparation without output and history do not count.
- Tool execute uses confirmed execution receipts only. Parallel tools count one
  wall-clock union; exact duplicate starts/results and completed IDs cannot reopen it.
  Actual execution takes precedence over a question, then question wait takes
  precedence over compaction/ordinary model phases. Tool-output previews alone never
  establish execution, even though Session's existing liveness projection may use them.

Semantic boundaries settle the preceding known category once; Idle portions remain
bounded pending facts until explicit completion, never a projected live delta. A local
visibility-aware timing-only sampler projects other current live phases; it dispatches nothing.
Routine presentation refreshes have a 10-second minimum interval, independent of
fact collection, checkpoints and the separate Session response indicator clock. Parent/token
updates retain a leading deadline and latest trailing inputs. Phase transitions, each completed
LLM attempt (including calls inside an active run), confirmed tool completions, retries,
terminal boundaries and identity replacement refresh immediately. Active pointer/focus disclosure
defers routine sampling until 10 seconds after dismissal; semantic boundaries still update it.
Hidden/offscreen views suspend timers and catch up once on return, without replaying ticks.
Hidden tabs continue known wall time without completing an open operator wait. Backwards/nonfinite clocks cannot create negative/NaN totals;
backwards boundaries discard uncertain live coverage rather than recounting it.
Disconnect discards pending Idle and settles/freeze-stops other extrapolation. Reconnect and actual saved-session path
replacement begin a fresh live epoch; explicit Resume restores validated prior numeric coverage
once without losing observations received during load. Initial path association, history reload,
transcript clear/trim preserve the current epoch. Normal settlement/abort stops model/tools, discards any
unanswered question and begins a fresh pending connected between-run wait; terminal
error discards pending Idle and is unmeasured until credible new facts.

Total and Session Elapsed share the complete applicable first-to-last credible activity
span, independent of the bounded restored display history. Native history computes
its additive range before the <=400-entry tail in the existing read pass, respecting the
selected branch and inclusive cutoff. Original wall-clock provenance excludes physical
line-number fallbacks. Invalid/reversed or ambiguous ranges and legacy missing companions
remain unavailable, never falsely session-wide. One Redux session owner preserves its start
across presentation clear, advances its end at accepted live activity boundaries, and rejects
obsolete identity/connection/request publications. A fresh RPC handle, frontend attachment
or explicit post-native-restart Resume reconstructs it from original history; full restart
still starts blank until explicit Resume. Formatting retains unbounded hours. This is an
activity wall span, not continuous uptime, provider work or a sum of measured phases. Cost keeps the existing snapshot and
two-decimal dollars. Phase totals recover from lightweight `session-timing/v1/` native
snapshots, separate from response-measurement statistics and Pi transcripts.
The writer uses envelope v2 with an optional validated stream-only thinking/text/argument
split on the same identity/revision/cut; strict v1 remains readable as coarse-only history.
They are not historically backfilled and may differ from both this activity interval
and restored native call statistics. Exact canonical transcript/workspace/header identity,
live-handle observed association/epoch, per-read lease and on-disk revision checks fence
restore/writes. Unsupported, corrupt, oversized or unavailable storage is diagnosed,
not overwritten or treated as measured zero; normal session operation remains available.
New/forked identities do not inherit their parent's timing. The narrow
[same-native UI-reset exception](frontend-reset-recovery.md) retains only captured
numeric observations for matching RPC/path/native-generation identities. Semantic
changes and an independent one-second local capture cadence share the 250 ms coalescer;
this is not provider polling or a presentation/fact clock. Capture
settles an open known non-Idle segment only through its actual capture time; the
uncaptured/reset gap is excluded. Confirmed current phases restart at attachment,
including the union of current confirmed tools. Pending Idle portions remain pending
until matching explicit completion, never credited merely by reset/attachment.
A separate typed adapter coalesces semantic changes at a two-second leading window,
with one active non-Idle checkpoint per ten seconds so long phases need no token/render-tick
IO. Normal Resume and session close flush observed coverage before native departure.
Only numeric totals persist: no advancing boundary or unfinished Idle is reopened.
Process termination recovers the last completed durable checkpoint only; uncaptured tails,
offline/reset gaps and failed checkpoints remain uncovered. The same-native checkpoint
carries numeric coverage provenance to avoid double-adding the durable baseline; it
retains its existing matching pending-Idle behavior, unlike a native restart.
Cost/cache recover only from matching authoritative stats;
unavailable Cost remains unavailable rather than fabricated zero. The bases and partial
coverage are documented here; missing epochs render unavailable, measured zeros zero.

<a id="timing-donut-presentation-t1488"></a>

### Timing donut presentation

The original chart projects supported thinking out of raw Model stream into Model wait
exactly once, preserving Total/execution/completed operator waits. Legacy `idle` storage
keys remain unchanged; visible copy is Operator wait. The chart's accessible description
identifies partial, unsplit output without implying an exact historical split.

Slices normalize the four observed durations (Model wait, Model stream, Tool execute,
Operator wait) plus **Unknown** to their displayed sum, not session activity Total.
For valid Total and known coverage, Unknown is `max(0, Total - sum(known))`.
It may include offline/unobserved intervals and is **not measured active work**.
Legacy/missing coverage shows known categories unavailable and all valid Total as Unknown.
Invalid attempted known components or Total leave Unknown unavailable; known overruns
are never shrunk to fit Total. Unknown is derived, not a fifth live phase or saved value. Idle includes completed connected
operator waits only; a pending wait never grows the Idle value or slice. The center keeps the reported Total and existing duration format.
Each actual positive arc offers its category, duration and normalized percentage on hover;
the corresponding focusable legend row offers the same disclosure and category meaning.
Escape, blur and pointer leave dismiss it. Numeric changes update a valid disclosure in place,
with values and shares from the same displayed sample. Category removal/unavailability,
session/connection identity replacement or anchor disconnection discards it; old data returning
never resurrects a dismissed disclosure. The brief pointer-transfer bridge remains intact.
Percentages use the displayed sum, not reported Total, with one decimal place and
`<0.1%` for positive shares below rounding precision. Rounding need not sum to 100%.
The chart's accessible description retains the measurement basis without per-tick live
announcements. Legend labels and values remain readable without color. Subtle boundaries
are bounded by adjacent arc lengths so they do not erase tiny slices; a single 100% ring
has no artificial boundary.

Only complete valid components and a positive valid Total can show the muted note.
The discrepancy check compares phase coverage at the accepted activity range's exact end, not at the
later UI clock. The cutoff must be at/after the current phase boundary and no later than
the sample time, with a complete valid range agreeing with Total. If it predates that
boundary, historical per-phase decomposition is unavailable: the accessible chart description
explicitly marks comparison unavailable until comparable evidence arrives. The UI never
invents an activity end, truncates measured totals or suppresses all running-session notes.
Live slice values may continue past the activity cutoff; their geometry and Unknown still
use the sampled full observations. The warning alone uses common-cutoff coverage. Frozen
legacy direct consumers without range provenance retain their existing comparison.
Both `abs(wait + stream + tool + idle + unknown - total) >= 60_000` milliseconds AND
`abs(wait + stream + tool + idle + unknown - total) / total > 0.02` must hold before display
rounding. Under 60 seconds and exactly 2% or below hide it, in either
direction. Exactly 60 seconds qualifies only above 2%; this is a discrepancy floor,
not a minimum session age. The note reports the unchanged absolute difference
duration and percentage; a just-above boundary may display 2.0%. A compact reserved
text row keeps note toggles from shifting the summary or following widgets: one
line in the side-by-side layout, two in the stacked layout.
The supplied 12m 53s / 5m 14s / 4m 50s breakdown with zero Idle versus 22m 45s Total
differs by 12s (~0.879%), so no note appears. With 1m 18s completed Idle, shares use
the four-category sum of 24m 15s and the note reports 1m 30s (6.6%); reported Total
stays 22m 45s. Measurements are never adjusted to fit the chart.

The chart omits every valid duration below raw 2,000ms from both legend and slices;
exactly 2,000ms remains eligible. Unknown is still derived from the full unfiltered
observations; hidden known time never becomes additional Unknown. Surviving durations
normalize to their displayed sum for arc, row and disclosure percentages. Reported
Total and the full-breakdown discrepancy predicate remain unchanged. Unavailable/invalid
values remain visible as unavailable, not zero. Durations without safe shares have no
invented percentage. All-filtered data leaves only the neutral ring and unchanged center Total. Positive
Idle alone with no positive remainder draws a real 100% slice. Incomplete/invalid supplied
components (including missing Idle) use a neutral ring; absent legacy coverage with valid
Total of at least two seconds draws a real 100% Unknown slice. All-zero displayed values use the neutral
ring. There are no minimum-angle slices. Adding the residual resolves positive deficits;
known overruns still use the unchanged absolute/relative discrepancy thresholds.
Zero/missing/invalid Total suppresses the percentage note, but valid
positive known components may still show relative shares. Unsafe derived geometry/ratios
fall back without changing measurements. Phase reconnect/reset and collection semantics remain unchanged; the timing-only presentation
cadence and disclosure continuity follow the visibility-aware sampler above. Display retention does not shorten Total.

<a id="timing-attribution-and-indicators-presentation-t1611-t1630"></a>

### Timing attribution and Indicators presentation

Indicators shows one timing donut alongside metrics and context composition. Its legend
shows durations; normalized percentages remain in accessible hover/focus tooltips.
An active disclosure pauses routine presentation refreshes, not acquisition. The
underlying fine and coarse timing facts remain available for correction and recovery;
removing the redundant Activity timing presentation does not remove those measurements.

Only the first credible nonempty subtype observation opens fine attribution; consecutive
same-kind updates do not restart it. Switches flush ordered accepted streams before the
next subtype, and text/argument end facts stop attribution through the existing progress
route. Empty metadata cannot invent a subtype; runtime typed output deltas preserve the
established classifier, while ambiguous legacy boundaries leave coverage unsplit.
Execution > active question > compaction/wait > output precedence remains session-owned.
Numeric fine/coarse snapshots recover together once, with no open clock/reset/offline
backfill, transcript reconstruction or per-token IO. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery)
applies to the timing changes.

<a id="estimated-current-context-composition-t1510"></a>

## Estimated current-context composition

Indicators places compact Context composition beside metrics and the original timing
region; they reflow together without changing the Session usage bar. It follows the selected
Cockpit RPC identity, including taskless sessions, not Sidebar task selection.
Every in-range numeric share uses **total model capacity** as denominator. Pi's
current `contextUsage.tokens` supplies occupied space; cumulative usage/cost never
does. Empty is capacity minus occupied space in the last validated observation.
The context owner retains that aggregate and its original sampling time during activity,
refresh, missing/null post-compaction usage, failure and timeout, with a genuine
read-unavailable warning and accessible region estimation description. The presentation keeps
Stale and Updating in hidden accessible metadata only, without visible labels or routine
refresh header space. Never-known updating stays visibly Unavailable without an Updating suffix.
Retained Empty is the old sample's remainder, not a new measurement. Before any accepted sample, shares
remain unavailable, never fabricated 100% Empty. A confirmed consistent zero or
valid decrease replaces the old sample normally. Identity/model/capacity removal
or replacement and reconnect clear aggregates; hiding a matching consumer does not.

The read-only visible consumer coalesces completed message/tool, compaction,
model/session and settlement boundaries with a 150ms initial delay, a named
2,000ms minimum interval between batch starts, and a five-second batch deadline.
One in-flight batch and one trailing demand bound bursts; further boundaries do
not postpone the trailing deadline. Same ordinary state observations do not
schedule redundant full-message reads. It reads correlated state → messages/stats → confirming state,
rejecting observed intervening context or identity/model/capacity changes.
Connection and context generations fence reconnect and model/path ABA changes.
Hidden/unmounted consumers stop work; streaming deltas invalidate without fetching
full messages. Failure/timeout waits for the next legitimate boundary, not a retry
loop. These separate RPC reads form an observed snapshot, not an atomic provider
request. There is no provider probe, navigation, context mutation or settlement effect.

Category estimates use characters ÷ 4 (JSON/schema structural overhead is also
heuristic), with 1,200 tokens per image regardless of base64 size. Effective system
content/sections are Instructions; effective declared tool schemas are Tool
definitions. Conversation contains text/visible thinking, not tool-call arguments
or images. Tool activity contains tool calls and non-read results; returned canonical
`read` text is exclusively Read material, including surviving skill reads. Included
direct-shell wrappers/output and custom extension messages are Injected context.
Current compaction/branch summary wrappers/text are Summaries, never the original
read bytes. Images from all included roles are attachments. Excluded shell,
state-only entries, details/usage/signatures, available-but-unread resources and
pre-compaction/omitted history are not counted. Unknown roles/content and missing
system/tool declarations disclose partial attribution; unobserved loadout categories
show a dash rather than claiming zero. Verified Pi 1.5.0 and legacy 0.87.1 replay
support append/section/tool deltas, not a reset flag: encountered unknown resets
make effective loadout attribution unavailable. Pi already projects checkpoints and
context edits; Pivan does not replay raw history to reconstruct them.

Positive gaps become Unattributed. Overestimates are proportionally scaled
to Pi occupancy with an accessible region description, without changing Free (remaining capacity). Stable largest-
remainder rounding conserves 100% at tenths precision. Positive content with zero
occupancy is inconsistent and unavailable. Overflow keeps true used percentage and
zero Empty, explicitly labeling the chart's occupied-total clamp. Estimates are
bounded to 50,000 visited nodes and 32 nested JSON levels; incomplete processing is
partial. Provider conversion/formatting, opaque thinking and image normalization
remain uncertain. Redux retains aggregate weights, freshness and compact reason
codes only, never another message list, schema body or image payload.

Context composition is a deterministic squarified treemap of the rounded capacity
shares, without a visible heading. Positive
categories receive proportional rectangle areas with stable category colors and
thin separators; zero categories receive no invented area. The projection ranks positive
projected shares, including Free, by descending value with canonical category ties.
Both tiles and the single-column legend retain the top four. The full-size
120px-wide treemap and 12px legend preserve readable values and accessible disclosures;
on constrained layouts the legend can use the available width below the chart. One fifth Other
category aggregates the remainder only above 0.1% of chart capacity; exactly 0.1%
is omitted, reserving its original area without a visible tile. Integer-tenths
comparison preserves that boundary. Visible shares are never renormalized or inflated.
Other retains a stable color and discloses its members' capacity shares. Labels use
attachments, Free and Unattributed. Missing loadout attribution remains accessible as
dash-valued metadata, not fabricated numeric weight or extra legend rows. Entirely
unavailable data uses one dash row and a neutral nonnumeric placeholder rather than fabricated Free.
Tiny tiles rely on the legend instead of crowded in-tile labels. The region retains
its accessible Context composition name; adjacent timing keeps its donut.

There is no visible Used summary or header. The region's
accessible description retains the concise estimated/partial qualifier, occupancy-scaling
meaning and true over-capacity occupancy; unavailable warnings and
overflow/loadout exceptions remain visible. There is no routine Updating row or its
layout footprint; freshness state, retained samples and refresh cadence are unaffected.
There is no visible Stale wording,
including no prefix on retained read failures; Read unavailable still communicates failure.
No replacement prominent caption is added.
Each positive tile and surviving legend row has a category disclosure with
the same one-decimal capacity share (or unknown dash). Surviving definition-list rows
remain keyboard-focusable chart equivalents; descriptions remain available without
hover, Escape dismisses the short tooltip, and changed samples dismiss old details,
including when a formerly positive row becomes hidden zero.
There is no persistent heuristic paragraph; detailed heuristics
live here, not in a replacement tooltip. Timing's chart/legend uses intrinsic column sizing
beside context; constrained summaries reflow/stack without hiding values or changing
timing/counter/Session usage-bar semantics.

## Evidence and limitations

Deterministic domain/native tests protect formulas, exclusions, bounded memory,
Unicode/chunk behavior and correlation. Frontend tests cover decay, missing/zero,
malformed facts, session lifetime, workflow settlement and connected General/Session
prop delivery. `pi_error_rpc_driver.py` accepts `measurement` and
`measurement-missing`; `pi_measurement_rpc_fixture.py` documents controlled gates
for native-to-app smoke without credentials or provider calls. The driver also
supports ordinary new/switch session commands for saved-summary restore and
identity-isolation smoke through the real native command path. Fixture smoke is not
live-provider benchmarking or proof of installed-app availability.
