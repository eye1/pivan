use super::*;
use serde_json::json;

fn response(command: &str, success: bool) -> Value {
    json!({"type":"response","command":command,"success":success,"data":{"cancelled":false}})
}

#[test]
fn only_newest_successful_identity_response_renews() {
    let mut renewal = Renewal::default();
    assert_eq!(
        renewal.settled(&response("fork", true)),
        None,
        "unsolicited"
    );
    renewal.sent("fork");
    assert_eq!(
        renewal.settled(&json!({"type":"response","command":"get_state","success":true})),
        None
    );
    assert_eq!(renewal.settled(&response("fork", true)), Some((1, true)));
    renewal.sent("fork");
    renewal.sent("new_session");
    assert_eq!(
        renewal.settled(&response("fork", true)),
        None,
        "superseded generation"
    );
    assert_eq!(
        renewal.settled(&response("new_session", true)),
        Some((3, true))
    );
    assert!(renewal.is_current(3));
    renewal.sent("switch_session");
    assert!(
        !renewal.is_current(3),
        "a newer command fences older renewals"
    );
    assert_eq!(
        renewal.settled(&response("switch_session", false)),
        Some((4, false)),
        "a refused command settles without renewing"
    );
    renewal.sent("clone");
    assert_eq!(renewal.settled(&response("fork", true)), None, "mismatch");
    assert_eq!(
        renewal.settled(&response("clone", true)),
        None,
        "cleared after mismatch"
    );
}
