use chrono::{NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub(crate) const LOCAL_CI_HISTORY_SCHEMA_VERSION: u8 = 1;
const LOCAL_CI_HISTORY_DIR: &str = "local-ci-history";
const LOCAL_CI_HISTORY_RETENTION_DAYS: i64 = 30;
const MAX_DIAGNOSTIC_CHARS: usize = 4_000;

static HISTORY_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalCiHistoryErrorRequest {
    pub(crate) workspace_root: String,
    pub(crate) monitor_stage: String,
    pub(crate) summary: String,
    pub(crate) error: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalCiHistoryCheck {
    pub(crate) name: String,
    pub(crate) status: Option<String>,
    pub(crate) conclusion: Option<String>,
}

#[derive(Clone, Debug)]
pub(crate) struct LocalCiHistoryObservation {
    pub(crate) workspace_root: String,
    pub(crate) timestamp: String,
    pub(crate) monitor_stage: String,
    pub(crate) state: String,
    pub(crate) summary: String,
    pub(crate) failing_checks: Vec<LocalCiHistoryCheck>,
    pub(crate) diagnostic: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalCiHistoryEvent {
    schema_version: u8,
    event_id: String,
    timestamp: String,
    event_kind: String,
    app_session_id: String,
    workspace_identity: String,
    source: String,
    monitor_stage: String,
    state: String,
    summary: String,
    failing_checks: Vec<LocalCiHistoryCheck>,
    diagnostic: Option<String>,
}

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
        let _ = self.record_observation(&observation);
    }

    pub(crate) fn record_observation(
        &self,
        observation: &LocalCiHistoryObservation,
    ) -> Result<bool, String> {
        let workspace_identity = workspace_identity(&observation.workspace_root);
        let mut awaiting_recovery = self
            .workspaces_awaiting_recovery
            .lock()
            .map_err(|error| format!("Local CI history recovery lock failed: {error}"))?;

        match observation.state.as_str() {
            "failed" | "unavailable" => {
                self.append_event(observation, &workspace_identity, "error")?;
                awaiting_recovery.insert(workspace_identity);
                Ok(true)
            }
            "passed" if awaiting_recovery.contains(&workspace_identity) => {
                self.append_event(observation, &workspace_identity, "recovery")?;
                awaiting_recovery.remove(&workspace_identity);
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    fn append_event(
        &self,
        observation: &LocalCiHistoryObservation,
        workspace_identity: &str,
        event_kind: &str,
    ) -> Result<(), String> {
        let sequence = self.next_event_sequence.fetch_add(1, Ordering::Relaxed);
        let event = LocalCiHistoryEvent {
            schema_version: LOCAL_CI_HISTORY_SCHEMA_VERSION,
            event_id: format!("{}-{sequence:06}", self.app_session_id),
            timestamp: observation.timestamp.clone(),
            event_kind: event_kind.to_string(),
            app_session_id: self.app_session_id.clone(),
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
        append_history_line(&observation.workspace_root, &observation.timestamp, &line)
    }
}

pub(crate) fn init_local_ci_history(workspace_root: &str) {
    let today = Utc::now().date_naive();
    let _ = prune_history(&history_dir(workspace_root), today);
}

fn workspace_identity(workspace_root: &str) -> String {
    fs::canonicalize(workspace_root.trim())
        .unwrap_or_else(|_| PathBuf::from(workspace_root.trim()))
        .to_string_lossy()
        .to_string()
}

fn bounded_diagnostic(value: &str) -> String {
    if value.chars().count() <= MAX_DIAGNOSTIC_CHARS {
        return value.to_string();
    }
    const PREFIX: &str = "… diagnostic truncated …\n";
    let keep = MAX_DIAGNOSTIC_CHARS.saturating_sub(PREFIX.chars().count());
    let tail = value
        .chars()
        .rev()
        .take(keep)
        .collect::<String>()
        .chars()
        .rev()
        .collect::<String>();
    format!("{PREFIX}{tail}")
}

fn history_dir(workspace_root: &str) -> PathBuf {
    PathBuf::from(workspace_root)
        .join(".pivan-state-log")
        .join(LOCAL_CI_HISTORY_DIR)
}

fn append_history_line(workspace_root: &str, timestamp: &str, line: &str) -> Result<(), String> {
    let parsed_timestamp = chrono::DateTime::parse_from_rfc3339(timestamp)
        .map_err(|error| format!("Invalid Local CI history timestamp: {error}"))?;
    let event_date = parsed_timestamp.date_naive();
    let log_dir = history_dir(workspace_root);
    let _guard = HISTORY_WRITE_LOCK
        .lock()
        .map_err(|error| format!("Local CI history write lock failed: {error}"))?;

    fs::create_dir_all(&log_dir)
        .map_err(|error| format!("Failed to create Local CI history directory: {error}"))?;
    prune_history(&log_dir, Utc::now().date_naive())?;

    let log_path = log_dir.join(format!("{}.jsonl", event_date.format("%Y-%m-%d")));
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| format!("Failed to open Local CI history file: {error}"))?;
    writeln!(file, "{line}")
        .and_then(|_| file.flush())
        .map_err(|error| format!("Failed to append Local CI history: {error}"))
}

fn prune_history(log_dir: &Path, today: NaiveDate) -> Result<(), String> {
    let entries = match fs::read_dir(log_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "Failed to read Local CI history directory: {error}"
            ))
        }
    };
    let oldest_retained = today - chrono::Duration::days(LOCAL_CI_HISTORY_RETENTION_DAYS);
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|value| value.to_str()) != Some("jsonl") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        let Ok(date) = NaiveDate::parse_from_str(stem, "%Y-%m-%d") else {
            continue;
        };
        if date < oldest_retained {
            fs::remove_file(&path).map_err(|error| {
                format!(
                    "Failed to prune Local CI history file {}: {error}",
                    path.display()
                )
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn observation(root: &Path, timestamp: &str, state: &str) -> LocalCiHistoryObservation {
        LocalCiHistoryObservation {
            workspace_root: root.display().to_string(),
            timestamp: timestamp.to_string(),
            monitor_stage: "runner-exit".to_string(),
            state: state.to_string(),
            summary: format!("local check {state}"),
            failing_checks: if state == "failed" {
                vec![LocalCiHistoryCheck {
                    name: "Harness validation".to_string(),
                    status: Some("completed".to_string()),
                    conclusion: Some("failure".to_string()),
                }]
            } else {
                vec![]
            },
            diagnostic: (state != "passed").then(|| "bounded failure".to_string()),
        }
    }

    fn history_lines(root: &Path, date: &str) -> Vec<Value> {
        fs::read_to_string(history_dir(root.to_str().unwrap()).join(format!("{date}.jsonl")))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    #[test]
    fn writes_versioned_jsonl_and_preserves_repeated_error_occurrences() {
        let root = tempfile::tempdir().unwrap();
        let history = LocalCiHistory::new("session-a".to_string());
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let record = observation(root.path(), &timestamp, "failed");

        assert_eq!(history.record_observation(&record), Ok(true));
        assert_eq!(history.record_observation(&record), Ok(true));

        let date = chrono::DateTime::parse_from_rfc3339(&timestamp)
            .unwrap()
            .format("%Y-%m-%d")
            .to_string();
        let lines = history_lines(root.path(), &date);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["schemaVersion"], 1);
        assert_eq!(lines[0]["eventKind"], "error");
        assert_eq!(lines[0]["source"], "local-harness");
        assert_eq!(lines[0]["monitorStage"], "runner-exit");
        assert_eq!(lines[0]["failingChecks"][0]["name"], "Harness validation");
        assert_ne!(lines[0]["eventId"], lines[1]["eventId"]);
    }

    #[test]
    fn writes_one_same_session_recovery_and_never_infers_it_from_disk() {
        let root = tempfile::tempdir().unwrap();
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let failed = observation(root.path(), &timestamp, "failed");
        let passed = observation(root.path(), &timestamp, "passed");
        let first_session = LocalCiHistory::new("session-a".to_string());

        assert_eq!(first_session.record_observation(&failed), Ok(true));
        assert_eq!(first_session.record_observation(&passed), Ok(true));
        assert_eq!(first_session.record_observation(&passed), Ok(false));

        let second_session = LocalCiHistory::new("session-b".to_string());
        assert_eq!(second_session.record_observation(&passed), Ok(false));

        let date = chrono::DateTime::parse_from_rfc3339(&timestamp)
            .unwrap()
            .format("%Y-%m-%d")
            .to_string();
        let lines = history_lines(root.path(), &date);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["eventKind"], "error");
        assert_eq!(lines[1]["eventKind"], "recovery");
        assert_eq!(lines[1]["appSessionId"], "session-a");
    }

    #[test]
    fn prunes_only_parseable_files_older_than_thirty_days() {
        let root = tempfile::tempdir().unwrap();
        let log_dir = history_dir(root.path().to_str().unwrap());
        fs::create_dir_all(&log_dir).unwrap();
        fs::write(log_dir.join("2026-06-13.jsonl"), "old\n").unwrap();
        fs::write(log_dir.join("2026-06-14.jsonl"), "boundary\n").unwrap();
        fs::write(log_dir.join("2026-07-14.jsonl"), "current\n").unwrap();
        fs::write(log_dir.join("malformed.jsonl"), "preserve\n").unwrap();
        fs::write(log_dir.join("notes.txt"), "preserve\n").unwrap();

        prune_history(&log_dir, NaiveDate::from_ymd_opt(2026, 7, 14).unwrap()).unwrap();

        assert!(!log_dir.join("2026-06-13.jsonl").exists());
        assert!(log_dir.join("2026-06-14.jsonl").exists());
        assert!(log_dir.join("2026-07-14.jsonl").exists());
        assert!(log_dir.join("malformed.jsonl").exists());
        assert!(log_dir.join("notes.txt").exists());
    }

    #[test]
    fn bounds_frontend_diagnostics() {
        let value = "x".repeat(MAX_DIAGNOSTIC_CHARS + 500);
        let bounded = bounded_diagnostic(&value);
        assert_eq!(bounded.chars().count(), MAX_DIAGNOSTIC_CHARS);
        assert!(bounded.starts_with("… diagnostic truncated …"));
    }

    #[test]
    fn write_failure_is_isolated_and_does_not_arm_recovery() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join(".pivan-state-log"), "path collision").unwrap();
        let history = LocalCiHistory::new("session-a".to_string());
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let failed = observation(root.path(), &timestamp, "failed");
        let passed = observation(root.path(), &timestamp, "passed");

        assert!(history.record_observation(&failed).is_err());
        fs::remove_file(root.path().join(".pivan-state-log")).unwrap();
        assert_eq!(history.record_observation(&passed), Ok(false));
        assert!(!history_dir(root.path().to_str().unwrap()).exists());
    }
}
