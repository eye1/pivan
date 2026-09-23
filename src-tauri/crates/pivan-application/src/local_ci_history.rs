//! Same-session recovery: only a successful append may change the recovery latch.
use pivan_domain::local_ci_history::{
    bounded_diagnostic, classify_history_line, LocalCiHistoryEvent, LocalCiHistoryObservation,
    LOCAL_CI_HISTORY_SCHEMA_VERSION,
};
use std::collections::HashSet;

pub trait HistoryAppend {
    fn next_sequence(&mut self) -> u64;
    fn append(&mut self, workspace: &str, timestamp: &str, line: &str) -> Result<(), String>;
}

/// Caller holds the original recovery lock across serialization and append.
/// A failed append consumes its event sequence but neither arms nor clears recovery.
pub fn record(
    observation: &LocalCiHistoryObservation,
    workspace_identity: &str,
    app_session_id: &str,
    awaiting_recovery: &mut HashSet<String>,
    storage: &mut impl HistoryAppend,
) -> Result<bool, String> {
    let event_kind = match observation.state.as_str() {
        "failed" | "unavailable" => "error",
        "passed" if awaiting_recovery.contains(workspace_identity) => "recovery",
        _ => return Ok(false),
    };
    let sequence = storage.next_sequence();
    let event = LocalCiHistoryEvent {
        schema_version: LOCAL_CI_HISTORY_SCHEMA_VERSION,
        event_id: format!("{app_session_id}-{sequence:06}"),
        timestamp: observation.timestamp.clone(),
        event_kind: event_kind.to_string(),
        app_session_id: app_session_id.to_string(),
        workspace_identity: workspace_identity.to_string(),
        source: "local-harness".to_string(),
        monitor_stage: observation.monitor_stage.clone(),
        state: observation.state.clone(),
        summary: observation.summary.clone(),
        failing_checks: observation.failing_checks.clone(),
        diagnostic: observation.diagnostic.as_deref().map(bounded_diagnostic),
    };
    let line = serde_json::to_string(&event)
        .map_err(|error| format!("Local CI history serialization failed: {error}"))?;
    let _classification = classify_history_line(&line);
    storage.append(&observation.workspace_root, &observation.timestamp, &line)?;
    if event_kind == "error" {
        awaiting_recovery.insert(workspace_identity.to_string());
    } else {
        awaiting_recovery.remove(workspace_identity);
    }
    Ok(true)
}

#[cfg(test)]
mod tests;
