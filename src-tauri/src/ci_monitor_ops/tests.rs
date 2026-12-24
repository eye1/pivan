use super::github::{gh_command_failure_message, gh_not_found_message};
use super::*;
use crate::test_support::{env_guard, HomeGuard};
use pivan_domain::ci_monitor::local_history_observation;
use pivan_domain::ci_monitor::{local_check_error_stage, parse_pr_ci_status, HarnessCiStatus};
use std::ffi::OsString;
use std::fs;
use std::sync::atomic::Ordering;
use std::sync::mpsc::channel;
use std::thread;
use std::time::{Duration, Instant};

struct PathGuard(Option<OsString>);
impl PathGuard {
    fn set(value: &str) -> Self {
        let previous = std::env::var_os("PATH");
        std::env::set_var("PATH", value);
        Self(previous)
    }
}
impl Drop for PathGuard {
    fn drop(&mut self) {
        match &self.0 {
            Some(previous) => std::env::set_var("PATH", previous),
            None => std::env::remove_var("PATH"),
        }
    }
}

fn write_fake_gh(path: &Path, body: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(path).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(path, perms).unwrap();
    }
}

#[test]
fn checked_at_uses_utc_seconds_with_literal_z() {
    let checked_at = github::now_iso_string();
    let parsed = chrono::NaiveDateTime::parse_from_str(&checked_at, "%Y-%m-%dT%H:%M:%SZ")
        .expect("checkedAt must be YYYY-MM-DDTHH:MM:SSZ");
    assert_eq!(
        parsed
            .and_utc()
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        checked_at
    );
}

#[test]
fn local_check_story_retains_failure_recovery_and_authored_bytes() {
    let workspace = tempfile::tempdir().unwrap();
    let root = workspace.path().to_str().unwrap();
    fs::write(workspace.path().join("authored.md"), "protected\n").unwrap();
    write_local_check_scripts(workspace.path(), "echo fixture-failure >&2\nexit 3\n", "");
    let history = crate::local_ci_history::LocalCiHistory::default();
    let request = CiMonitorStartRequest {
        workspace_root: root.into(),
        tracked_pr_tasks: vec![],
        interval_ms: None,
    };
    let failed = query_ci_monitor_snapshot_cancellable(request.clone(), None);
    assert_eq!(failed.workspace_health.state, "failed");
    assert_eq!(
        history.record_observation(
            &local_history_observation(root, &failed.workspace_health).unwrap()
        ),
        Ok(true)
    );
    write_local_check_scripts(workspace.path(), "exit 0\n", "");
    let passed = query_ci_monitor_snapshot_cancellable(request, None);
    assert_eq!(passed.workspace_health.state, "passed");
    let observation = local_history_observation(root, &passed.workspace_health).unwrap();
    assert_eq!(history.record_observation(&observation), Ok(true));
    assert_eq!(history.record_observation(&observation), Ok(false));
    let dir = workspace.path().join(".pivan-state-log/local-ci-history");
    let log =
        fs::read_to_string(fs::read_dir(dir).unwrap().next().unwrap().unwrap().path()).unwrap();
    let records: Vec<serde_json::Value> = log
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["eventKind"], "error");
    assert_eq!(records[1]["eventKind"], "recovery");
    assert_eq!(
        records[0]["workspaceIdentity"],
        records[1]["workspaceIdentity"]
    );
    assert_eq!(
        fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
        "protected\n"
    );
}

