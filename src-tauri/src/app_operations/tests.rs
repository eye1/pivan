use super::*;
#[test]
fn retention_smoke_contract_is_narrow_and_portable() {
    let manifest = "/ws/scratch.noindex/E0005/T0001/retention-smoke/allowlist.json";
    for apply in [false, true] {
        let (name, payload, deadline) = Operation::RetentionSmoke { manifest, apply }.contract();
        assert_eq!(
            name,
            if apply {
                "retention.sweep"
            } else {
                "retention.inspect"
            }
        );
        assert_eq!(deadline, Duration::from_secs(1800));
        let expected = if apply {
            json!({"parentPid": std::process::id().to_string(), "smokeScope": manifest})
        } else {
            json!({"smokeScope": manifest})
        };
        assert_eq!(payload, expected);
    }
}

#[test]
fn worktree_contract_never_confuses_inspection_removal_or_effects() {
    let (name, payload, _) = Operation::RemoveSourceWorktree {
        checkout: "/trees/repo/task",
        expected: "a",
    }
    .contract();
    assert_eq!(name, "source-worktree.remove");
    assert_eq!(payload["parentPid"], std::process::id().to_string());
    assert_eq!(payload["expected"], "a");
    let mut result = json!({"state": "eligible", "workspace": "/ws", "checkout": "/trees/repo/task", "repository": "repo", "branch": "task", "reason": "ok", "token": "a".repeat(64)});
    assert!(validate_result("source-worktree.inspect", &result).is_ok());
    assert!(validate_result("source-worktree.remove", &result).is_err());
    result["state"] = json!("removed");
    assert!(validate_result("source-worktree.inspect", &result).is_err());
    assert!(validate_result("source-worktree.remove", &result).is_ok());
    let mut envelope = json!({"version": 1, "id": "x", "operation": name, "ok": true,
            "result": result, "effects": [], "error": null});
    assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", name).is_err());
    envelope["effects"] = json!(["worktree-only-removal"]);
    assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", name).is_ok());
    let (destructive, payload, _) = Operation::RemoveDestructiveWorktree {
        checkout: "/trees/repo/task",
        expected: "a",
    }
    .contract();
    assert_eq!(payload["confirmation"], "discard-worktree");
    envelope["operation"] = json!(destructive);
    assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", destructive).is_err());
    envelope["effects"] = json!(["destructive-worktree-only-removal"]);
    assert!(decode(&serde_json::to_vec(&envelope).unwrap(), "x", destructive).is_ok());
    assert!(validate_result("source-worktree.inspect-destructive", &envelope["result"]).is_err());
}

#[test]
fn retention_requires_explicit_matching_local_origin_and_temp_effect_inventory() {
    let result = json!({"schemaVersion": 1, "workspace": "/fixture", "applied": true,
            "items": [], "counts": {"deleted": 0, "skipped": 0, "failed": 0, "cancelled": 0,
            "eligible": 0, "retained": 0, "nonterminal": 0}, "nextSweepSeconds": 3600});
    let mut envelope = json!({"version": 1, "id": "x", "operation": "retention.sweep",
            "ok": true, "result": result, "effects": ["task-local-resource-deletion"], "error": null});
    assert!(decode(
        &serde_json::to_vec(&envelope).unwrap(),
        "x",
        "retention.sweep"
    )
    .is_err());
    envelope["effects"] = json!([
        "task-local-resource-deletion",
        "origin-branch-deletion",
        "system-temp-deletion"
    ]);
    assert!(decode(
        &serde_json::to_vec(&envelope).unwrap(),
        "x",
        "retention.sweep"
    )
    .is_ok());
    envelope["result"]["systemTemp"] = json!({"removed":1,"keptYoung":2,"skipped":0,"errors":0,
        "capped":false,"cancelled":false,"reason":null});
    assert!(validate_result("retention.sweep", &envelope["result"]).is_ok());
    assert!(validate_result("retention.inspect", &envelope["result"]).is_err());
    envelope["result"]["systemTemp"]["removed"] = json!("not a count");
    assert!(validate_result("retention.sweep", &envelope["result"]).is_err());
    envelope["result"]
        .as_object_mut()
        .unwrap()
        .remove("systemTemp");
    envelope["effects"] = json!(["origin-branch-deletion"]);
    assert!(decode(
        &serde_json::to_vec(&envelope).unwrap(),
        "x",
        "retention.sweep"
    )
    .is_err());
    envelope["operation"] = json!("retention.inspect");
    assert!(decode(
        &serde_json::to_vec(&envelope).unwrap(),
        "x",
        "retention.inspect"
    )
    .is_err());
    envelope["effects"] = json!([]);
    assert!(decode(
        &serde_json::to_vec(&envelope).unwrap(),
        "x",
        "retention.inspect"
    )
    .is_ok());
}

