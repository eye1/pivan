//! Raw receipt adapter. Never forwards text, provider metadata or wall clocks in measurements.
use crate::pi_protocol::text_mentions_provider_rate_limit_error;
use pivan_domain::pi_live::call_statistics::{Key, Outcome, RECORD_LIMIT};
use pivan_domain::pi_live::measurement::{Measurements, Phase, Snapshot};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::LazyLock,
};

static TOKENIZER: LazyLock<Option<tiktoken_rs::CoreBPE>> =
    LazyLock::new(|| tiktoken_rs::cl100k_base().ok());

#[derive(Default)]
pub(super) struct ReceiptMeasurements {
    pub(super) measurements: Measurements,
    finals: HashMap<String, Key>,
    final_order: VecDeque<String>,
    retries: HashMap<String, u64>,
    retries_without_ordinal: HashSet<String>,
    identity: Option<String>,
    tools: HashSet<String>,
    compacting: bool,
    tools_overflowed: bool,
}

fn identity(message: &Value) -> Option<String> {
    ["timestamp", "id", "responseId"]
        .into_iter()
        .find_map(|key| {
            let value = &message[key];
            if value.is_number()
                || value
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 256)
            {
                Some(format!("{key}:{value}"))
            } else {
                None
            }
        })
}

impl ReceiptMeasurements {
    pub(super) fn new(generation: u64) -> Self {
        let mut result = Self::default();
        result.measurements.generation = generation;
        result
    }

    pub(super) fn disconnect(&mut self, now: u64) -> Snapshot {
        self.measurements
            .pause_at(now, Phase::Idle, Outcome::Unavailable);
        self.measurements.snapshot(now)
    }

