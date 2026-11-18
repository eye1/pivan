# Shared response delivery indicators (T1203)

Session's CLI status bar retains `ResponseMeasurementIndicators` beside its left
status label and `SessionIndicatorSet` on the right, with unchanged model/settings,
context, turns, cost and Elapsed interactions. Cockpit Indicators (formerly General)
now has compact statistics with a timing donut/legend, not the former live-status row. Its `general`
tab identity and widget grid/inspection are unchanged. Cockpit consumes originating
RPC-session selectors; it never ingests or owns measurements.

## Hint and detail presentation (T1530)

Incidental hover hints are short authored explanations, not clipped definitions.
Indicators retains concise metric/timing hints, but no Measurement details or Timing
details disclosure or replacement help control (T1538). Measurement definitions and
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
- No Last chip, disclosure or empty slot is projected (T1641), even when numeric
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

## Live tool execution timer (T1268)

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

## Completed tool duration (T1440)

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

## Numbers-only session statistics (T1223)

Indicators (not the compact Session status bar) retains three native scalar metrics:
Calls, Avg first and Output, beside Cost, Cache hit, Total and the recovered observed phase
totals plus derived Unknown described below. The summary's metrics region retains Cost → Cache hit → Calls →
Avg first → Output → Nohup calls reading order in compact three-column tracks:
Cost/Cache hit/Calls, then Avg first/Output/Nohup calls (T1534). Optional
Compactions and Operator replies follow, sharing a row when their complete pairs fit and wrapping when needed; no storage-status caption is rendered. Its coordinated
timing region centers reported Total in a five-category donut, with Model wait →
Model stream → Tool execute → Operator wait → Unknown duration legend (T1495/T1611). The regions sit alongside
one another when panel width permits, then reflow as whole regions before squeezing
metric columns. Numeric values stay on one line; the intrinsic-width legend keeps
labels and durations with normalized percentages together without stretching them across the panel (T1500).
Very narrow panels reflow whole groups and use two metric columns.
Operator wait is shown only in timing, not duplicated as a scalar. Total first and Response remain collected but are no longer
rendered. Short hints remain available by pointer/focus without explanatory disclosures;
measurement-coverage counts are retained in the summary data but
not displayed beside Avg first or Output. Metric entries wrap and provide pointer/focus
access without per-tick live announcements. Calls are distinct observed
response attempts, including pending work, without a pending suffix. Pending,
retry, failure, cancelled, interrupted and incomplete counters remain collected,
but pending annotations and Retries/Failures entries are not displayed in this row.
First-output average is the sum of known request-preparation-to-first-text/tool-argument
waits divided by their matching measured count, including preceding thinking. Old
any-output samples remain separate and never enter corrected Avg first.
Avg first alone rounds sub-hour seconds to the nearest tenth (positive ties upward),
omits trailing `.0` and carries into minutes/hours before rendering, e.g. `37.6s`,
`1m 08.4s`, `1h 00m`. At/above one hour the existing whole-minute format is unchanged.
Measured zero renders `0s`; no measured first output renders `—`. Total and timing
retain their existing whole-second/hour-minute formatting.
Total first-output wait is a **subset** of total model-response time, not another
duration to add. Total response time includes reliably observed finalized attempts
regardless of success, stopping before tools, backoff, questions or compaction.
It is not whole-session elapsed time.

**Output is the aggregate average tok/s across all measured non-thinking output
streams—text plus raw tool-call arguments—not just the latest message or tool call.**
It divides the sum of eligible estimated tokens by the sum of their matching
streaming seconds, rather than averaging individual call rates. For example, measured
text contributing 60 tokens over 3s plus tool arguments contributing 40 tokens over
1s gives `(60 + 40) / (3 + 1) = 25 tok/s`, not the latest rate of 40 or the unweighted
average of 30.

Thinking, model wait and tool execution are excluded; whole-session elapsed time
and the timing donut are not the denominator. This average covers accumulated live
measurements, subject to the eligibility/reset rules below—not the entire saved
transcript after Resume. Missing or unmeasurable output is not silently counted as
zero.

