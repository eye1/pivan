//! Transient response delivery observations. Times and tokenization are supplied by adapters.
use super::call_statistics::{Answer, Key, Outcome, Record, Statistics, Summary, TextOutput};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

pub const WINDOW_MS: u64 = 5_000;
const BUCKET_MS: u64 = 100;
const BLOCK_BYTES: usize = 4096;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    #[default]
    Idle,
    Waiting,
    Streaming,
    Tools,
    Retrying,
    Compacting,
    Unavailable,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub at_ms: u64,
    pub tokens: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Completed {
    pub attempt: u64,
    pub duration_ms: u64,
    pub output_tokens: Option<f64>,
    pub answer: Option<Answer>,
    pub text: Option<TextOutput>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Persistence {
    #[default]
    Ephemeral,
    Loading,
    Saved,
    Unavailable,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallStatistics {
    pub summary: Summary,
    pub persistence: Persistence,
    pub restored: bool,
    pub session_path: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutputSubtype {
    Text,
    Arguments,
    Thinking,
}

/// Meaning selected by the authoritative native provider boundary, not receipt spacing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutputRateBasis {
    #[default]
    Unknown,
    NativeDelivery,
    UpstreamStream,
    GenerationUnavailable,
}

/// Runtime-only population. Never serialized into SavedStatistics or reinterpreted from text v3.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOutput {
    pub rate_basis: OutputRateBasis,
    pub finalized_tokens: usize,
    pub active_tokens: usize,
    pub finalized_attempts: u64,
    pub complete: bool,
    pub subtype: Option<OutputSubtype>,
    pub decode: Option<Decode>,
}

/// Matching post-initial-receipt tokens and first-to-last source milliseconds.
/// The basis distinguishes upstream chunk observations from native delivery.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Decode {
    pub basis: String,
    pub tokens: usize,
    pub elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coverage: Option<String>,
}

struct DecodeSpan {
    first_ms: u64,
    last_ms: u64,
    baseline: usize,
    tokens: usize,
}

impl Default for ModelOutput {
    fn default() -> Self {
        Self {
            rate_basis: OutputRateBasis::Unknown,
            finalized_tokens: 0,
            active_tokens: 0,
            finalized_attempts: 0,
            complete: true,
            subtype: None,
            decode: None,
        }
    }
}

/// One bounded block per independently defined estimate; no transcript retention/rescan.
fn append_tokens(
    block: &mut String,
    sealed: &mut usize,
    mut delta: &str,
    tokenize: impl Fn(&str) -> usize,
) -> usize {
    while !delta.is_empty() {
        let mut take = delta.len().min(BLOCK_BYTES - block.len());
        while !delta.is_char_boundary(take) {
            take -= 1;
        }
        if take == 0 {
            *sealed += tokenize(block);
            block.clear();
            continue;
        }
        block.push_str(&delta[..take]);
        delta = &delta[take..];
        if block.len() == BLOCK_BYTES {
            *sealed += tokenize(block);
            block.clear();
        }
    }
    *sealed + tokenize(block)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub throughput_basis: String,
    pub model_output: ModelOutput,
    pub generation: u64,
    pub sequence: u64,
    pub attempt: u64,
    pub phase: Phase,
    pub elapsed_ms: u64,
    pub output_elapsed_ms: u64,
    pub output_active: bool,
    pub first_ms: Option<u64>,
    pub last_ms: Option<u64>,
    pub samples: Vec<Sample>,
    pub completed: Option<Completed>,
    pub retry_attempt: Option<u64>,
    pub retry_delay_ms: Option<u64>,
    pub rate_limited: bool,
    pub call_statistics: CallStatistics,
}

#[derive(Default)]
pub struct Measurements {
    phase: Phase,
    model_output: ModelOutput,
    model_block: String,
    model_sealed: usize,
    model_active: Option<(OutputSubtype, u64)>,
    model_closed: Option<u64>,
    decode_span: Option<DecodeSpan>,
    decode_allowed: bool,
    decode_tokens: usize,
    decode_ms: u64,
    start: Option<u64>,
    attempt: u64,
    sequence: u64,
    first: Option<u64>,
    last: Option<u64>,
    samples: VecDeque<Sample>,
    block: String,
    sealed_tokens: usize,
    output_ms: u64,
    output_since: Option<u64>,
    active_text: Option<u64>,
    closed_text: Option<u64>,
    saw_text: bool,
    estimate_available: bool,
    completed: Option<Completed>,
    retry_attempt: Option<u64>,
    retry_delay_ms: Option<u64>,
    rate_limited: bool,
    latest_time: u64,
    pub statistics: Statistics,
    pub generation: u64,
    pub persistence: Persistence,
    pub restored: bool,
    pub saved_session_path: Option<String>,
}

impl Measurements {
    pub fn output_rate_basis(&self) -> OutputRateBasis {
        self.model_output.rate_basis
    }

    /// A changed meaning starts a fresh decode epoch; never mix provider populations.
    /// Delivery estimates remain available internally even when generation is unavailable.
    pub fn set_output_rate_basis(&mut self, basis: OutputRateBasis) {
        if self.model_output.rate_basis != basis {
            if self.decode_ms > 0 || self.decode_span.is_some() {
                self.invalidate_model_output();
            }
            self.model_output.rate_basis = basis;
        }
    }

    pub fn invalidate_model_output(&mut self) {
        self.model_output.complete = false;
        self.decode_allowed = false;
        self.decode_span = None;
        self.decode_tokens = 0;
        self.decode_ms = 0;
    }

    pub fn model_start(&mut self, now: u64, kind: OutputSubtype, index: u64) {
        if self.start.is_none() || now < self.latest_time {
            self.invalidate_model_output();
            return;
        }
        if self.model_active == Some((kind, index)) || self.model_closed.is_some_and(|i| index <= i)
        {
            return;
        }
        if self.model_active.is_some() {
            self.invalidate_model_output();
            return;
        }
        self.decode_allowed = true;
        self.model_active = Some((kind, index));
        self.latest_time = now;
    }