#[test]
fn scheduler_transport_history_delivery_and_stale_stop_are_connected() {
    use std::sync::{Arc, Mutex};
    use tauri::Listener;
    let workspace = tempfile::tempdir().unwrap();
    let root = workspace.path().to_str().unwrap();
    write_local_check_scripts(workspace.path(), "echo fixture-failure >&2\nexit 3\n", "");
    let app = tauri::test::mock_builder()
        .manage(Arc::new(crate::local_ci_history::LocalCiHistory::default()))
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let captured = events.clone();
    app.listen("ci-monitor:snapshot", move |event| {
        captured.lock().unwrap().push(event.payload().to_string())
    });
    let (send, receive) = scheduler_channel();
    let cancelled = AtomicBool::new(false);
    let mut runs = 0;
    run_ci_monitor_scheduler(receive, Duration::from_millis(1), || {
        runs += 1;
        let snapshot = query_ci_monitor_snapshot_cancellable(
            CiMonitorStartRequest {
                workspace_root: root.into(),
                tracked_pr_tasks: vec![],
                interval_ms: None,
            },
            Some(&cancelled),
        );
        if runs == 3 {
            cancelled.store(true, Ordering::Release);
            send.send(CiMonitorSchedulerCommand::Stop).unwrap();
        } else {
            write_local_check_scripts(workspace.path(), "exit 0\n", "");
            send.send(CiMonitorSchedulerCommand::RunRequested).unwrap();
        }
        let delivered = deliver_snapshot(app.handle(), &cancelled, root, snapshot);
        assert_eq!(delivered, if runs == 3 { None } else { Some(true) });
    });
    assert_eq!(runs, 3);
    let events = events.lock().unwrap();
    assert_eq!(events.len(), 2);
    let first: serde_json::Value = serde_json::from_str(&events[0]).unwrap();
    let second: serde_json::Value = serde_json::from_str(&events[1]).unwrap();
    assert_eq!(first["workspaceHealth"]["state"], "failed");
    assert_eq!(second["workspaceHealth"]["state"], "passed");
    let dir = workspace.path().join(".pivan-state-log/local-ci-history");
    let log =
        fs::read_to_string(fs::read_dir(dir).unwrap().next().unwrap().unwrap().path()).unwrap();
    assert_eq!(log.lines().count(), 2);
}

#[test]
fn parse_failure_status_rollup() {
    let status = parse_pr_ci_status(
            r#"{"number":17,"url":"https://github.com/acme/repo/pull/17","headRefName":"feat","statusCheckRollup":[{"name":"Harness Guardrails","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://example.test/log"},{"name":"Lint","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
            "2026-06-19T00:00:00Z".to_string(),
        )
        .unwrap();
    assert_eq!(status.state, "failed");
    assert_eq!(status.failing_checks.len(), 1);
    assert_eq!(status.failing_checks[0].name, "Harness Guardrails");
    assert_eq!(status.pending_checks.len(), 0);
}

#[test]
fn parse_pending_and_passed_status_rollups() {
    let pending = parse_pr_ci_status(
        r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS","conclusion":null}]}"#,
        "now".to_string(),
    )
    .unwrap();
    assert_eq!(pending.state, "pending");
    assert_eq!(pending.pending_checks.len(), 1);

    let passed = parse_pr_ci_status(
        r#"{"statusCheckRollup":[{"name":"Build","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
        "now".to_string(),
    )
    .unwrap();
    assert_eq!(passed.state, "passed");
}

#[test]
fn replacing_local_scheduler_revokes_old_workspace_operation() {
    let mut scheduler = CiMonitorScheduler::default();
    let (first, _) = scheduler_channel();
    scheduler.replace(first);
    let old = scheduler.cancellation();
    let (second, _) = scheduler_channel();
    scheduler.replace(second);
    assert!(old.load(Ordering::Acquire));
    assert!(!scheduler.cancellation().load(Ordering::Acquire));
    scheduler.stop();
    assert!(scheduler.cancellation().load(Ordering::Acquire));
}

