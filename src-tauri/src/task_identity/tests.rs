use super::*;
use pivan_domain::task::identity::valid_task_id;

#[test]
fn shared_identity_contract_and_runtime_preflight() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/task-id-contract-v1.json"
    ))
    .unwrap();
    for value in fixture["valid"].as_array().unwrap() {
        assert!(valid_task_id(value.as_str().unwrap()));
    }
    for value in fixture["invalid"].as_array().unwrap() {
        assert!(!valid_task_id(value.as_str().unwrap()));
    }
    let temporary = tempfile::tempdir().unwrap();
    assert!(!runtime_supports_ids(temporary.path()));
    fs::write(
        temporary.path().join("task-identity-protocol.json"),
        include_str!("../../../tools/pivan-harness/runtime/task-identity-protocol.json"),
    )
    .unwrap();
    assert!(runtime_supports_ids(temporary.path()));
}

#[test]
fn strict_ascii_identity_boundaries() {
    for id in ["T0001", "T0099", "T0100", "T0999", "T1000", "T9999"] {
        assert!(valid_task_id(id), "{id}");
    }
    for id in [
        "T001",
        "T0000",
        "T10000",
        "T０００１",
        "T0001\n",
        "T0001junk",
        "",
    ] {
        assert!(!valid_task_id(id), "{id}");
    }
    assert_eq!(
        task_parts("T1000-valid-task"),
        Some(("T1000", "valid-task"))
    );
    assert!(task_parts("T1000-../escape").is_none());
}