    pub fn model_delta(
        &mut self,
        now: u64,
        kind: OutputSubtype,
        index: u64,
        delta: &str,
        tokenize: impl Fn(&str) -> usize,
    ) {
        self.model_delta_at(now, now, kind, index, delta, tokenize);
    }

    /// The adapter supplies a separately validated source clock; liveness stays native.
    pub fn model_delta_at(
        &mut self,
        now: u64,
        observed_ms: u64,
        kind: OutputSubtype,
        index: u64,
        delta: &str,
        tokenize: impl Fn(&str) -> usize,
    ) {
        if delta.is_empty() {
            return;
        }
        if self.start.is_none()
            || now < self.latest_time
            || self.model_active != Some((kind, index))
        {
            self.invalidate_model_output();
            return;
        }
        self.model_output.active_tokens = append_tokens(
            &mut self.model_block,
            &mut self.model_sealed,
            delta,
            tokenize,
        );
        self.model_output.subtype = Some(kind);
        let tokens = self.model_output.active_tokens;
        if !self.decode_allowed {
            self.latest_time = now;
            return;
        }
        if let Some(span) = &mut self.decode_span {
            if observed_ms < span.last_ms
                || (tokens < span.tokens
                    && self.model_output.rate_basis != OutputRateBasis::UpstreamStream)
            {
                // Source-clock rollback is invalid. A proven stream may refine its
                // cumulative BPE estimate; it is not a negative generated population.
                self.invalidate_model_output();
                return;
            }
            span.tokens = tokens;
            span.last_ms = observed_ms;
            if observed_ms == span.first_ms {
                span.baseline = tokens;
            }
        } else {
            self.decode_span = Some(DecodeSpan {
                first_ms: observed_ms,
                last_ms: observed_ms,
                baseline: tokens,
                tokens,
            });
        }
        self.latest_time = now;
    }

    fn seal_decode(&mut self) {
        if let Some(span) = self.decode_span.take() {
            if span.last_ms > span.first_ms {
                let Some(contribution) = span.tokens.checked_sub(span.baseline) else {
                    return; // Unmeasurable net estimate: exclude its tokens AND interval.
                };
                match (
                    self.decode_tokens.checked_add(contribution),
                    self.decode_ms.checked_add(span.last_ms - span.first_ms),
                ) {
                    (Some(tokens), Some(ms)) => {
                        self.decode_tokens = tokens;
                        self.decode_ms = ms;
                    }
                    _ => self.invalidate_model_output(),
                }
            }
        }
    }

    fn decode(&self) -> Option<Decode> {
        let mut tokens = self.decode_tokens;
        let mut elapsed_ms = self.decode_ms;
        if let Some(span) = &self.decode_span {
            if span.last_ms > span.first_ms {
                if let Some(contribution) = span.tokens.checked_sub(span.baseline) {
                    tokens = tokens.checked_add(contribution)?;
                    elapsed_ms = elapsed_ms.checked_add(span.last_ms - span.first_ms)?;
                }
            }
        }
        (elapsed_ms > 0).then(|| Decode {
            basis: if self.model_output.rate_basis == OutputRateBasis::UpstreamStream {
                "upstreamChunks"
            } else {
                "nativeChunks"
            }
            .into(),
            tokens,
            elapsed_ms,
            coverage: (!self.model_output.complete).then(|| "partial".into()),
        })
    }

    pub fn model_end(&mut self, now: u64, kind: OutputSubtype, index: u64) {
        if self.model_active.is_none()
            && self.model_closed == Some(index)
            && now >= self.latest_time
        {
            return;
        }
        if now < self.latest_time || self.model_active != Some((kind, index)) {
            self.invalidate_model_output();
            return;
        }
        self.seal_decode();
        self.latest_time = now;
        self.model_sealed = self.model_output.active_tokens;
        self.model_block.clear();
        self.model_active = None;
        self.model_closed = Some(index);
        self.model_output.subtype = None;
    }

