use super::*;
use pivan_application::remote_ci::REMOTE_CI_OBSERVER_MAX_ATTEMPTS;
use pivan_domain::remote_ci::is_exact_concurrent_kanban_overwrite_error;
use std::path::PathBuf;
use std::sync::atomic::Ordering;

#[test]
fn native_observer_ignores_legacy_identity_and_preserves_unrelated_state() {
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
    result = dict(active=0, resolved=1, failed=0, unavailable=0, mergePending=0, changed=1, tasks=1, workspace=r['workspace'], items=[item], delegations=[dict(taskPath='fixture-task', requestId='exact', expectedHead='abc', expectedGeneration='7')])
    effects = ['local-ci-evidence']
else:
    raise AssertionError('Observer must never call an executor')
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=result,effects=effects,error=None)))
"#).unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(root.path().join("authored.md"), "protected").unwrap();
    let result = run_remote_ci_observer(root.path(), None).unwrap();
    let raw: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(raw["resolved"], 1);
    assert!(raw.get("delegations").is_none());
    assert_eq!(raw["changed"], 1);
    assert_eq!(raw["items"][0]["changed"], true);
    assert_eq!(
        std::fs::read_to_string(root.path().join("calls.jsonl")).unwrap(),
        "\"remote-ci.observe\"\n"
    );
    assert_eq!(
        std::fs::read_to_string(root.path().join("authored.md")).unwrap(),
        "protected"
    );
}

#[test]
fn native_source_observer_keeps_remote_red_after_canonical_close_and_resolves_coverage() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let bin = root.path().join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/tests/fixtures/async_ci_native.py");
    let wrapper = bin.join("pivan-harness");
    std::fs::write(
        &wrapper,
        format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
    )
    .unwrap();
    std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
    let observe = || {
        let result = run_remote_ci_observer(root.path(), None).unwrap();
        serde_json::from_slice::<Value>(&result.stdout).unwrap()
    };
    let before = observe();
    assert_eq!(before["failed"], 1);
    let task = root.path().join("epics/E9999-fixture/T0999-fixture");
    let original: Value =
        serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
    let finalize = Command::new("python3")
        .arg(&fixture)
        .arg("finalize")
        .arg(root.path())
        .output()
        .unwrap();
    assert!(
        finalize.status.success(),
        "{}{}",
        String::from_utf8_lossy(&finalize.stdout),
        String::from_utf8_lossy(&finalize.stderr)
    );
    assert!(String::from_utf8_lossy(&finalize.stdout).contains("RESULT: finalized"));
    // A fresh native observation after close is still red, with no launch/repair.
    assert_eq!(observe()["failed"], 2);
    let closed: Value =
        serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
    assert_eq!(closed["scheduler"]["runState"], "failed");
    assert_eq!(closed["scheduler"], original["scheduler"]);
    assert_eq!(closed["currentLane"], "Done");
    assert!(!task.join(".lock").exists());
    assert_eq!(
        closed["historicalExecutionEvidence"],
        original["historicalExecutionEvidence"]
    );
    std::fs::write(
        root.path().join("provider-green"),
        "provider fixture success",
    )
    .unwrap();
    let resolved = observe();
    assert_eq!(resolved["failed"], 0);
    assert_eq!(resolved["active"], 0);
    let retained: Value =
        serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
    let history = retained["remoteCi"]["runHistory"].as_array().unwrap();
    assert!(history.iter().any(|run| run["conclusion"] == "failure"));
    assert!(history.iter().any(|run| run["conclusion"] == "success"));
    let verify = Command::new("python3")
        .arg(&fixture)
        .arg("verify")
        .arg(root.path())
        .output()
        .unwrap();
    assert!(verify.status.success());
    assert!(String::from_utf8_lossy(&verify.stdout).contains("RESULT: close-eligible"));
}

