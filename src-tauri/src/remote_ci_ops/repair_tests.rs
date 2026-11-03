use super::*;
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
assert r['payload'] == dict(taskPath='/exact/original', requestId='selected')
result = dict(runId=42, attempt=2, headSha='a'*40, failures=[dict(jobId=7, name='tests', selection='exact')])
effects = ['exact-task-publication'] if pathlib.Path('skew').exists() else []
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=result,effects=effects,error=None)))
"#).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let payload = json!({"taskPath":"/exact/original","requestId":"selected"});
    let inspected = inspect_repair(root.path(), &payload).unwrap();
    assert_eq!(inspected["failures"][0]["jobId"], 7);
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
        let error = tauri::async_runtime::block_on(crate::transport::remote_ci_repair_task(
            "/exact/original".into(),
            "selected".into(),
            action.into(),
            selection,
        ))
        .unwrap_err();
        assert!(
            error.contains("select") || error.contains("Unsupported"),
            "{error}"
        );
    }
    assert!(!root.path().join("epics").exists());
}
