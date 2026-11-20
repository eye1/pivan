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

// Each call still starts a fresh source helper and reloads the persisted store.
// Repository rotation, not a generic Passed/complete flag, determines convergence.
fn observe_until(
    observe: &impl Fn(bool) -> RemoteCiMonitorSnapshot,
    description: &str,
    condition: impl Fn(&RemoteCiMonitorSnapshot) -> bool,
) -> RemoteCiMonitorSnapshot {
    let started = std::time::Instant::now();
    for call in 1..=3 {
        let snapshot = observe(false);
        if condition(&snapshot) {
            return snapshot;
        }
        assert!(
            call < 3 && started.elapsed() < Duration::from_secs(60),
            "{description} not observed after {call} helpers: error={:?}, repositories={}",
            snapshot.error,
            snapshot.raw["repositories"]
        );
    }
    unreachable!()
}

fn selected_native_workflow<'a>(
    snapshot: &'a RemoteCiMonitorSnapshot,
    reference: &str,
    workflow: u64,
) -> Option<&'a Value> {
    snapshot.raw["repositories"]
        .as_array()?
        .iter()
        .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")?["contexts"]
        .as_object()?
        .values()
        .find(|row| row["context"]["workflowId"] == workflow && row["context"]["ref"] == reference)
}

#[test]
fn native_latest_helpers_preserve_originals_and_stop_automatic_certification() {
    let root = source_fixture_mode(Some("--semantic-monitor"));
    let packet = root
        .path()
        .join("epics/E0007-fixture/T0280-incident/kanban.json");
    let original_packet = std::fs::read(&packet).unwrap();
    let state_path = root.path().join(".git/pivan-branch-health/state.json");
    let original: Value = serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    let observe = |refresh| match query_remote_ci_monitor_observation_cancellable(
        request(root.path()),
        None,
        refresh,
    ) {
        RemoteCiMonitorObservation::Snapshot(snapshot) => snapshot,
        _ => panic!("isolated latest observation suppressed"),
    };
    let cold = observe_until(
        &observe,
        "cold main workflow2 run201/attempt1",
        |snapshot| {
            selected_native_workflow(snapshot, "main", 2).is_some_and(|row| {
                row["state"] == "passed"
                    && row["outcomes"]["workflow:2"]["runId"] == 201
                    && row["outcomes"]["workflow:2"]["attempt"] == 1
            })
        },
    );
    assert_eq!(cold.raw["selectionIncomplete"], true);
    let selected = |snapshot: &RemoteCiMonitorSnapshot, reference: &str| {
        snapshot.raw["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")
            .unwrap()["contexts"]
            .as_object()
            .unwrap()
            .values()
            .find(|row| row["context"]["workflowId"] == 2 && row["context"]["ref"] == reference)
            .unwrap()
            .clone()
    };
    observe_until(
        &observe,
        "all five active repository scopes initialized",
        |snapshot| {
            let scopes: Vec<_> = snapshot.raw["repositories"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|repo| {
                    repo["repository"] == "codexa-bh/ai-garmin-trainer"
                        || repo["repository"]
                            .as_str()
                            .unwrap()
                            .starts_with("example/report-")
                })
                .collect();
            scopes.len() == 5
                && scopes.iter().all(|repo| {
                    repo["attemptedAt"] == "2026-11-05T20:00:00Z"
                        && repo["contexts"]
                            .as_object()
                            .is_some_and(|rows| !rows.is_empty())
                })
        },
    );
    let warm_start = std::fs::read_to_string(root.path().join("provider-observations.jsonl"))
        .unwrap()
        .lines()
        .count();
    // One additional fresh process proves warm persisted reuse; duplicate triples add no risk.
    {
        let snapshot = observe(false);
        assert_eq!(selected(&snapshot, "main")["state"], "passed");
        assert!(snapshot.raw["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .all(|repo| repo.get("latestResults").is_none()));
    }
    std::fs::write(root.path().join("provider-main-state"), "new-run").unwrap();
    observe_until(
        &observe,
        "main workflow2 new run42084929394/attempt1",
        |snapshot| {
            selected_native_workflow(snapshot, "main", 2).is_some_and(|row| {
                row["state"] == "passed"
                    && row["outcomes"]["workflow:2"]["runId"] == 42084929394_u64
                    && row["outcomes"]["workflow:2"]["attempt"] == 1
            })
        },
    );
    let mut checked = Value::Null;
    for (index, scenario, expected) in [
        (1, "failure", "failed"),
        (2, "recovery-pending", "pending"),
        (3, "unavailable", "unavailable"),
        (4, "recovery-passed", "passed"),
    ] {
        std::fs::write(
            root.path().join("provider-time"),
            format!("2026-11-05T20:0{index}:00Z"),
        )
        .unwrap();
        std::fs::write(root.path().join("provider-state"), scenario).unwrap();
        let when = format!("2026-11-05T20:0{index}:00Z");
        let snapshot = observe_until(&observe, scenario, |snapshot| {
            snapshot.raw["repositories"]
                .as_array()
                .unwrap()
                .iter()
                .any(|repo| {
                    repo["repository"] == "codexa-bh/ai-garmin-trainer"
                        && repo["attemptedAt"] == when
                })
                && selected_native_workflow(snapshot, "release/foo", 2).is_some_and(|row| {
                    row["state"] == expected
                        && (expected == "unavailable"
                            || (row["checkedAt"] == when
                                && row["outcomes"]["workflow:2"]["attempt"] == 1
                                && row["outcomes"]["workflow:2"]["runId"]
                                    == if expected == "failed" { 30 } else { 40 }))
                })
        });
        let row = selected(&snapshot, "release/foo");
        if expected == "unavailable" {
            assert_eq!(row["checkedAt"], checked);
        } else {
            checked = row["checkedAt"].clone();
        }
        if expected == "pending" {
            assert_eq!(row["failures"], serde_json::json!({}));
        }
    }
    let final_state: Value = serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    assert_eq!(final_state["tasks"], original["tasks"]);
    assert!(final_state["tasks"].as_object().unwrap().len() >= 2);
    let name = "codexa-bh/ai-garmin-trainer";
    assert_eq!(
        final_state["repositories"][name]["contexts"],
        original["repositories"][name]["contexts"]
    );
    assert_eq!(std::fs::read(&packet).unwrap(), original_packet);
    let records: Vec<Value> =
        std::fs::read_to_string(root.path().join("provider-observations.jsonl"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
    assert!(records
        .windows(2)
        .all(|pair| pair[0]["pid"] != pair[1]["pid"]));
    for record in &records[warm_start..warm_start + 1] {
        for endpoint in record["endpoints"].as_array().unwrap() {
            let endpoint = endpoint.as_str().unwrap();
            assert!(
                ![
                    "/compare/",
                    "/jobs?",
                    "/check-runs?",
                    "/statuses?",
                    "created=",
                    "event=",
                    "/pulls/",
                    "/branches?",
                    "/actions/workflows?",
                    "/contents/"
                ]
                .iter()
                .any(|part| endpoint.contains(part)),
                "{endpoint}"
            );
        }
    }
    observe(true);
    assert_eq!(std::fs::read(&packet).unwrap(), original_packet);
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
        latest_workflow_row(&first.raw["repositories"][0], "main", 2)["state"],
        "passed"
    );
    // Legacy count slots cannot be reinterpreted as branch/task totals.
    assert_eq!((first.active, first.failed, first.resolved), (0, 0, 0));
    for (scenario, expected, attention) in [
        ("pending", "pending", 0),
        ("unavailable", "unavailable", 0),
        ("recovered", "passed", 0),
    ] {
        std::fs::write(root.path().join("provider-state"), scenario).unwrap();
        let next = observe();
        let branch = latest_workflow_row(&next.raw["repositories"][0], "release/foo", 2);
        assert_eq!(branch["state"], expected);
        assert_eq!(next.raw["summary"]["attention"], attention);
        if scenario == "pending" {
            assert_eq!(branch["recoveryPending"], false);
            assert_eq!(branch["failures"], serde_json::json!({}));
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
    assert_eq!(first.raw["summary"]["activeRepositories"], 2);
    // Equal-created runs use the fixture's per-workflow run_number: passed push
    // wins main; older schedule/manual red is no longer separate current debt.
    assert_eq!(first.raw["summary"]["attention"], 1);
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
    let saved: Value = serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    for (key, value) in contexts.as_object().unwrap() {
        assert_eq!(
            &saved["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"][key],
            value
        );
        assert!(source["contexts"].get(key).is_none());
    }
    assert_eq!(latest_workflow_row(source, "main", 2)["state"], "passed");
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

fn latest_workflow_row<'a>(repo: &'a Value, reference: &str, workflow: u64) -> &'a Value {
    repo["contexts"]
        .as_object()
        .unwrap()
        .values()
        .find(|row| row["context"]["ref"] == reference && row["context"]["workflowId"] == workflow)
        .unwrap()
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
fn scheduler_retains_three_minute_floor_and_coalesces_requested_work() {
    let mut value = request(Path::new("/fixture"));
    for interval in [None, Some(5000), Some(60000), Some(180000)] {
        value.interval_ms = interval;
        assert_eq!(scheduler_interval(&value), Duration::from_secs(180));
    }
    value.interval_ms = Some(240000);
    assert_eq!(scheduler_interval(&value), Duration::from_secs(240));
    let (sender, receiver) = scheduler_channel();
    let mut calls = 0;
    run_remote_ci_monitor_scheduler(receiver, Duration::from_millis(1), |_| {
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

#[test]
fn native_historical_helpers_reuse_recovered_and_unresolved_details() {
    let root = source_fixture_mode(Some("--semantic-monitor"));
    std::fs::write(root.path().join("provider-main-state"), "historical").unwrap();
    let packet = root
        .path()
        .join("epics/E0007-fixture/T0280-incident/kanban.json");
    let original = std::fs::read(&packet).unwrap();
    let observe = |refresh| match query_remote_ci_monitor_observation_cancellable(
        request(root.path()),
        None,
        refresh,
    ) {
        RemoteCiMonitorObservation::Snapshot(snapshot) => snapshot,
        _ => panic!("isolated historical observation suppressed"),
    };
    observe_until(
        &observe,
        "cold main workflow6 historical run81/attempt1",
        |snapshot| {
            selected_native_workflow(snapshot, "main", 6).is_some_and(|row| {
                row["state"] == "failed"
                    && row["failures"]["workflow:6"]["runId"] == 81
                    && row["failures"]["workflow:6"]["attempt"] == 1
            })
        },
    );
    let records = || {
        std::fs::read_to_string(root.path().join("provider-observations.jsonl"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect::<Vec<_>>()
    };
    let start = records().len();
    {
        let snapshot = observe(false);
        let repo = snapshot.raw["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")
            .unwrap();
        let branch = latest_workflow_row(repo, "main", 6);
        assert_eq!(branch["failures"]["workflow:6"]["runId"], 81);
        assert_eq!(
            latest_workflow_row(repo, "main", 2)["outcomes"]["workflow:2"]["runId"],
            201_u64
        );
        assert_eq!(branch["history"], serde_json::json!([]));
    }
    let warm = records();
    assert!(warm.windows(2).all(|pair| pair[0]["pid"] != pair[1]["pid"]));
    for record in &warm[start..] {
        let endpoints = record["endpoints"].as_array().unwrap();
        assert!(endpoints.iter().any(|endpoint| endpoint
            .as_str()
            .unwrap()
            .contains("/actions/workflows/")
            && endpoint.as_str().unwrap().contains("/runs?")));
        assert!(
            endpoints.iter().all(|endpoint| {
                let endpoint = endpoint.as_str().unwrap();
                !endpoint.contains("/actions/runs/80") && !endpoint.contains("/actions/runs/81")
            }),
            "unexpected historical detail: {record}"
        );
    }
    std::fs::write(root.path().join("provider-main-state"), "historical-rerun").unwrap();
    observe_until(
        &observe,
        "main workflow6 run81/attempt2, not older workflow2 run80",
        |snapshot| {
            selected_native_workflow(snapshot, "main", 6).is_some_and(|row| {
                row["state"] == "failed"
                    && row["outcomes"]["workflow:6"]["runId"] == 81
                    && row["outcomes"]["workflow:6"]["attempt"] == 2
            }) && selected_native_workflow(snapshot, "main", 2)
                .is_some_and(|row| row["outcomes"]["workflow:2"]["runId"] == 201)
        },
    );
    assert!(records()[warm.len()..]
        .iter()
        .all(|record| record["endpoints"]
            .as_array()
            .unwrap()
            .iter()
            .all(|endpoint| !endpoint.as_str().unwrap().contains("/jobs?"))));
    observe(true);
    assert!(records().last().unwrap()["endpoints"]
        .as_array()
        .unwrap()
        .iter()
        .any(|endpoint| endpoint.as_str().unwrap().contains("/branches?")));
    assert_eq!(std::fs::read(&packet).unwrap(), original);
}

#[test]
fn native_incremental_helpers_reuse_scope_refresh_and_preserve_ordered_failure() {
    let root = source_fixture_mode(Some("--incremental-monitor"));
    let original_task = root
        .path()
        .join("epics/E0007-fixture/T0280-incident/kanban.json");
    let original = std::fs::read(&original_task).unwrap();
    let epic = root.path().join("epics/E0007-fixture");
    assert_eq!(
        std::fs::read_dir(&epic)
            .unwrap()
            .filter(|entry| {
                entry
                    .as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with('T')
            })
            .count(),
        2340
    );
    let catalog = std::fs::read(epic.join("repos.json")).unwrap();
    let state_path = root.path().join(".git/pivan-branch-health/state.json");
    let original_state: Value =
        serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    let observe = |refresh| match query_remote_ci_monitor_observation_cancellable(
        request(root.path()),
        None,
        refresh,
    ) {
        RemoteCiMonitorObservation::Snapshot(snapshot) => snapshot,
        _ => panic!("isolated native observation suppressed"),
    };
    let trainer = |snapshot: &RemoteCiMonitorSnapshot| {
        snapshot.raw["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .find(|repo| repo["repository"] == "codexa-bh/ai-garmin-trainer")
            .unwrap()
            .clone()
    };
    for batch in 1..=10 {
        let snapshot = observe(false);
        let persisted: Value =
            serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
        assert_eq!(persisted["referenceCursor"], (batch * 256) % 2340);
        assert_eq!(
            persisted["taskReferences"].as_object().unwrap().len(),
            (batch * 256).min(2340) - 1
        );
        assert_eq!(
            persisted["taskReferenceErrors"].as_object().unwrap().len(),
            1
        );
        assert!(persisted["taskReferenceErrors"]
            .get("epics/E0007-fixture/T1001-undated")
            .is_some());
        assert_eq!(snapshot.raw["selectionIncomplete"], true);
        assert!(snapshot.raw["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .all(|repo| repo.get("monitorMetadata").is_none()));
    }
    let logs = || {
        std::fs::read_to_string(root.path().join("provider-observations.jsonl"))
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect::<Vec<_>>()
    };
    let records = logs();
    assert_eq!(records.len(), 10);
    assert!(records
        .windows(2)
        .all(|pair| pair[0]["pid"] != pair[1]["pid"]));
    for record in &records[3..] {
        assert!(record["source"]
            .as_str()
            .unwrap()
            .contains("tools/pivan-harness/runtime/agent/branch_health.py"));
        assert!(
            record["endpoints"]
                .as_array()
                .unwrap()
                .iter()
                .all(|endpoint| {
                    let endpoint = endpoint.as_str().unwrap();
                    !endpoint.contains("/rules/")
                        && !endpoint.contains("/branches?")
                        && !endpoint.contains("/jobs?")
                        && !(endpoint.contains("/actions/workflows/")
                            && !endpoint.contains("/runs?"))
                        && endpoint.matches('/').count() != 2
                }),
            "unexpected warm audit: {record}"
        );
    }
    let _ = observe(true);
    let records = logs();
    let refresh = records.last().unwrap();
    assert_eq!(refresh["payload"]["refreshMetadata"], true);
    assert!(refresh["endpoints"]
        .as_array()
        .unwrap()
        .iter()
        .any(|endpoint| endpoint.as_str().unwrap().contains("/branches?")));

    for (main_state, expected_id, expected_attempt) in [
        ("rerun", 201_u64, 1), // An obsolete run's rerun cannot replace a later-created execution.
        ("new-run", 42084929394_u64, 1),
    ] {
        std::fs::write(root.path().join("provider-main-state"), main_state).unwrap();
        let mut seen = false;
        for _ in 0..3 {
            let repo = trainer(&observe(false));
            let result = &latest_workflow_row(&repo, "main", 2)["outcomes"]["workflow:2"];
            if result["runId"] == expected_id && result["attempt"] == expected_attempt {
                seen = true;
                break;
            }
        }
        assert!(seen, "same-SHA change not observed: {main_state}");
    }
    let mut checked = Value::Null;
    for (index, scenario, state) in [
        (1, "failure", "failed"),
        (2, "recovery-pending", "pending"),
        (3, "unavailable", "unavailable"),
        (4, "recovery-passed", "passed"),
    ] {
        let when = format!("2026-11-05T20:0{index}:00Z");
        std::fs::write(root.path().join("provider-time"), &when).unwrap();
        std::fs::write(root.path().join("provider-state"), scenario).unwrap();
        let mut seen = false;
        for _ in 0..3 {
            let repo = trainer(&observe(false));
            let branch = latest_workflow_row(&repo, "release/foo", 2);
            if repo["attemptedAt"] != when || branch["state"] != state {
                continue;
            }
            if state == "unavailable" {
                assert_eq!(branch["checkedAt"], checked);
            } else {
                checked = branch["checkedAt"].clone();
            }
            assert_eq!(branch["recoveryPending"], false);
            if state == "failed" {
                assert!(!branch["failures"].as_object().unwrap().is_empty());
            } else {
                assert!(branch["failures"].as_object().unwrap().is_empty());
            }
            assert_eq!(branch["history"], serde_json::json!([]));
            seen = true;
            break;
        }
        assert!(seen, "native source scenario not observed: {scenario}");
        assert_eq!(std::fs::read(&original_task).unwrap(), original);
    }
    let final_state: Value = serde_json::from_slice(&std::fs::read(&state_path).unwrap()).unwrap();
    assert_eq!(final_state["tasks"], original_state["tasks"]);
    assert_eq!(
        final_state["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"],
        original_state["repositories"]["codexa-bh/ai-garmin-trainer"]["contexts"]
    );
    assert_eq!(std::fs::read(epic.join("repos.json")).unwrap(), catalog);
}
