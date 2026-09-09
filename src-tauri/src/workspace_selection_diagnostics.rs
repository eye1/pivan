//! Bounded, process-local evidence from actual selected-state reads. No probing,
//! persistence, recovery, or workspace-selection policy lives here.
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SelectionReadOutcome {
    HomeUnavailable,
    Missing,
    MetadataError,
    ReadError,
    MalformedJson,
    InvalidSelection,
    Read,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SelectionReadAttempt {
    pub(crate) state_path: Option<String>,
    pub(crate) outcome: SelectionReadOutcome,
    pub(crate) detail: Option<String>,
    pub(crate) os_error: Option<i32>,
    pub(crate) workspace_root: Option<String>,
    pub(crate) workspace_valid: Option<bool>,
    pub(crate) legacy_recovery: Option<String>,
}

impl SelectionReadAttempt {
    pub(crate) fn home_unavailable() -> Self {
        Self {
            state_path: None,
            outcome: SelectionReadOutcome::HomeUnavailable,
            detail: Some("Could not resolve the selected-state HOME directory.".into()),
            os_error: None,
            workspace_root: None,
            workspace_valid: None,
            legacy_recovery: None,
        }
    }

    fn io_failure(&mut self, outcome: SelectionReadOutcome, error: std::io::Error) {
        self.outcome = outcome;
        self.detail = Some(error.to_string());
        self.os_error = error.raw_os_error();
    }
}

/// Reads the same file used for selection. Missing metadata is distinct from a
/// failed read after metadata succeeded, preserving the legacy-recovery gate.
pub(crate) fn read_selection(path: &Path) -> SelectionReadAttempt {
    let mut attempt = SelectionReadAttempt {
        state_path: Some(path.display().to_string()),
        outcome: SelectionReadOutcome::Read,
        detail: None,
        os_error: None,
        workspace_root: None,
        workspace_valid: None,
        legacy_recovery: None,
    };
    if let Err(error) = fs::metadata(path) {
        let outcome = if error.kind() == std::io::ErrorKind::NotFound {
            SelectionReadOutcome::Missing
        } else {
            SelectionReadOutcome::MetadataError
        };
        attempt.io_failure(outcome, error);
        return attempt;
    }
    let contents = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) => {
            attempt.io_failure(SelectionReadOutcome::ReadError, error);
            return attempt;
        }
    };
    let value: serde_json::Value = match serde_json::from_str(&contents) {
        Ok(value) => value,
        Err(error) => {
            attempt.outcome = SelectionReadOutcome::MalformedJson;
            attempt.detail = Some(error.to_string());
            return attempt;
        }
    };
    match value.get("workspaceRoot").and_then(|value| value.as_str()) {
        Some(root) if !root.trim().is_empty() => {
            attempt.workspace_root = Some(root.trim().to_string());
        }
        _ => {
            attempt.outcome = SelectionReadOutcome::InvalidSelection;
            attempt.detail = Some("workspaceRoot must be a nonempty string.".into());
        }
    }
    attempt
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceSelectionDiagnostics {
    first_attempt: Option<SelectionReadAttempt>,
    latest_attempt: Option<SelectionReadAttempt>,
}

impl WorkspaceSelectionDiagnostics {
    fn record(&mut self, attempt: SelectionReadAttempt) {
        if self.first_attempt.is_none() {
            self.first_attempt = Some(attempt.clone());
        }
        self.latest_attempt = Some(attempt);
    }
}

fn diagnostics() -> &'static Mutex<WorkspaceSelectionDiagnostics> {
    static DIAGNOSTICS: OnceLock<Mutex<WorkspaceSelectionDiagnostics>> = OnceLock::new();
    DIAGNOSTICS.get_or_init(|| Mutex::new(WorkspaceSelectionDiagnostics::default()))
}

pub(crate) fn record(attempt: SelectionReadAttempt) {
    diagnostics()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .record(attempt);
}

/// Reading the snapshot never retries filesystem access or changes selection.
pub(crate) fn snapshot() -> WorkspaceSelectionDiagnostics {
    diagnostics()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_missing_malformed_invalid_and_valid_without_exposing_contents() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workspace.json");
        assert_eq!(read_selection(&path).outcome, SelectionReadOutcome::Missing);
        fs::write(&path, "{invalid").unwrap();
        assert_eq!(
            read_selection(&path).outcome,
            SelectionReadOutcome::MalformedJson
        );
        for payload in [
            "{}",
            "null",
            r#"{"workspaceRoot":42}"#,
            r#"{"workspaceRoot":"  "}"#,
        ] {
            fs::write(&path, payload).unwrap();
            assert_eq!(
                read_selection(&path).outcome,
                SelectionReadOutcome::InvalidSelection
            );
        }
        fs::write(
            &path,
            r#"{"workspaceRoot":" /workspace with spaces ","private":"DO_NOT_EXPORT"}"#,
        )
        .unwrap();
        let attempt = read_selection(&path);
        assert_eq!(attempt.outcome, SelectionReadOutcome::Read);
        assert_eq!(
            attempt.workspace_root.as_deref(),
            Some("/workspace with spaces")
        );
        assert_eq!(attempt.state_path.as_deref(), path.to_str());
        assert!(!serde_json::to_string(&attempt)
            .unwrap()
            .contains("DO_NOT_EXPORT"));
    }

    #[test]
    fn distinguishes_read_failure_and_preserves_os_error() {
        let dir = tempfile::tempdir().unwrap();
        let attempt = read_selection(dir.path());
        assert_eq!(attempt.outcome, SelectionReadOutcome::ReadError);
        assert!(attempt.detail.is_some());
        assert!(attempt.os_error.is_some());
        let mut denied = SelectionReadAttempt::home_unavailable();
        denied.io_failure(
            SelectionReadOutcome::ReadError,
            std::io::Error::from_raw_os_error(13),
        );
        assert_eq!(denied.os_error, Some(13));
        assert!(denied.detail.unwrap().contains("Permission denied"));
    }

    #[cfg(unix)]
    #[test]
    fn metadata_failure_is_not_missing_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("loop");
        std::os::unix::fs::symlink(&path, &path).unwrap();
        assert_eq!(
            read_selection(&path).outcome,
            SelectionReadOutcome::MetadataError
        );
    }

    #[test]
    fn first_failure_survives_later_success_and_snapshot_does_not_write() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workspace.json");
        let mut diagnostics = WorkspaceSelectionDiagnostics::default();
        diagnostics.record(read_selection(&path));
        let payload = r#"{"workspaceRoot":"/workspace"}"#;
        fs::write(&path, payload).unwrap();
        diagnostics.record(read_selection(&path));
        assert_eq!(
            diagnostics.first_attempt.unwrap().outcome,
            SelectionReadOutcome::Missing
        );
        assert_eq!(
            diagnostics.latest_attempt.unwrap().outcome,
            SelectionReadOutcome::Read
        );
        assert_eq!(fs::read_to_string(path).unwrap(), payload);
    }
}
