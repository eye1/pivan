//! Raw receipt adapter. Never forwards text, provider metadata or wall clocks in measurements.
use crate::pi_protocol::text_mentions_provider_rate_limit_error;
use pivan_domain::pi_live::measurement::{Measurements, Phase, Snapshot};
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock};

static TOKENIZER: LazyLock<Option<tiktoken_rs::CoreBPE>> =
    LazyLock::new(|| tiktoken_rs::cl100k_base().ok());

#[derive(Default)]
pub(super) struct ReceiptMeasurements {
    measurements: Measurements,
    identity: Option<String>,
    completed_identity: Option<String>,
    completed_successfully: bool,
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
    pub(super) fn observe(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let event = value["type"].as_str()?;
        match event {
            "turn_start" if self.tools.is_empty() && !self.compacting && !self.tools_overflowed => {
                if !matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming) {
                    self.identity = None;
                }
                self.measurements.start(now);
            }
            "message_start" if value["message"]["role"] == "assistant" => {
                let id = identity(&value["message"]);
                if id.is_some() && id == self.completed_identity {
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
                    && (id == self.completed_identity
                        || self.identity.is_some() && id != self.identity)
                {
                    return None;
                }
                if self.identity.is_none() {
                    self.identity = id;
                }
                let update = &value["assistantMessageEvent"];
                if !matches!(
                    update["type"].as_str(),
                    Some("text_delta" | "thinking_delta" | "toolcall_delta")
                ) {
                    return None;
                }
                let delta = update["delta"].as_str()?;
                if delta.is_empty() {
                    return None;
                }
                if let Some(tokenizer) = TOKENIZER.as_ref() {
                    self.measurements
                        .output(now, delta, |text| tokenizer.encode_ordinary(text).len());
                } else {
                    self.measurements.output_without_estimate(now);
                }
            }
            "message_end" | "turn_end" if value["message"]["role"] == "assistant" => {
                let message = &value["message"];
                let id = identity(message);
                // No identity means no final correlation: don't assign stale envelopes to a new attempt.
                if id.is_some() && id == self.completed_identity && self.completed_successfully {
                    return self
                        .measurements
                        .late_usage(message["usage"]["output"].as_f64())
                        .then(|| self.measurements.snapshot(now));
                }
                if id.is_none() || id != self.identity || id == self.completed_identity {
                    return None;
                }
                let successful = matches!(
                    message["stopReason"].as_str(),
                    Some("stop" | "length" | "toolUse" | "tool_use")
                );
                self.completed_successfully = successful
                    && matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming);
                self.measurements
                    .finish(now, message["usage"]["output"].as_f64(), successful);
                self.completed_identity = id;
                self.identity = None;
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
                self.measurements.pause(Phase::Tools);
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
                self.measurements.retry(
                    value["attempt"].as_u64(),
                    value["delayMs"].as_u64(),
                    text_mentions_provider_rate_limit_error(diagnostic),
                );
                self.identity = None;
            }
            "compaction_start" => {
                self.compacting = true;
                self.measurements.pause(Phase::Compacting);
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
                self.measurements.pause(Phase::Unavailable)
            }
            "agent_settled" | "error" => {
                self.measurements.pause(Phase::Idle);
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
                self.identity = None;
                self.completed_identity = None;
                self.completed_successfully = false;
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
        whole.output(100, text, |s| {
            TOKENIZER.as_ref().unwrap().encode_ordinary(s).len()
        });
        let mut split = Measurements::default();
        split.start(0);
        for (i, c) in text.chars().enumerate() {
            split.output(i as u64 + 1, &c.to_string(), |s| {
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
