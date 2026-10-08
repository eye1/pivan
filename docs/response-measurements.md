# Shared response delivery indicators (T1203)

Both Session's CLI status bar and Cockpit Indicators (formerly General) render
`ResponseMeasurementIndicators` beside the left status label; `SessionIndicatorSet`
retains the separate right-hand metrics. The `general` tab identity and wrapper names are unchanged.
The wrappers forward `selectPiResponseMeasurementForSession` by RPC session ID;
Cockpit never ingests or owns measurements. Existing model/settings interactions,
context/turns/cost and session Elapsed remain separate.

## Observations, not provider benchmarks

- Native `NativeLiveStream::next` timestamps raw JSONL receipt with `Instant`, before
  tool-preview accumulation or frontend batching. The selected Pi 0.87.1 runtime
  emits `turn_start` before request preparation; this is the observation start.
  Assistant `message_start` may occur only when provider streaming starts and is
  used for correlation, **not** to discard first-output wait.
- `Live ~N tok/s` counts text, visible thinking and tool-argument deltas using offline
  cl100k BPE (`tiktoken-rs` 0.7, MIT). Its bundled vocabulary requires no runtime
  downloads. Different model tokenizers, hidden reasoning and fixed-block boundaries
  mean this is an approximation, never an exact provider token counter. Only one
  UTF-8-safe 4096-byte block is retokenized; sealed blocks retain counts, not content.
  The recent window is five seconds with 100ms cumulative-count buckets (at most
  53 samples including the baseline). Silence ages/decays the numerator; neither
  final provider usage nor repeated accumulated tool previews enter it.
- `Last N tok/s` divides final `message.usage.output` by the **full** observed attempt
  duration, including initial wait and gaps. Input/cache/total/reasoning fields are
  not added. Valid zero differs from missing/negative/nonfinite usage; missing usage,
  correlation or positive duration yields `Last —`. Hidden-reasoning-only attempts
  can have a valid Last average without a visible First or live rate.
- `Wait` grows until the first nonempty countable delta; `First` then freezes and
  `Gap` advances from the last delta. Empty starts do not count. Receipt-calibrated
  frontend display ages add to native relative offsets, never subtract epochs from
  native clocks. Backwards or greater-than-60-second extrapolation is unavailable
  until new facts. This conservative suspension bound is not a provider timeout.
- Tools, retry backoff, questions and compaction invalidate the active observation.
  Only a credible subsequent `turn_start` restarts it. Tools/Retrying/Compacting
  replace current rates, not a fabricated zero. Generic retry is not rate limiting;
  the existing native diagnostic classifier supplies the explicit rate-limit flag.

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
create measurements, reconnect/removal/identity replacement discard them. Sequence
checks reject stale facts. The sibling selector avoids status-snapshot cache churn.
Live observations remain transient. The separately bounded numeric session summary below
adds local metadata persistence, not a provider request, telemetry upload, retry or navigation.

The shared indicator child owns only a 250ms presentation clock. Intersection and
page visibility stop it for hidden docks/windows; clocks never dispatch provider
facts. Both status regions wrap; labels retain units/approximation and tooltips
explain bases. There are no per-tick live-region announcements.

## Live tool execution timer (T1268)

Both left-hand status regions also show one `Executing Ns` timer, even when model
measurement facts are absent. Session Redux retains the first frontend receipt of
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

## Numbers-only session statistics (T1223)

Indicators (not the compact Session status bar) projects five native scalar metrics:
Calls, Avg first, Total first, Response and Output. Calls are distinct observed
response attempts, including pending work, without a pending suffix. Pending,
retry, failure, cancelled, interrupted and incomplete counters remain collected,
but pending annotations and Retries/Failures entries are not displayed in this row.
First-output average is the sum of known waits divided by their measured count.
Total first-output wait is a **subset** of total model-response time, not another
duration to add. Total response time includes reliably observed finalized attempts
regardless of success, stopping before tools, backoff, questions or compaction.
It is not whole-session elapsed time.

Effective output tok/s is summed final provider output divided by summed positive
full durations of **exactly the same eligible successful attempts**. It includes
wait and gaps, is not an average of per-call rates, and never uses live estimates.
Known zero usage is eligible; missing/invalid usage, nonpositive duration, failures
and interruptions are not. Coverage lists measured timings, first outputs and
successful rates separately; absent measurements render an em dash, not zero.

The pure measurement owner updates counters/sums at start, terminal, retry and
correlated late-usage boundaries. Streaming updates only existing live observations;
summary selection copies scalars and causes no history scan or IO. The latest 200
numeric records use a FIFO plus keyed lookup; eviction never subtracts lifetime
aggregates. Native correlation metadata is also bounded. Late missing usage fills
the retained matching record once, without recounting its call or duration; evicted
and unrelated corrections fail closed. Retry ordinals deduplicate within a retry
cycle (including reordered lower ordinals); successful completion/new idle calls
start a fresh cycle. Repeated ordinal-free retry facts are conservatively one
observed boundary until a reliable new cycle, rather than guessed extra retries.

Native app-data `response-measurements/v1/` holds versioned atomic numeric snapshots
keyed by a SHA-256 of canonical transcript path, workspace and bounded session-header
ID. No transcript, UI preference or task-folder writes occur. Only explicit runtime
saved-session associations trigger restore; paths/header/workspace, schema, byte and
record bounds, numeric ranges and contribution consistency are validated. Invalid
or unsupported storage remains unavailable and is never overwritten by delivery.
Legacy/unsaved sessions have no invented historical timings. Summary provenance
says whether it was restored, ephemeral, saving/restoring or unavailable; all counts
are observations since collection began, not a claim to cover the whole transcript.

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
