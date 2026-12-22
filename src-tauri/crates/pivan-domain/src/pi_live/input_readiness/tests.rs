use super::*;

#[test]
fn active_or_incomplete_state_never_permits_input() {
    let idle = serde_json::json!({"command":"get_state", "success":true, "data":{
        "sessionFile":"/task/session", "isStreaming":false, "isCompacting":false,
        "pendingMessageCount":0, "model":{"provider":"fixture", "id":"strong"}
    }});
    for (name, history, change, expected) in [
        (
            "idle",
            "/task/session",
            None,
            Some(Model {
                provider: "fixture".into(),
                id: "strong".into(),
            }),
        ),
        ("wrong history", "/different/session", None, None),
        (
            "streaming",
            "/task/session",
            Some(("isStreaming", serde_json::json!(true))),
            None,
        ),
        (
            "compacting",
            "/task/session",
            Some(("isCompacting", serde_json::json!(true))),
            None,
        ),
        (
            "queued input",
            "/task/session",
            Some(("pendingMessageCount", serde_json::json!(1))),
            None,
        ),
        (
            "unknown queue",
            "/task/session",
            Some(("pendingMessageCount", Value::Null)),
            None,
        ),
        (
            "no model",
            "/task/session",
            Some(("model", Value::Null)),
            None,
        ),
    ] {
        let mut response = idle.clone();
        if let Some((field, value)) = change {
            response["data"][field] = value;
        }
        assert_eq!(idle_model(&response, history), expected, "{name}");
    }
}
