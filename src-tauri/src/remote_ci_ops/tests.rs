use super::*;
use pivan_application::remote_ci::REMOTE_CI_OBSERVER_MAX_ATTEMPTS;
use pivan_domain::remote_ci::is_exact_concurrent_kanban_overwrite_error;
use std::sync::atomic::Ordering;

fn source_fixture(task_scoped: bool) -> tempfile::TempDir {
    source_fixture_mode(if task_scoped {
        Some("--task-scoped")
    } else {
        None
    })
}

fn source_fixture_mode(mode: Option<&str>) -> tempfile::TempDir {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/tests/fixtures/protected_branch_native.py");
    let mut command = Command::new("python3");
    command.arg(&fixture).arg("setup").arg(root.path());
    if let Some(flag) = mode {
        command.arg(flag);
    }
    let setup = command.output().unwrap();
    assert!(
        setup.status.success(),
        "{}",
        String::from_utf8_lossy(&setup.stderr)
    );
    let bin = root.path().join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    let script = bin.join("pivan-harness");
    std::fs::write(
        &script,
        format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
    )
    .unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    root
}

#[test]
fn native_source_branch_health_keeps_incident_history_and_actual_failure_across_restart() {
    let root = source_fixture(false);
    let task = root
        .path()
        .join("epics/E0007-fixture/T0280-incident/kanban.json");
    let original = std::fs::read(&task).unwrap();
    let observe = || {
        query_remote_ci_monitor_snapshot(RemoteCiMonitorStartRequest {
            workspace_root: root.path().display().to_string(),
            interval_ms: None,
        })
    };
    let first = observe();
    assert_eq!(first.state, "failed", "{first:?}");
    assert_eq!(first.raw["schemaVersion"], 2);
    assert_eq!(first.raw["summary"]["branches"], 2);
    assert_eq!(first.raw["summary"]["attention"], 1);
    assert_eq!(
        first.raw["repositories"][0]["branches"]["main"]["state"],
        "passed"
    );
    // Legacy count slots cannot be reinterpreted as branch/task totals.
    assert_eq!((first.active, first.failed, first.resolved), (0, 0, 0));
    for (scenario, expected, attention) in [
        ("pending", "pending", 1),
        ("unavailable", "unavailable", 1),
        ("recovered", "passed", 0),
    ] {
        std::fs::write(root.path().join("provider-state"), scenario).unwrap();
        let next = observe();
        let branch = &next.raw["repositories"][0]["branches"]["release/foo"];
        assert_eq!(branch["state"], expected);
        assert_eq!(next.raw["summary"]["attention"], attention);
        if scenario == "pending" {
            assert_eq!(branch["recoveryPending"], true);
        }
        assert_eq!(std::fs::read(&task).unwrap(), original);
    }
    let restarted = observe();
    assert_eq!(restarted.raw["summary"]["attention"], 0);
    assert_eq!(std::fs::read(&task).unwrap(), original);
    let calls = std::fs::read_to_string(root.path().join("native-calls.jsonl")).unwrap();
    assert!(calls.lines().all(|line| line == "\"remote-ci.observe\""));
}

#[test]
fn native_task_selection_events_and_na_validate_the_actual_source_helper_wire() {
    let root = source_fixture(true);
    let first = query_remote_ci_monitor_snapshot(request(root.path()));
    assert_eq!(first.state, "failed", "{first:?}");
    assert_eq!(first.raw["summary"]["activeRepositories"], 3);
    assert_eq!(first.raw["summary"]["attention"], 3);
    let repos = first.raw["repositories"].as_array().unwrap();
    let archival = repos
        .iter()
        .find(|repo| repo["repository"] == "example/archival")
        .unwrap();
    assert_eq!(archival["eligibility"]["state"], "inactive");
    let configured = repos
        .iter()
        .find(|repo| repo["repository"] == "example/not-configured")
        .unwrap();
    assert_eq!(configured["branches"]["main"]["state"], "not-configured");
    let source = repos
        .iter()
        .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")
        .unwrap();
    assert_eq!(source["contexts"].as_object().unwrap().len(), 2);
    std::fs::write(root.path().join("provider-state"), "recovered").unwrap();
    let next = query_remote_ci_monitor_snapshot(request(root.path()));
    assert_eq!(next.raw["summary"]["attention"], 0, "{next:?}");
    assert_eq!(next.raw["summary"]["unavailable"], 1); // Eligible 404 remains real.
}

#[test]
fn native_current_report_isolates_invalid_selection_and_preserves_large_history() {
    let root = source_fixture_mode(Some("--current-report"));
    let state_path = root.path().join(".git/pivan-branch-health/state.json");
    let original: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    let contexts = &original["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"];
    assert_eq!(contexts.as_object().unwrap().len(), 196);
    let mut observed = query_remote_ci_monitor_snapshot(request(root.path()));
    for _ in 0..3 {
        observed = query_remote_ci_monitor_snapshot(request(root.path()));
    }
    assert_eq!(
        observed.raw["summary"]["activeRepositories"], 5,
        "{observed:?}"
    );
    assert_eq!(observed.raw["summary"]["attention"], 0);
    assert_eq!(observed.raw["selectionIncomplete"], true);
    let repos = observed.raw["repositories"].as_array().unwrap();
    let archival = repos
        .iter()
        .find(|repo| repo["repository"] == "example/archival")
        .unwrap();
    assert_eq!(archival["eligibility"]["state"], "inactive");
    let source = repos
        .iter()
        .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")
        .unwrap();
    for (key, value) in contexts.as_object().unwrap() {
        assert_eq!(&source["contexts"][key], value);
    }
    assert_eq!(source["branches"]["main"]["state"], "passed");
}

