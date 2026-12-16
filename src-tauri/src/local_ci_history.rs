mod storage;
use chrono::Utc;
use pivan_application::local_ci_history::{self as application, HistoryAppend};
use pivan_domain::local_ci_history::{LocalCiHistoryErrorRequest, LocalCiHistoryObservation};
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
pub(crate) use storage::init_local_ci_history;

pub(crate) type LocalCiHistoryState = std::sync::Arc<LocalCiHistory>;

#[derive(Debug)]
pub(crate) struct LocalCiHistory {
    app_session_id: String,
    next_event_sequence: AtomicU64,
    workspaces_awaiting_recovery: Mutex<HashSet<String>>,
}
impl Default for LocalCiHistory {
    fn default() -> Self {
        Self::new(format!(
            "{}-{}",
            std::process::id(),
            Utc::now().format("%Y%m%dT%H%M%S%.3fZ")
        ))
    }
}
impl LocalCiHistory {
    fn new(app_session_id: String) -> Self {
        Self {
            app_session_id,
            next_event_sequence: AtomicU64::new(1),
            workspaces_awaiting_recovery: Mutex::new(HashSet::new()),
        }
    }
    pub(crate) fn record_orchestration_error(&self, request: LocalCiHistoryErrorRequest) {
        let observation = LocalCiHistoryObservation {
            workspace_root: request.workspace_root,
            timestamp: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
            monitor_stage: request.monitor_stage,
            state: "unavailable".to_string(),
            summary: request.summary,
            failing_checks: vec![],
            diagnostic: Some(request.error),
        };
        if self.record_observation(&observation).is_err() {
            eprintln!("[local-ci-history] Could not record orchestration error");
        }
    }
    pub(crate) fn record_observation(
        &self,
        observation: &LocalCiHistoryObservation,
    ) -> Result<bool, String> {
        let identity = storage::workspace_identity(&observation.workspace_root);
        let mut awaiting = self
            .workspaces_awaiting_recovery
            .lock()
            .map_err(|error| format!("Local CI history recovery lock failed: {error}"))?;
        application::record(
            observation,
            &identity,
            &self.app_session_id,
            &mut awaiting,
            &mut NativeAppend(self),
        )
    }
}
struct NativeAppend<'a>(&'a LocalCiHistory);
impl HistoryAppend for NativeAppend<'_> {
    fn next_sequence(&mut self) -> u64 {
        self.0.next_event_sequence.fetch_add(1, Ordering::Relaxed)
    }
    fn append(&mut self, workspace: &str, timestamp: &str, line: &str) -> Result<(), String> {
        storage::append_history_line(workspace, timestamp, line)
    }
}

#[cfg(test)]
mod tests;