    pub fn model_thinking(&mut self, now: u64, nonempty: bool) {
        if self.model_active.is_some() || now < self.latest_time {
            self.invalidate_model_output();
        }
        self.latest_time = self.latest_time.max(now);
        self.model_output.subtype = if self.start.is_some() && nonempty {
            Some(OutputSubtype::Thinking)
        } else {
            None
        };
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    pub fn reset(&mut self) {
        let sequence = self.sequence;
        let generation = self.generation + 1;
        *self = Self::default();
        self.sequence = sequence;
        self.generation = generation;
    }

    pub fn start(&mut self, now: u64) {
        if self.start.is_some() || now < self.latest_time {
            return;
        }
        self.pause(Phase::Waiting);
        self.attempt += 1;
        self.statistics.start();
        self.start = Some(now);
        self.latest_time = now;
        self.retry_attempt = None;
        self.retry_delay_ms = None;
        self.rate_limited = false;
        self.estimate_available = true;
    }

    pub fn pause(&mut self, phase: Phase) {
        if self.start.is_some() && self.statistics.summary.pending != 0 {
            self.invalidate_model_output();
        }
        self.decode_span = None;
        self.decode_allowed = false;
        self.model_block.clear();
        self.model_sealed = 0;
        self.model_active = None;
        self.model_closed = None;
        self.model_output.active_tokens = 0;
        self.model_output.subtype = None;
        if self.start.is_some() {
            self.statistics.finish(Record {
                key: self.attempt_key(),
                outcome: Outcome::Unavailable,
                duration_ms: None,
                first_ms: None,
                output_tokens: None,
                answer: None,
                text: None,
            });
        }
        self.phase = phase;
        self.start = None;
        self.first = None;
        self.last = None;
        self.samples.clear();
        self.block.clear();
        self.sealed_tokens = 0;
        self.output_ms = 0;
        self.output_since = None;
        self.active_text = None;
        self.closed_text = None;
        self.saw_text = false;
        self.estimate_available = false;
        if phase != Phase::Retrying {
            self.retry_attempt = None;
            self.retry_delay_ms = None;
            self.rate_limited = false;
        }
    }

    pub fn pause_at(&mut self, now: u64, phase: Phase, outcome: Outcome) {
        self.finish_outcome(now, None, outcome);
        self.pause(phase);
    }

    pub fn retry(&mut self, attempt: Option<u64>, delay: Option<u64>, rate_limited: bool) {
        self.pause(Phase::Retrying);
        self.retry_attempt = attempt;
        self.retry_delay_ms = delay;
        self.rate_limited = rate_limited;
    }

    /// First output includes tool arguments, independently of text throughput eligibility.
    pub fn first_output(&mut self, now: u64) {
        if let Some(start) = self.start {
            if now >= self.latest_time {
                self.latest_time = now;
                self.first.get_or_insert(now - start);
                self.last = Some(now - start);
                self.phase = Phase::Streaming;
            }
        }
    }

    pub fn invalidate_text(&mut self) {
        self.estimate_available = false;
        self.output_since = None;
        self.active_text = None;
        self.samples.clear();
    }

    pub fn text_start(&mut self, now: u64, index: u64) {
        if self.start.is_none() || !self.estimate_available {
            return;
        }
        if now < self.latest_time || self.active_text.is_some_and(|active| active != index) {
            self.invalidate_text();
            return;
        }
        if self.active_text == Some(index) || self.closed_text.is_some_and(|closed| index <= closed)
        {
            self.latest_time = now;
            return;
        }
        self.latest_time = now;
        self.phase = Phase::Streaming;
        self.active_text = Some(index);
        self.output_since = Some(now);
        self.saw_text = true;
        if self.samples.is_empty() {
            self.samples.push_back(Sample {
                at_ms: 0,
                tokens: 0,
            });
        }
    }

    pub fn text_delta(
        &mut self,
        now: u64,
        index: u64,
        delta: &str,
        tokenize: impl Fn(&str) -> usize,
    ) {
        if delta.is_empty() {
            return;
        }
        let ordered = now >= self.latest_time;
        self.first_output(now);
        if !ordered || self.active_text != Some(index) {
            self.invalidate_text();
        }
        if !self.estimate_available {
            return;
        }
        let output_elapsed = self.output_elapsed(now);
        let tokens = append_tokens(&mut self.block, &mut self.sealed_tokens, delta, tokenize);
        let sample = Sample {
            at_ms: output_elapsed,
            tokens,
        };
        if self.samples.len() > 1
            && self
                .samples
                .back()
                .is_some_and(|s| s.at_ms / BUCKET_MS == output_elapsed / BUCKET_MS)
        {
            self.samples.pop_back();
        }
        self.samples.push_back(sample);
        while self.samples.len() > 2
            && self.samples[1].at_ms < output_elapsed.saturating_sub(WINDOW_MS)
        {
            self.samples.pop_front();
        }
    }

    pub fn output_without_estimate(&mut self, now: u64) {
        self.first_output(now);
        self.invalidate_text();
    }

    fn output_elapsed(&self, now: u64) -> u64 {
        self.output_ms + self.output_since.map_or(0, |s| now.saturating_sub(s))
    }

    pub fn text_end(&mut self, now: u64, index: u64) {
        if self.start.is_none() || !self.estimate_available {
            return;
        }
        if self.active_text.is_none() && self.closed_text == Some(index) && now >= self.latest_time
        {
            self.latest_time = now;
            return;
        }
        if now < self.latest_time || self.active_text != Some(index) {
            self.invalidate_text();
            return;
        }
        self.output_ms = self.output_elapsed(now);
        self.output_since = None;
        self.active_text = None;
        self.closed_text = Some(index);
        self.latest_time = now;
        // Seal this block's count: tokens never join across distinct text blocks.
        self.sealed_tokens = self.samples.back().map_or(0, |s| s.tokens);
        self.block.clear();
    }

    pub fn exclude_text(&mut self, now: u64) {
        if now < self.latest_time || self.active_text.is_some() {
            self.invalidate_text(); // a missing text_end cannot manufacture a matched interval
        }
        self.latest_time = self.latest_time.max(now);
    }

    pub fn thinking(&mut self, now: u64) {
        if self.start.is_none() {
            return;
        }
        self.exclude_text(now);
        self.phase = Phase::Streaming;
    }

    pub fn finish(&mut self, now: u64, output: Option<f64>, successful: bool) {
        self.finish_outcome(
            now,
            output,
            if successful {
                Outcome::Completed
            } else {
                Outcome::Unavailable
            },
        );
    }

    pub fn finish_outcome(&mut self, now: u64, output: Option<f64>, outcome: Outcome) {
        let Some(start) = self.start else {
            return;
        };
        let duration = (now >= self.latest_time).then(|| now.saturating_sub(start));
        if duration.is_none() || outcome == Outcome::Unavailable {
            self.invalidate_model_output();
        }
        // Terminal evidence closes a reliably observed partial block, including failed/aborted output.
        self.seal_decode();
        self.model_output.finalized_tokens += self.model_output.active_tokens;
        self.model_output.active_tokens = 0;
        self.model_output.finalized_attempts += 1;
        let answer = duration.map(|_| Answer {
            first_ms: self.first,
            output_ms: 0,
            output_tokens: None,
        });
        let text = duration.map(|_| TextOutput {
            output_ms: self.output_ms,
            output_tokens: (outcome == Outcome::Completed
                && self.estimate_available
                && self.saw_text
                && self.active_text.is_none())
            .then(|| self.samples.back().map(|s| s.tokens as f64))
            .flatten(),
        });
        self.statistics.finish(Record {
            key: self.attempt_key(),
            outcome,
            duration_ms: duration,
            first_ms: duration.and(self.first),
            answer: answer.clone(),
            text: text.clone(),
            output_tokens: (outcome == Outcome::Completed)
                .then_some(output)
                .flatten()
                .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 9_007_199_254_740_991.0),
        });
        if outcome == Outcome::Completed && duration.is_some() {
            self.completed = Some(Completed {
                attempt: self.attempt,
                duration_ms: now - start,
                answer,
                text,
                output_tokens: output.filter(|n| n.is_finite() && *n >= 0.0),
            });
        }
        self.latest_time = self.latest_time.max(now);
        self.pause(Phase::Unavailable);
    }

