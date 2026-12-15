use super::TaskSummary;
use crate::task::metadata::KanbanScheduler;
use chrono::DateTime;
use serde_json::Value;
use std::collections::BTreeSet;

const WINDOW_MS: i64 = 14 * 24 * 60 * 60 * 1000;

pub fn extend_recent_models<'a>(refs: &mut BTreeSet<&'a str>, task: &'a TaskSummary, now_ms: i64) {
    let Some(kanban) = &task.kanban else {
        return;
    };
    let mut add = |model: Option<&'a str>, at: Option<&str>| {
        if let Some(model) = model.and_then(model_identity) {
            if at
                .and_then(|at| DateTime::parse_from_rfc3339(at).ok())
                .map(|at| at.timestamp_millis())
                .is_some_and(|at| (now_ms.saturating_sub(WINDOW_MS)..=now_ms).contains(&at))
            {
                refs.insert(model);
            }
        }
    };
    add(
        kanban.planner_model.as_deref(),
        task.created_date.as_deref(),
    );
    if let Some(scheduler) = &kanban.scheduler {
        let (model, started) = worker(scheduler);
        add(model, started);
    }
    for evidence in &kanban.historical_execution_evidence {
        if evidence["field"] == "scheduler" {
            let saved = &evidence["value"];
            if confirmed_worker(
                text(saved, "runId"),
                text(saved, "piSession"),
                text(saved, "runState"),
            ) {
                add(text(saved, "executionModel"), text(saved, "started"));
            }
        }
    }
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key].as_str()
}

fn worker(scheduler: &KanbanScheduler) -> (Option<&str>, Option<&str>) {
    if !confirmed_worker(
        scheduler.run_id.as_deref(),
        scheduler.pi_session.as_deref(),
        scheduler.run_state.as_deref(),
    ) {
        return (None, None);
    }
    (
        scheduler.execution_model.as_deref(),
        scheduler.started.as_deref(),
    )
}

fn confirmed_worker(run_id: Option<&str>, session: Option<&str>, state: Option<&str>) -> bool {
    run_id.is_some_and(|id| !id.is_empty())
        && session
            .and_then(|session| session.rsplit_once(" cockpit:"))
            .is_some_and(|(rpc, pid)| !rpc.is_empty() && pid.parse::<u64>().is_ok())
        && matches!(
            state,
            Some(
                "running"
                    | "handoff-writing"
                    | "pausing"
                    | "stopping"
                    | "idle"
                    | "succeeded"
                    | "failed"
                    | "blocked"
                    | "needs-operator"
                    | "cancelled"
                    | "timeout"
            )
        )
}

fn model_identity(raw: &str) -> Option<&str> {
    let identity = raw.rsplit_once(" (").map_or(raw, |(value, suffix)| {
        if [
            "App Settings default)",
            "explicit Start override)",
            "Pi current model)",
        ]
        .iter()
        .any(|known| suffix.eq_ignore_ascii_case(known))
        {
            value
        } else {
            raw
        }
    });
    let (provider, id) = identity.split_once('/')?;
    (!provider.is_empty() && !id.is_empty() && identity.bytes().all(|c| c.is_ascii_graphic()))
        .then_some(identity)
}