#[test]
fn native_combined_correction_excludes_seven_legacy_failures_and_preserves_one_real_failure() {
    let root = source_fixture_mode(Some("--correction"));
    let state_path = root.path().join(".git/pivan-branch-health/state.json");
    let original: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    let legacy = &original["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"];
    let mut current = query_remote_ci_monitor_snapshot(request(root.path()));
    for _ in 0..2 {
        current = query_remote_ci_monitor_snapshot(request(root.path()));
    }
    assert_eq!(current.raw["summary"]["attention"], 0, "{current:?}");
    assert_eq!(current.raw["summary"]["unavailable"], 0, "{current:?}");
    assert_eq!(current.raw["summary"]["activeRepositories"], 1);
    assert_eq!(current.state, "passed");
    std::fs::write(root.path().join("provider-state"), "failure").unwrap();
    let failed = query_remote_ci_monitor_snapshot(request(root.path()));
    assert_eq!(failed.raw["summary"]["attention"], 1, "{failed:?}");
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    for (key, row) in legacy.as_object().unwrap() {
        assert_eq!(
            &saved["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"][key],
            row
        );
    }
    let reads = std::fs::read_to_string(root.path().join("provider-reads.jsonl")).unwrap();
    assert!(!reads.contains("branch=feature"));
    for id in 700..707 {
        assert!(!reads.contains(&format!("/actions/runs/{id}/")));
    }
}

fn command_result(success: bool, stdout: &str, stderr: &str) -> RemoteCiCommandResult {
    RemoteCiCommandResult {
        success,
        stdout: stdout.as_bytes().to_vec(),
        stderr: stderr.as_bytes().to_vec(),
    }
}
fn request(root: &Path) -> RemoteCiMonitorStartRequest {
    RemoteCiMonitorStartRequest {
        workspace_root: root.display().to_string(),
        interval_ms: None,
    }
}

#[test]
fn unsupported_legacy_helper_and_parse_errors_are_unavailable_not_green() {
    let root = tempfile::tempdir().unwrap();
    for raw in [
        "not json",
        r#"{"active":0,"failed":0,"items":[]}"#,
        r#"{"schemaVersion":99}"#,
    ] {
        let mut calls = 0;
        let observation = query_remote_ci_monitor_observation_with_runner(
            request(root.path()),
            || {
                calls += 1;
                Ok(command_result(true, raw, ""))
            },
            Duration::ZERO,
        );
        let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
            panic!("expected unavailable snapshot")
        };
        assert_eq!(calls, 1);
        assert_eq!(snapshot.state, "unavailable");
        assert!(snapshot.error.is_some());
    }
}

#[test]
fn exact_concurrent_kanban_overwrite_classifier_is_narrow() {
    assert!(is_exact_concurrent_kanban_overwrite_error(
        "refusing to overwrite concurrently changed kanban.json: /fixture/kanban.json"
    ));
    for message in [
        "gh auth status failed",
        "branch-health generation changed",
        "refusing to overwrite concurrently changed checklist.md: /fixture/checklist.md",
        "refusing to overwrite concurrently changed kanban.json without a path",
    ] {
        assert!(!is_exact_concurrent_kanban_overwrite_error(message));
    }
}

#[test]
fn legacy_exact_contention_keeps_bounded_retry_and_suppression() {
    let root = tempfile::tempdir().unwrap();
    let mut calls = 0;
    let observation = query_remote_ci_monitor_observation_with_runner(
        request(root.path()),
        || {
            calls += 1;
            Err(
                "refusing to overwrite concurrently changed kanban.json: /fixture/kanban.json"
                    .into(),
            )
        },
        Duration::ZERO,
    );
    assert_eq!(calls, REMOTE_CI_OBSERVER_MAX_ATTEMPTS);
    assert!(matches!(
        observation,
        RemoteCiMonitorObservation::SuppressedTransient { .. }
    ));
}

#[test]
fn real_provider_failure_is_not_retried_or_converted_to_success() {
    let root = tempfile::tempdir().unwrap();
    let mut calls = 0;
    let observation = query_remote_ci_monitor_observation_with_runner(
        request(root.path()),
        || {
            calls += 1;
            Err("provider HTTP 403".into())
        },
        Duration::ZERO,
    );
    let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
        panic!("expected failure")
    };
    assert_eq!(calls, 1);
    assert_eq!(snapshot.error.as_deref(), Some("provider HTTP 403"));
}

#[test]
fn scheduler_replacement_revokes_old_workspace_operation() {
    let mut scheduler = RemoteCiMonitorScheduler::default();
    let (first, _) = scheduler_channel();
    scheduler.replace(first);
    let old = scheduler.cancellation();
    let (second, _) = scheduler_channel();
    scheduler.replace(second);
    assert!(old.load(Ordering::Acquire));
    let current = scheduler.cancellation();
    assert!(!current.load(Ordering::Acquire));
    scheduler.stop();
    assert!(current.load(Ordering::Acquire));
}

#[test]
fn scheduler_retains_one_minute_floor_and_coalesces_requested_work() {
    let mut value = request(Path::new("/fixture"));
    for interval in [None, Some(5000), Some(60000)] {
        value.interval_ms = interval;
        assert_eq!(scheduler_interval(&value), Duration::from_secs(60));
    }
    let (sender, receiver) = scheduler_channel();
    let mut calls = 0;
    run_remote_ci_monitor_scheduler(receiver, Duration::from_millis(1), || {
        calls += 1;
        if calls == 1 {
            for _ in 0..10 {
                sender
                    .send(scheduler::RemoteCiMonitorSchedulerCommand::RunRequested)
                    .unwrap();
            }
        } else {
            sender
                .send(scheduler::RemoteCiMonitorSchedulerCommand::Stop)
                .unwrap();
        }
    });
    assert_eq!(calls, 2);
}
