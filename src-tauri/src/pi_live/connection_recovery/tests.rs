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
fn settled_series(errors: &[&str]) -> SessionRecovery {
    let mut live = SessionRecovery::default();
    input(&mut live);
    let mut timestamp = live.input_at.unwrap();
    for error in errors {
        timestamp += 1;
        live.observe(&json!({"type":"message_end", "message":{"role":"assistant", "stopReason":"error", "errorMessage":error, "timestamp":timestamp}}));
    }
    settled(&mut live);
    live.policy.signal(false);
    live
}

#[test]
fn the_last_error_before_settlement_decides_a_recorded_series() {
    let lookup = "fetch failed: getaddrinfo ENOTFOUND chatgpt.com";
    let closed = "WebSocket closed 1012";
    for series in [
        &["WebSocket error", lookup, lookup, lookup][..],
        &[lookup, lookup, lookup, lookup],
        &[closed, lookup],
        &[lookup, closed, lookup],
    ] {
        let mut live = settled_series(series);
        let generation = live.policy.reserve_read(1, true).expect("waits");
        assert!(live.policy.consume(generation, true), "{series:?}");
        live.policy.signal(false);
        assert!(live.policy.reserve_read(2, true).is_none(), "{series:?}");
    }
    for last in [
        "Provided authentication token is expired.",
        "You have hit your ChatGPT usage limit (plus plan).",
        "invalid configuration",
        "Blocked by policy violation",
    ] {
        let mut live = settled_series(&["WebSocket error", lookup, last]);
        assert!(live.policy.reserve_read(1, true).is_none(), "{last}");
    }
}

#[test]
fn raw_provider_failure_settlement_and_fresh_signal_admit_one_automatic_continuation() {
    let mut live = SessionRecovery::default();
    input(&mut live);
    live.policy.signal(false);
    failure(&mut live);
    assert!(live.policy.reserve_read(1, true).is_none());
    live.observe(&json!({"type":"auto_retry_end", "success":false, "finalError":"ECONNRESET"}));
    assert!(live.policy.reserve_read(1, true).is_none());
    settled(&mut live);
    assert!(live.policy.reserve_read(1, true).is_none());
    live.policy.signal(false);
    let generation = live.policy.reserve_read(1, true).unwrap();
    assert!(live.policy.consume(generation, true));
    live.pending = Some("owned-auto-id".into());
    live.command(&json!({"type":"prompt", "id":"owned-auto-id", "message":AUTOMATIC_MESSAGE}));
    live.observe(&json!({"type":"response", "command":"prompt", "id":"foreign", "success":true}));
    assert_eq!(live.acknowledgment, None);
    live.observe(
        &json!({"type":"response", "command":"prompt", "id":"owned-auto-id", "success":true}),
    );
    assert_eq!(live.acknowledgment, Some(true));
    live.policy.signal(false);
    assert!(live.policy.reserve_read(3, true).is_none());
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
        live.policy.signal(false);
        live.observe(&event);
        settled(&mut live);
        assert!(live.policy.reserve_read(1, true).is_none(), "{event}");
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
        live.policy.signal(false);
        let generation = live.policy.reserve_read(0, true).unwrap();
        live.command(&json!({"type":command}));
        assert!(!live.policy.consume(generation, true), "{command}");
    }
    let mut live = SessionRecovery::default();
    input(&mut live);
    failure(&mut live);
    live.observe(&json!({"type":"extension_ui_request","method":"confirm", "id":"q"}));
    settled(&mut live);
    live.policy.signal(false);
    assert!(live.policy.reserve_read(1, true).is_none());
}

#[test]
fn stale_failure_missing_identity_operator_questions_and_queued_activity_never_send() {
    for event in [
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET","timestamp":1}}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET"}}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET","timestamp":u64::MAX,"content":[{"type":"text","text":"{\"type\":\"pivan-questionnaire\"}"}]}}),
        json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"ECONNRESET","timestamp":u64::MAX,"content":[{"type":"text","text":"```json\n{\"type\":\"pivan-replies\",\"replies\":[\"Shorten it\",\"Remove the section\"]}\n```"}]}}),
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        live.observe(&event);
        settled(&mut live);
        live.policy.signal(false);
        assert!(live.policy.reserve_read(1, true).is_none());
    }
    for event in [
        json!({"type":"agent_start"}),
        json!({"type":"queue_update","steering":["queued"],"followUp":[]}),
    ] {
        let mut live = SessionRecovery::default();
        input(&mut live);
        failure(&mut live);
        settled(&mut live);
        live.policy.signal(false);
        let generation = live.policy.reserve_read(0, true).unwrap();
        live.observe(&event);
        assert!(!live.policy.consume(generation, true));
    }
}

#[test]
fn retry_success_idle_and_completion_never_replay() {
    let mut live = SessionRecovery::default();
    input(&mut live);
    live.policy.signal(false);
    failure(&mut live);
    live.observe(&json!({"type":"auto_retry_start"}));
    settled(&mut live);
    assert!(live.policy.reserve_read(1, true).is_none());
    failure(&mut live);
    settled(&mut live);
    live.policy.signal(false);
    assert!(live.policy.reserve_read(2, true).is_none());
}