#[test]
fn native_observer_contends_with_first_close_and_already_done_recovery() {
    use std::os::unix::{fs::PermissionsExt, net::UnixDatagram};
    for mode in ["first-close", "recovery"] {
        let root = tempfile::tempdir().unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tools/pivan-harness/tests/fixtures/completion_contention_native.py");
        let setup = Command::new("python3")
            .arg(&fixture)
            .arg("setup")
            .arg(root.path())
            .arg(mode)
            .output()
            .unwrap();
        assert!(
            setup.status.success(),
            "{}",
            String::from_utf8_lossy(&setup.stderr)
        );
        let wrapper = root.path().join(".test-bin/pivan-harness");
        std::fs::write(
            &wrapper,
            format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
        )
        .unwrap();
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
        let task = root.path().join("epics/E9999-fixture/T0999-fixture");
        let original: Value =
            serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
        let gate = UnixDatagram::bind(root.path().join("provider-ready.sock")).unwrap();
        gate.set_read_timeout(Some(std::time::Duration::from_secs(20)))
            .unwrap();
        let observing_root = root.path().to_path_buf();
        let observing = std::thread::spawn(move || run_remote_ci_observer(&observing_root, None));
        let mut ready = [0; 32];
        let size = gate.recv(&mut ready).unwrap();
        assert_eq!(&ready[..size], b"ready");
        let close = || {
            Command::new("python3")
                .arg(&fixture)
                .arg("finalize-lifecycle")
                .arg(root.path())
                .output()
                .unwrap()
        };
        let closed = close();
        // Always release the provider, including when close failed, so a failed
        // assertion cannot strand the native subprocess/test thread.
        gate.send_to(b"continue", root.path().join("provider-release.sock"))
            .unwrap();
        let observed = observing.join().unwrap().unwrap();
        assert!(
            closed.status.success(),
            "{}{}",
            String::from_utf8_lossy(&closed.stdout),
            String::from_utf8_lossy(&closed.stderr)
        );
        let facts: Value = serde_json::from_slice(&observed.stdout).unwrap();
        assert_eq!(facts["failed"], 1);
        assert_eq!(facts["changed"], 1);
        let after: Value =
            serde_json::from_slice(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap();
        for (key, value) in original.as_object().unwrap() {
            if ![
                "remoteCi",
                "currentLane",
                "substate",
                "transitions",
                "lastUpdated",
                "handoffEvidence",
            ]
            .contains(&key.as_str())
            {
                assert_eq!(&after[key], value, "protected domain {key}");
            }
        }
        assert_eq!(after["currentLane"], "Done");
        assert_eq!(after["substate"], "Complete");
        assert_eq!(after["remoteCi"]["activeRequests"][0]["state"], "failed");
        assert!(!task.join(".lock").exists());
        let original_requests = original["remoteCi"]["activeRequests"].as_array().unwrap();
        let saved_requests = after["remoteCi"]["activeRequests"].as_array().unwrap();
        for (before, saved) in original_requests.iter().zip(saved_requests) {
            for (key, value) in before.as_object().unwrap() {
                if !["state", "lastObservation"].contains(&key.as_str()) {
                    assert_eq!(&saved[key], value, "protected request domain {key}");
                }
            }
        }
        let checklist = std::fs::read(task.join("checklist.md")).unwrap();
        let kanban = std::fs::read(task.join("kanban.json")).unwrap();
        let repeated = close();
        assert!(
            repeated.status.success(),
            "{}",
            String::from_utf8_lossy(&repeated.stdout)
        );
        assert_eq!(std::fs::read(task.join("checklist.md")).unwrap(), checklist);
        assert_eq!(std::fs::read(task.join("kanban.json")).unwrap(), kanban);
        let text = String::from_utf8(checklist).unwrap();
        assert_eq!(text.matches("Task completion accepted by ").count(), 1);
        if mode == "recovery" {
            assert!(text.contains("accepted by original"));
            assert!(
                after["transitions"].as_array().unwrap().last().unwrap()["evidence"]
                    .as_str()
                    .unwrap()
                    .contains("accepted by original")
            );
        }
    }
}

#[test]
fn native_incremental_matrix_stays_settled_after_finalizer_and_restart() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let bin = root.path().join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    std::fs::write(root.path().join("provider-matrix"), "real matrix fixture").unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/tests/fixtures/async_ci_native.py");
    let wrapper = bin.join("pivan-harness");
    std::fs::write(
        &wrapper,
        format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
    )
    .unwrap();
    std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
    let observe = || {
        let result = run_remote_ci_observer(root.path(), None).unwrap();
        serde_json::from_slice::<Value>(&result.stdout).unwrap()
    };
    assert_eq!(observe()["failed"], 1);
    let invoke = |mode: &str| {
        let result = Command::new("python3")
            .arg(&fixture)
            .arg(mode)
            .arg(root.path())
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        result
    };
    invoke("register-base");
    assert_eq!(observe()["failed"], 2);
    std::fs::write(
        root.path().join("provider-green"),
        "incremental Rust repair",
    )
    .unwrap();
    let repaired = observe();
    assert_eq!(repaired["failed"], 0);
    assert_eq!(repaired["active"], 0);
    let task = root.path().join("epics/E9999-fixture/T0999-fixture");
    let read = || {
        serde_json::from_slice::<Value>(&std::fs::read(task.join("kanban.json")).unwrap()).unwrap()
    };
    let history = read()["remoteCi"]["runHistory"].clone();
    let worker = read()["scheduler"].clone();
    assert_eq!(worker["runState"], "failed");
    assert!(history
        .as_array()
        .unwrap()
        .iter()
        .any(|run| run["runId"] == 201
            && run["checks"]
                .as_array()
                .unwrap()
                .iter()
                .any(|job| job["conclusion"] == "skipped")));
    assert!(String::from_utf8_lossy(&invoke("finalize").stdout).contains("RESULT: finalized"));
    assert_eq!(read()["remoteCi"]["activeRequests"], serde_json::json!([]));
    assert_eq!(read()["remoteCi"]["runHistory"], history);
    invoke("register-base");
    let restarted = observe();
    assert_eq!(restarted["failed"], 0);
    assert_eq!(restarted["active"], 0);
    assert_eq!(read()["remoteCi"]["runHistory"], history);
    assert_eq!(read()["scheduler"], worker);
    assert_eq!(read()["currentLane"], "Done");
    assert_eq!(read()["substate"], "Complete");
    assert!(
        String::from_utf8_lossy(&invoke("verify-no-provider").stdout)
            .contains("RESULT: close-eligible")
    );
}

