use super::*;
#[test]
fn invalid_provenance_partial_intervals_and_ambiguous_scope_stay_unavailable() {
    let message = |ts: Value| {
        record(
            &serde_json::json!({"type":"message", "message":{"timestamp":ts}}),
            true,
        )
    };
    for ts in [
        Value::Null,
        serde_json::json!(-1),
        serde_json::json!(1e100),
        serde_json::json!("1000"),
    ] {
        assert_eq!(message(ts)["ts"], Value::Null);
    }
    assert_eq!(
        derive(&[message(serde_json::json!(1000))], None, true)["activityCount"],
        1
    );
    let zero = derive(
        &[
            message(serde_json::json!(1000)),
            message(serde_json::json!(1000)),
        ],
        None,
        true,
    );
    assert_eq!(zero["complete"], true);
    assert_eq!(zero["startMs"], zero["endMs"]);
    for records in [
        vec![
            message(serde_json::json!(2000)),
            message(serde_json::json!(1000)),
            message(serde_json::json!(3000)),
        ],
        vec![serde_json::json!({"id":"a","parentId":"missing","ts":1000})],
        vec![serde_json::json!({"id":"a","parentId":"a","ts":1000})],
        vec![
            serde_json::json!({"id":"a","parentId":null,"ts":1000}),
            serde_json::json!({"id":"a","parentId":"a","ts":2000}),
        ],
    ] {
        assert_eq!(derive(&records, None, true)["complete"], false);
    }
    assert_eq!(derive(&[], Some("missing"), false)["complete"], false);
}
