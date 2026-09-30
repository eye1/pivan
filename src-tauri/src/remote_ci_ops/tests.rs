use super::*;
use pivan_application::remote_ci::REMOTE_CI_OBSERVER_MAX_ATTEMPTS;
use pivan_domain::remote_ci::is_exact_concurrent_kanban_overwrite_error;
use std::path::PathBuf;
use std::sync::atomic::Ordering;

#[test]
fn native_observer_delegates_exact_identity_and_preserves_unrelated_state() {
    let root = tempfile::tempdir().unwrap();
    let bin = root.path().join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    let script = bin.join("pivan-harness");
    std::fs::write(&script, r#"#!/usr/bin/env python3
import json, pathlib, sys
r = json.load(sys.stdin)
assert sys.argv[1:] == ['app']
p = pathlib.Path('calls.jsonl')
with p.open('a') as f: f.write(json.dumps(r['operation']) + '\n')
item = dict(path='fixture-task', active=0, resolved=1, failed=0, unavailable=0, mergePending=0, changed=False)
if r['operation'] == 'remote-ci.observe':
    item['changed'] = True
    result = dict(active=0, resolved=1, failed=0, unavailable=0, mergePending=0, changed=1, tasks=1, workspace=r['workspace'], items=[item], delegations=[dict(taskPath='fixture-task', requestId='exact', expectedHead='abc')])
    effects = ['local-ci-evidence', 'task-finalization']
else:
    assert r['operation'] == 'remote-ci.execute-delegation'
    assert r['payload'] == dict(taskPath='fixture-task', requestId='exact', expectedHead='abc')
    result = item
    effects = ['checked-pr-merge', 'local-ci-evidence']
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=result,effects=effects,error=None)))
"#).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(root.path().join("authored.md"), "protected").unwrap();
    let result = run_remote_ci_observer(root.path(), None).unwrap();
    let raw: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(raw["resolved"], 2);
    assert_eq!(raw["changed"], 1);
    assert_eq!(raw["items"][0]["changed"], true);
    assert_eq!(
        std::fs::read_to_string(root.path().join("calls.jsonl")).unwrap(),
        "\"remote-ci.observe\"\n\"remote-ci.execute-delegation\"\n"
    );
    assert_eq!(
        std::fs::read_to_string(root.path().join("authored.md")).unwrap(),
        "protected"
    );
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
fn structured_app_contention_retains_bounded_retry_and_suppression() {
    let workspace = tempfile::tempdir().unwrap();
    let request = RemoteCiMonitorStartRequest {
        workspace_root: workspace.path().display().to_string(),
        interval_ms: None,
    };
    let mut calls = 0;
    let observation = query_remote_ci_monitor_observation_with_runner(
        request,
        || {
            calls += 1;
            Err(format!(
                "conflict: refusing to overwrite concurrently changed kanban.json: {}/kanban.json",
                workspace.path().display()
            ))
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
fn detailed_native_app_errors_retry_then_publish_only_real_evidence() {
    for mode in ["success", "exhausted", "genuine"] {
        let workspace = tempfile::tempdir().unwrap();
        let bin = workspace.path().join(".test-bin");
        std::fs::create_dir(&bin).unwrap();
        let script = bin.join("pivan-harness");
        std::fs::write(workspace.path().join("mode"), mode).unwrap();
        std::fs::write(&script, r#"#!/usr/bin/env python3
import json, pathlib, sys
r = json.load(sys.stdin)
assert sys.argv[1:] == ['app']
assert r['operation'] == 'remote-ci.observe', 'contention must not authorize delegation'
counter = pathlib.Path('attempts')
attempt = int(counter.read_text()) + 1 if counter.exists() else 1
counter.write_text(str(attempt))
mode = pathlib.Path('mode').read_text()
path = str(pathlib.Path(r['workspace']) / "Team: CI (fixture)" / 'kanban.json')
message = f'refusing to overwrite concurrently changed kanban.json: {path}: Task state changed since read: {path}; reread before retrying'
success = mode == 'success' and attempt == 3
category = 'conflict'
if mode == 'genuine' and attempt == 2:
    category, message = 'unavailable', 'gh auth status failed'
error = None if success else dict(category=category, message=message, nextAction='Reconcile persisted and authoritative state before retrying mutation')
result = dict(active=0, resolved=1, failed=0, unavailable=0, mergePending=0, changed=1, tasks=1, workspace=r['workspace'], items=[dict(path='fixture-task', active=0, resolved=1, failed=0, unavailable=0, mergePending=0, changed=True)], delegations=[]) if success else None
print(json.dumps(dict(version=1, id=r['id'], operation=r['operation'], ok=success, result=result, effects=['local-ci-evidence', 'task-finalization'] if success else [], error=error)))
"#).unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut errors = vec![];
        let observation = query_remote_ci_monitor_observation_with_runner(
            RemoteCiMonitorStartRequest {
                workspace_root: workspace.path().display().to_string(),
                interval_ms: None,
            },
            || {
                let result = run_remote_ci_observer(workspace.path(), None);
                if let Err(error) = &result {
                    errors.push(error.clone());
                }
                result
            },
            Duration::ZERO,
        );
        assert!(errors[0]
            .starts_with("conflict: refusing to overwrite concurrently changed kanban.json:"));
        assert!(errors[0].contains("; reread before retrying\nReconcile persisted and authoritative state before retrying mutation"));
        assert_eq!(
            std::fs::read_to_string(workspace.path().join("attempts")).unwrap(),
            if mode == "genuine" { "2" } else { "3" }
        );
        match (mode, observation) {
            ("exhausted", RemoteCiMonitorObservation::SuppressedTransient { error, .. }) => {
                assert_eq!(error, errors[2]);
            }
            ("success", RemoteCiMonitorObservation::Snapshot(snapshot)) => {
                assert_eq!(snapshot.state, "passed");
                assert_eq!(snapshot.resolved, 1);
                assert_eq!(snapshot.changed_tasks, 1);
                assert!(snapshot.error.is_none());
            }
            ("genuine", RemoteCiMonitorObservation::Snapshot(snapshot)) => {
                assert_eq!(snapshot.state, "unavailable");
                assert_eq!(snapshot.error.as_deref(), Some("unavailable: gh auth status failed\nReconcile persisted and authoritative state before retrying mutation"));
            }
            (_, unexpected) => panic!("{mode}: {unexpected:?}"),
        }
    }
}

fn request_with_interval(interval_ms: Option<u64>) -> RemoteCiMonitorStartRequest {
    RemoteCiMonitorStartRequest {
        workspace_root: "/workspace".to_string(),
        interval_ms,
    }
}

fn temp_workspace(label: &str) -> PathBuf {
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("system time should be after epoch")
        .as_nanos();
    let path = std::env::temp_dir().join(format!(
        "repohub-gui-remote-ci-{label}-{}-{unique}",
        std::process::id()
    ));
    std::fs::create_dir_all(&path).expect("temp workspace should be created");
    path
}

fn command_result(success: bool, stdout: &str, stderr: &str) -> RemoteCiCommandResult {
    RemoteCiCommandResult {
        success,
        stdout: stdout.as_bytes().to_vec(),
        stderr: stderr.as_bytes().to_vec(),
    }
}

fn transient_error() -> String {
    "Error: refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json".to_string()
}

#[test]
fn exact_concurrent_kanban_overwrite_classifier_is_narrow() {
    for accepted in [
            "refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json",
            "Error: refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json",
            "refusing to overwrite concurrently changed kanban.json: kanban.json",
        ] {
            assert!(
                is_exact_concurrent_kanban_overwrite_error(accepted),
                "accepted error should classify as exact transient: {accepted}"
            );
        }

    for rejected in [
        "gh auth status failed",
        "Failed to parse remote CI observer JSON: expected value",
        "Remote CI observer failed without stderr",
        "refusing to overwrite concurrently changed checklist.md: /workspace/checklist.md",
        "refusing to overwrite concurrently changed kanban.json without a path",
        "refusing to overwrite concurrently changed kanban.json: /workspace/not-kanban.txt",
    ] {
        assert!(
            !is_exact_concurrent_kanban_overwrite_error(rejected),
            "rejected error should remain visible: {rejected}"
        );
    }
}

#[test]
fn exact_transient_observer_error_retries_and_stores_success() {
    let workspace = temp_workspace("retry-success");
    let request = RemoteCiMonitorStartRequest {
        workspace_root: workspace.display().to_string(),
        interval_ms: None,
    };
    let mut attempts = 0;

    let observation = query_remote_ci_monitor_observation_with_runner(
        request,
        || {
            attempts += 1;
            if attempts < 3 {
                Ok(command_result(false, "", &transient_error()))
            } else {
                Ok(command_result(
                    true,
                    r#"{"active":0,"resolved":1,"failed":0,"unavailable":0,"mergePending":0,"changed":2}"#,
                    "",
                ))
            }
        },
        Duration::ZERO,
    );

    let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
        panic!("retry success should produce a normal snapshot");
    };
    assert_eq!(attempts, 3);
    assert_eq!(snapshot.state, "passed");
    assert_eq!(snapshot.resolved, 1);
    assert_eq!(snapshot.changed_tasks, 2);
    assert_eq!(snapshot.error, None);
    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn exhausted_exact_transient_observer_error_is_suppressed() {
    let workspace = temp_workspace("transient-exhausted");
    let request = RemoteCiMonitorStartRequest {
        workspace_root: workspace.display().to_string(),
        interval_ms: None,
    };
    let mut attempts = 0;

    let observation = query_remote_ci_monitor_observation_with_runner(
        request,
        || {
            attempts += 1;
            Ok(command_result(false, "", &transient_error()))
        },
        Duration::ZERO,
    );

    let RemoteCiMonitorObservation::SuppressedTransient { error, .. } = observation else {
        panic!("exhausted exact transient should be suppressed before event emission");
    };
    assert_eq!(attempts, REMOTE_CI_OBSERVER_MAX_ATTEMPTS);
    assert!(is_exact_concurrent_kanban_overwrite_error(&error));
    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn non_transient_after_retry_surfaces_as_unavailable() {
    let workspace = temp_workspace("transient-then-real-error");
    let request = RemoteCiMonitorStartRequest {
        workspace_root: workspace.display().to_string(),
        interval_ms: None,
    };
    let mut attempts = 0;

    let observation = query_remote_ci_monitor_observation_with_runner(
        request,
        || {
            attempts += 1;
            if attempts == 1 {
                Ok(command_result(false, "", &transient_error()))
            } else {
                Ok(command_result(false, "", "gh auth status failed"))
            }
        },
        Duration::ZERO,
    );

    let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
        panic!("non-transient observer failure should surface normally");
    };
    assert_eq!(attempts, 2);
    assert_eq!(snapshot.state, "unavailable");
    assert_eq!(snapshot.unavailable, 1);
    assert_eq!(snapshot.error.as_deref(), Some("gh auth status failed"));
    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn observer_parse_errors_remain_visible_without_retry() {
    let workspace = temp_workspace("parse-error");
    let request = RemoteCiMonitorStartRequest {
        workspace_root: workspace.display().to_string(),
        interval_ms: None,
    };
    let mut attempts = 0;

    let observation = query_remote_ci_monitor_observation_with_runner(
        request,
        || {
            attempts += 1;
            Ok(command_result(true, "not json", ""))
        },
        Duration::ZERO,
    );

    let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
        panic!("parse error should surface normally");
    };
    assert_eq!(attempts, 1);
    assert_eq!(snapshot.state, "unavailable");
    assert_eq!(snapshot.unavailable, 1);
    assert!(snapshot
        .error
        .as_deref()
        .unwrap_or_default()
        .starts_with("Failed to parse remote CI observer JSON:"),);
    let _ = std::fs::remove_dir_all(workspace);
}

#[test]
fn scheduler_interval_allows_one_minute_active_cadence() {
    let interval = scheduler_interval(&request_with_interval(Some(60 * 1000)));

    assert_eq!(interval, Duration::from_secs(60));
}

#[test]
fn scheduler_interval_clamps_sub_minute_requests() {
    let interval = scheduler_interval(&request_with_interval(Some(5 * 1000)));

    assert_eq!(interval, Duration::from_secs(60));
}
