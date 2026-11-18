//! Raw receipt adapter. Never forwards text, provider metadata or wall clocks in measurements.
use crate::pi_protocol::text_mentions_provider_rate_limit_error;
use pivan_domain::pi_live::call_statistics::{Key, Outcome, RECORD_LIMIT};
use pivan_domain::pi_live::measurement::{
    Measurements, OutputRateBasis, OutputSubtype, Phase, Snapshot,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    io::{self, BufRead, BufReader, Read},
    sync::LazyLock,
};

static TOKENIZER: LazyLock<Option<tiktoken_rs::CoreBPE>> =
    LazyLock::new(|| tiktoken_rs::cl100k_base().ok());

/// Timestamp bytes at the actual read, not each line's later processing time.
/// Standard BufReader framing/fragmentation is retained; no extra IO is performed.
pub(super) struct ReceiptReader<R, C> {
    reader: BufReader<ReceiptSource<R, C>>,
}

struct ReceiptSource<R, C> {
    source: R,
    clock: C,
    received_ms: u64,
}

impl<R: Read, C: FnMut() -> u64> Read for ReceiptSource<R, C> {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        let count = self.source.read(bytes)?;
        if count > 0 {
            self.received_ms = (self.clock)();
        }
        Ok(count)
    }
}

impl<R: Read, C: FnMut() -> u64> ReceiptReader<R, C> {
    pub(super) fn new(source: R, clock: C) -> Self {
        Self {
            reader: BufReader::new(ReceiptSource {
                source,
                clock,
                received_ms: 0,
            }),
        }
    }

    pub(super) fn read_line(&mut self, line: &mut String) -> io::Result<(usize, u64)> {
        let count = self.reader.read_line(line)?;
        Ok((count, self.reader.get_ref().received_ms))
    }
}

#[derive(Default)]
pub(super) struct ReceiptMeasurements {
    pub(super) measurements: Measurements,
    finals: HashMap<String, Key>,
    final_order: VecDeque<String>,
    retries: HashMap<String, u64>,
    retries_without_ordinal: HashSet<String>,
    identity: Option<String>,
    identified_start: bool,
    claude_code: bool,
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

/// Only the pinned upstream producer can supply this additive event fact.
fn upstream_receipt(update: &Value) -> Option<u64> {
    let source = &update["streamTiming"];
    if source.as_object()?.len() != 2 || source["basis"] != "anthropicSse" {
        return None;
    }
    source["receivedMs"]
        .as_u64()
        .filter(|ms| *ms <= 9_007_199_254_740_991)
}

impl ReceiptMeasurements {
    pub(super) fn new(generation: u64) -> Self {
        let mut result = Self::default();
        result.measurements.generation = generation;
        result
    }

