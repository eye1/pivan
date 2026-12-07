use super::*;

fn escalation() -> Model {
    Model {
        provider: "fixture".into(),
        id: "strong".into(),
    }
}

#[test]
fn uses_the_manual_resume_input_literally() {
    let source = include_str!("../../../src/shared/piResumeContinue.ts");
    assert!(source.contains(&format!(
        "export const RESUME_CONTINUE_INPUT = {CONTINUE_INPUT:?};"
    )));
}

#[test]
fn default_is_off_and_cap_and_escalation_reset_only_on_operator_input() {
    assert!(!Settings::default().enabled());
    let settings = Settings {
        cap: 1,
        escalation_model: Some(escalation()),
    };
    assert!(settings.enabled());
    assert!(Settings {
        cap: 11,
        ..settings.clone()
    }
    .validate()
    .is_err());
    let mut window = Continuation::default();
    assert_eq!(window.decision(&settings), Decision::Continue);
    window.sent(false);
    assert_eq!(window.decision(&settings), Decision::Escalate(escalation()));
    window.sent(true);
    assert_eq!(window.decision(&settings), Decision::Stop);
    assert_eq!(window.count, 2);
    window.own_prompt = Some("internal".into());
    assert!(window.command(&json!({"type":"prompt", "id":"internal"})));
    assert!(!window.command(&json!({"type":"prompt", "id":"app-generated"})));
    assert_eq!(window.decision(&settings), Decision::Stop);
    window.operator_input();
    assert_eq!(window.count, 0);
    assert_eq!(window.decision(&settings), Decision::Continue);
    assert_eq!(
        window.decision(&Settings { cap: 0, ..settings }),
        Decision::Escalate(escalation())
    );
}

#[test]
fn only_an_active_healthy_unaborted_settlement_is_consumed_once() {
    let settle = json!({"type":"agent_settled", "aborted":false});
    let start = json!({"type":"agent_start"});
    let mut turn = Turn::default();
    turn.observe(&settle, true);
    assert!(!turn.take_ready());
    turn.observe(&start, true);
    turn.observe(&json!({"type":"message_end","message":{"role":"assistant","content":[{"text":"Ordinary final text."}]}}), true);
    turn.observe(&settle, true);
    assert!(turn.take_ready());
    turn.observe(&settle, true);
    assert!(!turn.take_ready());

    for event in [
        json!({"type":"ui_prompt_start"}),
        json!({"type":"error"}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error"}}),
        json!({"type":"message_end","message":{"role":"assistant","content":[{"text":"{\"type\":\"pivan-questionnaire\"}"}]}}),
    ] {
        let mut turn = Turn::default();
        turn.observe(&start, true);
        turn.observe(&event, true);
        turn.observe(&settle, true);
        assert!(!turn.take_ready(), "{event}");
    }
    for (event, healthy) in [
        (json!({"type":"agent_settled","aborted":true}), true),
        (settle, false),
    ] {
        turn.observe(&start, true);
        turn.observe(&event, healthy);
        assert!(!turn.take_ready());
    }
}

#[test]
fn a_dialog_opened_after_settlement_excludes_a_pending_continuation() {
    let mut turn = Turn::default();
    turn.observe(&json!({"type":"agent_start"}), true);
    turn.observe(&json!({"type":"agent_settled"}), true);
    assert!(turn.take_ready());
    turn.observe(&json!({"type":"ui_prompt_start"}), true);
    assert!(!turn.unobstructed());
}

#[test]
fn active_or_incomplete_state_never_permits_input_and_model_ack_must_match() {
    let response = json!({"command":"get_state", "success":true, "data":{
        "sessionFile":"/task/session", "isStreaming":false, "isCompacting":false,
        "pendingMessageCount":0, "model":escalation()
    }});
    assert_eq!(idle_model(&response, "/task/session"), Some(escalation()));
    assert!(idle_model(&response, "/different/session").is_none());
    for (field, unavailable) in [
        ("isStreaming", json!(true)),
        ("isCompacting", json!(true)),
        ("pendingMessageCount", json!(1)),
        ("pendingMessageCount", Value::Null),
        ("model", Value::Null),
    ] {
        let mut active = response.clone();
        active["data"][field] = unavailable;
        assert!(idle_model(&active, "/task/session").is_none(), "{field}");
    }
    let mut ack = json!({"command":"set_model", "success":true, "data":escalation()});
    assert!(escalation_failure(&ack, &escalation()).is_none());
    ack["success"] = json!(false);
    assert!(escalation_failure(&ack, &escalation())
        .unwrap()
        .contains("model is unavailable"));
    ack["success"] = json!(true);
    ack["data"]["id"] = json!("wrong-model");
    assert!(escalation_failure(&ack, &escalation()).is_some());
}

#[test]
fn operator_input_retires_both_pending_rpc_stages() {
    let mut window = Continuation::default();
    for (command, stage) in [
        ("prompt", Stage::Probe),
        ("follow_up", Stage::Escalation(escalation())),
        ("steer", Stage::Probe),
        ("abort", Stage::Probe),
    ] {
        window.pending = Some(Pending {
            id: "stale".into(),
            task: "/task".into(),
            history: "/task/session".into(),
            settings: Settings {
                cap: 1,
                escalation_model: None,
            },
            stage,
        });
        window.command(&json!({"type":"get_state"}));
        assert!(window.pending.is_some());
        window.command(&json!({"type":command}));
        assert!(window.pending.is_none(), "{command}");
    }
}