For **Claude Code**, the pinned producer preserves a monotonic receipt once per
upstream SSE chunk, before frame translation and downstream CLI/Pi/native buffering. Existing
events carry `streamTiming: { basis: anthropicSse, receivedMs }`; CLI events and
complete-content replay do not. Identified, correlated text/tool streams with these
facts can supply numeric Output using `upstreamChunks`. This is an **approximate
upstream-stream rate**, not exact remote compute speed or model-token accounting.
Missing/legacy, malformed, replayed or unmeasurable evidence remains `—` (T1789).

For **other identified providers**, Output retains its existing estimated delivery
speed using native chunk receipts (`nativeChunks`), not the timing donut. For either
eligible basis, the matched population is defined as follows:
For each supported content block, exclude all tokens present at its first nonempty
receipt timestamp (including other chunks at that same timestamp). Divide the
subsequent bounded cl100k token estimate by the matching first-to-last receipt
interval. For example, cumulative estimates 5 at 1000ms, 9 at 1500ms and 15 at
2000ms contribute 10 tokens / 1s = 10 tok/s, even if the end arrives at 9000ms.
A second block contributing 30 tokens / 3s gives combined 40 / 4s = 10 tok/s:
ratio of matching sums, never mean(call rates).

Single-chunk/same-timestamp blocks contribute neither side; no eligible interval
shows `—`, not an extreme rate or fabricated zero. This includes multiple serialized
deltas from one upstream chunk, even if later native reads/parser work spread them
out: that work cannot manufacture a source interval. Conversely, source-tagged
chunks retain their real source interval even when a later pipe read batches them.
Final replay without source facts never supplies Claude numeric Output. Valid
unmeasurable blocks contribute neither numerator nor denominator and do not poison
other measurable output. Thinking, initial wait, inter-block gaps, end-tail,
metadata, cumulative tool previews, tool execution/results and provider usage are
excluded. Distinct closely spaced receipts can still yield high rates due to upstream
buffering; there is no cap, padding, smoothing or minimum-duration threshold. This
is approximate observed streaming throughput, not exact model tokens or provider
compute speed. Even upstream SSE receipts cannot rule out buffering inside the remote
service. Provenance excludes local CLI/final replay; it does not claim remote compute
clocks or infer buffering from a number. Model wait/stream retain their independent
frontend-observed phase clock, not this rate denominator.

The runtime-only measurement owner keeps scalar per-block baselines and disjoint
sealed/current contributions, reusing existing tokenizer results without another
pass, timer, transcript or IO. Reliably observed failed/cancelled/interrupted output
can participate. Repeated ends/finals/late usage cannot recount. Missing/malformed
boundaries or identity, backwards time and incomplete population invalidate the
affected decode epoch. For qualified upstream streams, normal cumulative BPE
refinement does not discard earlier valid streams: match the final estimate against
the first-chunk baseline, and exclude a currently negative net estimate's tokens and
time together rather than clamp it to zero. It can recover within the same block.
Other providers retain their existing declining-estimate invalidation. Previously accumulated
pairs are discarded; a later independently matched block may begin a fresh epoch.
Recovered pairs carry an explicit partial-coverage marker and never claim the whole
connection was measured. Supported Pi RPC updates omit their message envelope; they
are correlated only after an identified assistant message start. Missing correlation
and explicit foreign identities remain unavailable. An unchanged trustworthy estimate
over a positive interval is known zero and can render `0 tok/s`. Billing, First,
text-only Live and legacy successful text counters remain independent.

An identified native assistant start classifies the authoritative provider into
runtime-only `modelOutput.rateBasis`: exact `claude-code` begins conservatively
`generationUnavailable` and admits `upstreamStream` only from valid source-tagged
text/tool events; other nonempty bounded provider IDs retain `nativeDelivery`;
missing or uncorrelated identity/provider is `unknown`. Qualified sums survive
successive Claude calls. The validator requires `upstreamStream`/`upstreamChunks`
together; native delivery pairs cannot be relabeled as upstream observations. Labels and rate plausibility are never used. A changed
meaning discards prior decode pairs into a fresh explicitly partial epoch, avoiding
mixed populations across provider switches without resetting Calls, First or Live.
Foreign identity removes eligibility. Same-native attachments retain this native fact;
legacy snapshots without it cannot manufacture numeric Output. Malformed values fail
typed validation. No field is added to persisted statistics or historical data.