    pub(super) fn reset_identity(&mut self) {
        self.measurements.reset();
        self.finals.clear();
        self.final_order.clear();
        self.retries.clear();
        self.retries_without_ordinal.clear();
        self.identity = None;
        self.identified_start = false;
        self.claude_code = false;
        self.tools.clear();
        self.tools_overflowed = false;
        self.compacting = false;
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
                    self.identified_start = false;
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
                if self.identity.is_some() && id != self.identity {
                    self.identified_start = false;
                    self.measurements
                        .set_output_rate_basis(OutputRateBasis::Unknown);
                    self.measurements.invalidate_model_output();
                    return Some(self.measurements.snapshot(now));
                } else {
                    self.identified_start = id.is_some();
                    if self.identity.is_none() {
                        self.identity = id;
                    }
                }
                self.claude_code =
                    self.identified_start && value["message"]["provider"] == "claude-code";
                let basis = match value["message"]["provider"].as_str() {
                    // Keep previous qualified sums while the next call is still waiting.
                    Some("claude-code") if self.identified_start => {
                        if self.measurements.output_rate_basis() == OutputRateBasis::UpstreamStream
                        {
                            OutputRateBasis::UpstreamStream
                        } else {
                            OutputRateBasis::GenerationUnavailable
                        }
                    }
                    Some(provider)
                        if self.identified_start
                            && !provider.is_empty()
                            && provider.len() <= 256 =>
                    {
                        OutputRateBasis::NativeDelivery
                    }
                    _ => OutputRateBasis::Unknown,
                };
                self.measurements.set_output_rate_basis(basis);
                return Some(self.measurements.snapshot(now));
            }
            "message_update" => {
                let id = identity(&value["message"]);
                if id.as_ref().is_some_and(|id| self.finals.contains_key(id)) {
                    return None; // known late output cannot belong to this attempt
                }
                if self.identity.is_some() && id.is_some() && id != self.identity {
                    self.identified_start = false;
                    self.measurements
                        .set_output_rate_basis(OutputRateBasis::Unknown);
                    self.measurements.invalidate_model_output();
                    return Some(self.measurements.snapshot(now));
                }
                if !self.identified_start {
                    self.measurements
                        .set_output_rate_basis(OutputRateBasis::Unknown);
                }
                let correlated = id.is_some()
                    || (value.get("message").is_none()
                        && self.identified_start
                        && self.identity.is_some());
                if !correlated {
                    // Preserve independent Live/First handling without admitting an uncorrelated decode block.
                    self.identified_start = false;
                    self.measurements.invalidate_model_output();
                }
                if self.identity.is_none() {
                    self.identity = id;
                }
                let update = &value["assistantMessageEvent"];
                let source_ms = if self.claude_code
                    && self.identified_start
                    && correlated
                    && matches!(
                        update["type"].as_str(),
                        Some(
                            "text_start"
                                | "text_delta"
                                | "text_end"
                                | "toolcall_start"
                                | "toolcall_delta"
                                | "toolcall_end"
                        )
                    ) {
                    let source = upstream_receipt(update);
                    self.measurements
                        .set_output_rate_basis(if source.is_some() {
                            OutputRateBasis::UpstreamStream
                        } else {
                            OutputRateBasis::GenerationUnavailable
                        });
                    source
                } else {
                    None
                };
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
                            self.measurements.invalidate_model_output();
                            return Some(self.measurements.snapshot(now));
                        };
                        match kind {
                            "text_start" => {
                                if correlated {
                                    self.measurements
                                        .model_start(now, OutputSubtype::Text, index);
                                }
                                self.measurements.text_start(now, index);
                            }
                            "text_end" => {
                                if correlated {
                                    self.measurements.model_end(now, OutputSubtype::Text, index);
                                }
                                self.measurements.text_end(now, index);
                            }
                            _ => {
                                let Some(delta) = update["delta"].as_str() else {
                                    self.measurements.invalidate_text();
                                    self.measurements.invalidate_model_output();
                                    return Some(self.measurements.snapshot(now));
                                };
                                if let Some(tokenizer) = TOKENIZER.as_ref() {
                                    if correlated {
                                        self.measurements.model_delta_at(
                                            now,
                                            source_ms.unwrap_or(now),
                                            OutputSubtype::Text,
                                            index,
                                            delta,
                                            |text| tokenizer.encode_ordinary(text).len(),
                                        );
                                    }
                                    self.measurements.text_delta(now, index, delta, |text| {
                                        tokenizer.encode_ordinary(text).len()
                                    });
                                } else if !delta.is_empty() {
                                    self.measurements.invalidate_model_output();
                                    self.measurements.output_without_estimate(now);
                                }
                            }
                        }
                    }
                    kind @ ("toolcall_start" | "toolcall_delta" | "toolcall_end") => {
                        // First/Live eligibility remains independent of the new token estimate.
                        if kind == "toolcall_delta"
                            && update["delta"].as_str().is_some_and(|s| !s.is_empty())
                        {
                            self.measurements.first_output(now);
                        }
                        self.measurements.exclude_text(now);
                        let Some(index) = update["contentIndex"]
                            .as_u64()
                            .filter(|i| *i <= 9_007_199_254_740_991)
                        else {
                            self.measurements.invalidate_model_output();
                            return Some(self.measurements.snapshot(now));
                        };
                        match kind {
                            "toolcall_start" => {
                                if correlated {
                                    self.measurements.model_start(
                                        now,
                                        OutputSubtype::Arguments,
                                        index,
                                    );
                                }
                            }
                            "toolcall_end" => {
                                if correlated {
                                    self.measurements.model_end(
                                        now,
                                        OutputSubtype::Arguments,
                                        index,
                                    );
                                }
                            }
                            _ => match (update["delta"].as_str(), TOKENIZER.as_ref()) {
                                (Some(delta), Some(tokenizer)) => {
                                    if correlated {
                                        self.measurements.model_delta_at(
                                            now,
                                            source_ms.unwrap_or(now),
                                            OutputSubtype::Arguments,
                                            index,
                                            delta,
                                            |text| tokenizer.encode_ordinary(text).len(),
                                        );
                                    }
                                }
                                _ => self.measurements.invalidate_model_output(),
                            },
                        }
                    }
                    "thinking_delta" => {
                        self.measurements.model_thinking(
                            now,
                            update["delta"].as_str().is_some_and(|s| !s.is_empty()),
                        );
                        self.measurements.thinking(now);
                    }
                    "thinking_start" | "thinking_end" => {
                        self.measurements.model_thinking(now, false);
                        self.measurements.exclude_text(now);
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
                    if matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming) {
                        self.identified_start = false;
                        self.measurements.invalidate_model_output();
                        return Some(self.measurements.snapshot(now));
                    }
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
                self.identified_start = false;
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
                self.identified_start = false;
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
                self.measurements.pause_at(
                    now,
                    Phase::Idle,
                    if event == "agent_settled" && value["aborted"] == true {
                        Outcome::Cancelled
                    } else {
                        Outcome::Unavailable
                    },
                );
                self.tools.clear();
                self.tools_overflowed = false;
                self.compacting = false;
                self.identity = None;
                self.identified_start = false;
            }
            "response"
                if value["success"] == true
                    && matches!(
                        value["command"].as_str(),
                        Some("new_session" | "switch_session" | "resume_session" | "fork")
                    ) =>
            {
                // Keep sequence monotonic for this transport while discarding identity-specific results.
                self.reset_identity();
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
    fn provider_meaning_not_multi_read_spacing_controls_output_eligibility() {
        for (provider, expected) in [
            (Some("claude-code"), OutputRateBasis::GenerationUnavailable),
            (Some("anthropic"), OutputRateBasis::NativeDelivery),
            (None, OutputRateBasis::Unknown),
        ] {
            let mut m = ReceiptMeasurements::new(71);
            m.observe(&json!({"type":"turn_start"}), 0);
            let mut message = json!({"role":"assistant","timestamp":42});
            if let Some(provider) = provider {
                message["provider"] = json!(provider);
            }
            m.observe(&json!({"type":"message_start","message":message}), 1);
            for (kind, delta, at) in [
                ("text_start", "", 2),
                ("text_delta", "one", 1000),
                ("text_delta", " two three", 1001),
                ("text_end", "", 2000),
            ] {
                m.observe(&json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta}}), at);
            }
            let snapshot = m.measurements.current_snapshot(2000);
            assert_eq!(snapshot.model_output.rate_basis, expected);
            assert!(
                snapshot.model_output.decode.is_some(),
                "keep delivery evidence internally"
            );
            assert_eq!(snapshot.first_ms, Some(1000));
            assert_eq!(snapshot.call_statistics.summary.calls, 1);
            // A foreign identity cannot preserve eligibility even for another provider.
            m.observe(&json!({"type":"message_update","message":{"timestamp":99},"assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"foreign"}}), 2001);
            let foreign = m.measurements.current_snapshot(2001);
            assert_eq!(foreign.model_output.rate_basis, OutputRateBasis::Unknown);
            assert!(foreign.model_output.decode.is_none());
            m.reset_identity();
            assert_eq!(
                m.measurements
                    .current_snapshot(2002)
                    .model_output
                    .rate_basis,
                OutputRateBasis::Unknown
            );
        }
    }

    #[test]
    fn qualified_upstream_text_and_arguments_accumulate_across_calls_not_native_reads() {
        let mut m = ReceiptMeasurements::new(72);
        let event = |kind: &str, index: u64, delta: &str, source: u64| {
            json!({
                "type":"message_update", "assistantMessageEvent":{
                    "type":kind,"contentIndex":index,"delta":delta,
                    "streamTiming":{"basis":"anthropicSse","receivedMs":source}
                }
            })
        };
        for (id, at) in [(42, 0), (43, 10)] {
            m.observe(&json!({"type":"turn_start"}), at);
            m.observe(&json!({"type":"message_start","message":{"role":"assistant","timestamp":id,"provider":"claude-code"}}), at + 1);
            for (kind, delta, source) in [
                ("text_start", "", 1000),
                ("text_delta", "one", 1000),
                ("text_delta", " two three", 4000),
                ("text_end", "", 4000),
            ] {
                m.observe(&event(kind, 0, delta, source), at + 2);
            }
            if id == 42 {
                for (kind, delta, source) in [
                    ("toolcall_start", "", 8000),
                    ("toolcall_delta", "{\"path\":", 8000),
                    ("toolcall_delta", "\"safe.txt\"}", 9000),
                    ("toolcall_end", "", 9000),
                ] {
                    m.observe(&event(kind, 1, delta, source), at + 2);
                }
            }
            m.observe(&json!({"type":"message_end","message":{"role":"assistant","timestamp":id,"stopReason":"stop","usage":{"output":9999}}}), at + 3);
        }
        let s = m.measurements.current_snapshot(20);
        let d = s.model_output.decode.unwrap();
        let estimate = |text: &str| TOKENIZER.as_ref().unwrap().encode_ordinary(text).len();
        let text = estimate("one two three") - estimate("one");
        let args = estimate("{\"path\":\"safe.txt\"}") - estimate("{\"path\":");
        assert_eq!(d.basis, "upstreamChunks");
        assert_eq!((d.tokens, d.elapsed_ms), (text * 2 + args, 7000));
        assert_eq!(s.model_output.rate_basis, OutputRateBasis::UpstreamStream);
        assert_eq!(s.call_statistics.summary.calls, 2);
        assert_eq!(s.call_statistics.summary.answer.first_ms_sum, 4.0);
        // A late final cannot relabel or add its usage to the measured population.
        m.observe(&json!({"type":"message_end","message":{"role":"assistant","timestamp":42,"usage":{"output":123456}}}), 21);
        assert_eq!(
            m.measurements
                .current_snapshot(21)
                .model_output
                .decode
                .unwrap()
                .tokens,
            text * 2 + args
        );
    }

    #[test]
    fn proven_stream_bpe_refinement_keeps_prior_pairs_and_recovers_the_same_block() {
        let mut m = ReceiptMeasurements::new(75);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&json!({"type":"message_start","message":{"role":"assistant","timestamp":42,"provider":"claude-code"}}), 1);
        let event = |kind: &str, index: u64, delta: &str, at: u64| {
            json!({"type":"message_update","assistantMessageEvent":{
                "type":kind,"contentIndex":index,"delta":delta,"streamTiming":{"basis":"anthropicSse","receivedMs":at}
            }})
        };
        for (kind, delta, at) in [
            ("text_start", "", 1000),
            ("text_delta", "one", 1000),
            ("text_delta", " two", 2000),
            ("text_end", "", 2000),
        ] {
            m.observe(&event(kind, 0, delta, at), 2);
        }
        for (kind, delta, at) in [
            ("text_start", "", 3000),
            ("text_delta", "establis", 3000),
            ("text_delta", "h", 4000),
        ] {
            m.observe(&event(kind, 1, delta, at), 2);
        }
        let during = m.measurements.current_snapshot(2).model_output;
        assert!(during.complete);
        let d = during.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (1, 1000)); // Negative current net is excluded, not zero-filled.
        m.observe(&event("text_delta", 1, " one two three", 5000), 2);
        m.observe(&event("text_end", 1, "", 5000), 2);
        let final_output = m.measurements.current_snapshot(2).model_output;
        assert!(final_output.complete);
        let d = final_output.decode.unwrap();
        let tokenizer = TOKENIZER.as_ref().unwrap();
        let gain = tokenizer.encode_ordinary("establish one two three").len()
            - tokenizer.encode_ordinary("establis").len();
        assert_eq!((d.tokens, d.elapsed_ms), (1 + gain, 3000));
    }

    #[test]
    fn malformed_or_absent_upstream_facts_cannot_promote_claude_delivery() {
        for source in [
            Value::Null,
            json!({"basis":"cli","receivedMs":1}),
            json!({"basis":"anthropicSse","receivedMs":-1}),
            json!({"basis":"anthropicSse","receivedMs":1.5}),
            json!({"basis":"anthropicSse","receivedMs":9007199254740992_u64}),
            json!({"basis":"anthropicSse","receivedMs":1,"extra":true}),
        ] {
            let mut m = ReceiptMeasurements::new(73);
            m.observe(&json!({"type":"turn_start"}), 0);
            m.observe(&json!({"type":"message_start","message":{"role":"assistant","timestamp":42,"provider":"claude-code"}}), 1);
            for (kind, delta, now) in [
                ("text_start", "", 2),
                ("text_delta", "one", 3),
                ("text_delta", " two three", 1000),
            ] {
                m.observe(&json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta,"streamTiming":source}}), now);
            }
            let s = m.measurements.current_snapshot(1000);
            assert_eq!(
                s.model_output.rate_basis,
                OutputRateBasis::GenerationUnavailable
            );
            assert_eq!(s.model_output.decode.unwrap().basis, "nativeChunks");
            assert_eq!(s.call_statistics.summary.calls, 1);
        }
    }

    #[test]
    fn upstream_tag_does_not_change_unrelated_provider_or_unknown_identity_semantics() {
        for (provider, expected) in [
            (json!("anthropic"), OutputRateBasis::NativeDelivery),
            (Value::Null, OutputRateBasis::Unknown),
        ] {
            let mut m = ReceiptMeasurements::new(74);
            m.observe(&json!({"type":"turn_start"}), 0);
            m.observe(&json!({"type":"message_start","message":{"role":"assistant","timestamp":42,"provider":provider}}), 1);
            for (kind, delta, at, source) in [
                ("text_start", "", 2, 1000),
                ("text_delta", "one", 10, 1000),
                ("text_delta", " two three", 20, 5000),
            ] {
                m.observe(&json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta,"streamTiming":{"basis":"anthropicSse","receivedMs":source}}}), at);
            }
            let s = m.measurements.current_snapshot(20);
            assert_eq!(s.model_output.rate_basis, expected);
            let d = s.model_output.decode.unwrap();
            assert_eq!(d.basis, "nativeChunks");
            assert_eq!(d.elapsed_ms, 10);
        }
    }

    #[test]
    fn claude_code_buffered_delivery_must_not_supply_decode_speed() {
        // All these records are already available in one native read. Local
        // parsing/tokenizer work between lines must not invent receipt intervals.
        let mut m = ReceiptMeasurements::new(70);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{
                "role":"assistant","timestamp":42,"content":[],
                "api":"claude-code-stream-json","provider":"claude-code",
                "model":"claude-sonnet-5","stopReason":"pending"
            }}),
            1,
        );
        let event = |kind: &str, delta: &str| {
            json!({
                "type":"message_update",
                "usage":{"input":3,"output":1},
                "assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta}
            })
        };
        let bytes = [
            event("text_start", ""),
            event("text_delta", "one"),
            event("text_delta", " two"),
            event("text_delta", " three"),
        ]
        .map(|event| format!("{event}\n"))
        .concat();
        let mut clock = 1000;
        let mut reader = ReceiptReader::new(bytes.as_bytes(), || {
            clock += 1;
            clock
        });
        let mut line = String::new();
        loop {
            let (count, at) = reader.read_line(&mut line).unwrap();
            if count == 0 {
                break;
            }
            m.observe(&serde_json::from_str(&line).unwrap(), at);
            line.clear();
        }
        let output = m.measurements.current_snapshot(1004).model_output;
        assert!(
            output.decode.is_none(),
            "known buffered fixture must be unavailable, got {:?}",
            output.decode
        );
    }

    #[test]
    fn receipt_reader_preserves_fragmented_unicode_crlf_tail_and_eof() {
        let first = b"one\r\ntwo\n\xe4\xb8".as_slice();
        let second = b"\x96\xe7\x95\x8c\ntail".as_slice();
        let mut ticks = [100, 101].into_iter();
        let mut reader = ReceiptReader::new(first.chain(second), || ticks.next().unwrap());
        for (text, at) in [
            ("one\r\n", 100),
            ("two\n", 100),
            ("世界\n", 101),
            ("tail", 101),
        ] {
            let mut line = String::new();
            assert_eq!(reader.read_line(&mut line).unwrap(), (text.len(), at));
            assert_eq!(line, text);
        }
        assert_eq!(reader.read_line(&mut String::new()).unwrap(), (0, 101));
        assert_eq!(ticks.next(), None); // clocks run once per successful read, never per line/EOF
    }

    #[test]
    fn receipt_reader_preserves_errors_and_distinct_close_receipts() {
        let mut ticks = [1000, 1001].into_iter();
        let mut reader = ReceiptReader::new(b"one\n".as_slice().chain(b"two\n".as_slice()), || {
            ticks.next().unwrap()
        });
        assert_eq!(reader.read_line(&mut String::new()).unwrap(), (4, 1000));
        assert_eq!(reader.read_line(&mut String::new()).unwrap(), (4, 1001));
        struct Broken;
        impl Read for Broken {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::other("fixture"))
            }
        }
        let mut error_reader = ReceiptReader::new(Broken, || {
            panic!("failed reads must not produce receipt times")
        });
        assert_eq!(
            error_reader
                .read_line(&mut String::new())
                .unwrap_err()
                .kind(),
            io::ErrorKind::Other
        );
    }

    #[test]
    fn native_decode_recovers_after_real_cl100k_decrease() {
        let tokenizer = TOKENIZER.as_ref().unwrap();
        assert_eq!(tokenizer.encode_ordinary("establis").len(), 3);
        assert_eq!(tokenizer.encode_ordinary("establish").len(), 1);
        let mut m = ReceiptMeasurements::new(61);
        let event = |kind: &str, index: u64, delta: &str| json!({"type":"message_update","message":{"timestamp":42},"assistantMessageEvent":{"type":kind,"contentIndex":index,"delta":delta}});
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&event("text_start", 0, ""), 10);
        m.observe(&event("text_delta", 0, "establis"), 100);
        m.observe(&event("text_delta", 0, "h"), 200);
        assert!(m
            .measurements
            .current_snapshot(200)
            .model_output
            .decode
            .is_none());
        m.observe(&event("text_end", 0, ""), 300);
        m.observe(&event("toolcall_start", 1, ""), 400);
        let first = "{\"command\":\"one";
        let full = "{\"command\":\"one two three\"}";
        m.observe(&event("toolcall_delta", 1, first), 500);
        m.observe(&event("toolcall_delta", 1, " two three\"}"), 1500);
        let output = m.measurements.current_snapshot(1500).model_output;
        assert!(!output.complete);
        let decode = output.decode.expect("later argument block should recover");
        let expected =
            tokenizer.encode_ordinary(full).len() - tokenizer.encode_ordinary(first).len();
        assert!(expected > 0);
        assert_eq!((decode.tokens, decode.elapsed_ms), (expected, 1000));
    }

    #[test]
    fn json_argument_decline_recovers_in_later_text_block() {
        let tokenizer = TOKENIZER.as_ref().unwrap();
        let first = "{\"command\":\"establis";
        let corrected = "{\"command\":\"establish";
        assert!(
            tokenizer.encode_ordinary(corrected).len() < tokenizer.encode_ordinary(first).len()
        );
        let mut m = ReceiptMeasurements::new(64);
        let event = |kind: &str, index: u64, delta: &str| json!({"type":"message_update","message":{"timestamp":64},"assistantMessageEvent":{"type":kind,"contentIndex":index,"delta":delta}});
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&event("toolcall_start", 0, ""), 1);
        m.observe(&event("toolcall_delta", 0, first), 10);
        m.observe(&event("toolcall_delta", 0, "h"), 20);
        assert!(m
            .measurements
            .current_snapshot(20)
            .model_output
            .decode
            .is_none());
        m.observe(&event("toolcall_delta", 0, "\"}"), 21);
        m.observe(&event("toolcall_end", 0, ""), 22);
        m.observe(&event("text_start", 1, ""), 30);
        m.observe(&event("text_delta", 1, "hello"), 40);
        m.observe(&event("text_delta", 1, " world"), 50);
        let output = m.measurements.current_snapshot(50).model_output;
        assert!(!output.complete);
        let decode = output.decode.expect("later text block should recover");
        assert_eq!((decode.tokens, decode.elapsed_ms), (1, 10));
        assert_eq!(decode.coverage.as_deref(), Some("partial"));
    }

    #[test]
    fn real_cl100k_unicode_across_sealed_blocks_is_chunk_independent() {
        let text = "世界🙂".repeat(600);
        let mut whole = ReceiptMeasurements::new(65);
        let mut split = ReceiptMeasurements::new(66);
        let event = |kind: &str, delta: &str| json!({"type":"message_update","message":{"timestamp":65},"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta}});
        for m in [&mut whole, &mut split] {
            m.observe(&json!({"type":"turn_start"}), 0);
            m.observe(&event("text_start", ""), 1);
        }
        whole.observe(&event("text_delta", &text), 2);
        for (i, chunk) in text.as_bytes().chunks(10).enumerate() {
            let chunk = std::str::from_utf8(chunk).unwrap();
            split.observe(&event("text_delta", chunk), i as u64 + 2);
        }
        assert!(text.len() > 4096);
        assert_eq!(
            whole
                .measurements
                .current_snapshot(1000)
                .model_output
                .active_tokens,
            split
                .measurements
                .current_snapshot(1000)
                .model_output
                .active_tokens
        );
    }

    #[test]
    fn native_decode_accepts_rpc_updates_correlated_by_message_start() {
        let mut m = ReceiptMeasurements::new(60);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
            1,
        );
        let event = |kind: &str, text: &str| json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":text}});
        m.observe(&event("text_start", ""), 10);
        m.observe(&event("text_delta", "one"), 100);
        m.observe(&event("text_delta", " two three"), 1100);
        let output = m.measurements.current_snapshot(1100).model_output;
        let decode = output
            .decode
            .expect("supported RPC updates must use the correlated start");
        assert_eq!((decode.tokens, decode.elapsed_ms), (2, 1000));
    }

    #[test]
    fn rpc_omitted_identity_requires_identified_start_and_foreign_update_disarms_it() {
        let event = |kind: &str, index: u64, delta: &str| json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":index,"delta":delta}});
        let mut m = ReceiptMeasurements::new(62);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&event("text_start", 0, ""), 1);
        m.observe(&event("text_delta", 0, "one"), 2);
        m.observe(&event("text_delta", 0, " two"), 3);
        assert!(m
            .measurements
            .current_snapshot(3)
            .model_output
            .decode
            .is_none());
        m.reset_identity();
        m.observe(&json!({"type":"turn_start"}), 10);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
            11,
        );
        m.observe(&event("text_start", 0, ""), 12);
        m.observe(&event("text_delta", 0, "one"), 13);
        m.observe(&json!({"type":"message_update","message":{"timestamp":99},"assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":" foreign"}}), 14);
        m.observe(&event("text_delta", 0, " two"), 15);
        assert!(m
            .measurements
            .current_snapshot(15)
            .model_output
            .decode
            .is_none());
    }

    #[test]
    fn uncorrelated_terminal_publishes_unavailable_instead_of_stale_pair() {
        let mut m = ReceiptMeasurements::new(63);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(
            &json!({"type":"message_start","message":{"role":"assistant","timestamp":42}}),
            1,
        );
        let event = |kind: &str, delta: &str| json!({"type":"message_update","assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":delta}});
        m.observe(&event("text_start", ""), 10);
        m.observe(&event("text_delta", "one"), 20);
        m.observe(&event("text_delta", " two"), 30);
        assert!(m
            .measurements
            .current_snapshot(30)
            .model_output
            .decode
            .is_some());
        let s = m
            .observe(
                &json!({"type":"message_end","message":{"role":"assistant","stopReason":"stop"}}),
                40,
            )
            .unwrap();
        assert!(!s.model_output.complete);
        assert!(s.model_output.decode.is_none());
    }

    #[test]
    fn native_decode_uses_raw_receipts_and_identity_not_preview_or_final_usage() {
        let mut m = ReceiptMeasurements::new(60);
        let event = |kind: &str, text: &str| json!({"type":"message_update","message":{"id":"a"},"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":text}});
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&event("toolcall_start", ""), 10);
        m.observe(&event("toolcall_delta", "one"), 1000);
        m.observe(&event("toolcall_delta", " two three"), 2000);
        let s = m.measurements.current_snapshot(8000);
        let d = s.model_output.decode.unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (2, 1000));
        m.observe(&event("toolcall_end", ""), 9000);
        let end = json!({"type":"message_end","message":{"role":"assistant","id":"a","stopReason":"aborted","usage":{"output":99999}}});
        m.observe(&end, 10000);
        m.observe(&end, 20000);
        let d = m
            .measurements
            .current_snapshot(30000)
            .model_output
            .decode
            .unwrap();
        assert_eq!((d.tokens, d.elapsed_ms), (2, 1000));
        assert_eq!(m.measurements.statistics.summary.cancelled, 1);
        m.reset_identity();
        assert!(m
            .measurements
            .current_snapshot(30000)
            .model_output
            .decode
            .is_none());
        for message in [json!({}), json!({"id":"foreign"})] {
            m.reset_identity();
            m.observe(&json!({"type":"turn_start"}), 0);
            m.observe(&event("toolcall_start", ""), 10);
            m.observe(&json!({"type":"message_update","message":message,"assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"unknown"}}), 20);
            assert!(!m.measurements.current_snapshot(20).model_output.complete);
        }
    }

    #[test]
    fn model_output_counts_raw_arguments_not_thinking_usage_or_repeated_finals() {
        let mut m = ReceiptMeasurements::new(40);
        let event = |kind: &str, index: u64, text: &str| json!({"type":"message_update","message":{"id":"a"},"assistantMessageEvent":{"type":kind,"contentIndex":index,"delta":text}});
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&event("text_start", 0, ""), 10);
        m.observe(&event("text_delta", 0, "Hello world"), 20);
        m.observe(&event("text_end", 0, ""), 100);
        m.observe(&event("thinking_delta", 1, "Not counted"), 200);
        m.observe(&event("thinking_end", 1, ""), 10000);
        m.observe(&event("toolcall_start", 2, ""), 10001);
        m.observe(
            &event("toolcall_delta", 2, "{\"command\":\"hello\"}"),
            10002,
        );
        let expected = TOKENIZER
            .as_ref()
            .unwrap()
            .encode_ordinary("Hello world")
            .len()
            + TOKENIZER
                .as_ref()
                .unwrap()
                .encode_ordinary("{\"command\":\"hello\"}")
                .len();
        let active = m.measurements.current_snapshot(11000).model_output;
        assert!(active.complete);
        assert_eq!(active.active_tokens, expected);
        assert_eq!(active.finalized_tokens, 0);
        // A failed terminal is reliable output coverage even without a trailing block end.
        let mut final_event = json!({"type":"message_end","message":{"role":"assistant","id":"a","stopReason":"error","usage":{"output":999}}});
        m.observe(&final_event, 12000);
        final_event["type"] = json!("turn_end");
        m.observe(&final_event, 13000);
        let done = m.measurements.current_snapshot(14000);
        assert_eq!(done.model_output.finalized_tokens, expected);
        assert_eq!(done.model_output.active_tokens, 0);
        assert_eq!(done.model_output.finalized_attempts, 1);
        assert!(done.model_output.complete);
        assert_eq!(done.call_statistics.summary.failures, 1);
        assert_eq!(done.call_statistics.summary.text.rate_measured_count, 0);
        assert!(!serde_json::to_string(&m.measurements.statistics.saved())
            .unwrap()
            .contains("modelOutput"));
    }

    #[test]
    fn model_output_identity_reset_clears_old_final_and_tool_fences() {
        let mut m = ReceiptMeasurements::new(50);
        let event = |kind: &str| json!({"type":"message_update","message":{"id":"reused"},"assistantMessageEvent":{"type":kind,"contentIndex":0,"delta":"word word"}});
        let final_event = json!({"type":"message_end","message":{"role":"assistant","id":"reused","stopReason":"stop"}});
        for epoch in 0..2 {
            m.observe(&json!({"type":"turn_start"}), epoch * 100);
            m.observe(&event("text_start"), epoch * 100 + 1);
            m.observe(&event("text_delta"), epoch * 100 + 2);
            m.observe(&event("text_end"), epoch * 100 + 3);
            m.observe(&final_event, epoch * 100 + 4);
            let snapshot = m.measurements.snapshot(epoch * 100 + 5);
            assert_eq!(snapshot.model_output.finalized_attempts, 1);
            assert_eq!(snapshot.model_output.finalized_tokens, 2);
            assert!(snapshot.model_output.complete);
            if epoch == 0 {
                m.reset_identity();
            }
        }
        assert_eq!(m.measurements.generation, 51);
    }

    #[test]
    fn malformed_or_missing_argument_boundaries_poison_coverage_not_zero_fill() {
        let mut m = ReceiptMeasurements::new(41);
        m.observe(&json!({"type":"turn_start"}), 0);
        m.observe(&json!({"type":"message_update","message":{"id":"a"},"assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"legitimate repeated words"}}), 10);
        assert!(!m.measurements.current_snapshot(10).model_output.complete);
        m.observe(&json!({"type":"agent_settled"}), 20);
        assert!(!m.measurements.current_snapshot(20).model_output.complete);
        m.reset_identity();
        m.observe(&json!({"type":"turn_start"}), 30);
        m.observe(&json!({"type":"message_update","message":{"id":"b"},"assistantMessageEvent":{"type":"toolcall_delta","delta":"supported First, missing estimator index"}}), 40);
        let snapshot = m.measurements.current_snapshot(40);
        assert_eq!(snapshot.first_ms, Some(10));
        assert!(!snapshot.model_output.complete);
    }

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
        let unmatched = m.observe(&json!({"type":"message_end","message":{"role":"assistant","stopReason":"stop","usage":{"output":1000}}}),18000).unwrap();
        assert!(!unmatched.model_output.complete);
        assert!(unmatched.model_output.decode.is_none());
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
