use super::call_statistics::{Answer, Key, Outcome, Record, Statistics, Summary};
use serde::{Deserialize, Serialize};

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
    pub summary: CallSummary,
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

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelOutput {
    pub subtype: Option<OutputSubtype>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirstSummary {
    pub first_ms_sum: f64,
    pub first_measured_count: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallSummary {
    pub answer: FirstSummary,
    pub calls: u64,
    pub retries: u64,
    pub completed: u64,
    pub failures: u64,
    pub cancelled: u64,
    pub interrupted: u64,
    pub incomplete: u64,
    pub pending: u64,
    pub first_ms_sum: f64,
    pub first_measured_count: u64,
    pub duration_ms_sum: f64,
    pub duration_measured_count: u64,
}

impl From<&Summary> for CallSummary {
    fn from(summary: &Summary) -> Self {
        Self {
            answer: FirstSummary {
                first_ms_sum: summary.answer.first_ms_sum,
                first_measured_count: summary.answer.first_measured_count,
            },
            calls: summary.calls,
            retries: summary.retries,
            completed: summary.completed,
            failures: summary.failures,
            cancelled: summary.cancelled,
            interrupted: summary.interrupted,
            incomplete: summary.incomplete,
            pending: summary.pending,
            first_ms_sum: summary.first_ms_sum,
            first_measured_count: summary.first_measured_count,
            duration_ms_sum: summary.duration_ms_sum,
            duration_measured_count: summary.duration_measured_count,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub model_output: ModelOutput,
    pub generation: u64,
    pub sequence: u64,
    pub attempt: u64,
    pub phase: Phase,
    pub elapsed_ms: u64,
    pub first_ms: Option<u64>,
    pub retry_attempt: Option<u64>,
    pub retry_delay_ms: Option<u64>,
    pub rate_limited: bool,
    pub call_statistics: CallStatistics,
}

#[derive(Default)]
pub struct MeasurementFlags {
    pub rate_limited: bool,
    pub restored: bool,
}

#[derive(Default)]
pub struct Measurements {
    phase: Phase,
    model_output: ModelOutput,
    model_active: Option<(OutputSubtype, u64)>,
    model_closed: Option<u64>,
    pub flags: MeasurementFlags,
    text_boundaries_valid: bool,
    start: Option<u64>,
    attempt: u64,
    sequence: u64,
    first: Option<u64>,
    active_text: Option<u64>,
    closed_text: Option<u64>,
    retry_attempt: Option<u64>,
    retry_delay_ms: Option<u64>,
    latest_time: u64,
    pub statistics: Statistics,
    pub generation: u64,
    pub persistence: Persistence,
    pub saved_session_path: Option<String>,
}

impl Measurements {
    pub fn model_start(&mut self, now: u64, kind: OutputSubtype, index: u64) {
        if self.start.is_none() || now < self.latest_time {
            return;
        }
        if self.model_active == Some((kind, index)) || self.model_closed.is_some_and(|i| index <= i)
        {
            return;
        }
        if self.model_active.is_some() {
            return;
        }
        self.model_active = Some((kind, index));
        self.latest_time = now;
    }

    pub fn model_delta(&mut self, now: u64, kind: OutputSubtype, index: u64) {
        if self.start.is_some()
            && now >= self.latest_time
            && self.model_active == Some((kind, index))
        {
            self.model_output.subtype = Some(kind);
            self.latest_time = now;
        }
    }

    pub fn model_end(&mut self, now: u64, kind: OutputSubtype, index: u64) {
        if self.model_active.is_none()
            && self.model_closed == Some(index)
            && now >= self.latest_time
        {
            return;
        }
        if now < self.latest_time || self.model_active != Some((kind, index)) {
            return;
        }
        self.latest_time = now;
        self.model_active = None;
        self.model_closed = Some(index);
        self.model_output.subtype = None;
    }

    pub fn model_thinking(&mut self, now: u64, nonempty: bool) {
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
        self.flags.rate_limited = false;
        self.text_boundaries_valid = true;
    }

    pub fn pause(&mut self, phase: Phase) {
        self.model_active = None;
        self.model_closed = None;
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
        self.active_text = None;
        self.closed_text = None;
        self.text_boundaries_valid = false;
        if phase != Phase::Retrying {
            self.retry_attempt = None;
            self.retry_delay_ms = None;
            self.flags.rate_limited = false;
        }
    }

    pub fn pause_at(&mut self, now: u64, phase: Phase, outcome: Outcome) {
        self.finish_outcome(now, outcome);
        self.pause(phase);
    }

    pub fn retry(&mut self, attempt: Option<u64>, delay: Option<u64>, rate_limited: bool) {
        self.pause(Phase::Retrying);
        self.retry_attempt = attempt;
        self.retry_delay_ms = delay;
        self.flags.rate_limited = rate_limited;
    }

    pub fn first_output(&mut self, now: u64) {
        if let Some(start) = self.start {
            if now >= self.latest_time {
                self.latest_time = now;
                self.first.get_or_insert(now - start);
                self.phase = Phase::Streaming;
            }
        }
    }

    pub fn invalidate_text(&mut self) {
        self.text_boundaries_valid = false;
        self.active_text = None;
    }

    pub fn text_start(&mut self, now: u64, index: u64) {
        if self.start.is_none() || !self.text_boundaries_valid {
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
    }

    pub fn text_delta(&mut self, now: u64, index: u64) {
        if now < self.latest_time || self.active_text != Some(index) {
            self.invalidate_text();
        }
    }

    pub fn text_end(&mut self, now: u64, index: u64) {
        if self.start.is_none() || !self.text_boundaries_valid {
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
        self.active_text = None;
        self.closed_text = Some(index);
        self.latest_time = now;
    }

    pub fn exclude_text(&mut self, now: u64) {
        if now < self.latest_time || self.active_text.is_some() {
            self.invalidate_text();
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

    pub fn finish_outcome(&mut self, now: u64, outcome: Outcome) {
        let Some(start) = self.start else {
            return;
        };
        let duration = (now >= self.latest_time).then(|| now.saturating_sub(start));
        self.statistics.finish(Record {
            key: self.attempt_key(),
            outcome,
            duration_ms: duration,
            first_ms: duration.and(self.first),
            answer: duration.map(|_| Answer {
                first_ms: self.first,
                output_ms: 0,
                output_tokens: None,
            }),
            text: None,
            output_tokens: None,
        });
        self.latest_time = self.latest_time.max(now);
        self.pause(Phase::Unavailable);
    }

    fn attempt_key(&self) -> Key {
        Key {
            generation: self.generation.max(1),
            attempt: self.attempt,
        }
    }

    pub fn snapshot(&mut self, now: u64) -> Snapshot {
        self.sequence += 1;
        self.current_snapshot(now)
    }

    pub fn current_snapshot(&self, now: u64) -> Snapshot {
        Snapshot {
            model_output: self.model_output.clone(),
            generation: self.generation.max(1),
            sequence: self.sequence,
            attempt: self.attempt,
            phase: self.phase,
            elapsed_ms: self.start.map_or(0, |s| now.saturating_sub(s)),
            first_ms: self.first,
            retry_attempt: self.retry_attempt,
            retry_delay_ms: self.retry_delay_ms,
            rate_limited: self.flags.rate_limited,
            call_statistics: CallStatistics {
                summary: (&self.statistics.summary).into(),
                persistence: self.persistence,
                restored: self.flags.restored,
                session_path: self.saved_session_path.clone(),
            },
        }
    }
}

#[cfg(test)]
mod tests;