The existing visibility/disclosure-aware 10-second sampler and semantic boundaries
sample the pair and explicit meaning together. Only validated `nativeDelivery` or
`upstreamStream` pairs admit a numeric rate; a meaning change is an immediate presentation boundary. Render batching, time since the last chunk,
frontend phase clocks, partial timing and rounded legend durations do not alter it.
DEV-only `data-output-tokens`, `data-output-receipt-ms` and
`data-output-sampled-at` expose the same sampled pair, not new telemetry.

No new output fields are persisted. Legacy/restored text-v3/timing-v2 histories
alone yield `—`, never an old-arithmetic fallback. A validated authoritative
same-native snapshot can provide a complete or explicitly partial new-basis pair
independently of a frontend timing checkpoint, including on attachment. No transcript rescan,
historical reinterpretation, migration or promise of durable decode history occurs.

The pure measurement owner updates counters/sums at start, terminal, retry and
correlated late-usage boundaries. Raw deltas update only bounded current estimates;
the new runtime output scalar totals are independent of persisted text-only rates.
Streaming updates only existing live observations;
summary selection copies scalars and causes no history scan or IO. The latest 200
numeric records use a FIFO plus keyed lookup; eviction never subtracts lifetime
aggregates. Native correlation metadata is also bounded. Late missing usage fills
the retained matching record once, without recounting its call or duration; evicted
and unrelated corrections fail closed. Retry ordinals deduplicate within a retry
cycle (including reordered lower ordinals); successful completion/new idle calls
start a fresh cycle. Repeated ordinal-free retry facts are conservatively one
observed boundary until a reliable new cycle, rather than guessed extra retries.

Native app-data `response-measurements/v1/` holds versioned atomic numeric snapshots
(the directory name remains compatible). T1626 writes strict envelope v3 to
`<identity-hash>.text.json`, leaving the legacy `<identity-hash>.json` bytes unchanged.
It reads v3 first, or strict v1/v2 only when the prospective file is absent; corrupt or
unsupported data never falls back or gets overwritten. Numeric `text` records/summary
hold only the new text-only rates; `answer` retains independent corrected First and
legacy combined rates, never used as a text-rate fallback. Legacy scalar totals beyond
retained records survive. Older clients cannot misread the prospective filename;
rollback does not transfer new text-only observations into legacy storage.
Snapshots are keyed by a SHA-256 of canonical transcript path, workspace and bounded session-header
ID. No transcript, UI preference or task-folder writes occur. Only explicit runtime
saved-session associations trigger restore; paths/header/workspace, schema, byte and
record bounds, numeric ranges and contribution consistency are validated. Invalid
or unsupported storage remains unavailable and is never overwritten by delivery.
Legacy/unsaved sessions have no invented historical timings. Summary data retains
restored, ephemeral, saving/restoring and unavailable persistence provenance without
a visible status caption or status-only tooltip/focus target. All counts are
observations since collection began, not a claim to cover the whole transcript.

One native worker serializes asynchronous restore and coalesced atomic replacement
at semantic boundaries, without holding the receipt lock during IO. Epoch checks
reject stale restores and status completions; a bounded departing snapshot drains
before another identity is restored. Fresh runtime contributions merge once with
saved lifetime scalars. Generation/attempt keys prevent restart collisions, and a
persisted pending attempt becomes incomplete on reopen, never a wall-clock duration.
Frontend path projection retains an already-associated restore that arrives before
its get_state response. New/switch/fork identities remain isolated; clearing activity
preserves statistics. Normal provider-session deletion leaves no reconstructed
summary: explicit metadata writes revalidate the saved session, and no new destructive
cleanup action is introduced.

## Recorded Nohup calls (T1534)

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
Session/path/history-generation guards reject obsolete gestures. No replacement
Measurement details UI is introduced after T1538.

## Session-wide cache hit rate (T1320)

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
RPC transport identity (T1329). Identity changes and disconnect clear availability
until matching stats arrive. The Redux path guard also rejects a late old-path callback after a resume
path update. Workflow disposal prevents late publication. Older/missing usage stays
unavailable rather than fabricating zero or deriving cache counts from cost.

Unlike Calls/Output and saved native timing summaries, this percentage covers Pi's
available recorded session usage, not "since measurement collection began". It
neither proves complete provider accounting nor measures cache effectiveness as a
provider benchmark. No extra polling, provider requests or persistence are added.