#[test]
fn native_stranded_history_converges_without_base_enrollment_or_authority_changes() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/tests/fixtures/async_ci_native.py");
    for scenario in ["repair", "old-head", "release", "missing-inclusion"] {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(
            root.path().join("provider-stranded"),
            if scenario == "missing-inclusion" {
                "old-head"
            } else {
                scenario
            },
        )
        .unwrap();
        let invoke = |mode: &str| {
            let result = Command::new("python3")
                .arg(&fixture)
                .arg(mode)
                .arg(root.path())
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}{}",
                String::from_utf8_lossy(&result.stdout),
                String::from_utf8_lossy(&result.stderr)
            );
        };
        invoke("setup");
        if scenario == "missing-inclusion" {
            std::fs::write(root.path().join("comparisons.json"), "{}").unwrap();
        }
        let wrapper = root.path().join(".test-bin/pivan-harness");
        std::fs::write(
            &wrapper,
            format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
        )
        .unwrap();
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
        let task = root.path().join("epics/E9999-fixture/T0999-fixture");
        let read = || {
            serde_json::from_slice::<Value>(&std::fs::read(task.join("kanban.json")).unwrap())
                .unwrap()
        };
        let before = read();
        let snapshot = query_remote_ci_monitor_snapshot(RemoteCiMonitorStartRequest {
            workspace_root: root.path().display().to_string(),
            interval_ms: None,
        });
        let projected = serde_json::to_value(snapshot).unwrap();
        assert_eq!(
            projected["active"],
            if scenario == "missing-inclusion" {
                1
            } else {
                0
            }
        );
        assert_eq!(
            projected["failed"],
            if scenario == "missing-inclusion" {
                1
            } else {
                0
            }
        );
        let after = read();
        for key in [
            "scheduler",
            "currentLane",
            "substate",
            "hitlGates",
            "historicalExecutionEvidence",
            "repositories",
        ] {
            assert_eq!(after[key], before[key]);
        }
        assert!(after["remoteCi"]["runHistory"]
            .as_array()
            .unwrap()
            .contains(&before["remoteCi"]["runHistory"][0]));
        if scenario == "missing-inclusion" {
            assert!(
                after["remoteCi"]["activeRequests"][0]["lastObservation"]["error"]
                    .as_str()
                    .unwrap()
                    .contains("stranded CI")
            );
        } else {
            invoke("register-feature");
            let restarted = run_remote_ci_observer(root.path(), None).unwrap();
            let result: Value = serde_json::from_slice(&restarted.stdout).unwrap();
            assert_eq!(result["active"], 0);
            assert_eq!(result["changed"], 0);
            assert_eq!(read(), after);
        }
    }
}

