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
#[path = "measurement/tests.rs"]
mod tests;