    pub fn attempt_key(&self) -> Key {
        Key {
            generation: self.generation.max(1),
            attempt: self.attempt,
        }
    }

    pub fn correct_usage(&mut self, key: Key, output: Option<f64>) -> bool {
        let changed = self.statistics.late_usage(key, output);
        if changed
            && key.generation == self.generation.max(1)
            && self
                .completed
                .as_ref()
                .is_some_and(|c| c.attempt == key.attempt)
        {
            self.late_usage(output);
        }
        changed
    }

    pub fn late_usage(&mut self, output: Option<f64>) -> bool {
        let Some(completed) = self.completed.as_mut() else {
            return false;
        };
        if completed.output_tokens.is_some() {
            return false;
        }
        completed.output_tokens = output.filter(|n| n.is_finite() && *n >= 0.0);
        completed.output_tokens.is_some()
    }

    pub fn snapshot(&mut self, now: u64) -> Snapshot {
        self.sequence += 1;
        self.current_snapshot(now)
    }

    /// Read-only attachment projection: does not recount attempts or advance sequence.
    pub fn current_snapshot(&self, now: u64) -> Snapshot {
        Snapshot {
            throughput_basis: "textStream".into(),
            model_output: ModelOutput {
                decode: self.decode(),
                ..self.model_output.clone()
            },
            generation: self.generation.max(1),
            sequence: self.sequence,
            attempt: self.attempt,
            phase: self.phase,
            elapsed_ms: self.start.map_or(0, |s| now.saturating_sub(s)),
            output_elapsed_ms: self.output_elapsed(now),
            output_active: self.output_since.is_some(),
            first_ms: self.first,
            last_ms: self.last,
            samples: self.samples.iter().cloned().collect(),
            completed: self.completed.clone(),
            retry_attempt: self.retry_attempt,
            retry_delay_ms: self.retry_delay_ms,
            rate_limited: self.rate_limited,
            call_statistics: CallStatistics {
                summary: self.statistics.summary.clone(),
                persistence: self.persistence,
                restored: self.restored,
                session_path: self.saved_session_path.clone(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changed_output_meaning_does_not_mix_delivery_populations_or_reset_first_calls() {
        let mut m = Measurements::default();
        m.start(0);
        m.set_output_rate_basis(OutputRateBasis::NativeDelivery);
        m.model_start(1, OutputSubtype::Text, 0);
        m.model_delta(10, OutputSubtype::Text, 0, "abc", str::len);
        m.model_delta(20, OutputSubtype::Text, 0, "def", str::len);
        m.model_end(30, OutputSubtype::Text, 0);
        m.first_output(10);
        m.finish_outcome(40, Some(9999.0), Outcome::Completed);
        m.start(50);
        m.set_output_rate_basis(OutputRateBasis::GenerationUnavailable);
        assert!(m.current_snapshot(50).model_output.decode.is_none());
        m.model_start(51, OutputSubtype::Arguments, 0);
        m.model_delta(60, OutputSubtype::Arguments, 0, "123", str::len);
        m.model_delta(61, OutputSubtype::Arguments, 0, "456789", str::len);
        m.model_end(70, OutputSubtype::Arguments, 0);
        m.first_output(60);
        m.finish_outcome(80, None, Outcome::Cancelled);
        m.late_usage(Some(9999.0));
        let s = m.current_snapshot(80);
        let d = s.model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (6, 1));
        assert_eq!(d.coverage.as_deref(), Some("partial"));
        assert_eq!(
            s.model_output.rate_basis,
            OutputRateBasis::GenerationUnavailable
        );
        assert_eq!(s.call_statistics.summary.calls, 2);
        assert_eq!(
            m.current_snapshot(80).model_output.decode.unwrap().tokens,
            6
        );
        m.start(90);
        m.set_output_rate_basis(OutputRateBasis::NativeDelivery);
        assert!(m.current_snapshot(90).model_output.decode.is_none());
        m.model_start(91, OutputSubtype::Text, 0);
        m.model_delta(100, OutputSubtype::Text, 0, "one", str::len);
        m.model_delta(200, OutputSubtype::Text, 0, "two", str::len);
        let d = m.current_snapshot(200).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (3, 100));
        m.reset();
        assert_eq!(
            m.current_snapshot(200).model_output.rate_basis,
            OutputRateBasis::Unknown
        );
    }

    #[test]
    fn upstream_pairs_use_source_receipts_not_pipe_spacing_and_exclude_thinking() {
        let mut m = Measurements::default();
        m.start(0);
        m.set_output_rate_basis(OutputRateBasis::UpstreamStream);
        m.first_output(1);
        for (kind, index, first, last, initial, delta) in [
            (OutputSubtype::Text, 0, 1000, 4000, "abc", "123456"),
            (OutputSubtype::Arguments, 1, 8000, 9000, "{", "1234"),
        ] {
            m.model_start(1, kind, index);
            m.model_delta_at(1, first, kind, index, initial, str::len);
            m.model_delta_at(1, last, kind, index, delta, str::len);
            m.model_end(1, kind, index);
            m.model_thinking(1, true);
        }
        let s = m.current_snapshot(1);
        let d = s.model_output.decode.unwrap();
        assert_eq!(d.basis, "upstreamChunks");
        assert_eq!((d.tokens, d.elapsed_ms), (10, 4000));
        assert_eq!(s.first_ms, Some(1));
        assert_eq!(s.elapsed_ms, 1); // A buffered native receipt must not compress the source interval.
    }

    #[test]
    fn same_source_chunk_never_gains_time_from_native_processing_and_rollback_fails_closed() {
        let mut m = Measurements::default();
        m.start(0);
        m.set_output_rate_basis(OutputRateBasis::UpstreamStream);
        m.first_output(1);
        m.model_start(1, OutputSubtype::Text, 0);
        m.model_delta_at(10, 1000, OutputSubtype::Text, 0, "abc", str::len);
        m.model_delta_at(5000, 1000, OutputSubtype::Text, 0, "def", str::len);
        assert!(m.current_snapshot(5000).model_output.decode.is_none());
        m.model_delta_at(6000, 2000, OutputSubtype::Text, 0, "ghi", str::len);
        let d = m.current_snapshot(6000).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (3, 1000)); // All first-chunk tokens were excluded.
        m.model_delta_at(7000, 1999, OutputSubtype::Text, 0, "bad", str::len);
        let s = m.current_snapshot(7000);
        assert!(s.model_output.decode.is_none());
        assert!(!s.model_output.complete);
        assert_eq!(s.call_statistics.summary.calls, 1);
    }

    #[test]
    fn decode_pairs_exclude_initial_population_gaps_and_end_tail_without_tokenizer_work() {
        use std::cell::Cell;
        let calls = Cell::new(0);
        let tokenize = |s: &str| {
            calls.set(calls.get() + 1);
            s.len()
        };
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(100, OutputSubtype::Text, 0);
        m.model_delta(1000, OutputSubtype::Text, 0, "12345", tokenize);
        assert!(m.current_snapshot(1000).model_output.decode.is_none());
        m.model_delta(1500, OutputSubtype::Text, 0, "6789", tokenize);
        m.model_delta(2000, OutputSubtype::Text, 0, "abcdef", tokenize);
        let d = m.current_snapshot(8000).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (10, 1000));
        m.model_end(9000, OutputSubtype::Text, 0);
        m.model_end(9000, OutputSubtype::Text, 0);
        m.model_thinking(10000, true);
        m.model_start(11000, OutputSubtype::Arguments, 2);
        m.model_delta(12000, OutputSubtype::Arguments, 2, "first", tokenize);
        m.model_delta(
            15000,
            OutputSubtype::Arguments,
            2,
            &"a".repeat(30),
            tokenize,
        );
        m.finish_outcome(20000, None, Outcome::Cancelled);
        m.finish_outcome(21000, None, Outcome::Cancelled);
        m.late_usage(Some(99999.0));
        let s = m.current_snapshot(30000);
        let d = s.model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (40, 4000));
        assert!(s.model_output.complete);
        assert_eq!(s.model_output.active_tokens, 0);
        assert_eq!(calls.get(), 5);
    }

    #[test]
    fn decode_bursts_do_not_poison_later_measurable_spans_and_reset_clears_pairs() {
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(0, OutputSubtype::Arguments, 0);
        m.model_delta(1, OutputSubtype::Arguments, 0, &"a".repeat(50), str::len);
        m.model_delta(1, OutputSubtype::Arguments, 0, "more", str::len);
        m.model_end(5000, OutputSubtype::Arguments, 0);
        assert!(m.current_snapshot(5000).model_output.decode.is_none());
        m.model_start(6000, OutputSubtype::Text, 1);
        m.model_delta(6000, OutputSubtype::Text, 1, "first", str::len);
        m.model_delta(6000, OutputSubtype::Text, 1, "same", str::len);
        m.model_delta(6001, OutputSubtype::Text, 1, "x", str::len);
        let d = m.current_snapshot(10000).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (1, 1)); // no cap or extrapolation
        m.finish_outcome(10000, None, Outcome::Failed);
        assert!(m.current_snapshot(10000).model_output.complete);
        m.reset();
        assert!(m.current_snapshot(11000).model_output.decode.is_none());
    }

    #[test]
    fn decode_many_unicode_spans_keep_bounded_state_and_existing_estimator_call_count() {
        use std::cell::Cell;
        let actual = Cell::new(0);
        let reference = Cell::new(0);
        let mut m = Measurements::default();
        m.start(0);
        let unicode = "世界🙂".repeat(1000);
        for index in 0..205 {
            let mut block = String::new();
            let mut sealed = 0;
            m.model_start(index * 10, OutputSubtype::Arguments, index);
            for (offset, delta) in [(1, unicode.as_str()), (3, " more")] {
                append_tokens(&mut block, &mut sealed, delta, |s| {
                    reference.set(reference.get() + 1);
                    s.chars().count()
                });
                m.model_delta(
                    index * 10 + offset,
                    OutputSubtype::Arguments,
                    index,
                    delta,
                    |s| {
                        actual.set(actual.get() + 1);
                        s.chars().count()
                    },
                );
                assert!(m.model_block.len() <= BLOCK_BYTES);
            }
            m.model_end(index * 10 + 9, OutputSubtype::Arguments, index);
            assert!(m.decode_span.is_none());
        }
        let d = m.current_snapshot(3000).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (205 * 5, 205 * 2));
        assert_eq!(actual.get(), reference.get());
    }

    #[test]
    fn decode_recovers_on_later_block_after_decreasing_estimate() {
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(10, OutputSubtype::Text, 0);
        m.model_delta(100, OutputSubtype::Text, 0, "a", |_| 5);
        m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 4);
        assert!(m.current_snapshot(200).model_output.decode.is_none());
        m.model_end(300, OutputSubtype::Text, 0);
        m.model_start(400, OutputSubtype::Arguments, 1);
        m.model_delta(500, OutputSubtype::Arguments, 1, "first", str::len);
        m.model_delta(700, OutputSubtype::Arguments, 1, " more", str::len);
        let output = m.current_snapshot(700).model_output;
        assert!(
            !output.complete,
            "whole-population coverage stays incomplete"
        );
        let decode = output.decode.expect("later independent pair must recover");
        assert_eq!((decode.tokens, decode.elapsed_ms), (5, 200));
    }

    #[test]
    fn recovery_discards_prior_pairs_and_never_reuses_contaminated_block() {
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(10, OutputSubtype::Text, 0);
        m.model_delta(20, OutputSubtype::Text, 0, "a", str::len);
        m.model_delta(30, OutputSubtype::Text, 0, "bc", str::len);
        m.model_end(40, OutputSubtype::Text, 0);
        assert_eq!(
            m.current_snapshot(40).model_output.decode.unwrap().tokens,
            2
        );
        m.model_start(50, OutputSubtype::Text, 1);
        m.model_delta(60, OutputSubtype::Text, 1, "a", |_| 5);
        m.model_delta(70, OutputSubtype::Text, 1, "b", |_| 4);
        m.model_delta(80, OutputSubtype::Text, 1, "c", |_| 9);
        assert!(m.current_snapshot(80).model_output.decode.is_none());
        m.model_end(90, OutputSubtype::Text, 1);
        m.model_start(100, OutputSubtype::Arguments, 2);
        m.model_delta(110, OutputSubtype::Arguments, 2, "x", str::len);
        m.model_delta(130, OutputSubtype::Arguments, 2, "yz", str::len);
        let d = m.current_snapshot(130).model_output.decode.unwrap();
        assert_eq!(
            (d.tokens, d.elapsed_ms, d.coverage.as_deref()),
            (2, 20, Some("partial"))
        );
        m.finish_outcome(140, None, Outcome::Cancelled);
        m.finish_outcome(150, None, Outcome::Cancelled);
        let d = m.current_snapshot(150).model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (2, 20));
    }

    #[test]
    fn repeated_declines_discard_measurable_intervals_and_allow_known_zero_afterward() {
        let mut m = Measurements::default();
        m.start(0);
        for index in 0..2 {
            let t = index * 100;
            m.model_start(t + 1, OutputSubtype::Text, index);
            m.model_delta(t + 2, OutputSubtype::Text, index, "a", |_| 5);
            m.model_delta(t + 12, OutputSubtype::Text, index, "b", |_| 8);
            let d = m.current_snapshot(t + 12).model_output.decode.unwrap();
            assert_eq!((d.tokens, d.elapsed_ms), (3, 10));
            m.model_delta(t + 22, OutputSubtype::Text, index, "c", |_| 4);
            assert!(m.current_snapshot(t + 22).model_output.decode.is_none());
            m.model_end(t + 23, OutputSubtype::Text, index);
        }
        m.model_start(201, OutputSubtype::Arguments, 2);
        m.model_delta(202, OutputSubtype::Arguments, 2, "a", |_| 1);
        m.model_delta(212, OutputSubtype::Arguments, 2, "b", |_| 1);
        let d = m.current_snapshot(212).model_output.decode.unwrap();
        assert_eq!(
            (d.tokens, d.elapsed_ms, d.coverage.as_deref()),
            (0, 10, Some("partial"))
        );
    }

    #[test]
    fn recovery_can_begin_in_a_later_attempt_without_recounting() {
        let mut m = Measurements::default();
        m.start(0);
        m.model_start(1, OutputSubtype::Text, 0);
        m.model_delta(2, OutputSubtype::Text, 0, "x", |_| 4);
        m.model_delta(3, OutputSubtype::Text, 0, "y", |_| 3);
        m.finish_outcome(4, None, Outcome::Failed);
        assert!(m.current_snapshot(4).model_output.decode.is_none());
        m.start(10);
        m.model_start(11, OutputSubtype::Text, 0);
        m.model_delta(12, OutputSubtype::Text, 0, "hello", str::len);
        m.model_delta(22, OutputSubtype::Text, 0, " world", str::len);
        m.model_end(23, OutputSubtype::Text, 0);
        m.finish_outcome(24, None, Outcome::Completed);
        let output = m.current_snapshot(24).model_output;
        assert!(!output.complete);
        assert_eq!(output.finalized_attempts, 2);
        let decode = output.decode.unwrap();
        assert_eq!((decode.tokens, decode.elapsed_ms), (6, 10));
        assert_eq!(decode.coverage.as_deref(), Some("partial"));
    }

    #[test]
    fn decode_estimator_zero_is_known_but_decrease_and_bad_boundaries_fail_closed() {
        for case in 0..6 {
            let mut m = Measurements::default();
            m.start(0);
            m.model_start(10, OutputSubtype::Text, 0);
            m.model_delta(100, OutputSubtype::Text, 0, "a", |_| 5);
            match case {
                0 => m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 5),
                1 => m.model_delta(200, OutputSubtype::Text, 0, "b", |_| 4),
                2 => m.model_delta(90, OutputSubtype::Text, 0, "b", |_| 6),
                3 => m.model_start(200, OutputSubtype::Arguments, 1),
                4 => m.model_thinking(200, true),
                _ => m.model_delta(200, OutputSubtype::Text, 1, "b", |_| 6),
            }
            let s = m.current_snapshot(300);
            assert_eq!(s.model_output.complete, case == 0, "case {case}");
            if case == 0 {
                let d = s.model_output.decode.unwrap();
                assert_eq!((d.tokens, d.elapsed_ms), (0, 100));
            }
        }
    }

    #[test]
    fn model_output_is_bounded_chunk_independent_disjoint_and_survives_record_eviction() {
        let mut m = Measurements {
            generation: 5,
            ..Default::default()
        };
        let content = "世界🙂".repeat(1000);
        for attempt in 0..205 {
            m.start(attempt * 100);
            m.model_start(attempt * 100, OutputSubtype::Arguments, 0);
            let text = if attempt == 0 {
                content.as_str()
            } else {
                "repeat"
            };
            for chunk in text.chars() {
                m.model_delta(
                    attempt * 100,
                    OutputSubtype::Arguments,
                    0,
                    &chunk.to_string(),
                    |s| s.chars().count(),
                );
                assert!(m.model_block.len() <= BLOCK_BYTES);
            }
            assert_eq!(m.model_output.active_tokens, text.chars().count());
            m.finish_outcome(attempt * 100 + 1, None, Outcome::Cancelled);
            assert_eq!(m.model_output.active_tokens, 0);
        }
        assert!(m.model_output.complete);
        assert_eq!(
            m.model_output.finalized_tokens,
            content.chars().count() + 204 * 6
        );
        assert_eq!(m.model_output.finalized_attempts, 205);
        assert_eq!(m.statistics.saved().records.len(), 200);
        let before = m.current_snapshot(21000).model_output;
        let after = m.current_snapshot(22000).model_output;
        assert_eq!(before.finalized_tokens, after.finalized_tokens);
        m.reset();
        assert_eq!(m.current_snapshot(23000).model_output.finalized_tokens, 0);
    }

    #[test]
    fn attachment_projection_is_read_only_and_identity_bound() {
        let mut measurements = Measurements {
            generation: 1,
            ..Default::default()
        };
        measurements.start(10);
        measurements.text_start(15, 0);
        measurements.text_delta(20, 0, "observed", |_| 2);
        measurements.text_end(30, 0);
        measurements.finish(40, Some(8.0), true);
        let published = measurements.snapshot(40);
        let revision = measurements.statistics.revision;
        let first = measurements.current_snapshot(50);
        let second = measurements.current_snapshot(60);
        assert_eq!(first.sequence, published.sequence);
        assert_eq!(second.sequence, published.sequence);
        assert_eq!(second.call_statistics.summary.calls, 1);
        assert_eq!(second.call_statistics.summary.output_tokens_sum, 8.0);
        assert_eq!(measurements.statistics.revision, revision);
        measurements.reset();
        assert_ne!(
            measurements.current_snapshot(70).generation,
            first.generation
        );
        assert_eq!(
            measurements
                .current_snapshot(70)
                .call_statistics
                .summary
                .calls,
            0
        );
    }

    #[test]
    fn thinking_changes_first_but_not_matched_answer_speed() {
        for delay in [0, 10_000] {
            let mut m = Measurements::default();
            m.start(0);
            m.thinking(100);
            assert_eq!(m.current_snapshot(100).first_ms, None);
            assert!(m
                .current_snapshot(100)
                .samples
                .iter()
                .all(|s| s.tokens == 0));
            m.text_start(500 + delay, 0);
            m.text_delta(1000 + delay, 0, "answer", |_| 20);
            m.text_delta(2000 + delay, 0, " more", |_| 40);
            m.text_end(3000 + delay, 0);
            m.thinking(4000 + delay);
            m.text_start(7500 + delay, 2);
            m.text_delta(8000 + delay, 2, " end", |_| 20);
            m.text_end(9000 + delay, 2);
            m.finish(10_000 + delay, Some(900.0), true);
            let s = m.current_snapshot(10_000 + delay);
            let completed = s.completed.unwrap();
            assert_eq!(completed.answer.unwrap().first_ms, Some(1000 + delay));
            let text = completed.text.unwrap();
            assert_eq!(text.output_ms, 4000);
            assert_eq!(text.output_tokens, Some(60.0));
            assert_eq!(
                s.call_statistics.summary.answer.first_ms_sum,
                (1000 + delay) as f64
            );
            assert_eq!(s.call_statistics.summary.text.output_ms_sum, 4000.0);
            assert_eq!(s.call_statistics.summary.text.output_tokens_sum, 60.0);
            assert_eq!(s.call_statistics.summary.answer.output_tokens_sum, 0.0);
            assert!(m.statistics.saved().valid());
        }
    }

    #[test]
    fn thinking_only_and_legacy_do_not_supply_answer_rates_or_first() {
        let mut m = Measurements::default();
        m.start(0);
        m.thinking(1000);
        m.finish(6000, Some(500.0), true);
        assert_eq!(m.statistics.summary.answer, Default::default());
        let mut legacy = m.statistics.saved();
        legacy.summary.first_ms_sum = 4000.0;
        legacy.summary.first_measured_count = 1;
        legacy.records[0].first_ms = Some(4000);
        legacy.records[0].answer = None;
        let mut fresh = Measurements {
            generation: 2,
            ..Default::default()
        };
        assert!(fresh.statistics.restore(legacy));
        fresh.start(10_000);
        fresh.text_start(11_000, 0);
        fresh.text_delta(12_000, 0, "text", |_| 10);
        fresh.text_end(12_500, 0);
        fresh.finish(13_000, Some(700.0), true);
        assert_eq!(fresh.statistics.summary.answer.first_ms_sum, 2000.0);
        assert_eq!(fresh.statistics.summary.answer.first_measured_count, 1);
        assert_eq!(fresh.statistics.summary.text.output_tokens_sum, 10.0);
    }

    #[test]
    fn response_average_includes_wait_and_excludes_following_tools() {
        let mut m = Measurements::default();
        m.start(0);
        m.text_start(1000, 0);
        m.text_delta(2000, 0, "hello", |_| 1);
        m.start(3000); // duplicate does not reset
        m.text_delta(4000, 0, " world", |_| 2);
        m.text_end(4000, 0);
        let s = m.snapshot(4500);
        assert_eq!(s.first_ms, Some(2000));
        assert_eq!(s.elapsed_ms - s.last_ms.unwrap(), 500);
        m.finish(5000, Some(100.0), true);
        m.pause(Phase::Tools);
        let s = m.snapshot(15000);
        let last = s.completed.unwrap();
        assert_eq!(
            last.output_tokens.unwrap() / (last.duration_ms as f64 / 1000.0),
            20.0
        );
        assert!(s.samples.is_empty());
        assert_eq!(s.phase, Phase::Tools);
    }

    #[test]
    fn retries_and_invalid_or_hidden_usage_never_join_attempts() {
        let mut m = Measurements::default();
        m.start(0);
        m.text_start(1000, 0);
        m.text_delta(2000, 0, "partial", |_| 2);
        m.retry(Some(1), Some(1000), true);
        m.finish(4000, Some(200.0), true);
        assert!(m.snapshot(4000).completed.is_none());
        m.start(5000);
        m.finish(10000, Some(100.0), true); // hidden reasoning, no visible output
        let s = m.snapshot(10000);
        assert_eq!(s.completed.unwrap().duration_ms, 5000);
        assert_eq!(s.first_ms, None);
        assert!(!s.rate_limited);
        m.start(11000);
        m.finish(11000, Some(f64::NAN), true);
        assert!(m.snapshot(11000).completed.unwrap().output_tokens.is_none());
        m.start(12000);
        m.finish(13000, Some(0.0), true);
        assert_eq!(
            m.snapshot(13000).completed.unwrap().output_tokens,
            Some(0.0)
        );
    }

    #[test]
    fn unavailable_tokenizer_preserves_timing_without_fake_zero_estimate() {
        let mut m = Measurements::default();
        m.start(0);
        m.output_without_estimate(2000);
        let s = m.snapshot(2500);
        assert_eq!(s.first_ms, Some(2000));
        assert!(s.samples.is_empty());
        m.finish(5000, Some(100.0), true);
        assert_eq!(
            m.snapshot(5000).completed.unwrap().output_tokens,
            Some(100.0)
        );
    }

    #[test]
    fn matching_blocks_sum_time_and_counts_not_gaps_or_arguments() {
        let mut m = Measurements::default();
        m.start(0);
        m.first_output(50); // independent tool-argument First
        m.text_start(100, 0);
        m.text_start(200, 0); // duplicate cannot restart
        m.text_delta(350, 0, "one", str::len);
        m.text_end(400, 0);
        m.text_end(450, 0); // duplicate cannot add time
        m.thinking(500);
        m.first_output(900); // arguments do not contribute tokens/time
        m.text_start(1000, 2);
        m.text_delta(1100, 2, "two", str::len);
        m.text_end(1200, 2);
        m.finish(1300, Some(999.0), true);
        let text = &m.statistics.summary.text;
        assert_eq!(text.output_ms_sum, 500.0);
        assert_eq!(text.output_tokens_sum, 6.0);
        assert_eq!(text.rate_measured_count, 1);
        assert_eq!(m.statistics.summary.answer.first_ms_sum, 50.0);
        assert_eq!(m.statistics.summary.answer.output_ms_sum, 0.0);
        assert!(m.statistics.saved().valid());
    }

    #[test]
    fn empty_block_is_measured_zero_but_missing_and_malformed_are_unavailable() {
        for case in 0..9 {
            let mut m = Measurements::default();
            m.start(0);
            if case != 1 {
                m.text_start(100, 0);
            }
            match case {
                0 => {} // measured empty block
                1 => m.text_delta(200, 0, "outside", str::len),
                2 => m.text_start(200, 1), // overlap
                3 => m.text_delta(90, 0, "backwards", str::len),
                4 => m.thinking(200), // missing end before exclusion
                5 => m.output_without_estimate(200),
                6 => m.text_delta(200, 1, "foreign", str::len),
                8 => {
                    m.text_start(200, 0);
                    m.text_delta(150, 0, "backwards after duplicate", str::len);
                }
                _ => m.text_delta(200, 0, "unfinished", str::len),
            }
            if case != 7 {
                m.text_end(400, 0);
            }
            m.finish(500, Some(99.0), true);
            assert_eq!(
                m.statistics.summary.text.rate_measured_count,
                u64::from(case == 0)
            );
            assert_eq!(m.statistics.summary.text.output_tokens_sum, 0.0);
            assert!(m.statistics.saved().valid(), "case {case}");
        }
    }

    #[test]
    fn interrupt_reset_and_tool_only_cannot_publish_text_rate() {
        let mut m = Measurements::default();
        m.start(0);
        m.text_start(100, 0);
        m.text_delta(200, 0, "partial", str::len);
        m.pause_at(300, Phase::Tools, Outcome::Interrupted);
        assert!(m.completed.is_none());
        assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
        m.start(400);
        m.first_output(450);
        m.finish(600, Some(500.0), true);
        assert_eq!(m.statistics.summary.answer.first_ms_sum, 250.0); // interrupted 200 + tool-only 50
        assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
        m.reset();
        m.start(700);
        m.text_end(800, 0);
        m.finish(900, None, true);
        assert_eq!(m.statistics.summary.text.rate_measured_count, 0);
    }

    #[test]
    fn bounded_samples_content_and_out_of_order_clock() {
        let mut m = Measurements::default();
        m.start(0);
        m.text_start(1, 0);
        m.text_delta(1, 0, "", str::len);
        assert_eq!(m.snapshot(1).first_ms, None);
        for now in 2..20000 {
            m.text_delta(now, 0, "世界🙂", str::len);
        }
        assert!(m.block.len() <= BLOCK_BYTES);
        assert!(m.samples.len() <= 53);
        let last = m.last;
        m.text_delta(100, 0, "old", str::len);
        assert_eq!(m.last, last);
        m.finish(20000, Some(9.0), false);
        assert!(m.snapshot(20000).completed.is_none());
    }
}