## Saved-session compactions (T1339)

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

## Saved-session operator messages (T1487)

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

## Current-connection exclusive timing totals (T1292)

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

- Idle counts completed connected operator waits only (T1305). Initial connection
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
Routine presentation refreshes have a 10-second minimum interval (T1604), independent of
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
span (T1568), independent of the bounded restored display history. Native history computes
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
snapshots (T1527), separate from response-measurement statistics and Pi transcripts.
T1611 writes envelope v2 with an optional validated stream-only thinking/text/argument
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

### Timing donut presentation (T1488)

The original chart projects supported thinking out of raw Model stream into Model wait
exactly once, preserving Total/execution/completed operator waits. Legacy `idle` storage
keys remain unchanged; visible copy is Operator wait. The chart's accessible description
identifies partial, unsplit output without implying an exact historical split.

Slices normalize the four observed durations (Model wait, Model stream, Tool execute,
Operator wait) plus **Unknown** to their displayed sum, not session activity Total (T1495/T1527/T1568).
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
T1604 compares phase coverage at the accepted activity range's exact end, not at the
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
rounding (T1500). Under 60 seconds and exactly 2% or below hide it, in either
direction. Exactly 60 seconds qualifies only above 2%; this is a discrepancy floor,
not a minimum session age. The note reports the unchanged absolute difference
duration and percentage; a just-above boundary may display 2.0%. A compact reserved
text row keeps note toggles from shifting the summary or following widgets: one
line in the side-by-side layout, two in the stacked layout.
The supplied 12m 53s / 5m 14s / 4m 50s breakdown with zero Idle versus 22m 45s Total
differs by 12s (~0.879%), so no note appears. With 1m 18s completed Idle, shares use
the four-category sum of 24m 15s and the note reports 1m 30s (6.6%); reported Total
stays 22m 45s. Measurements are never adjusted to fit the chart.

T1567 omits every valid duration below raw 2,000ms from both legend and slices;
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
cadence and disclosure continuity follow T1604 above. Display retention no longer shortens Total.

### Timing attribution and Indicators presentation (T1611, T1630)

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
backfill, transcript reconstruction or per-token IO. Source delivery does not install it.

## Estimated current-context composition (T1510)

Indicators places compact Context composition beside metrics and the original timing
region; they reflow together without changing the Session usage bar. It follows the selected
Cockpit RPC identity, including taskless sessions, not Sidebar task selection.
Every in-range numeric share uses **total model capacity** as denominator. Pi's
current `contextUsage.tokens` supplies occupied space; cumulative usage/cost never
does. Empty is capacity minus occupied space in the last validated observation.
T1515 retains that aggregate and its original sampling time during activity,
refresh, missing/null post-compaction usage, failure and timeout, with a genuine
read-unavailable warning and accessible region estimation description. T1557/T1593 keep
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

T1519 replaces the context donut with a deterministic squarified treemap of the
existing rounded capacity shares and removes only its visible heading. Positive
categories receive proportional rectangle areas with stable category colors and
thin separators; zero categories receive no invented area. T1567 ranks positive
projected shares, including Free, by descending value with canonical category ties.
Both tiles and the single-column legend retain the top four (T1745). The full-size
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

T1539 removes the visible Used summary and its otherwise empty header. The region's
accessible description retains the concise estimated/partial qualifier, occupancy-scaling
meaning and true over-capacity occupancy; unavailable warnings and
overflow/loadout exceptions remain visible. T1593 removes the routine Updating row and its
layout footprint without changing freshness state, retained samples or refresh cadence.
T1557 removes only visible Stale wording,
including the prefix on retained read failures; Read unavailable still communicates failure.
No replacement prominent caption is added.
Each positive tile and surviving legend row retains T1526's category disclosure with
the same one-decimal capacity share (or unknown dash). Surviving definition-list rows
remain keyboard-focusable chart equivalents; descriptions remain available without
hover, Escape dismisses the short tooltip, and changed samples dismiss old details,
including when a formerly positive row becomes hidden zero.
T1515's removed persistent heuristic paragraph stays removed; detailed heuristics
remain here, not in a replacement tooltip. Timing's chart/legend uses intrinsic column sizing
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
