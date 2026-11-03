use super::*;
use std::os::unix::fs::PermissionsExt;

#[test]
fn repair_start_requires_live_native_intent_and_consumes_before_helper_commitment() {
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join(".test-bin")).unwrap();
    let script = root.path().join(".test-bin/pivan-harness");
    std::fs::write(&script, r#"#!/usr/bin/env python3
import json, pathlib, sys
r=json.load(sys.stdin)
assert r['operation']=='remote-ci.repair-start'
p=r['payload']
with pathlib.Path('commits').open('a') as f: f.write('once\n')
result=dict(status='committed',taskPath=p['taskPath'],rpcSessionId=p['rpcSessionId'],sessionPath=p['sessionPath'])
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=result,effects=['repair-start-commitment'],error=None)))
"#).unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let target = root
        .path()
        .join("epics/E9999-fixture/T0002-repair")
        .display()
        .to_string();
    let key = "a".repeat(64);
    let begin = || begin_repair(root.path(), &key, &target, "rpc", "/exact/session");
    assert!(begin().unwrap_err().contains("No live native"));
    assert!(!root.path().join("commits").exists());
    let published = json!({"key":key,"taskPath":target,"publication":{"state":"published"},"start":{"state":"authorized"}});
    capture_repair(root.path(), &published).unwrap();
    assert!(capture_repair(root.path(), &published).is_err());
    begin().unwrap();
    assert!(begin().unwrap_err().contains("No live native"));
    assert_eq!(
        std::fs::read_to_string(root.path().join("commits")).unwrap(),
        "once\n"
    );
}
