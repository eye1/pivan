use super::*;

const ID: &str = "pivan-reload-models-test-123";

fn commands(commands: Value) -> Value {
    serde_json::json!({"type":"response", "command":"get_commands", "id":ID, "success":true,
        "data":{"commands":commands}})
}

#[test]
fn reload_requires_a_positive_extension_probe_before_any_prompt() {
    assert_eq!(
        probe(&serde_json::json!({"id":ID})).unwrap(),
        serde_json::json!({"type":"get_commands", "id":ID})
    );
    assert!(probe(&serde_json::json!({"id":"pivan-reload-models-no\nmore"})).is_err());

    for entries in [
        serde_json::json!([]),
        serde_json::json!([{"name":COMMAND,"source":"prompt"}]),
        serde_json::json!([{"name":COMMAND,"source":"extension","sourceInfo":{"path":"/other.ts"}}]),
    ] {
        assert_eq!(
            observe(&commands(entries)),
            Some(ReloadEvent::Complete {
                id: ID.into(),
                error: Some("Model refresh is unavailable in this session."),
            })
        );
    }

    let available = commands(serde_json::json!([{"name":COMMAND,"source":"extension",
        "sourceInfo":{"path":"/pivan/pivanReloadModels.ts"}}]));
    assert_eq!(
        observe(&available),
        Some(ReloadEvent::Dispatch {
            id: ID.into(),
            prompt: serde_json::json!({"type":"prompt", "id":ID, "message":format!("/{COMMAND} {ID}")}),
        })
    );
}

#[test]
fn reload_is_not_an_operator_prompt_or_generic_notification() {
    let ack = serde_json::json!({"type":"response", "command":"prompt", "id":ID, "success":true,
        "data":{"disposition":"handled"}});
    assert_eq!(observe(&ack), Some(ReloadEvent::Skip));
    let status = |text| serde_json::json!({"type":"extension_ui_request", "method":"setStatus", "statusKey":ID, "statusText":text});
    assert_eq!(
        observe(&status("failed")),
        Some(ReloadEvent::Complete {
            id: ID.into(),
            error: Some("Pi could not refresh model choices.")
        })
    );
    assert_eq!(
        observe(&status("ok")),
        Some(ReloadEvent::Complete {
            id: ID.into(),
            error: None
        })
    );
    let ordinary_status = serde_json::json!({"type":"extension_ui_request", "method":"setStatus", "statusKey":"normal", "statusText":"ok"});
    assert_eq!(observe(&ordinary_status), None);
}