#[test]
fn protected_no_jobs_requires_explicit_matching_run_failure() {
    let run_failure = json!({"kind":"no-jobs", "status":"completed", "conclusion":"failure",
            "runUrl":"https://github.com/example/source/actions/runs/42", "cause":null});
    let mut value = json!({"runId":42,"attempt":2,"headSha":"a".repeat(40),"scope":"protected-run-v2",
            "epics":[],"availableEpics":[],"destinationDiagnostics":[],"failures":[],"runFailure":run_failure});
    let mut selection = value.clone();
    selection["repository"] = json!("example/source");
    value["selection"] = json!(selection.to_string());
    assert!(validate_result("remote-ci.repair-inspect", &value).is_ok());
    for (key, replacement) in [
        ("kind", json!("jobs")),
        ("status", json!("in_progress")),
        ("conclusion", json!("success")),
        ("runUrl", json!("https://example.invalid")),
        ("cause", json!("guessed workflow defect")),
        ("extra", json!(true)),
    ] {
        let mut damaged = value.clone();
        damaged["runFailure"][key] = replacement;
        assert!(
            validate_result("remote-ci.repair-inspect", &damaged).is_err(),
            "{key}"
        );
    }
    let mut damaged = value.clone();
    damaged.as_object_mut().unwrap().remove("runFailure");
    assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
    damaged = value.clone();
    damaged["runFailure"]
        .as_object_mut()
        .unwrap()
        .remove("cause");
    assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
    damaged = value.clone();
    damaged["attempt"] = json!(3);
    assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
    damaged = value.clone();
    damaged["failures"] =
        json!([{"jobId":1,"name":"fake","jobUrl":"invented","conclusion":"failure"}]);
    assert!(validate_result("remote-ci.repair-inspect", &damaged).is_err());
    damaged.as_object_mut().unwrap().remove("runFailure");
    assert!(validate_result("remote-ci.repair-inspect", &damaged).is_ok());
}

#[test]
fn repair_destinations_require_verified_agreement_and_separate_bounded_diagnostics() {
    let epic = json!({"path":"/ws/epics/E0007-done", "label":"E0007-done"});
    let diagnostic = json!({"epicPath":"/ws/epics/E0008-setup", "label":"E0008-setup",
            "kind":"setup-required", "message":"Configure exact repository/base CI and source clone setup."});
    let value = json!({"runId":42,"attempt":2,"headSha":"a".repeat(40),"scope":"protected-run-v2",
            "selection":"bounded-snapshot", "epics":[epic], "availableEpics":[epic],
            "destinationDiagnostics":[diagnostic],
            "failures":[{"jobId":1,"name":"tests","jobUrl":"canonical","conclusion":"failure"}]});
    assert!(validate_result("remote-ci.repair-inspect", &value).is_ok());
    for (key, replacement) in [
        ("destinationDiagnostics", Value::Null),
        (
            "destinationDiagnostics",
            json!([{ "epicPath":"/setup", "label":"Setup", "kind":"ready", "message":"unsafe" }]),
        ),
        (
            "destinationDiagnostics",
            json!([{ "epicPath":epic["path"], "label":"Same", "kind":"unavailable", "message":"not selectable" }]),
        ),
        (
            "destinationDiagnostics",
            json!([{ "epicPath":"/setup", "label":"Setup", "kind":"unavailable", "message":"x".repeat(513) }]),
        ),
        ("availableEpics", json!([])),
        ("epics", json!([epic, epic])),
    ] {
        let mut damaged = value.clone();
        damaged[key] = replacement;
        assert!(
            validate_result("remote-ci.repair-inspect", &damaged).is_err(),
            "{key}"
        );
    }
}

