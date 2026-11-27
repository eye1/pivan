use super::*;

#[path = "fixture.rs"]
mod fixture;

fn input(live: &mut SessionRecovery) {
    live.command(&json!({"type":"prompt", "message":"operator work"}));
}
fn failure(live: &mut SessionRecovery) {
    let timestamp = live.input_at.unwrap() + 1;
    live.observe(&json!({"type":"message_end", "message":{"role":"assistant", "stopReason":"error", "errorMessage":"read ECONNRESET", "timestamp":timestamp}}));
}
fn settled(live: &mut SessionRecovery) {
    live.observe(&json!({"type":"agent_settled"}));
}

#[test]
fn raw_provider_failure_settlement_to_single_automatic_continuation() {
    let mut live = SessionRecovery::default();
    input(&mut live);
    live.policy.hint(0);
    failure(&mut live);
    assert!(live.policy.reserve_read(1).is_none());
    live.observe(&json!({"type":"auto_retry_end", "success":false, "finalError":"ECONNRESET"}));
    assert!(live.policy.reserve_read(1).is_none());
    settled(&mut live);
    let generation = live.policy.reserve_read(1).unwrap();
    assert!(live.policy.consume(generation, 2));
    live.pending = Some("owned-auto-id".into());
    live.command(&json!({"type":"prompt", "id":"owned-auto-id", "message":AUTOMATIC_MESSAGE}));
    live.observe(&json!({"type":"response", "command":"prompt", "id":"foreign", "success":true}));
    assert_eq!(live.acknowledgment, None);
    live.observe(
        &json!({"type":"response", "command":"prompt", "id":"owned-auto-id", "success":true}),
    );
    assert_eq!(live.acknowledgment, Some(true));
    live.policy.hint(3);
    assert!(live.policy.reserve_read(3).is_none());
}

#[test]
fn tool_stderr_and_generic_timeouts_never_authorize_recovery() {
    for event in [
        json!({"type":"tool_execution_end", "isError":true,"result":{"content":[{"type":"text","text":"ECONNRESET"}]}}),
        json!({"type":"stderr_error", "message":"ECONNRESET"}),
        json!({"type":"response", "command":"prompt", "success":false, "error":"ECONNRESET"}),
        json!({"type":"message_end", "message":{"role":"assistant","stopReason":"error","errorMessage":"Command timed out after 120 seconds"}}),
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        live.policy.hint(0);
        live.observe(&event);
        settled(&mut live);
        assert!(live.policy.reserve_read(1).is_none(), "{event}");
    }
}

#[test]
fn question_stop_identity_model_and_manual_input_races_reject_old_effect() {
    for command in [
        "abort",
        "switch_session",
        "set_model",
        "set_thinking_level",
        "extension_ui_response",
        "prompt",
        "steer",
        "follow_up",
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        failure(&mut live);
        settled(&mut live);
        live.policy.hint(0);
        let generation = live.policy.reserve_read(0).unwrap();
        live.command(&json!({"type":command}));
        assert!(!live.policy.consume(generation, 1), "{command}");
    }
    let mut live = SessionRecovery::default();
    input(&mut live);
    failure(&mut live);
    live.observe(&json!({"type":"extension_ui_request","method":"confirm", "id":"q"}));
    settled(&mut live);
    live.policy.hint(0);
    assert!(live.policy.reserve_read(1).is_none());
}

#[test]
fn stale_failure_missing_identity_questionnaire_and_queued_activity_never_send() {
    for event in [
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET","timestamp":1}}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET"}}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET","timestamp":u64::MAX,"content":[{"type":"text","text":"{\"type\":\"pivan-questionnaire\"}"}]}}),
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        live.observe(&event);
        settled(&mut live);
        live.policy.hint(0);
        assert!(live.policy.reserve_read(1).is_none());
    }
    for event in [
        json!({"type":"agent_start"}),
        json!({"type":"queue_update","steering":["queued"],"followUp":[]}),
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        failure(&mut live);
        settled(&mut live);
        live.policy.hint(0);
        let generation = live.policy.reserve_read(0).unwrap();
        live.observe(&event);
        assert!(!live.policy.consume(generation, 1));
    }
}

#[test]
fn retry_success_idle_and_completion_never_replay() {
    let mut live = SessionRecovery::default();
    input(&mut live);
    live.policy.hint(0);
    failure(&mut live);
    live.observe(&json!({"type":"auto_retry_start"}));
    settled(&mut live);
    assert!(live.policy.reserve_read(1).is_none());
    failure(&mut live); // Late old error after completed work has no input authority.
    settled(&mut live);
    live.policy.hint(2);
    assert!(live.policy.reserve_read(2).is_none());
}