fn write_local_check_scripts(root: &Path, validate_body: &str, _tests_body: &str) {
    fs::create_dir_all(root.join(".test-bin")).unwrap();
    let script = root.join(".test-bin/pivan-harness");
    let body = validate_body
        .strip_prefix("#!/usr/bin/env bash\n")
        .unwrap_or(validate_body);
    fs::write(root.join(".test-bin/validation.sh"), body).unwrap();
    fs::write(&script, r#"#!/usr/bin/env python3
import json, subprocess, sys
request = json.load(sys.stdin)
assert sys.argv[1:] == ['app']
assert request['operation'] == 'workspace.check-and-repair'
result = subprocess.run(['/bin/bash', '.test-bin/validation.sh', '--repair-generated-progress', '--local-check-noise-policy'], capture_output=True, text=True)
print(json.dumps(dict(version=1, id=request['id'], operation=request['operation'], ok=True, result=dict(exitCode=result.returncode, stdout=result.stdout, stderr=result.stderr), effects=['generated-summaries'], error=None)))
"#).unwrap();
    let mut permissions = fs::metadata(&script).unwrap().permissions();
    std::os::unix::fs::PermissionsExt::set_mode(&mut permissions, 0o755);
    fs::set_permissions(&script, permissions).unwrap();
}

#[test]
fn query_harness_ci_status_runs_local_harness_validation_only() {
    let workspace = tempfile::tempdir().unwrap();
    write_local_check_scripts(workspace.path(), "#!/usr/bin/env bash\nexit 0\n", "");

    let status = query_harness_ci_status(workspace.path().display().to_string());

    assert_eq!(status.source, "local-harness");
    assert_eq!(status.state, "passed");
    assert_eq!(status.run_url, None);
    assert_eq!(
        status.summary,
        "Local harness check passed: harness validation"
    );
}

#[test]
fn query_harness_ci_status_repairs_generated_progress_before_failed_state() {
    let workspace = tempfile::tempdir().unwrap();
    let index_path = workspace.path().join("epics/E0007-repohub-gui/INDEX.md");
    fs::create_dir_all(index_path.parent().unwrap()).unwrap();
    fs::write(&index_path, "stale-version-link\n").unwrap();
    write_local_check_scripts(
        workspace.path(),
        r#"#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--repair-generated-progress" ]; then
  echo "missing generated-progress repair flag" >&2
  exit 7
fi
if [ "${2:-}" != "--local-check-noise-policy" ]; then
  echo "missing local-check noise policy flag" >&2
  exit 7
fi
if grep -q "stale-version-link" "epics/E0007-repohub-gui/INDEX.md"; then
  echo "Repairing generated progress summaries before strict harness validation..."
  printf 'fixed-version-link\n' > "epics/E0007-repohub-gui/INDEX.md"
fi
grep -q "fixed-version-link" "epics/E0007-repohub-gui/INDEX.md"
"#,
        r#"#!/usr/bin/env bash
set -euo pipefail
grep -q "fixed-version-link" "epics/E0007-repohub-gui/INDEX.md"
"#,
    );

    let status = query_harness_ci_status(workspace.path().display().to_string());

    assert_eq!(status.source, "local-harness");
    assert_eq!(status.state, "passed");
    assert_eq!(status.failing_checks.len(), 0);
    assert_eq!(
        fs::read_to_string(index_path).unwrap(),
        "fixed-version-link\n"
    );
}

#[test]
fn query_harness_ci_status_preserves_non_trivial_repair_failures() {
    let workspace = tempfile::tempdir().unwrap();
    write_local_check_scripts(
        workspace.path(),
        r#"#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--repair-generated-progress" ]; then
  echo "missing generated-progress repair flag" >&2
  exit 7
fi
if [ "${2:-}" != "--local-check-noise-policy" ]; then
  echo "missing local-check noise policy flag" >&2
  exit 7
fi
echo "non-trivial harness failure remains after generated repair" >&2
exit 3
"#,
        "#!/usr/bin/env bash\nprintf 'script tests still runnable\\n'\nexit 0\n",
    );

    let status = query_harness_ci_status(workspace.path().display().to_string());

    assert_eq!(status.source, "local-harness");
    assert_eq!(status.state, "failed");
    assert_eq!(status.failing_checks.len(), 1);
    assert_eq!(status.failing_checks[0].name, "Harness validation");
    assert!(status
        .error
        .unwrap()
        .contains("non-trivial harness failure remains after generated repair"));
}

#[test]
fn query_harness_ci_status_reports_bounded_local_failure_details() {
    let workspace = tempfile::tempdir().unwrap();
    write_local_check_scripts(
        workspace.path(),
        "#!/usr/bin/env bash\nprintf 'harness-validation-failure\\n' >&2\nexit 9\n",
        "#!/usr/bin/env bash\nprintf 'script tests must not run\\n' >&2\nexit 99\n",
    );

    let status = query_harness_ci_status(workspace.path().display().to_string());

    assert_eq!(status.source, "local-harness");
    assert_eq!(status.state, "failed");
    assert_eq!(status.failing_checks.len(), 1);
    assert_eq!(status.failing_checks[0].name, "Harness validation");
    assert!(status.error.unwrap().contains("harness-validation-failure"));
}

#[test]
fn local_history_observation_preserves_stage_and_excludes_remote_ci() {
    let workspace = tempfile::tempdir().unwrap();
    write_local_check_scripts(
        workspace.path(),
        "#!/usr/bin/env bash\nprintf 'failed validation\\n' >&2\nexit 9\n",
        "",
    );
    let local_status = query_harness_ci_status(workspace.path().display().to_string());
    let local =
        local_history_observation(workspace.path().to_str().unwrap(), &local_status).unwrap();
    assert_eq!(local.monitor_stage, "runner-exit");
    assert_eq!(local.state, "failed");
    assert_eq!(local.failing_checks.len(), 1);

    let remote_status = HarnessCiStatus {
        monitor_stage: "remote-ci",
        source: "harness-control".to_string(),
        repository: Some("acme/workspace".to_string()),
        branch: "main".to_string(),
        state: "failed".to_string(),
        summary: "Remote CI failed".to_string(),
        checked_at: "2026-07-14T00:00:00Z".to_string(),
        run_id: Some(7),
        run_name: Some("CI".to_string()),
        run_url: Some("https://example.test/run/7".to_string()),
        head_sha: Some("abc".to_string()),
        failing_checks: vec![],
        pending_checks: vec![],
        error: Some("remote failure".to_string()),
    };
    assert!(local_history_observation("/workspace", &remote_status).is_none());
}

#[test]
fn local_monitor_stage_classifies_prerequisite_launch_and_exit_failures() {
    assert_eq!(
        local_check_error_stage("Required installed command is missing: pivan-harness"),
        "command-prerequisite"
    );
    assert_eq!(
        local_check_error_stage("Failed to start Harness validation: denied"),
        "runner-launch"
    );
    assert_eq!(
        local_check_error_stage("Harness validation exited with 9: failed"),
        "runner-exit"
    );

    let missing = query_harness_ci_status("/definitely/missing/workspace".to_string());
    let observation = local_history_observation("/definitely/missing/workspace", &missing).unwrap();
    assert_eq!(observation.monitor_stage, "workspace-prerequisite");
    assert_eq!(observation.state, "unavailable");
}

#[test]
fn scheduler_interval_defaults_to_three_minutes_and_enforces_minimum() {
    for (requested_interval_ms, expected_interval_ms) in [
        (None, 180_000),
        (Some(0), 180_000),
        (Some(1_000), 180_000),
        (Some(60_000), 180_000),
        (Some(179_999), 180_000),
        (Some(180_000), 180_000),
        (Some(240_000), 240_000),
    ] {
        let request = CiMonitorStartRequest {
            workspace_root: "/tmp/ws".to_string(),
            tracked_pr_tasks: vec![],
            interval_ms: requested_interval_ms,
        };

        assert_eq!(
            scheduler_interval(&request),
            Duration::from_millis(expected_interval_ms),
            "requested interval {requested_interval_ms:?} ms"
        );
    }
}

#[test]
fn scheduler_run_requests_during_cooldown_wait_for_interval() {
    let (command_tx, command_rx) = scheduler_channel();
    let (started_tx, started_rx) = channel();
    let interval = Duration::from_millis(80);
    let handle = thread::spawn(move || {
        run_ci_monitor_scheduler(command_rx, interval, || {
            started_tx.send(Instant::now()).unwrap();
        });
    });

    let first_started = started_rx.recv_timeout(Duration::from_millis(250)).unwrap();
    thread::sleep(Duration::from_millis(10));
    command_tx
        .send(CiMonitorSchedulerCommand::RunRequested)
        .unwrap();
    let second_started = started_rx.recv_timeout(Duration::from_millis(500)).unwrap();

    assert!(second_started.duration_since(first_started) >= Duration::from_millis(60));
    command_tx.send(CiMonitorSchedulerCommand::Stop).unwrap();
    handle.join().unwrap();
}

#[test]
fn scheduler_burst_requests_coalesce_into_one_deferred_run() {
    let (command_tx, command_rx) = scheduler_channel();
    let (started_tx, started_rx) = channel();
    let interval = Duration::from_millis(80);
    let handle = thread::spawn(move || {
        run_ci_monitor_scheduler(command_rx, interval, || {
            started_tx.send(Instant::now()).unwrap();
        });
    });

    started_rx.recv_timeout(Duration::from_millis(250)).unwrap();
    for _ in 0..5 {
        command_tx
            .send(CiMonitorSchedulerCommand::RunRequested)
            .unwrap();
    }
    started_rx.recv_timeout(Duration::from_millis(500)).unwrap();
    command_tx.send(CiMonitorSchedulerCommand::Stop).unwrap();
    handle.join().unwrap();

    assert!(started_rx.try_recv().is_err());
}

#[test]
fn query_pr_ci_status_resolves_gh_from_known_location_with_limited_path() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    if std::env::var("GITHUB_ACTIONS").is_ok() {
        return;
    }
    let _env = env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let _path = PathGuard::set("/bin");
    let fake_gh = home.path().join(".local/bin/gh");
    write_fake_gh(
        &fake_gh,
        r#"#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.98.0" ;;
  "pr view 7 --json number,url,state,headRefName,statusCheckRollup")
    case ":$PATH:" in
      *":$HOME/.local/bin:"*) ;;
      *) echo "missing augmented PATH" >&2; exit 66 ;;
    esac
    printf '%s\n' '{"number":7,"url":"https://github.com/acme/repo/pull/7","headRefName":"feat","statusCheckRollup":[{"name":"Build","status":"COMPLETED","conclusion":"SUCCESS"}]}'
    ;;
  *) echo "unexpected gh args: $*" >&2; exit 2 ;;
