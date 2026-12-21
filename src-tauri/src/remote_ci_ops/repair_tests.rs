use super::*;
use crate::transport::ci_monitor::remote_ci_repair_task;
use serde_json::json;
use std::os::unix::fs::PermissionsExt;

#[test]
fn repair_inspection_uses_exact_typed_read_and_rejects_incompatible_effects() {
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join(".test-bin")).unwrap();
    let script = root.path().join(".test-bin/pivan-harness");
    std::fs::write(&script, r#"#!/usr/bin/env python3
import json, pathlib, sys
r = json.load(sys.stdin)
assert sys.argv[1:] == ['app']
assert r['operation'] == 'remote-ci.repair-inspect'
assert r['payload'] == dict(runLocator='exact-protected-run')
result = dict(runId=42, attempt=2, headSha='a'*40, scope='protected-run-v2', selection='complete-run', epics=[], availableEpics=[], destinationDiagnostics=[], failures=[dict(jobId=7, name='tests', jobUrl='https://github.com/example/source/actions/runs/42/job/7', conclusion='failure'), dict(jobId=8, name='Required CI', jobUrl='https://github.com/example/source/actions/runs/42/job/8', conclusion='failure')])
if pathlib.Path('no-jobs').exists():
    result['failures'] = []
    result['runFailure'] = dict(kind='no-jobs', status='completed', conclusion='failure', runUrl='https://github.com/example/source/actions/runs/42', cause=None)
    result['selection'] = json.dumps(dict(result, repository='example/source'))
if pathlib.Path('routing-skew').exists():
    del result['destinationDiagnostics']
if pathlib.Path('legacy').exists():
    del result['scope']
    del result['selection']
    result['failures'][0]['selection'] = 'old-job'
effects = ['exact-task-publication'] if pathlib.Path('skew').exists() else []
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=result,effects=effects,error=None)))
"#).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let payload = json!({"runLocator":"exact-protected-run"});
    let inspected = inspect_repair(root.path(), &payload).unwrap();
    assert_eq!(inspected["failures"][0]["jobId"], 7);
    assert_eq!(inspected["failures"][1]["name"], "Required CI");
    assert_eq!(inspected["selection"], "complete-run");
    assert_eq!(inspected["destinationDiagnostics"], json!([]));
    std::fs::write(root.path().join("routing-skew"), "old-contract").unwrap();
    assert!(inspect_repair(root.path(), &payload).is_err());
    std::fs::remove_file(root.path().join("routing-skew")).unwrap();
    std::fs::write(root.path().join("no-jobs"), "complete-empty").unwrap();
    let empty = inspect_repair(root.path(), &payload).unwrap();
    assert_eq!(empty["failures"], json!([]));
    assert_eq!(empty["runFailure"]["kind"], "no-jobs");
    std::fs::remove_file(root.path().join("no-jobs")).unwrap();
    std::fs::write(root.path().join("legacy"), "old-job-output").unwrap();
    assert!(inspect_repair(root.path(), &payload).is_err());
    std::fs::remove_file(root.path().join("legacy")).unwrap();
    std::fs::write(root.path().join("skew"), "incompatible").unwrap();
    assert!(inspect_repair(root.path(), &payload)
        .unwrap_err()
        .contains("effects"));
    assert!(!root.path().join("epics").exists());
}

#[test]
fn repair_gesture_rejects_missing_selection_or_unknown_intent_before_effects() {
    let _env = crate::test_support::env_guard();
    let root = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    let _workspace = crate::test_support::IsolatedWorkspaceRootGuard::set(root.path(), home.path());
    for (action, selection) in [
        ("create-and-start", None),
        ("fallback-session", Some("unverified".to_string())),
    ] {
        let error = tauri::async_runtime::block_on(remote_ci_repair_task(
            None,
            None,
            Some("exact-protected-run".into()),
            Some("/exact/epic".into()),
            action.into(),
            selection,
        ))
        .unwrap_err();
        assert!(
            error.contains("complete failed run") || error.contains("Unsupported"),
            "{error}"
        );
    }
    for action in ["inspect", "create-only", "create-and-start"] {
        let error = tauri::async_runtime::block_on(remote_ci_repair_task(
            Some("/exact/original".into()),
            Some("legacy-feature".into()),
            None,
            None,
            action.into(),
            Some("old-feature-selection".into()),
        ))
        .unwrap_err();
        assert!(error.contains("retired"), "{error}");
    }
    assert!(!root.path().join("epics").exists());
}
