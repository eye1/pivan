//! Numeric receipt facts only. Lifetime selection is scalar; retained detail is bounded.
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};

pub const RECORD_LIMIT: usize = 200;
const MAX_NUMBER: f64 = 9_007_199_254_740_991.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Completed,
    Failed,
    Cancelled,
    Interrupted,
    Unavailable,
}

/// Legacy combined rates and independent corrected First; never used for text throughput.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnswerSummary {
    pub first_ms_sum: f64,
    pub first_measured_count: u64,
    pub output_tokens_sum: f64,
    pub output_ms_sum: f64,
    pub rate_measured_count: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Answer {
    pub first_ms: Option<u64>,
    pub output_ms: u64,
    pub output_tokens: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextSummary {
    pub output_tokens_sum: f64,
    pub output_ms_sum: f64,
    pub rate_measured_count: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextOutput {
    pub output_ms: u64,
    pub output_tokens: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Summary {
    #[serde(default)]
    pub text: TextSummary,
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
    pub output_tokens_sum: f64,
    pub rate_duration_ms_sum: f64,
    pub rate_measured_count: u64,
    #[serde(default)]
    pub answer: AnswerSummary,
}

impl Summary {
    pub fn valid(&self) -> bool {
        let counts = [
            self.calls,
            self.retries,
            self.completed,
            self.failures,
            self.cancelled,
            self.interrupted,
            self.incomplete,
            self.pending,
            self.first_measured_count,
            self.duration_measured_count,
            self.rate_measured_count,
        ];
        counts.iter().all(|&n| n <= MAX_NUMBER as u64)
            && self.pending <= 1
            && self
                .completed
                .checked_add(self.failures)
                .and_then(|n| n.checked_add(self.cancelled))
                .and_then(|n| n.checked_add(self.interrupted))
                .and_then(|n| n.checked_add(self.incomplete))
                .and_then(|n| n.checked_add(self.pending))
                == Some(self.calls)
            && self.duration_measured_count <= self.calls - self.pending
            && self.first_measured_count <= self.duration_measured_count
            && self.rate_measured_count <= self.completed.min(self.duration_measured_count)
            && [
                self.first_ms_sum,
                self.duration_ms_sum,
                self.output_tokens_sum,
                self.rate_duration_ms_sum,
            ]
            .iter()
            .all(|&n| valid_number(n))
            && self.first_ms_sum <= self.duration_ms_sum
            && self.rate_duration_ms_sum <= self.duration_ms_sum
            && (self.first_measured_count != 0 || self.first_ms_sum == 0.0)
            && (self.duration_measured_count != 0 || self.duration_ms_sum == 0.0)
            && (self.rate_measured_count != 0
                || self.output_tokens_sum == 0.0 && self.rate_duration_ms_sum == 0.0)
            && (self.rate_measured_count == 0 || self.rate_duration_ms_sum > 0.0)
            && self.answer.first_measured_count <= self.duration_measured_count
            && self.answer.rate_measured_count <= self.completed.min(self.duration_measured_count)
            && [
                self.answer.first_ms_sum,
                self.answer.output_ms_sum,
                self.answer.output_tokens_sum,
            ]
            .into_iter()
            .all(valid_number)
            && self.answer.first_ms_sum <= self.duration_ms_sum
            && self.answer.output_ms_sum <= self.duration_ms_sum
            && (self.answer.first_measured_count != 0 || self.answer.first_ms_sum == 0.0)
            && (self.answer.rate_measured_count != 0
                || self.answer.output_ms_sum == 0.0 && self.answer.output_tokens_sum == 0.0)
            && (self.answer.rate_measured_count == 0 || self.answer.output_ms_sum > 0.0)
            && self.text.rate_measured_count <= self.completed.min(self.duration_measured_count)
            && valid_number(self.text.output_tokens_sum)
            && valid_number(self.text.output_ms_sum)
            && self.text.output_ms_sum <= self.duration_ms_sum
            && if self.text.rate_measured_count > 0 {
                self.text.output_ms_sum > 0.0
            } else {
                self.text.output_ms_sum == 0.0 && self.text.output_tokens_sum == 0.0
            }
    }

    fn add(&mut self, other: &Self) {
        self.calls += other.calls;
        self.retries += other.retries;
        self.completed += other.completed;
        self.failures += other.failures;
        self.cancelled += other.cancelled;
        self.interrupted += other.interrupted;
        self.incomplete += other.incomplete + other.pending; // process loss never invents duration
        self.first_ms_sum += other.first_ms_sum;
        self.first_measured_count += other.first_measured_count;
        self.duration_ms_sum += other.duration_ms_sum;
        self.duration_measured_count += other.duration_measured_count;
        self.output_tokens_sum += other.output_tokens_sum;
        self.rate_duration_ms_sum += other.rate_duration_ms_sum;
        self.rate_measured_count += other.rate_measured_count;
        self.answer.first_ms_sum += other.answer.first_ms_sum;
        self.answer.first_measured_count += other.answer.first_measured_count;
        self.answer.output_ms_sum += other.answer.output_ms_sum;
        self.answer.output_tokens_sum += other.answer.output_tokens_sum;
        self.answer.rate_measured_count += other.answer.rate_measured_count;
        self.text.output_tokens_sum += other.text.output_tokens_sum;
        self.text.output_ms_sum += other.text.output_ms_sum;
        self.text.rate_measured_count += other.text.rate_measured_count;
    }
}

fn valid_number(n: f64) -> bool {
    n.is_finite() && (0.0..=MAX_NUMBER).contains(&n)
}

#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Key {
    pub generation: u64,
    pub attempt: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Record {
    pub key: Key,
    pub outcome: Outcome,
    pub duration_ms: Option<u64>,
    pub first_ms: Option<u64>,
    pub output_tokens: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<Answer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<TextOutput>,
}
impl Record {
    fn valid(&self) -> bool {
        self.key.generation > 0
            && self.key.attempt > 0
            && [self.key.generation, self.key.attempt]
                .iter()
                .all(|&n| n <= MAX_NUMBER as u64)
            && self.duration_ms.is_none_or(|n| n <= MAX_NUMBER as u64)
            && self
                .first_ms
                .is_none_or(|n| self.duration_ms.is_some_and(|d| n <= d))
            && self.output_tokens.is_none_or(valid_number)
            && (self.outcome == Outcome::Completed || self.output_tokens.is_none())
            && self.answer.as_ref().is_none_or(|a| {
                self.duration_ms.is_some_and(|d| {
                    a.output_ms <= d && a.first_ms.is_none_or(|f| f <= d && a.output_ms <= d - f)
                }) && a.output_tokens.is_none_or(valid_number)
                    && (a.output_ms == 0 && a.output_tokens.is_none() || a.first_ms.is_some())
                    && (self.outcome == Outcome::Completed || a.output_tokens.is_none())
            })
            && self.text.as_ref().is_none_or(|text| {
                self.duration_ms.is_some_and(|d| text.output_ms <= d)
                    && text.output_tokens.is_none_or(valid_number)
                    && (self.outcome == Outcome::Completed || text.output_tokens.is_none())
            })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedStatistics {
    pub summary: Summary,
    pub records: Vec<Record>,
}
impl SavedStatistics {
    pub fn valid(&self) -> bool {
        if !self.summary.valid() || self.records.len() > RECORD_LIMIT {
            return false;
        }
        let mut keys = std::collections::HashSet::new();
        let mut retained = Statistics::default();
        for record in &self.records {
            if !record.valid() || !keys.insert(record.key) {
                return false;
            }
            retained.start();
            retained.finish(record.clone());
        }
        let s = &self.summary;
        let r = &retained.summary;
        r.calls <= s.calls - s.pending
            && r.completed <= s.completed
            && r.failures <= s.failures
            && r.cancelled <= s.cancelled
            && r.interrupted <= s.interrupted
            && r.incomplete <= s.incomplete
            && r.first_measured_count <= s.first_measured_count
            && r.duration_measured_count <= s.duration_measured_count
            && r.rate_measured_count <= s.rate_measured_count
            && r.first_ms_sum <= s.first_ms_sum
            && r.duration_ms_sum <= s.duration_ms_sum
            && r.output_tokens_sum <= s.output_tokens_sum
            && r.rate_duration_ms_sum <= s.rate_duration_ms_sum
            && r.answer.first_ms_sum <= s.answer.first_ms_sum
            && r.answer.first_measured_count <= s.answer.first_measured_count
            && r.answer.output_tokens_sum <= s.answer.output_tokens_sum
            && r.answer.output_ms_sum <= s.answer.output_ms_sum
            && r.answer.rate_measured_count <= s.answer.rate_measured_count
            && r.text.output_tokens_sum <= s.text.output_tokens_sum
            && r.text.output_ms_sum <= s.text.output_ms_sum
            && r.text.rate_measured_count <= s.text.rate_measured_count
    }
}

#[derive(Default)]
pub struct Statistics {
    pub summary: Summary,
    pub revision: u64,
    order: VecDeque<Key>,
    records: HashMap<Key, Record>,
}
impl Statistics {
    pub fn start(&mut self) {
        if self.summary.pending != 0 {
            return;
        }
        self.summary.calls += 1;
        self.summary.pending = 1;
        self.revision += 1;
    }
    pub fn retry(&mut self) {
        self.summary.retries += 1;
        self.revision += 1;
    }
    pub fn finish(&mut self, record: Record) {
        if self.summary.pending == 0 || self.records.contains_key(&record.key) {
            return;
        }
        self.summary.pending = 0;
        match record.outcome {
            Outcome::Completed => self.summary.completed += 1,
            Outcome::Failed => self.summary.failures += 1,
            Outcome::Cancelled => self.summary.cancelled += 1,
            Outcome::Interrupted => self.summary.interrupted += 1,
            Outcome::Unavailable => self.summary.incomplete += 1,
        }
        if let Some(duration) = record.duration_ms {
            self.summary.duration_ms_sum += duration as f64;
            self.summary.duration_measured_count += 1;
            if let Some(first) = record.first_ms {
                self.summary.first_ms_sum += first as f64;
                self.summary.first_measured_count += 1;
            }
        }
        if let Some(answer) = &record.answer {
            if let Some(first) = answer.first_ms {
                self.summary.answer.first_ms_sum += first as f64;
                self.summary.answer.first_measured_count += 1;
            }
            if record.outcome == Outcome::Completed && answer.output_ms > 0 {
                if let Some(tokens) = answer.output_tokens {
                    self.summary.answer.output_tokens_sum += tokens;
                    self.summary.answer.output_ms_sum += answer.output_ms as f64;
                    self.summary.answer.rate_measured_count += 1;
                }
            }
        }
        if record.outcome == Outcome::Completed {
            if let Some(text) = &record.text {
                if let Some(tokens) = text.output_tokens.filter(|_| text.output_ms > 0) {
                    self.summary.text.output_tokens_sum += tokens;
                    self.summary.text.output_ms_sum += text.output_ms as f64;
                    self.summary.text.rate_measured_count += 1;
                }
            }
        }
        self.add_rate(&record);
        self.insert(record);
        self.revision += 1;
    }
    fn add_rate(&mut self, record: &Record) {
        if record.outcome == Outcome::Completed {
            if let (Some(output), Some(duration)) =
                (record.output_tokens, record.duration_ms.filter(|&d| d > 0))
            {
                self.summary.output_tokens_sum += output;
                self.summary.rate_duration_ms_sum += duration as f64;
                self.summary.rate_measured_count += 1;
            }
        }
    }
    fn insert(&mut self, record: Record) {
        if self.order.len() == RECORD_LIMIT {
            if let Some(key) = self.order.pop_front() {
                self.records.remove(&key);
            }
        }
        self.order.push_back(record.key);
        self.records.insert(record.key, record);
    }
    pub fn late_usage(&mut self, key: Key, output: Option<f64>) -> bool {
        let Some(output) = output.filter(|&n| valid_number(n)) else {
            return false;
        };
        let Some(record) = self.records.get_mut(&key) else {
            return false;
        };
        if record.outcome != Outcome::Completed || record.output_tokens.is_some() {
            return false;
        }
        record.output_tokens = Some(output);
        if let Some(duration) = record.duration_ms.filter(|&d| d > 0) {
            self.summary.output_tokens_sum += output;
            self.summary.rate_duration_ms_sum += duration as f64;
            self.summary.rate_measured_count += 1;
        }
        self.revision += 1;
        true
    }
    pub fn saved(&self) -> SavedStatistics {
        SavedStatistics {
            summary: self.summary.clone(),
            records: self.order.iter().map(|k| self.records[k].clone()).collect(),
        }
    }
    /// Called once for an identity epoch. Runtime observations remain disjoint from the saved generation.
    pub fn restore(&mut self, saved: SavedStatistics) -> bool {
        if !saved.valid()
            || saved
                .records
                .iter()
                .any(|r| self.records.contains_key(&r.key))
        {
            return false;
        }
        let mut combined = self.summary.clone();
        combined.add(&saved.summary);
        if !combined.valid() {
            return false;
        }
        let current = self.saved().records;
        self.order.clear();
        self.records.clear();
        for record in saved.records.into_iter().chain(current) {
            self.insert(record);
        }
        self.summary = combined;
        self.revision += 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn record(
        attempt: u64,
        outcome: Outcome,
        duration: Option<u64>,
        first: Option<u64>,
        output: Option<f64>,
    ) -> Record {
        Record {
            key: Key {
                generation: 1,
                attempt,
            },
            outcome,
            duration_ms: duration,
            first_ms: first,
            output_tokens: output,
            answer: None,
            text: None,
        }
    }
    #[test]
    fn formulas_coverage_and_delta_corrections() {
        let mut s = Statistics::default();
        for r in [
            record(1, Outcome::Completed, Some(5000), Some(2000), Some(100.0)),
            record(2, Outcome::Failed, Some(1000), Some(500), None),
            record(3, Outcome::Completed, Some(2000), None, None),
            record(4, Outcome::Cancelled, None, None, None),
        ] {
            s.start();
            s.finish(r);
        }
        assert_eq!(
            s.summary.first_ms_sum / s.summary.first_measured_count as f64,
            1250.0
        );
        assert_eq!(s.summary.duration_ms_sum, 8000.0);
        assert_eq!(
            s.summary.output_tokens_sum / (s.summary.rate_duration_ms_sum / 1000.0),
            20.0
        );
        assert!(s.late_usage(
            Key {
                generation: 1,
                attempt: 3
            },
            Some(0.0)
        ));
        assert!(!s.late_usage(
            Key {
                generation: 1,
                attempt: 3
            },
            Some(900.0)
        ));
        assert_eq!(s.summary.rate_measured_count, 2);
        assert_eq!(s.summary.rate_duration_ms_sum, 7000.0);
        assert!(s.saved().valid());
    }
    #[test]
    fn text_rate_weights_matching_intervals_and_survives_restore() {
        let mut s = Statistics::default();
        for (attempt, outcome, ms, tokens) in [
            (1, Outcome::Completed, 1000, Some(100.0)),
            (2, Outcome::Completed, 9000, Some(100.0)),
            (3, Outcome::Interrupted, 500, None),
            (4, Outcome::Failed, 500, None),
            (5, Outcome::Completed, 0, Some(900.0)),
            (6, Outcome::Completed, 1000, None),
        ] {
            // Native finalization deliberately withholds tokens for unsuccessful attempts.
            let output = (outcome == Outcome::Completed).then_some(9999.0);
            let mut r = record(attempt, outcome, Some(ms + 2000), None, output);
            r.text = Some(TextOutput {
                output_ms: ms,
                output_tokens: tokens,
            });
            s.start();
            s.finish(r.clone());
            s.finish(r); // duplicate finals do not contribute twice
        }
        assert_eq!(s.summary.text.rate_measured_count, 2);
        assert_eq!(s.summary.text.output_tokens_sum, 200.0);
        assert_eq!(s.summary.text.output_ms_sum, 10000.0);
        assert_eq!(
            s.summary.text.output_tokens_sum / (s.summary.text.output_ms_sum / 1000.0),
            20.0
        );
        assert!(s.saved().valid());
        let mut restored = Statistics::default();
        assert!(restored.restore(s.saved()));
        assert_eq!(restored.summary.text, s.summary.text);
        let mut zero = record(7, Outcome::Completed, Some(3000), None, None);
        zero.text = Some(TextOutput {
            output_ms: 1000,
            output_tokens: Some(0.0),
        });
        restored.start();
        restored.finish(zero);
        assert_eq!(restored.summary.text.output_tokens_sum, 200.0);
        assert_eq!(restored.summary.text.output_ms_sum, 11000.0);
        assert_eq!(restored.summary.text.rate_measured_count, 3);
        assert!(restored.saved().valid());
    }
    #[test]
    fn long_session_eviction_preserves_totals_and_rejects_old_corrections() {
        let mut s = Statistics::default();
        for attempt in 1..=10000 {
            s.start();
            s.start();
            let r = record(attempt, Outcome::Completed, Some(10), Some(5), None);
            s.finish(r.clone());
            s.finish(r);
        }
        assert_eq!(s.order.len(), RECORD_LIMIT);
        assert_eq!(s.records.len(), RECORD_LIMIT);
        assert_eq!(s.summary.calls, 10000);
        assert_eq!(s.summary.duration_ms_sum, 100000.0);
        assert!(!s.late_usage(
            Key {
                generation: 1,
                attempt: 1
            },
            Some(1.0)
        ));
        assert!(s.saved().valid());
    }
    #[test]
    fn restore_merges_fresh_observations_and_marks_lost_active_incomplete() {
        let mut old = Statistics::default();
        old.start();
        let mut fresh = Statistics::default();
        fresh.start();
        assert!(fresh.restore(old.saved()));
        assert_eq!(fresh.summary.calls, 2);
        assert_eq!(fresh.summary.incomplete, 1);
        assert_eq!(fresh.summary.pending, 1);
        assert!(fresh.summary.valid());
        let mut invalid = old.saved();
        invalid.summary.first_ms_sum = f64::NAN;
        assert!(!fresh.restore(invalid));
    }
}