#[test]
fn rejects_skew_malformed_and_uncorrelated_responses() {
    assert!(validate_result("task.ready-inspect", &json!({"ready": true})).is_ok());
    assert!(validate_result(
        "task.ready-inspect",
        &json!({"ready": false, "reason": "blocked"})
    )
    .is_ok());
    assert!(validate_result("task.ready-inspect", &json!({"ready": false})).is_err());
    assert!(validate_result("task.ready-inspect", &json!({"ready": "yes"})).is_err());
    assert!(validate_result("task.ready-verify", &json!({"digest": "invalid"})).is_err());
    assert!(validate_result("task.ready-verify", &json!({"digest": "a".repeat(64)})).is_ok());
    assert!(decode(b"legacy CLI output", "x", "workspace.validate").is_err());
    let mut value = json!({"version": 1, "id": "x", "operation": "workspace.validate", "ok": true,
            "result": {"exitCode": 0, "stdout": "", "stderr": ""}, "effects": [], "error": null});
    assert!(decode(
        &serde_json::to_vec(&value).unwrap(),
        "x",
        "workspace.validate"
    )
    .is_ok());
    value["version"] = json!(2);
    assert!(decode(
        &serde_json::to_vec(&value).unwrap(),
        "x",
        "workspace.validate"
    )
    .is_err());
    value["version"] = json!(1);
    assert!(decode(
        &serde_json::to_vec(&value).unwrap(),
        "y",
        "workspace.validate"
    )
    .is_err());
    assert!(decode(
        &serde_json::to_vec(&value).unwrap(),
        "x",
        "summaries.regenerate"
    )
    .is_err());
    value["result"]["exitCode"] = json!(7);
    let completed = decode(
        &serde_json::to_vec(&value).unwrap(),
        "x",
        "workspace.validate",
    )
    .unwrap();
    assert_eq!(
        require_validation_success(&completed).unwrap_err(),
        "Harness validation exited with 7: "
    );
    assert!(require_validation_success(&json!({})).is_err());
    for operation in [
        "workspace.validate",
        "workspace.check-and-repair",
        "summaries.regenerate",
        "git.change-size",
        "remote-ci.observe",
        "remote-ci.execute-delegation",
        "processes.cleanup-safe",
    ] {
        assert!(validate_result(operation, &json!({})).is_err());
    }
    value["effects"] = json!(["checked-pr-merge"]);
    assert!(decode(
        &serde_json::to_vec(&value).unwrap(),
        "x",
        "workspace.validate"
    )
    .is_err());
}
#[test]
fn process_timeout_cancellation_and_inherited_pipe_are_bounded() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join(".test-bin")).unwrap();
    let fixture = root.path().join(".test-bin/pivan-harness");
    std::fs::write(&fixture, "#!/bin/sh\n/bin/sleep 10 &\nexit 0\n").unwrap();
    std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
    let started = Instant::now();
    let result = call_with_deadline(
        root.path(),
        Operation::CleanupSafe,
        None,
        Some(Duration::from_millis(100)),
    );
    let error = result.unwrap_err();
    assert!(error.contains("timed out"));
    assert!(error.contains("effects may be unknown"));
    assert!(started.elapsed() < Duration::from_secs(2));
    let cancelled = AtomicBool::new(true);
    assert!(
        call_cancellable(root.path(), Operation::CleanupSafe, Some(&cancelled))
            .unwrap_err()
            .contains("before execution")
    );
    std::fs::write(&fixture, "#!/bin/sh\n/bin/sleep 10\n").unwrap();
    let cancelled = std::sync::Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(100));
        signal.store(true, Ordering::Release);
    });
    assert!(
        call_cancellable(root.path(), Operation::CleanupSafe, Some(&cancelled))
            .unwrap_err()
            .contains("cancelled")
    );
}

