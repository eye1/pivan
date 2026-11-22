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
