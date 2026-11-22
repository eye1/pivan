use super::PendingPublicationRequest;
use serde_json::Value;

#[test]
fn pending_evidence_is_strict_and_origin_bound_not_a_receipt() {
    let raw: Value = serde_json::from_str(r#"{"schemaVersion":1,"type":"task-publication-pending",
            "requestId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","origin":"origin","workspaceRoot":"/fixture",
            "taskIdentity":[1,2],"result":{"commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
            "failure":"original push refused"}"#).unwrap();
    let request: PendingPublicationRequest = serde_json::from_value(raw.clone()).unwrap();
    assert!(request.matches_origin("origin", "/fixture"));
    assert!(!request.matches_origin("foreign", "/fixture"));
    assert!(!request.matches_origin("origin", "/other"));
    let mut extra = raw.clone();
    extra["published"] = Value::Bool(true);
    assert!(serde_json::from_value::<PendingPublicationRequest>(extra).is_err());
    let mut mismatched = raw;
    mismatched["result"]["commit"] = Value::String("b".repeat(40));
    let request: PendingPublicationRequest = serde_json::from_value(mismatched).unwrap();
    assert!(!request.matches_origin("origin", "/fixture"));
}
