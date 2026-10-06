# Shared response delivery indicators (T1203)

Both Session's CLI status bar and Cockpit Indicators (formerly General) render
`SessionIndicatorSet`. The `general` tab identity and wrapper names are unchanged.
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
No persistence, provider request, telemetry upload, retry or navigation is added.

The shared indicator child owns only a 250ms presentation clock. Intersection and
page visibility stop it for hidden docks/windows; clocks never dispatch provider
facts. Both status regions wrap; labels retain units/approximation and tooltips
explain bases. There are no per-tick live-region announcements.

## Evidence and limitations

Deterministic domain/native tests protect formulas, exclusions, bounded memory,
Unicode/chunk behavior and correlation. Frontend tests cover decay, missing/zero,
malformed facts, session lifetime, workflow settlement and connected General/Session
prop delivery. `pi_error_rpc_driver.py` accepts `measurement` and
`measurement-missing`; `pi_measurement_rpc_fixture.py` documents controlled gates
for native-to-app smoke without credentials or provider calls. Fixture smoke is not
live-provider benchmarking or proof of installed-app availability.
