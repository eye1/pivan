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
mod tests;
