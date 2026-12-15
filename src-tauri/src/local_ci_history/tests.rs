use super::storage::{history_dir, prune_history};
use super::*;
use chrono::NaiveDate;
use pivan_domain::local_ci_history::{
    bounded_diagnostic, classify_history_line, LocalCiHistoryCategory, LocalCiHistoryCheck,
    MAX_DIAGNOSTIC_CHARS,
};
use serde_json::Value;
use std::fs;
use std::path::Path;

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

fn event_line(kind: &str, state: &str, stage: &str, diagnostic: Option<&str>) -> String {
    serde_json::json!({
        "schemaVersion": 1,
        "eventId": "session-a-000001",
        "timestamp": "2026-07-15T08:00:00Z",
        "eventKind": kind,
        "appSessionId": "session-a",
        "workspaceIdentity": "/workspace",
        "source": "local-harness",
        "monitorStage": stage,
        "state": state,
        "summary": "Local harness checks failed: Harness validation",
        "failingChecks": [],
        "diagnostic": diagnostic,
    })
    .to_string()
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
fn classifies_representative_retained_local_ci_history_patterns() {
    let cases = [
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("ERROR: /workspace/epics/E0007/T0001/tmp/smoke-workspace/epics/E0007/T0999/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']"),
                ),
                LocalCiHistoryCategory::IgnoredScratchKanban,
                "scratch-kanban-schema-drift",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("ERROR: /workspace/epics/E0007/T0574/kanban.json: repositories[0] schema drift: missing=[], extra=['worktreePath']"),
                ),
                LocalCiHistoryCategory::ActiveSchemaDriftWarning,
                "active-repository-worktree-field-drift",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("WARN: /workspace/epics/E0007/T0588/kanban.json: local-check active repositories[0].pullRequests[0].ci contains warning-only structured CI metadata; terminal validation remains strict"),
                ),
                LocalCiHistoryCategory::ActiveSchemaDriftWarning,
                "active-pr-ci-structured-metadata",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("WARN: /workspace/epics/E0007/T0583/kanban.json: active-task-lock-warning: E0007/T0583 owner=tester status=🟡 In progress lane=Coding substate=Running runState=running"),
                ),
                LocalCiHistoryCategory::ActiveTaskLockWarning,
                "active-task-lock-warning",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("Harness validation exited with 2: rh-validate-harness.py: error: unrecognized arguments: --local-check-noise-policy"),
                ),
                LocalCiHistoryCategory::LocalCheckRuntimeSkew,
                "local-check-runtime-skew",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("PROGRESS_MISMATCH E0007 T0574 found='0%' expected='10%'\nRepairing generated progress summaries before strict harness validation...\nFIX PROGRESS_MISMATCH E0007 T0574"),
                ),
                LocalCiHistoryCategory::RepairedGeneratedProgress,
                "generated-progress-repaired",
            ),
            (
                event_line(
                    "error",
                    "failed",
                    "runner-exit",
                    Some("PROGRESS_MISMATCH E0007 T0574 found='0%' expected='10%'"),
                ),
                LocalCiHistoryCategory::GeneratedProgressDrift,
                "generated-progress-drift",
            ),
            (
                event_line(
                    "error",
                    "unavailable",
                    "scheduler-request",
                    Some("CI monitor scheduler is not running"),
                ),
                LocalCiHistoryCategory::SchedulerUnavailable,
                "scheduler-request-unavailable",
            ),
            (
                event_line("recovery", "passed", "local-validation", None),
                LocalCiHistoryCategory::Recovery,
                "local-check-passed",
            ),
        ];

    for (line, category, signature) in cases {
        let classification = classify_history_line(&line);
        assert_eq!(classification.category, category);
        assert_eq!(classification.signature, signature);
        assert!(!classification.signature.is_empty());
    }
}

#[test]
fn classifies_malformed_and_concatenated_history_lines_as_integrity_diagnostics() {
    let malformed = classify_history_line("{not json}");
    assert_eq!(malformed.category, LocalCiHistoryCategory::HistoryIntegrity);
    assert_eq!(malformed.signature, "malformed-jsonl-record");

    let first = event_line("error", "failed", "runner-exit", Some("failure one"));
    let second = event_line("error", "failed", "runner-exit", Some("failure two"));
    let concatenated = classify_history_line(&format!("{first}{second}"));
    assert_eq!(
        concatenated.category,
        LocalCiHistoryCategory::HistoryIntegrity
    );
    assert_eq!(concatenated.signature, "concatenated-jsonl-records");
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

const HISTORY_HOLDER: &str = "import fcntl, sys\nwith open(sys.argv[2], 'a') as held:\n fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)\n print('held', flush=True); sys.stdin.readline()";

#[test]
fn busy_history_waits_briefly_then_refuses_without_partial_record_or_recovery() {
    use crate::test_support::HelperHolder;
    let root = tempfile::tempdir().unwrap();
    let history = LocalCiHistory::new("session-a".to_string());
    let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let date = chrono::DateTime::parse_from_rfc3339(&timestamp)
        .unwrap()
        .format("%Y-%m-%d")
        .to_string();
    let directory = history_dir(root.path().to_str().unwrap());
    fs::create_dir_all(&directory).unwrap();
    let file = directory.join(format!("{date}.jsonl"));
    let holder = HelperHolder::spawn(HISTORY_HOLDER, &[&file]);
    let started = std::time::Instant::now();
    let refused = history
        .record_observation(&observation(root.path(), &timestamp, "failed"))
        .unwrap_err();
    assert!(started.elapsed() >= crate::writer_lock::COMMAND_WAIT);
    assert!(refused.contains("Local CI history is busy"), "{refused}");
    assert_eq!(fs::read(&file).unwrap(), b"");
    holder.release();
    assert_eq!(
        history.record_observation(&observation(root.path(), &timestamp, "passed")),
        Ok(false),
        "a refused error record must not arm a recovery"
    );

    let brief = HelperHolder::spawn(HISTORY_HOLDER, &[&file]);
    let release = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(200));
        brief.release();
    });
    assert_eq!(
        history.record_observation(&observation(root.path(), &timestamp, "failed")),
        Ok(true)
    );
    release.join().unwrap();
    let lines = history_lines(root.path(), &date);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0]["eventKind"], "error");
}
