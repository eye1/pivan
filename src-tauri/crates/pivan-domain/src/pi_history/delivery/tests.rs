use super::*;

#[test]
fn parses_items_without_reordering_them() {
    let raw_event = r#"{"version":1,"type":"session.idle","id":"one","time":"2026-12-21T20:04:00Z","source":{"taskId":"","creatorRequestId":"r1","sessionId":"7","role":"planning"},"payload":{"lane":null,"endedWith":"stop","lastResponse":"","truncated":false,"transcript":"/one.jsonl"}}"#;
    let raw_message = r#"{"text":"Questionnaire answers:\n- Scope: minimal\n\nAdditional comments:\n- Not an answer"}"#;
    let direction = "Message from session 31 (direction only, not operator consent):";
    let event = "Session event from a delegated creator (planning, session 7):";
    let header = SESSION_DELIVERY_HEADER;
    let prompt = format!("{header}\n{direction}\n{raw_message}\n\n{event}\n{raw_event}\n");
    assert_eq!(
        serde_json::to_value(parse(&prompt).unwrap()).unwrap(),
        serde_json::json!({"inputs": [
            {"kind":"message", "sender":"31", "decision":false,
             "text":"Questionnaire answers:\n- Scope: minimal\n\nAdditional comments:\n- Not an answer",
             "answers":["Scope: minimal"], "raw": raw_message},
            {"kind":"event", "id":"one", "time":"2026-12-21T20:04:00Z", "task":"", "taskId":"",
             "role":"planning", "creatorRequestId":"r1", "sessionId":"7", "lane":null,
             "endedWith":"stop", "reply":"", "truncated":false, "transcript":"/one.jsonl", "raw":raw_event},
        ]})
    );
}

#[test]
fn malformed_items_do_not_project_partial_deliveries() {
    let heading = "Operator decision via coordinator test:";
    let valid = r#"{"text":"Ready"}"#;
    for invalid in [
        "",
        "not JSON",
        r#"{"unknown":"Ready"}"#,
        r#"{"text":false}"#,
    ] {
        assert!(parse(&format!(
            "{SESSION_DELIVERY_HEADER}\n{heading}\n{valid}\n\n{heading}\n{invalid}\n"
        ))
        .is_none());
    }
    assert!(parse(SESSION_DELIVERY_HEADER).is_none());
    assert!(parse(&format!("ordinary prompt\n{heading}\n{valid}")).is_none());
}

#[test]
fn a_duty_decision_reads_the_same_under_its_current_and_earlier_header() {
    for heading in [
        "Operator decision via duty session S:",
        "Decision from duty session S:",
    ] {
        let prompt = format!("{SESSION_DELIVERY_HEADER}\n{heading}\n{{\"text\":\"Ready\"}}\n");
        let parsed = parse(&prompt).unwrap();
        assert!(
            matches!(
                &parsed.inputs[..],
                [SessionInput::Message { sender, decision: true, duty: true, .. }] if sender == "S"
            ),
            "{heading}"
        );
    }
}
