use super::metadata::KanbanMetadata;
use super::review_decision::review_decided_since_reopen;
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

mod handoff;
mod saved;
mod sources;
pub use handoff::SessionHandoff;
pub use saved::{closed_for_saving, copy_state, saved_sessions, CopyState, SavedSession};
pub use sources::{
    planner_session, session_file_name, task_sessions, PlannerSession, SessionPlace, TaskSession,
};

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionKind {
    Planning,
    Implementation,
    Review,
    FollowUpFixes,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reviewed {
    Yes,
    NotNeeded,
    Unknown,
    No,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub kind: SessionKind,
    pub model: Option<String>,
    pub known_cost_usd: Option<f64>,
    pub incomplete: bool,
    pub working_ms: Option<u64>,
    pub time_incomplete: bool,
    pub started: Option<i64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SessionRole {
    Planner,
    Worker,
    Review,
}

impl SessionRole {
    fn kind_at(self, time: Option<i64>, reopened: Option<i64>) -> SessionKind {
        match self {
            Self::Planner => SessionKind::Planning,
            Self::Review => SessionKind::Review,
            Self::Worker => worker_kind(time, reopened),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSessionDetails {
    pub rows: Vec<SessionRow>,
    pub reviewed: Reviewed,
    pub extra_fixes: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handoff: Option<String>,
}

pub struct SessionObservation {
    pub rows: Vec<SessionRow>,
    pub handoff: Option<SessionHandoff>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWorker {
    pub pi_session_path: Option<String>,
    pub execution_model: Option<String>,
    pub session_cost_usd: Option<f64>,
    pub started: Option<String>,
}

pub fn saved_workers(metadata: &KanbanMetadata) -> BTreeMap<String, SavedWorker> {
    let history = metadata
        .historical_execution_evidence
        .iter()
        .filter_map(|entry| {
            if entry.get("field")?.as_str()? != "scheduler" {
                return None;
            }
            SavedWorker::deserialize(entry.get("value")?).ok()
        });
    let current = metadata.scheduler.as_ref().map(|worker| SavedWorker {
        pi_session_path: worker.pi_session_path.clone(),
        execution_model: worker.execution_model.clone(),
        session_cost_usd: worker.session_cost_usd,
        started: worker.started.clone(),
    });
    history
        .chain(current)
        .filter_map(|worker| worker.pi_session_path.clone().map(|path| (path, worker)))
        .collect()
}

fn timestamp(value: &str) -> Option<i64> {
    Some(DateTime::parse_from_rfc3339(value).ok()?.timestamp_millis())
}

fn cost(value: Option<f64>) -> Option<f64> {
    value.filter(|value| value.is_finite() && *value >= 0.0)
}

fn worker_kind(started: Option<i64>, reopened: Option<i64>) -> SessionKind {
    if matches!((started, reopened), (Some(start), Some(reopen)) if start >= reopen) {
        SessionKind::FollowUpFixes
    } else {
        SessionKind::Implementation
    }
}

fn model(value: &Value, id_key: &str) -> Option<String> {
    let provider = value.get("provider")?.as_str()?.trim();
    let id = value.get(id_key)?.as_str()?.trim();
    (!provider.is_empty() && !id.is_empty()).then(|| format!("{provider}/{id}"))
}

fn has_usage(value: &Value) -> bool {
    value.get("usage").is_some_and(|usage| !usage.is_null())
}

fn record_working_time(row: &mut SessionRow, start: Option<i64>, end: Option<i64>) {
    let elapsed = start
        .zip(end)
        .and_then(|(start, end)| u64::try_from(end.checked_sub(start)?).ok());
    match elapsed {
        Some(ms) => row.working_ms = Some(row.working_ms.unwrap_or(0).saturating_add(ms)),
        None => row.time_incomplete = true,
    }
}

fn record_usage_cost(row: &mut SessionRow, usage: Option<&Value>) {
    match cost(usage.and_then(|usage| usage.get("cost")?.get("total")?.as_f64())) {
        Some(amount) => row.known_cost_usd = Some(row.known_cost_usd.unwrap_or(0.0) + amount),
        None => row.incomplete = true,
    }
}

pub struct SessionDetailsBuilder {
    rows: Vec<SessionRow>,
    reopened: Option<i64>,
    extra_fixes: bool,
    review_found: bool,
    worker_missing: bool,
    handoff: Option<SessionHandoff>,
}

impl SessionDetailsBuilder {
    pub fn new(metadata: &KanbanMetadata) -> Self {
        let planning_cost = cost(metadata.planning_session_cost_usd);
        let planning_model = metadata
            .planner_model
            .clone()
            .filter(|s| !s.trim().is_empty());
        let planning =
            (planning_cost.is_some() || planning_model.is_some()).then_some(SessionRow {
                kind: SessionKind::Planning,
                model: planning_model,
                known_cost_usd: planning_cost,
                incomplete: planning_cost.is_none(),
                working_ms: None,
                time_incomplete: true,
                started: None,
            });
        let reopen = metadata.transitions.iter().find(|transition| {
            transition.from_lane.as_deref() == Some("Done")
                && transition.to_lane.as_deref() == Some("Coding")
        });
        Self {
            rows: planning.into_iter().collect(),
            reopened: reopen.and_then(|transition| timestamp(transition.at.as_deref()?)),
            extra_fixes: reopen.is_some(),
            review_found: false,
            worker_missing: false,
            handoff: None,
        }
    }

    pub fn add_unreadable(&mut self, review: bool, saved: Option<&SavedWorker>) {
        self.add_fallback(review, saved, None);
    }

    pub fn add_missing(&mut self, saved: &SavedWorker) {
        let known_cost = cost(saved.session_cost_usd);
        if saved
            .execution_model
            .as_ref()
            .is_none_or(|model| model.trim().is_empty())
            && known_cost.is_none()
        {
            return;
        }
        self.worker_missing = true;
        self.add_fallback(false, Some(saved), known_cost);
    }

    fn add_fallback(&mut self, review: bool, saved: Option<&SavedWorker>, known_cost: Option<f64>) {
        let started = saved.and_then(|worker| timestamp(worker.started.as_deref()?));
        self.rows.push(SessionRow {
            kind: if review {
                SessionKind::Review
            } else {
                worker_kind(started, self.reopened)
            },
            model: saved.and_then(|worker| worker.execution_model.clone()),
            known_cost_usd: known_cost,
            incomplete: known_cost.is_none(),
            working_ms: None,
            time_incomplete: true,
            started,
        });
    }

    pub fn add_session(&mut self, role: SessionRole, observation: SessionObservation) {
        let SessionObservation { rows, handoff } = observation;
        if rows.iter().any(|row| row.kind == SessionKind::Planning) {
            self.rows.retain(|row| row.kind != SessionKind::Planning);
        }
        self.review_found |= rows.iter().any(|row| row.kind == SessionKind::Review);
        self.rows.extend(rows);
        if role == SessionRole::Worker {
            if let Some(handoff) = handoff.filter(|candidate| {
                self.handoff
                    .as_ref()
                    .is_none_or(|current| candidate.at >= current.at)
            }) {
                self.handoff = Some(handoff);
            }
        }
    }

    pub fn observe_transcript<E>(
        &self,
        role: SessionRole,
        entries: impl IntoIterator<Item = Result<Value, E>>,
    ) -> Result<SessionObservation, E> {
        let mut handoff = None;
        let mut rows = BTreeMap::<_, SessionRow>::new();
        let mut current_model = None;
        let mut model_reply = false;
        let mut last_time = None;
        let mut session_start = None;
        let mut previous_entry_time = None;
        let mut last_reply = None;
        let mut turn_open = false;
        for entry in entries {
            let entry = entry?;
            let message = entry.get("message").unwrap_or(&Value::Null);
            let entry_type = entry.get("type").and_then(Value::as_str);
            let message_role = message.get("role").and_then(Value::as_str);
            let assistant = entry_type == Some("message") && message_role == Some("assistant");
            let tool_result = entry_type == Some("message") && message_role == Some("toolResult");
            let entry_time = entry
                .get("timestamp")
                .and_then(Value::as_str)
                .and_then(timestamp);
            let previous = std::mem::replace(&mut previous_entry_time, entry_time);
            let time = (entry_type == Some("message"))
                .then(|| message.get("timestamp")?.as_i64())
                .flatten()
                .or(entry_time)
                .or(last_time);
            if tool_result
                || (turn_open && matches!(entry_type, Some("compaction" | "branch_summary")))
            {
                if let Some(row) = last_reply.as_ref().and_then(|key| rows.get_mut(key)) {
                    record_working_time(row, previous, entry_time);
                }
            }
            if tool_result {
                turn_open = last_reply.is_some();
            } else if entry_type == Some("message")
                && matches!(message_role, Some("user" | "system"))
            {
                last_reply = None;
                turn_open = false;
            }
            last_time = time;
            session_start = session_start.or(time);
            if entry_type == Some("model_change") {
                current_model = model(&entry, "modelId");
            } else if assistant {
                if role == SessionRole::Worker {
                    handoff =
                        SessionHandoff::from_message(message, entry_time.or(time)).or(handoff);
                }
                if let Some(reply_model) = model(message, "model") {
                    current_model = Some(reply_model);
                    model_reply = true;
                }
            }
            let owner = match (entry_type, message_role) {
                (Some("message"), Some("assistant")) => message,
                (Some("message"), Some("toolResult")) if has_usage(message) => message,
                (Some("usage"), _) => &entry,
                (Some("compaction" | "branch_summary"), _) if has_usage(&entry) => &entry,
                _ => continue,
            };
            let usage = owner.get("usage");
            let kind = role.kind_at(time, self.reopened);
            let model = model(owner, "model")
                .or_else(|| model(usage?, "model"))
                .or_else(|| current_model.clone());
            let started = if kind == SessionKind::FollowUpFixes {
                session_start.max(self.reopened)
            } else {
                session_start
            };
            let key = (kind, model.clone());
            let row = rows.entry(key.clone()).or_insert(SessionRow {
                kind,
                model,
                known_cost_usd: None,
                incomplete: false,
                working_ms: None,
                time_incomplete: false,
                started,
            });
            if assistant {
                record_working_time(row, previous, entry_time);
                last_reply = Some(key);
                turn_open = message.get("stopReason").and_then(Value::as_str) == Some("toolUse");
            }
            record_usage_cost(row, usage);
        }
        let rows = if model_reply {
            rows.into_values()
                .map(|mut row| {
                    row.time_incomplete |= row.working_ms.is_none();
                    row
                })
                .collect()
        } else {
            Vec::new()
        };
        Ok(SessionObservation { rows, handoff })
    }

    pub fn finish(mut self, trace: &str) -> TaskSessionDetails {
        self.rows.sort_by_key(|row| {
            (
                row.kind != SessionKind::Planning,
                row.started.is_none(),
                row.started,
            )
        });
        TaskSessionDetails {
            rows: self.rows,
            reviewed: if self.review_found {
                Reviewed::Yes
            } else if review_decided_since_reopen(trace) {
                Reviewed::NotNeeded
            } else if self.worker_missing {
                Reviewed::Unknown
            } else {
                Reviewed::No
            },
            extra_fixes: self.extra_fixes,
            handoff: self.handoff.and_then(|handoff| handoff.text),
        }
    }
}

#[cfg(test)]
mod tests;
