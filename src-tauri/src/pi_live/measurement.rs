use pivan_domain::pi_history::protocol::text_mentions_provider_rate_limit_error as mentions_rate_limit;
use pivan_domain::pi_live::call_statistics::{Outcome, RECORD_LIMIT};
use pivan_domain::pi_live::measurement::{Measurements, Phase, Snapshot};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    io::{self, BufRead, BufReader, Read},
};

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
    finals: HashSet<String>,
    final_order: VecDeque<String>,
    retries: HashMap<String, u64>,
    retries_without_ordinal: HashSet<String>,
    identity: Option<String>,
    compacting: bool,
    tools_overflowed: bool,
    tools: HashSet<String>,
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

    pub(super) fn reset_identity(&mut self) {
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

    pub(super) fn disconnect(&mut self, now: u64) -> Snapshot {
        self.measurements
            .pause_at(now, Phase::Idle, Outcome::Unavailable);
        self.measurements.snapshot(now)
    }

    fn observe_message_start(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let id = identity(value.get("message").unwrap_or(&Value::Null));
        if id.as_ref().is_some_and(|id| self.finals.contains(id)) {
            return None;
        }
        if self.identity.is_none() {
            self.identity = id;
        }
        Some(self.measurements.snapshot(now))
    }

    fn observe_message_update(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let id = identity(value.get("message").unwrap_or(&Value::Null));
        if id.as_ref().is_some_and(|id| self.finals.contains(id)) {
            return None;
        }
        if self.identity.is_some() && id.is_some() && id != self.identity {
            return Some(self.measurements.snapshot(now));
        }
        if self.identity.is_none() {
            self.identity = id;
        }
        let update = value.get("assistantMessageEvent").unwrap_or(&Value::Null);
        self.observe_message_update_event(update, now)
    }

    fn observe_message_update_event(&mut self, update: &Value, now: u64) -> Option<Snapshot> {
        let has_delta = update
            .get("delta")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty());
        match update.get("type").and_then(Value::as_str)? {
            "text_start" => self.measurements.text_start(now),
            "text_delta" if has_delta => self.measurements.first_output(now),
            "text_delta" => {}
            "text_end" => self.measurements.text_end(now),
            kind @ ("toolcall_start" | "toolcall_delta" | "toolcall_end") => {
                if kind == "toolcall_delta" && has_delta {
                    self.measurements.first_output(now);
                }
                self.measurements.advance_time(now);
            }
            "thinking_delta" => {
                self.measurements.advance_time(now);
                self.measurements.thinking(now);
            }
            "thinking_start" | "thinking_end" => self.measurements.advance_time(now),
            _ => return None,
        }
        Some(self.measurements.snapshot(now))
    }

    fn observe_message_end(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let message = value.get("message").unwrap_or(&Value::Null);
        let id = identity(message);
        if id.as_ref().is_some_and(|id| self.finals.contains(id)) {
            return None;
        }
        if id.is_none() || id != self.identity {
            if matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming) {
                return Some(self.measurements.snapshot(now));
            }
            return None;
        }
        let successful = matches!(
            message.get("stopReason").and_then(Value::as_str),
            Some("stop" | "length" | "toolUse" | "tool_use")
        );
        let active = matches!(self.measurements.phase(), Phase::Waiting | Phase::Streaming);
        let outcome = if successful {
            Outcome::Completed
        } else {
            match message.get("stopReason").and_then(Value::as_str) {
                Some("error") => Outcome::Failed,
                Some("aborted") => Outcome::Cancelled,
                _ => Outcome::Unavailable,
            }
        };
        self.measurements.finish_outcome(now, outcome);
        if let Some(id) = id.filter(|_| active) {
            if self.final_order.len() == RECORD_LIMIT {
                if let Some(old) = self.final_order.pop_front() {
                    self.finals.remove(&old);
                }
            }
            self.final_order.push_back(id.clone());
            self.finals.insert(id);
        }
        self.identity = None;
        if successful {
            self.retries.clear();
            self.retries_without_ordinal.clear();
        }

        Some(self.measurements.snapshot(now))
    }

    fn observe_auto_retry(&mut self, value: &Value, now: u64, event: &str) -> Option<Snapshot> {
        let diagnostic = value
            .get("errorMessage")
            .and_then(Value::as_str)
            .or(value.get("error").and_then(Value::as_str))
            .or(value.get("message").and_then(Value::as_str))
            .unwrap_or("");
        let distinct = if let Some(ordinal) = value.get("attempt").and_then(Value::as_u64) {
            if self.retries.get(event).is_some_and(|&seen| ordinal <= seen) {
                false
            } else {
                let fill = self.retries_without_ordinal.contains(event)
                    && !self.retries.contains_key(event);
                self.retries.insert(event.into(), ordinal);
                !fill
            }
        } else {
            !self.retries.contains_key(event) && self.retries_without_ordinal.insert(event.into())
        };
        if !distinct {
            if self.measurements.phase() != Phase::Retrying {
                return None;
            }
            self.measurements.retry(
                value.get("attempt").and_then(Value::as_u64),
                value.get("delayMs").and_then(Value::as_u64),
                mentions_rate_limit(diagnostic),
            );
            return Some(self.measurements.snapshot(now));
        }
        self.measurements.statistics.retry();
        self.measurements
            .pause_at(now, Phase::Retrying, Outcome::Interrupted);
        self.measurements.retry(
            value.get("attempt").and_then(Value::as_u64),
            value.get("delayMs").and_then(Value::as_u64),
            mentions_rate_limit(diagnostic),
        );
        self.identity = None;

        Some(self.measurements.snapshot(now))
    }

    pub(super) fn observe(&mut self, value: &Value, now: u64) -> Option<Snapshot> {
        let event = value.get("type").and_then(Value::as_str)?;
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
            "message_start"
                if value.pointer("/message/role").and_then(Value::as_str) == Some("assistant") =>
            {
                return self.observe_message_start(value, now);
            }
            "message_update" => {
                return self.observe_message_update(value, now);
            }
            "message_end" | "turn_end"
                if value.pointer("/message/role").and_then(Value::as_str) == Some("assistant") =>
            {
                return self.observe_message_end(value, now);
            }
            "tool_execution_start" => {
                if let Some(id) = value.get("toolCallId").and_then(Value::as_str) {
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
                if let Some(id) = value.get("toolCallId").and_then(Value::as_str) {
                    self.tools.remove(id);
                }
                return None;
            }
            "auto_retry_start" | "summarization_retry_scheduled" => {
                return self.observe_auto_retry(value, now, event);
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
                    value.get("method").and_then(Value::as_str),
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
                    if event == "agent_settled"
                        && value.get("aborted").and_then(Value::as_bool) == Some(true)
                    {
                        Outcome::Cancelled
                    } else {
                        Outcome::Unavailable
                    },
                );
                self.tools.clear();
                self.tools_overflowed = false;
                self.compacting = false;
                self.identity = None;
            }
            "response"
                if value.get("success").and_then(Value::as_bool) == Some(true)
                    && matches!(
                        value.get("command").and_then(Value::as_str),
                        Some("new_session" | "switch_session" | "resume_session" | "fork")
                    ) =>
            {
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