esac
"#,
    );

    let status = query_pr_ci_status("#7".to_string(), None).unwrap();

    assert_eq!(status.state, "passed");
    assert_eq!(status.pr_number, Some(7));
    assert_eq!(status.summary, "1 check passed");
}

#[test]
fn one_time_pr_state_query_uses_the_minimal_gh_request_and_reports_errors() {
    if crate::test_support::relaunch_for_env_isolation() {
        return;
    }
    let _env = env_guard();
    let home = tempfile::tempdir().unwrap();
    let _home = HomeGuard::set(home.path());
    let bin = home.path().join("bin");
    let _path = PathGuard::set(&format!("{}:/usr/bin:/bin", bin.display()));
    write_fake_gh(
        &bin.join("gh"),
        r#"#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.98.0"; exit 0 ;;
  "pr view https://github.com/acme/repo/pull/1 --json number,url,state") state=OPEN; number=1 ;;
  "pr view 2 --json number,url,state") test -f repo-marker || exit 3; state=MERGED; number=2 ;;
  "pr view https://github.com/acme/repo/pull/3 --json number,url,state") state=CLOSED; number=3 ;;
  "pr view https://github.com/acme/repo/pull/4 --json number,url,state") echo 'network is unreachable' >&2; exit 1 ;;
  "pr view https://github.com/acme/repo/pull/5 --json number,url,state") echo 'unexpected response'; exit 0 ;;
  "pr view https://github.com/acme/repo/pull/6 --json number,url,state") state=OPEN; number=7 ;;
  "pr view https://github.com/acme/repo/pull/8 --json number,url,state") state=FUTURE; number=8 ;;
  *) echo "unexpected gh args: $*" >&2; exit 2 ;;