pub(super) fn timeout_marker(workspace: &Path) -> PathBuf {
    workspace.join(".test-bin/retention-timeout-ready")
}

#[test]
fn retention_timeout_preserves_real_checkpoint_and_partial_effects() {
    use crate::test_support::env_guard;
    let _guard = env_guard();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    for completed in [0, 1, 2] {
        let root = tempfile::tempdir().unwrap();
        let prepared = Command::new("python3")
            .arg(source.join("tools/pivan-harness/tests/fixtures/retention_termination.py"))
            .arg("--prepare")
            .arg(root.path())
            .arg(completed.to_string())
            .output()
            .unwrap();
        assert!(
            prepared.status.success(),
            "{}",
            String::from_utf8_lossy(&prepared.stderr)
        );
        let task = root
            .path()
            .join("epics/E0005-fixture/T0001-example/kanban.json");
        let before = std::fs::read(&task).unwrap();
        let error = call_with_deadline(
            root.path(),
            Operation::RetentionSweep,
            None,
            Some(Duration::from_secs(10)),
        )
        .unwrap_err();
        assert!(error.contains("timed out"), "{error}");
        #[cfg(unix)]
        {
            let pid: libc::pid_t = std::fs::read_to_string(timeout_marker(root.path()))
                .unwrap()
                .parse()
                .unwrap();
            assert_eq!(
                unsafe { libc::waitpid(pid, std::ptr::null_mut(), libc::WNOHANG) },
                -1
            );
            assert_eq!(
                std::io::Error::last_os_error().raw_os_error(),
                Some(libc::ECHILD)
            );
        }
        let state = root.path().join("scratch.noindex/.pivan-maintenance");
        let ledger: Value =
            serde_json::from_slice(&std::fs::read(state.join("retention-v1.json")).unwrap())
                .unwrap();
        let native: Value =
            serde_json::from_slice(&std::fs::read(state.join("retention-native-v1.json")).unwrap())
                .unwrap();
        let checkpoint = &ledger["sweepProgress"];
        assert_eq!(native["outcome"], "timeout");
        assert_eq!(native["runId"], checkpoint["runId"]);
        assert_eq!(
            checkpoint["stage"],
            if completed == 2 {
                "scratch-effect"
            } else {
                "scratch-planning"
            }
        );
        assert_eq!(checkpoint["state"], "incomplete");
        assert_eq!(
            checkpoint["counts"]["scratch"]["completed"]
                .as_u64()
                .unwrap_or(0),
            u64::from(completed == 1)
        );
        if completed == 2 {
            assert_eq!(checkpoint["effects"][0]["state"], "uncertain");
            assert_eq!(
                ledger["reports"].as_array().unwrap().last().unwrap()["state"],
                "started"
            );
        }
        assert_eq!(
            root.path().join("scratch.noindex/E0005/T0001").exists(),
            completed == 0
        );
        assert!(root
            .path()
            .join("scratch.noindex/E0005/T0002/sentinel")
            .exists());
        assert_eq!(std::fs::read(&task).unwrap(), before);
        println!(
            "Native timeout smoke: {}",
            json!({"scenario": completed, "confirmedCompleted": u64::from(completed == 1), "checkpoint": checkpoint, "native": native,
                "preserved": ["unattempted sibling scratch", "task bytes", "refs and primary"]})
        );
    }
}

