use super::metadata::KanbanMetadata;
use super::review_decision::review_decided_since_reopen;
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

mod daily;
mod saved;
mod sources;
mod spend;
pub use daily::{
    calendar_day, cost_header, cost_source, recorded_reopening, CostCache, CostHeader, CostSource,
    CostType, DailyCostRow, DayCost, SessionCost, COST_CACHE_VERSION,
};
pub use saved::{closed_for_saving, copy_state, saved_sessions, CopyState, SavedSession};
pub use sources::{
    planner_session, session_file_name, task_sessions, PlannerSession, SessionPlace, TaskSession,
};
pub use spend::SpendState;
use spend::{priced_usd, EntryFacts};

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
    pub turns: Option<u64>,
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

fn record_usage_cost(row: &mut SessionRow, amount: Option<f64>) {
    match amount {
        Some(amount) => row.known_cost_usd = Some(row.known_cost_usd.unwrap_or(0.0) + amount),
        None => row.incomplete = true,
    }
}

pub struct SessionDetailsBuilder {
    rows: Vec<SessionRow>,
    reopened: Option<i64>,
    review_found: bool,
    worker_missing: bool,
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
                turns: None,
                working_ms: None,
                time_incomplete: true,
                started: None,
            });
        Self {
            rows: planning.into_iter().collect(),
            reopened: daily::first_reopening(&metadata.transitions),
            review_found: false,
            worker_missing: false,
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
            turns: None,
            working_ms: None,
            time_incomplete: true,
            started,
        });
    }

    pub fn add_rows(&mut self, rows: Vec<SessionRow>) {
        if rows.iter().any(|row| row.kind == SessionKind::Planning) {
            self.rows.retain(|row| row.kind != SessionKind::Planning);
        }
        self.review_found |= rows.iter().any(|row| row.kind == SessionKind::Review);
        self.rows.extend(rows);
    }

    pub fn session_rows<E>(
        &self,
        role: SessionRole,
        entries: impl IntoIterator<Item = Result<Value, E>>,
    ) -> Result<Vec<SessionRow>, E> {
        let mut rows = BTreeMap::<_, SessionRow>::new();
        let mut current_model = None;
        let mut spend = SpendState::default();
        let mut session_start = None;
        let mut previous_entry_time = None;
        let mut last_reply = None;
        let mut turn_open = false;
        for entry in entries {
            let entry = entry?;
            let message = entry.get("message").unwrap_or(&Value::Null);
            let entry_type = entry.get("type").and_then(Value::as_str);
            let message_role = message.get("role").and_then(Value::as_str);
            let tool_result = entry_type == Some("message") && message_role == Some("toolResult");
            let EntryFacts {
                time,
                entry_time,
                assistant,
                priced,
            } = spend.read(&entry);
            let previous = std::mem::replace(&mut previous_entry_time, entry_time);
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
            session_start = session_start.or(time);
            if entry_type == Some("model_change") {
                current_model = model(&entry, "modelId");
            } else if assistant {
                if let Some(reply_model) = model(message, "model") {
                    current_model = Some(reply_model);
                }
            }
            let Some(owner) = priced else {
                continue;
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
                turns: Some(0),
                working_ms: None,
                time_incomplete: false,
                started,
            });
            if assistant {
                row.turns = row.turns.map(|turns| turns + 1);
                record_working_time(row, previous, entry_time);
                last_reply = Some(key);
                turn_open = message.get("stopReason").and_then(Value::as_str) == Some("toolUse");
            }
            record_usage_cost(row, priced_usd(owner));
        }
        if !spend.has_model_reply() {
            return Ok(Vec::new());
        }
        Ok(rows
            .into_values()
            .map(|mut row| {
                row.time_incomplete |= row.working_ms.is_none();
                row
            })
            .collect())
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
        }
    }
}

#[cfg(test)]
mod tests;