esac
printf '{"number":%s,"url":"https://github.com/acme/repo/pull/%s","state":"%s"}\n' "$number" "$number" "$state"
"#,
    );
    fs::write(home.path().join("repo-marker"), "").unwrap();
    let query_url = |number| {
        query_pull_request_state(format!("https://github.com/acme/repo/pull/{number}"), None)
    };
    for (number, state) in [(1, "OPEN"), (2, "MERGED"), (3, "CLOSED"), (8, "FUTURE")] {
        let result = if number == 2 {
            query_pull_request_state("#2".into(), Some(home.path().display().to_string()))
        } else {
            query_url(number)
        };
        let result = serde_json::to_value(result.ok().unwrap()).unwrap();
        assert_eq!(result["state"], state);
        assert_eq!(result["prNumber"], number);
        assert_eq!(
            result["prUrl"],
            format!("https://github.com/acme/repo/pull/{number}")
        );
        assert!(result["checkedAt"].as_str().unwrap().ends_with('Z'));
    }
    for (number, reason) in [
        (4, "network is unreachable"),
        (5, "Could not read"),
        (6, "unexpected PR identity"),
    ] {
        assert!(query_url(number).err().unwrap().contains(reason));
    }
    for reference in ["2", "--repo", "https://elsewhere.test/acme/repo/pull/1"] {
        let error = query_pull_request_state(reference.into(), None)
            .err()
            .unwrap();
        assert!(!error.contains("unexpected gh args"));
    }
}

#[test]
fn gh_missing_message_is_actionable_without_raw_os_error() {
    let message = gh_not_found_message("gh run list");

    assert!(message.contains("GitHub CLI (`gh`) is not installed"));
    assert!(message.contains("brew install gh && gh auth login"));
    assert!(!message.contains("os error 2"));
}

#[test]
fn gh_failure_messages_include_auth_or_network_guidance() {
    let auth_message = gh_command_failure_message(
        "gh pr view",
        "You are not logged into any GitHub hosts. Run gh auth login to authenticate.",
    );
    assert!(auth_message.contains("gh auth login"));

    let network_message = gh_command_failure_message(
        "gh run list",
        "Post https://api.github.com/graphql: dial tcp: lookup api.github.com: no such host",
    );
    assert!(network_message.contains("gh auth login") || network_message.contains("network"));
}