    pub(super) fn observe(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let event = value["type"].as_str()?;
        match event {
            "turn_start" if self.tools.is_empty() && !self.compacting && !self.tools_overflowed => {
                if !matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming) {
                    self.identity = None;
                    if self.measurements.phase() == Phase::Idle {
                        self.retries.clear();
                        self.retries_without_ordinal.clear();
                    }
                }
                self.measurements.start(now);
            }
            "message_start" if value["message"]["role"] == "assistant" => {
                let id = identity(&value["message"]);
                if id.as_ref().is_some_and(|id| self.finals.contains_key(id)) {
                    return None;
                }
                if self.identity.is_none() {
                    self.identity = id;
                }
                return None;
            }
            "message_update" => {
                let id = identity(&value["message"]);
                if id.is_some()
                    && (id.as_ref().is_some_and(|id| self.finals.contains_key(id))
                        || self.identity.is_some() && id != self.identity)
                {
                    return None;
                }
                if self.identity.is_none() {
                    self.identity = id;
                }
                let update = &value["assistantMessageEvent"];
                match update["type"].as_str()? {
                    kind @ ("text_start" | "text_delta" | "text_end") => {
                        if update["type"] == "text_delta"
                            && update["delta"].as_str().is_some_and(|s| !s.is_empty())
                        {
                            self.measurements.first_output(now);
                        }
                        let Some(index) = update["contentIndex"]
                            .as_u64()
                            .filter(|i| *i <= 9_007_199_254_740_991)
                        else {
                            self.measurements.invalidate_text();
                            return Some(self.measurements.snapshot(now));
                        };
                        match kind {
                            "text_start" => self.measurements.text_start(now, index),
                            "text_end" => self.measurements.text_end(now, index),
                            _ => {
                                let Some(delta) = update["delta"].as_str() else {
                                    self.measurements.invalidate_text();
                                    return Some(self.measurements.snapshot(now));
                                };
                                if let Some(tokenizer) = TOKENIZER.as_ref() {
                                    self.measurements.text_delta(now, index, delta, |text| {
                                        tokenizer.encode_ordinary(text).len()
                                    });
                                } else if !delta.is_empty() {
                                    self.measurements.output_without_estimate(now);
                                }
                            }
                        }
                    }
                    "toolcall_delta" => {
                        self.measurements.exclude_text(now);
                        if update["delta"].as_str().is_some_and(|s| !s.is_empty()) {
                            self.measurements.first_output(now);
                        }
                    }
                    "thinking_delta" => self.measurements.thinking(now),
                    "thinking_start" | "thinking_end" | "toolcall_start" | "toolcall_end" => {
                        self.measurements.exclude_text(now)
                    }
                    _ => return None,
                }
            }
            "message_end" | "turn_end" if value["message"]["role"] == "assistant" => {
                let message = &value["message"];
                let id = identity(message);
                // No identity means no final correlation: don't assign stale envelopes to a new attempt.
                if let Some(key) = id.as_ref().and_then(|id| self.finals.get(id)) {
                    return self
                        .measurements
                        .correct_usage(*key, message["usage"]["output"].as_f64())
                        .then(|| self.measurements.snapshot(now));
                }
                if id.is_none() || id != self.identity {
                    return None;
                }
                let successful = matches!(
                    message["stopReason"].as_str(),
                    Some("stop" | "length" | "toolUse" | "tool_use")
                );
                let key = self.measurements.attempt_key();
                let active = matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming);
                let outcome = if successful {
                    Outcome::Completed
                } else {
                    match message["stopReason"].as_str() {
                        Some("error") => Outcome::Failed,
                        Some("aborted") => Outcome::Cancelled,
                        _ => Outcome::Unavailable,
                    }
                };
                self.measurements
                    .finish_outcome(now, message["usage"]["output"].as_f64(), outcome);
                if let Some(id) = id.clone().filter(|_| active) {
                    if self.final_order.len() == RECORD_LIMIT {
                        if let Some(old) = self.final_order.pop_front() {
                            self.finals.remove(&old);
                        }
                    }
                    self.final_order.push_back(id.clone());
                    self.finals.insert(id, key);
                }
                self.identity = None;
                if successful {
                    self.retries.clear();
                    self.retries_without_ordinal.clear();
                }
            }
            "tool_execution_start" => {
                if let Some(id) = value["toolCallId"].as_str() {
                    // Above this bound remain excluded until settlement rather than guessing a start.
                    if self.tools.len() < 128 && id.len() <= 256 {
                        self.tools.insert(id.to_string());
                    } else {
                        self.tools_overflowed = true;
                    }
                }
                self.measurements
                    .pause_at(now, Phase::Tools, Outcome::Interrupted);
            }
            "tool_execution_end" => {
                if let Some(id) = value["toolCallId"].as_str() {
                    self.tools.remove(id);
                }
                return None; // a tool result alone is never a response boundary
            }
            "auto_retry_start" | "summarization_retry_scheduled" => {
                let diagnostic = value["errorMessage"]
                    .as_str()
                    .or(value["error"].as_str())
                    .or(value["message"].as_str())
                    .unwrap_or("");
                let distinct = if let Some(ordinal) = value["attempt"].as_u64() {
                    if self.retries.get(event).is_some_and(|&seen| ordinal <= seen) {
                        false
                    } else {
                        let fill = self.retries_without_ordinal.contains(event)
                            && !self.retries.contains_key(event);
                        self.retries.insert(event.into(), ordinal);
                        !fill
                    }
                } else {
                    !self.retries.contains_key(event)
                        && self.retries_without_ordinal.insert(event.into())
                };
                if !distinct {
                    // Repeated retry snapshots may update live diagnostics, never end a newer attempt.
                    if self.measurements.phase() != Phase::Retrying {
                        return None;
                    }
                    self.measurements.retry(
                        value["attempt"].as_u64(),
                        value["delayMs"].as_u64(),
                        text_mentions_provider_rate_limit_error(diagnostic),
                    );
                    return Some(self.measurements.snapshot(now));
                }
                self.measurements.statistics.retry();
                self.measurements
                    .pause_at(now, Phase::Retrying, Outcome::Interrupted);
                self.measurements.retry(
                    value["attempt"].as_u64(),
                    value["delayMs"].as_u64(),
                    text_mentions_provider_rate_limit_error(diagnostic),
                );
                self.identity = None;
            }
            "compaction_start" => {
                self.compacting = true;
                self.measurements
                    .pause_at(now, Phase::Compacting, Outcome::Interrupted);
            }
            "compaction_end" => {
                self.compacting = false;
                self.measurements.pause(Phase::Unavailable);
            }
            "extension_ui_request"
                if matches!(
                    value["method"].as_str(),
                    Some("select" | "input" | "confirm" | "editor")
                ) =>
            {
                self.measurements
                    .pause_at(now, Phase::Unavailable, Outcome::Interrupted)
            }
            "agent_settled" | "error" => {
                self.measurements
                    .pause_at(now, Phase::Idle, Outcome::Unavailable);
                self.tools.clear();
                self.tools_overflowed = false;
                self.compacting = false;
                self.identity = None;
            }
            "response"
                if value["success"] == true
                    && matches!(
                        value["command"].as_str(),
                        Some("new_session" | "switch_session" | "resume_session" | "fork")
                    ) =>
            {
                // Keep sequence monotonic for this transport while discarding identity-specific results.
                self.measurements.reset();
                self.finals.clear();
                self.final_order.clear();
                self.retries.clear();
                self.retries_without_ordinal.clear();
                self.identity = None;
                self.tools.clear();
                self.tools_overflowed = false;
                self.compacting = false;
            }
            _ => return None,
        }
        Some(self.measurements.snapshot(now))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_start_includes_delayed_first_chunk_and_short_buffered_blocks() {
        for (start, delta, end) in [(100, 350, 400), (100, 100, 101), (100, 100, 100)] {
            let mut m = ReceiptMeasurements::new(20);
            m.observe(&json!({"type":"turn_start"}), 0);
            let event = |kind: &str| json!({"type":"message_update","message":{"id":"a"},"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":"hello"}});
            m.observe(&event("text_start"), start);
            let active = m.measurements.current_snapshot(delta);
            assert!(active.output_active);
            assert_eq!(active.first_ms, None);
            m.observe(&event("text_delta"), delta);
            m.observe(&event("text_end"), end);
            m.observe(&json!({"type":"message_end","message":{"role":"assistant","id":"a","stopReason":"stop"}}), end + 1);
            let snapshot = serde_json::to_value(m.measurements.current_snapshot(end + 1)).unwrap();
            assert_eq!(snapshot["completed"]["text"]["outputMs"], end - start);
            assert_eq!(
                snapshot["callStatistics"]["summary"]["text"]["rateMeasuredCount"],
                u64::from(end > start)
            );
        }
    }

    #[test]
    fn typed_thinking_and_boundaries_keep_answer_numerator_and_clock_matched() {
        let mut m = ReceiptMeasurements::new(20);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","id":"a"}}),
            1,
        );
        let delta = |kind: &str, text: &str| json!({"type":"message_update","message":{"id":"a"},"assistantMessageEvent":{"type":kind,"delta":text,"contentIndex":0}});
        m.observe(&delta("thinking_delta", "long visible thinking"), 1000);
        let thinking = m.measurements.current_snapshot(5000);
        assert_eq!(thinking.first_ms, None);
        assert!(!thinking.output_active);
        m.observe(&delta("text_start", ""), 5500);
        m.observe(&delta("text_delta", "answer words"), 6000);
        m.observe(&delta("text_end", ""), 8000);
        m.observe(&delta("thinking_delta", "more thinking"), 9000);
        m.observe(&delta("toolcall_delta", "{\"path\":\"fixture\"}"), 12000);
        m.observe(&delta("toolcall_end", ""), 13000);
        let final_event = json!({"type":"message_end","message":{"role":"assistant","id":"a","stopReason":"stop","usage":{"output":999}}});
        m.observe(&final_event, 15000);
        let summary = m.measurements.statistics.summary.clone();
        assert_eq!(summary.answer.first_ms_sum, 6000.0);
        assert_eq!(summary.text.output_ms_sum, 2500.0);
        assert!(summary.text.output_tokens_sum > 0.0 && summary.text.output_tokens_sum < 999.0);
        assert_eq!(summary.answer.output_tokens_sum, 0.0);
        m.observe(&final_event, 20000);
        assert!(m.observe(&delta("text_delta", "late"), 21000).is_none());
        assert_eq!(m.measurements.statistics.summary, summary);
        assert!(m.measurements.statistics.saved().valid());
    }

    #[test]
    fn incremental_outcomes_retries_and_chunks_do_not_recompute_aggregates() {
        let mut m = ReceiptMeasurements::new(10);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&json!({"type":"turn_start"}), 1);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","id":"failed"}}),
            1,
        );
        let revision = m.measurements.statistics.revision;
        for now in 2..1000 {
            m.observe(&json!({"type":"message_update","message":{"id":"failed"},"assistantMessageEvent":{"type":"text_delta","delta":"a"}}), now);
        }
        assert_eq!(m.measurements.statistics.revision, revision);
        let final_event = json!({"type":"message_end","message":{"role":"assistant","id":"failed","stopReason":"error","usage":{"output":99}}});
        m.observe(&final_event, 1000);
        m.observe(&final_event, 2000);
        let retry = json!({"type":"auto_retry_start","attempt":2,"delayMs":1000});
        m.observe(&retry, 2100);
        m.observe(&retry, 2200);
        let s = &m.measurements.statistics.summary;
        assert_eq!(s.calls, 1);
        assert_eq!(s.failures, 1);
        assert_eq!(s.retries, 1);
        assert_eq!(s.first_ms_sum, 2.0);
        assert_eq!(s.duration_ms_sum, 1000.0);
        assert_eq!(s.rate_measured_count, 0);
        m.observe(&json!({"type":"turn_start"}), 3000);
        m.observe(&retry, 3100);
        assert_eq!(m.measurements.statistics.summary.retries, 1);
        m.observe(&json!({"type":"turn_start"}), 3200); // duplicate start leaves 3000 boundary intact
        m.observe(
            &json!({"type":"extension_ui_request","method":"input"}),
            4000,
        );
        assert_eq!(m.measurements.statistics.summary.interrupted, 1);
        assert_eq!(m.measurements.statistics.summary.duration_ms_sum, 2000.0);
        m.observe(
            &json!({"type":"response","command":"switch_session","success":true}),
            5000,
        );
        assert_eq!(m.measurements.statistics.summary.calls, 0);
        assert!(m.observe(&final_event, 6000).is_none());
    }

    #[test]
    fn older_retained_final_usage_corrects_only_its_eligible_contribution() {
        let mut m = ReceiptMeasurements::new(11);
        let mut ends = Vec::new();
        for attempt in 0..2 {
            m.observe(&json!({"type":"turn_start"}), attempt * 2000);
            m.observe(&json!({"type":"message_start","message":{"role":"assistant","id":format!("id{attempt}")}}), attempt * 2000 + 1);
            let end = json!({"type":"message_end","message":{"role":"assistant","id":format!("id{attempt}"),"stopReason":"stop"}});
            m.observe(&end, attempt * 2000 + 1000);
            ends.push(end);
        }
        ends[0]["message"]["usage"] = json!({"output":0});
        m.observe(&ends[0], 5000);
        assert_eq!(m.measurements.statistics.summary.rate_measured_count, 1);
        assert_eq!(
            m.measurements.statistics.summary.rate_duration_ms_sum,
            1000.0
        );
        assert_eq!(
            m.measurements
                .snapshot(5000)
                .completed
                .unwrap()
                .output_tokens,
            None
        );
        assert!(m.observe(&ends[0], 6000).is_none());
    }

    #[test]
    fn raw_usage_is_final_only_correlated_and_not_double_counted() {
        let mut m = ReceiptMeasurements::default();
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":7}}),
            1,
        );
        m.observe(&json!({"type":"message_update","message":{"timestamp":7},"usage":{"output":900},"assistantMessageEvent":{"type":"toolcall_delta","delta":"{\"hello\":\"世界\"}"}}), 2000);
        let end = json!({"type":"message_end","message":{"role":"assistant","timestamp":7,"stopReason":"stop","usage":{"output":100,"input":9000,"reasoning":70}}});
        let s = m.observe(&end, 5000).unwrap();
        assert_eq!(s.completed.as_ref().unwrap().duration_ms, 5000);
        assert_eq!(s.completed.unwrap().output_tokens, Some(100.0));
        assert!(m.observe(&end, 6000).is_none());
        m.observe(&json!({"type":"turn_start"}), 7000);
        assert!(m.observe(&end, 8000).is_none());
    }

    #[test]
    fn a_trailing_burst_delta_is_observable_even_without_another_packet() {
        let mut m = ReceiptMeasurements::default();
        m.observe(&json!({"type":"turn_start"}), 0);
        let update = json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"hello"}});
        assert_eq!(m.observe(&update, 10).unwrap().last_ms, Some(10));
        assert_eq!(m.observe(&update, 11).unwrap().last_ms, Some(11));
    }

    #[test]
    fn exclusions_late_usage_and_missing_identity_are_conservative() {
        let mut m = ReceiptMeasurements::default();
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":1}}),
            1,
        );
        let mut end = json!({"type":"message_end","message":{"role":"assistant","timestamp":1,"stopReason":"stop"}});
        assert!(m
            .observe(&end, 5000)
            .unwrap()
            .completed
            .unwrap()
            .output_tokens
            .is_none());
        end["type"] = json!("turn_end");
        end["message"]["usage"] = json!({"output":100});
        let last = m.observe(&end, 9000).unwrap().completed.unwrap();
        assert_eq!(last.duration_ms, 5000);
        assert_eq!(last.output_tokens, Some(100.0));
        for id in ["a", "b"] {
            m.observe(
                &json!({"type":"tool_execution_start","toolCallId":id}),
                10000,
            );
        }
        m.observe(
            &json!({"type":"tool_execution_end","toolCallId":"a"}),
            11000,
        );
        assert!(m.observe(&json!({"type":"turn_start"}), 12000).is_none());
        m.observe(
            &json!({"type":"tool_execution_end","toolCallId":"b"}),
            13000,
        );
        m.observe(&json!({"type":"compaction_start"}), 14000);
        assert!(m.observe(&json!({"type":"turn_start"}), 15000).is_none());
        m.observe(&json!({"type":"compaction_end"}), 16000);
        assert_eq!(
            m.observe(&json!({"type":"turn_start"}), 17000)
                .unwrap()
                .phase,
            Phase::Waiting
        );
        assert!(m.observe(&json!({"type":"message_end","message":{"role":"assistant","stopReason":"stop","usage":{"output":1000}}}),18000).is_none());
        let idle = m.observe(&json!({"type":"agent_settled"}), 19000).unwrap();
        assert_eq!(idle.completed.unwrap().output_tokens, Some(100.0));
    }

    #[test]
    fn bpe_unicode_chunk_splits_and_raw_retry_exclusion() {
        let text = "hello 世界🙂 tool arguments";
        let mut whole = Measurements::default();
        whole.start(0);
        whole.text_start(0, 0);
        whole.text_delta(100, 0, text, |s| {
            TOKENIZER.as_ref().unwrap().encode_ordinary(s).len()
        });
        let mut split = Measurements::default();
        split.start(0);
        split.text_start(0, 0);
        for (i, c) in text.chars().enumerate() {
            split.text_delta(i as u64 + 1, 0, &c.to_string(), |s| {
                TOKENIZER.as_ref().unwrap().encode_ordinary(s).len()
            });
        }
        assert_eq!(
            whole.snapshot(100).samples.last().unwrap().tokens,
            split.snapshot(100).samples.last().unwrap().tokens
        );
        let mut m = ReceiptMeasurements::default();
        let retry = m.observe(&json!({"type":"auto_retry_start","attempt":2,"delayMs":1000,"errorMessage":"HTTP 429 rate limit"}),10).unwrap();
        assert!(retry.rate_limited);
        assert_eq!(retry.retry_attempt, Some(2));
        let retry = m
            .observe(
                &json!({"type":"auto_retry_start","errorMessage":"network error"}),
                20,
            )
            .unwrap();
        assert!(!retry.rate_limited);
    }
}
