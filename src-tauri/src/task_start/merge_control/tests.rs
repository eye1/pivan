use super::*;
#[test]
fn native_chat_origin_is_required_and_outcomes_are_not_replayed() {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let runtime = root.join("runtime");
    std::fs::create_dir(&runtime).unwrap();
    write(
        &runtime.join("task-start-protocol.json"),
        &json!({"taskStart":1}),
    )
    .unwrap();
    let task = root.join("epics/E0005-fixture/T1230-fixture");
    std::fs::create_dir_all(&task).unwrap();
    let bin = root.join(".test-bin");
    std::fs::create_dir(&bin).unwrap();
    let helper = bin.join("pivan-harness");
    std::fs::write(&helper, r#"#!/usr/bin/env python3
import json, pathlib, sys
r=json.load(sys.stdin)
p=r['payload']
assert r['operation']=='remote-ci.merge-control'
assert p['origin']=='chat' and len(p['messageId'])==64
with pathlib.Path(r['workspace'],'calls').open('a') as f: f.write(p['action']+'\n')
v=dict(taskPath=p['taskPath'],requestId=p['requestId'],headSha=p['expectedHead'],state='revoked',message='legacy control revoked',generation=1,inFlight=False)
print(json.dumps(dict(version=1,id=r['id'],operation=r['operation'],ok=True,result=v,effects=['merge-delegation-control'],error=None)))
"#).unwrap();
    std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o755)).unwrap();
    let mut channel =
        Channel::provision(&root.join("channels"), &root, "rpc", None, None, &runtime)
            .unwrap()
            .unwrap();
    let stat = std::fs::metadata(&task).unwrap();
    let mut payload = json!({"mergeControl":1,"id":"a".repeat(64),"operatorMessageId":"f".repeat(64),
            "target":task,"targetIdentity":format!("{}:{}",stat.dev(),stat.ino()),"requestId":"exact",
            "action":"revoke","expectedHead":"head","baseBranch":"main","generation":"0"});
    let write_request = |channel: &Channel, payload: &serde_json::Value| {
        write(
            &channel.directory.join(format!(
                "merge-request-{}.json",
                payload["id"].as_str().unwrap()
            )),
            payload,
        )
        .unwrap();
    };
    write_request(&channel, &payload);
    channel.reconcile_merge_controls(&root).unwrap();
    assert!(!root.join("calls").exists());
    let refused = read(
        &channel
            .directory
            .join(format!("merge-outcome-{}.json", "a".repeat(64))),
    )
    .unwrap();
    assert_eq!(refused["status"], "refused-or-unknown");
    channel
        .operator_input("Delegate this exact PR/head/base merge")
        .unwrap();
    payload["id"] = json!("b".repeat(64));
    payload["operatorMessageId"] = json!(channel.messages.last().unwrap());
    write_request(&channel, &payload);
    channel.reconcile_merge_controls(&root).unwrap();
    let ack = read(
        &channel
            .directory
            .join(format!("merge-outcome-{}.json", "b".repeat(64))),
    )
    .unwrap();
    assert_eq!(ack["status"], "acknowledged");
    channel.reconcile_merge_controls(&root).unwrap();
    assert_eq!(
        std::fs::read_to_string(root.join("calls")).unwrap(),
        "revoke\n"
    );
    payload["id"] = json!("d".repeat(64));
    payload["action"] = json!("grant");
    write_request(&channel, &payload);
    channel.reconcile_merge_controls(&root).unwrap();
    let refused = read(
        &channel
            .directory
            .join(format!("merge-outcome-{}.json", "d".repeat(64))),
    )
    .unwrap();
    assert!(refused["message"].as_str().unwrap().contains("retired"));
    assert_eq!(
        std::fs::read_to_string(root.join("calls")).unwrap(),
        "revoke\n"
    );
    channel.invalidate();
    payload["id"] = json!("c".repeat(64));
    payload["action"] = json!("revoke");
    write_request(&channel, &payload);
    channel.reconcile_merge_controls(&root).unwrap();
    assert_eq!(
        std::fs::read_to_string(root.join("calls")).unwrap(),
        "revoke\n"
    );
}

#[test]
fn wire_rejects_unknown_fields_and_missing_identity() {
    assert!(serde_json::from_value::<Request>(json!({"mergeControl":1,"action":"grant"})).is_err());
}
