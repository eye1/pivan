use super::*;

#[test]
fn a_question_stays_pending_after_settlement_until_the_next_turn() {
    let reply = serde_json::json!({"role":"assistant","content":[{"text":"{\"type\":\"pivan-questionnaire\"}"}]});
    let start = serde_json::json!({"type":"agent_start"});
    let settled = serde_json::json!({"type":"agent_settled"});
    for (name, asked, pending) in [
        (
            "ordinary final text",
            serde_json::json!({"type":"message_end","message":{"role":"assistant","content":[{"text":"Done."}]}}),
            false,
        ),
        (
            "quoted by the user",
            serde_json::json!({"type":"message_end","message":{"role":"user","content":reply["content"]}}),
            false,
        ),
        (
            "reply message",
            serde_json::json!({"type":"message_end","message":reply}),
            true,
        ),
        (
            "turn end",
            serde_json::json!({"type":"turn_end","message":reply}),
            true,
        ),
        (
            "last assistant message of the run",
            serde_json::json!({"type":"agent_end","messages":[reply, {"role":"toolResult"}]}),
            true,
        ),
        (
            "dialog",
            serde_json::json!({"type":"ui_prompt_start"}),
            true,
        ),
    ] {
        let mut question = InputQuestion::default();
        for event in [&start, &asked, &settled] {
            question.observe(event);
        }
        assert_eq!(question.pending(), pending, "{name}");
        question.observe(&start);
        assert!(!question.pending(), "next turn: {name}");
    }
}

#[test]
fn a_dialog_closes_and_a_repeated_start_keeps_the_question() {
    let mut question = InputQuestion::default();
    for (name, event, pending) in [
        ("start", "agent_start", false),
        ("dialog opened", "ui_prompt_start", true),
        ("repeated start within the turn", "agent_start", true),
        ("dialog closed", "ui_prompt_end", false),
        ("settled", "agent_settled", false),
        ("dialog opened after settlement", "ui_prompt_start", true),
    ] {
        question.observe(&serde_json::json!({"type":event}));
        assert_eq!(question.pending(), pending, "{name}");
    }
}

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
