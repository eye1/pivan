use super::*;
use serde_json::json;

fn response(command: &str, success: bool) -> Value {
    json!({"type":"response","command":command,"success":success,"data":{"cancelled":false}})
}

#[test]
fn only_newest_successful_identity_response_renews() {
    let mut renewal = Renewal::default();
    assert_eq!(
        renewal.confirmed(&response("fork", true)),
        None,
        "unsolicited"
    );
    renewal.sent("fork");
    assert_eq!(
        renewal.confirmed(&json!({"type":"response","command":"get_state","success":true})),
        None
    );
    assert_eq!(renewal.confirmed(&response("fork", true)), Some(1));
    renewal.sent("fork");
    renewal.sent("new_session");
    assert_eq!(
        renewal.confirmed(&response("fork", true)),
        None,
        "superseded generation"
    );
    assert_eq!(renewal.confirmed(&response("new_session", true)), Some(3));
    assert!(renewal.is_current(3));
    renewal.sent("switch_session");
    assert!(
        !renewal.is_current(3),
        "a newer command fences older renewals"
    );
    assert_eq!(
        renewal.confirmed(&response("switch_session", false)),
        None,
        "failure"
    );
    renewal.sent("clone");
    assert_eq!(renewal.confirmed(&response("fork", true)), None, "mismatch");
    assert_eq!(
        renewal.confirmed(&response("clone", true)),
        None,
        "cleared after mismatch"
    );
}