#[test]
fn native_renamed_ci_outcome_retires_exact_incident_and_keeps_unrelated_alarm() {
    use std::os::unix::fs::PermissionsExt;
    let fixtures =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/tests/fixtures");
    for route in ["feature-only", "main-only"] {
        let root = tempfile::tempdir().unwrap();
        let setup = Command::new("python3")
            .arg(fixtures.join("outcome_ci.py"))
            .arg("--setup")
            .arg(root.path())
            .arg(route)
            .output()
            .unwrap();
        assert!(
            setup.status.success(),
            "{}",
            String::from_utf8_lossy(&setup.stderr)
        );
        let wrapper = root.path().join(".test-bin/pivan-harness");
        std::fs::write(
            &wrapper,
            format!(
                "#!/bin/sh\nexec python3 '{}' --harness \"$@\"\n",
                fixtures.join("real_ci_incidents.py").display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = root
            .path()
            .join("epics/E0011-family-adventure-books/T0010-incident/kanban.json");
        let read = || serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap();
        let before = read();
        let snapshot = query_remote_ci_monitor_snapshot(RemoteCiMonitorStartRequest {
            workspace_root: root.path().display().to_string(),
            interval_ms: None,
        });
        let projected = serde_json::to_value(snapshot).unwrap();
        assert_eq!(projected["active"], 1);
        assert_eq!(projected["failed"], 1);
        assert_eq!(projected["resolved"], 1);
        let after = read();
        for (key, value) in before.as_object().unwrap() {
            if key != "remoteCi" {
                assert_eq!(&after[key], value);
            }
        }
        assert_eq!(
            after["remoteCi"]["activeRequests"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            after["remoteCi"]["activeRequests"][0]["requestId"],
            before["remoteCi"]["activeRequests"][1]["requestId"]
        );
        assert!(after["remoteCi"]["runHistory"]
            .as_array()
            .unwrap()
            .contains(&before["remoteCi"]["runHistory"][0]));
        let target = "E0011-T0010-codexa-bh-family-adventure-books-feature-6c81892e00b9063b";
        assert!(after["remoteCi"]["runHistory"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["conclusion"] == "success"
                && h["requestIds"]
                    .as_array()
                    .unwrap()
                    .contains(&serde_json::json!(target))
                && h["checks"][0]["name"] == "Lightweight Linux quality"));
        let restarted = run_remote_ci_observer(root.path(), None).unwrap();
        let result: Value = serde_json::from_slice(&restarted.stdout).unwrap();
        assert_eq!(result["changed"], 0);
        assert_eq!(result["failed"], 1);
        assert_eq!(read(), after);
    }
}

#[test]
fn native_real_incident_replay_projects_proof_and_preserves_controls() {
    assert_native_incident_replay(
        "real_ci_incidents.py",
        &["T1223", "T1239", "T1242", "T1244", "T1245"],
        5,
    );
}

#[test]
fn native_current_cohort_replay_preserves_each_contract_and_controls() {
    assert_native_incident_replay("current_ci_cohort.py", &["T1239", "T1249", "T1251"], 4);
}

#[test]
fn native_successful_reruns_preserve_attempts_and_each_immutable_contract() {
    assert_native_incident_replay("successful_reruns.py", &["T1368", "T1372"], 3);
}

#[test]
fn native_transient_adverse_replay_preserves_receipts_across_restart() {
    assert_native_incident_replay("transient_adverse.py", &["T1368", "T1372", "T1569"], 4);
}

#[test]
fn native_superseded_main_alarm_recovery_preserves_unrelated_failure_and_unavailable() {
    assert_native_incident_replay_counts("superseded_main_ci.py", &["T1608"], 1, (3, 1, 2));
}

#[test]
fn native_workflow_startup_repair_preserves_unrelated_failure_and_unavailable() {
    assert_native_incident_replay_counts("workflow_startup.py", &["T1378"], 1, (3, 1, 2));
}

fn assert_native_incident_replay(fixture_name: &str, ids: &[&str], resolved: u64) {
    assert_native_incident_replay_counts(fixture_name, ids, resolved, (0, 0, 0));
}

fn assert_native_incident_replay_counts(
    fixture_name: &str,
    ids: &[&str],
    resolved: u64,
    (active, failed, unavailable): (u64, u64, u64),
) {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let fixture_root =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/tests/fixtures");
    let fixture = fixture_root.join(fixture_name);
    let provider = fixture_root.join("real_ci_incidents.py");
    let setup = Command::new("python3")
        .arg(&fixture)
        .arg("--setup")
        .arg(root.path())
        .output()
        .unwrap();
    assert!(
        setup.status.success(),
        "{}",
        String::from_utf8_lossy(&setup.stderr)
    );
    let wrapper = root.path().join(".test-bin/pivan-harness");
    std::fs::write(
        &wrapper,
        format!(
            "#!/bin/sh\nexec python3 '{}' --harness \"$@\"\n",
            provider.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
    let read = |id: &str| {
        std::fs::read(
            root.path()
                .join(format!("epics/E0005-pivan/{id}-incident/kanban.json")),
        )
        .unwrap()
    };
    let before: Vec<Value> = ids
        .iter()
        .map(|id| serde_json::from_slice(&read(id)).unwrap())
        .collect();
    let snapshot = query_remote_ci_monitor_snapshot(RemoteCiMonitorStartRequest {
        workspace_root: root.path().display().to_string(),
        interval_ms: None,
    });
    let projected = serde_json::to_value(snapshot).unwrap();
    assert_eq!(projected["active"], active);
    assert_eq!(projected["failed"], failed);
    assert_eq!(projected["unavailable"], unavailable);
    assert_eq!(projected["resolved"], resolved);
    let settled: Vec<Vec<u8>> = ids.iter().map(|id| read(id)).collect();
    for (original, bytes) in before.iter().zip(&settled) {
        let after: Value = serde_json::from_slice(bytes).unwrap();
        for (key, value) in original.as_object().unwrap() {
            if key != "remoteCi" {
                assert_eq!(&after[key], value);
            }
        }
        assert!(after["remoteCi"]["activeRequests"]
            .as_array()
            .unwrap()
            .is_empty());
        for request in original["remoteCi"]["activeRequests"].as_array().unwrap() {
            assert!(after["remoteCi"]["runHistory"]
                .as_array()
                .unwrap()
                .iter()
                .any(|receipt| {
                    receipt["conclusion"] == "success"
                        && receipt["requestIds"]
                            .as_array()
                            .unwrap()
                            .contains(&request["requestId"])
                }));
        }
        for receipt in original["remoteCi"]["runHistory"].as_array().unwrap() {
            let mut expected = receipt.clone();
            expected.as_object_mut().unwrap().remove("requestIds");
            assert!(after["remoteCi"]["runHistory"]
                .as_array()
                .unwrap()
                .iter()
                .any(|item| {
                    let mut actual = item.clone();
                    actual.as_object_mut().unwrap().remove("requestIds");
                    actual == expected
                }));
        }
    }
    let restarted = run_remote_ci_observer(root.path(), None).unwrap();
    let result: Value = serde_json::from_slice(&restarted.stdout).unwrap();
    assert_eq!(result["active"], active);
    assert_eq!(result["failed"], failed);
    assert_eq!(result["unavailable"], unavailable);
    assert_eq!(result["resolved"], 0);
    assert_eq!(result["changed"], 0);
    for (id, bytes) in ids.iter().zip(settled) {
        assert_eq!(read(id), bytes);
    }
    let calls = std::fs::read_to_string(root.path().join("harness-invocations.jsonl")).unwrap();
    assert!(!calls.contains("execute-delegation"));
}

#[test]
fn native_observer_reuses_details_across_processes_and_invalidates_reruns() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir().unwrap();
    let bin = root.path().join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tools/pivan-harness/tests/fixtures/observer_reuse_native.py");
    let wrapper = bin.join("pivan-harness");
    std::fs::write(
        &wrapper,
        format!("#!/bin/sh\nexec python3 '{}' \"$@\"\n", fixture.display()),
    )
    .unwrap();
    std::fs::set_permissions(&wrapper, std::fs::Permissions::from_mode(0o755)).unwrap();
    let observe = || {
        let result = run_remote_ci_observer(root.path(), None).unwrap();
        let counts: Value = serde_json::from_slice(&result.stdout).unwrap();
        let proof: Value = serde_json::from_slice(
            &std::fs::read(root.path().join("tmp/provider-proof.json")).unwrap(),
        )
        .unwrap();
        (counts, proof)
    };
    let (cold, proof) = observe();
    assert_eq!(cold["failed"], 5);
    assert_eq!(proof["details"], 2);
    let (warm, proof) = observe();
    assert_eq!(warm["failed"], 5);
    assert_eq!(warm["changed"], 0);
    assert_eq!(proof["details"], 0);
    assert_eq!(proof["lists"], 2);
    std::fs::write(root.path().join("rerun"), "same-ID attempt 2").unwrap();
    let (rerun, proof) = observe();
    assert_eq!(rerun["failed"], 5);
    // Current attempt details and original adverse association, once per repo.
    assert_eq!(proof["details"], 4);
    std::fs::write(root.path().join("repair"), "distinct successful repair").unwrap();
    let (repaired, _) = observe();
    assert_eq!(repaired["resolved"], 5);
    assert_eq!(repaired["failed"], 0);
    let retained: Value = serde_json::from_slice(
        &std::fs::read(
            root.path()
                .join("epics/E0005-fixture/T0001-fixture/kanban.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert!(retained["remoteCi"]["runHistory"]
        .as_array()
        .unwrap()
        .iter()
        .any(|run| run["conclusion"] == "failure"));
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