#[test]
fn oversized_native_output_is_rejected_without_workspace_changes() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join(".test-bin")).unwrap();
    let fixture = root.path().join(".test-bin/pivan-harness");
    let source = "#!/usr/bin/env python3\nimport sys\nsys.stdin.read()\nsys.stdout.write('x' * (4 * 1024 * 1024 + 1))\n";
    std::fs::write(&fixture, source).unwrap();
    std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
    let error = call(root.path(), Operation::Validate).unwrap_err();
    assert_eq!(
        error,
        "App operation output exceeded 4 MiB; reconcile effects before retry"
    );
    assert_eq!(std::fs::read_to_string(&fixture).unwrap(), source);
    assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn retention_cancellation_finishes_in_flight_child_and_returns_truthful_report() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join(".test-bin")).unwrap();
    let fixture = root.path().join(".test-bin/pivan-harness");
    std::fs::write(&fixture, r#"#!/usr/bin/env python3
import json, os, pathlib, select, subprocess, sys
request = json.loads(sys.stdin.readline())
root = pathlib.Path(request['workspace'])
(root / 'started').write_text(f'{os.getpid()} parent {os.getppid()}')
subprocess.run([sys.executable, '-c', 'import time; time.sleep(0.2)'], check=True)
(root / 'finished').write_text('finished')
counts = dict.fromkeys(['deleted', 'skipped', 'failed', 'cancelled', 'eligible', 'retained', 'nonterminal'], 0)
counts['cancelled'] = int(bool(select.select([sys.stdin], [], [], 0)[0]))
result = {'schemaVersion': 1, 'workspace': str(root), 'applied': True, 'counts': counts, 'items': []}
print(json.dumps({'version': 1, 'id': request['id'], 'operation': request['operation'], 'ok': True, 'result': result, 'effects': ['task-local-resource-deletion', 'origin-branch-deletion', 'system-temp-deletion'], 'error': None}))
"#).unwrap();
    std::fs::set_permissions(&fixture, std::fs::Permissions::from_mode(0o755)).unwrap();
    let cancelled = std::sync::Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let marker = root.path().join("started");
    let trigger = thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(2);
        while !marker.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(2));
        }
        assert!(marker.exists());
        signal.store(true, Ordering::Release);
    });
    let result = call_with_deadline(
        root.path(),
        Operation::RetentionSweep,
        Some(&cancelled),
        Some(Duration::from_secs(3)),
    )
    .unwrap_or_else(|error| {
        panic!(
            "{error}; owner {}",
            std::fs::read_to_string(root.path().join("started")).unwrap_or_default()
        )
    });
    trigger.join().unwrap();
    assert_eq!(result["counts"]["cancelled"], 1);
    let native: Value = serde_json::from_slice(
        &std::fs::read(
            root.path()
                .join("scratch.noindex/.pivan-maintenance/retention-native-v1.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(native["outcome"], "cancelled");
    assert!(root.path().join("finished").exists());
}

#[test]
fn operations_express_mutation_intent_and_deadlines() {
    assert_eq!(
        Operation::CheckAndRepair.contract().0,
        "workspace.check-and-repair"
    );
    assert_eq!(
        Operation::ObserveRemoteCi {
            refresh_metadata: false
        }
        .contract()
        .0,
        "remote-ci.observe"
    );
    assert_eq!(
        Operation::ObserveRemoteCi {
            refresh_metadata: false
        }
        .contract()
        .1,
        json!({})
    );
    assert_eq!(
        Operation::ObserveRemoteCi {
            refresh_metadata: true
        }
        .contract()
        .1,
        json!({"refreshMetadata": true})
    );
    assert_eq!(Operation::Validate.contract().2, Duration::from_secs(10));
}

#[test]
fn change_size_is_a_read_only_bounded_operation_with_a_validated_result() {
    let contract = Operation::MeasureChangeSize {
        checkout: "/work/repo",
        base: &"a".repeat(40),
    }
    .contract();
    assert_eq!(contract.0, "git.change-size");
    assert_eq!(contract.1["checkout"], "/work/repo");
    assert_eq!(contract.2, Duration::from_secs(60));
    let valid = json!({"schemaVersion": 1, "totals": {}, "categories": []});
    assert!(validate_result("git.change-size", &valid).is_ok());
    for invalid in [
        json!({}),
        json!({"schemaVersion": 2, "totals": {}, "categories": []}),
        json!({"schemaVersion": 1, "totals": [], "categories": []}),
        json!({"schemaVersion": 1, "totals": {}, "categories": {}}),
    ] {
        assert!(validate_result("git.change-size", &invalid).is_err());
    }
}
