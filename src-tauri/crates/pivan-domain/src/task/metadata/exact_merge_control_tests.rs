use super::*;
#[test]
fn session_handoff_wire_roundtrips_without_reinterpreting_v1_extensions() {
    let value = serde_json::json!({"version":2,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"handoff",
            "origin":"task-session","messageId":null,"at":"2026-10-26T19:00:00Z",
            "session":{"rpcSessionId":"rpc","runId":"run","sessionPath":"/fixture/session.jsonl",
                "taskIdentity":"1:2","submissionId":"c".repeat(64),"pendingRefusal":"Required status check test is pending"}}]});
    let control: KanbanMergeDelegation = serde_json::from_value(value.clone()).unwrap();
    control.validate().unwrap();
    assert_eq!(serde_json::to_value(&control).unwrap(), value);
    let mut invalid = value.clone();
    invalid["version"] = serde_json::json!(1);
    assert!(serde_json::from_value::<KanbanMergeDelegation>(invalid)
        .unwrap()
        .validate()
        .is_err());
    let mut v1 = serde_json::json!({"version":1,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"grant",
            "origin":"ui","messageId":null,"at":"2026-10-07T00:00:00Z"}]});
    v1["history"][0]["session"] = serde_json::json!({"opaque": [true, null]});
    let legacy: KanbanMergeDelegation = serde_json::from_value(v1.clone()).unwrap();
    legacy.validate().unwrap();
    assert_eq!(serde_json::to_value(legacy).unwrap(), v1);
}

#[test]
fn control_roundtrips_and_rejects_unknown_generations_versions() {
    let value = serde_json::json!({"version":1,"generation":1,"headSha":"head","baseBranch":"main",
            "state":"granted","executionStartedAt":null,"history":[{"generation":1,"action":"grant",
            "origin":"ui","messageId":null,"at":"2026-10-07T00:00:00Z"}]});
    let control: KanbanMergeDelegation = serde_json::from_value(value.clone()).unwrap();
    control.validate().unwrap();
    assert_eq!(serde_json::to_value(&control).unwrap(), value);
    for (key, changed) in [
        ("version", serde_json::json!(2)),
        ("generation", serde_json::json!(2)),
        ("state", serde_json::json!("executing")),
    ] {
        let mut invalid = value.clone();
        invalid[key] = changed;
        assert!(serde_json::from_value::<KanbanMergeDelegation>(invalid)
            .unwrap()
            .validate()
            .is_err());
    }
}
