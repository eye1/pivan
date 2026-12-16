use super::*;

fn escalation() -> Model {
    Model {
        provider: "fixture".into(),
        id: "strong".into(),
    }
}

#[test]
fn default_is_off_and_cap_and_escalation_reset_only_on_operator_input() {
    let settings = Settings {
        cap: 1,
        escalation_model: Some(escalation()),
    };
    for (name, settings, enabled, validation) in [
        ("default is off", Settings::default(), false, Ok(())),
        ("configured", settings.clone(), true, Ok(())),
        (
            "above maximum cap",
            Settings {
                cap: 11,
                ..settings.clone()
            },
            true,
            Err("Invalid automatic continuation settings".into()),
        ),
    ] {
        assert_eq!(settings.enabled(), enabled, "{name}");
        assert_eq!(settings.validate(), validation, "{name}");
    }

    let escalation_only = Settings {
        cap: 0,
        ..settings.clone()
    };
    let mut window = Continuation::default();
    let steps: [(_, fn(&mut Continuation), _, _, _); 6] = [
        ("initial", |_| {}, &settings, Decision::Continue, 0),
        (
            "regular input sent",
            |window| window.sent(false),
            &settings,
            Decision::Escalate(escalation()),
            1,
        ),
        (
            "escalated input sent",
            |window| window.sent(true),
            &settings,
            Decision::Stop,
            2,
        ),
        (
            "only the internal prompt matches",
            |window| {
                window.set_own_prompt(Some("internal".into()));
                for (id, own_prompt) in [("internal", true), ("app-generated", false)] {
                    assert_eq!(
                        window.command(&serde_json::json!({"type":"prompt", "id":id})),
                        own_prompt,
                        "{id}"
                    );
                }
            },
            &settings,
            Decision::Stop,
            2,
        ),
        (
            "operator reset",
            Continuation::operator_input,
            &settings,
            Decision::Continue,
            0,
        ),
        (
            "zero cap allows escalation",
            |_| {},
            &escalation_only,
            Decision::Escalate(escalation()),
            0,
        ),
    ];
    for (name, advance, settings, decision, count) in steps {
        advance(&mut window);
        assert_eq!(window.decision(settings), decision, "{name}");
        assert_eq!(window.count(), count, "{name}");
    }
}

#[test]
fn only_an_active_healthy_unaborted_settlement_is_consumed_once() {
    for (name, active, event, aborted, healthy, ready) in [
        ("no active turn", false, None, false, true, false),
        (
            "ordinary final text",
            true,
            Some(
                serde_json::json!({"type":"message_end","message":{"role":"assistant","content":[{"text":"Ordinary final text."}]}}),
            ),
            false,
            true,
            true,
        ),
        (
            "UI prompt",
            true,
            Some(serde_json::json!({"type":"ui_prompt_start"})),
            false,
            true,
            false,
        ),
        (
            "stream error",
            true,
            Some(serde_json::json!({"type":"error"})),
            false,
            true,
            false,
        ),
        (
            "assistant error",
            true,
            Some(
                serde_json::json!({"type":"message_end","message":{"role":"assistant","stopReason":"error"}}),
            ),
            false,
            true,
            false,
        ),
        (
            "questionnaire",
            true,
            Some(
                serde_json::json!({"type":"message_end","message":{"role":"assistant","content":[{"text":"{\"type\":\"pivan-questionnaire\"}"}]}}),
            ),
            false,
            true,
            false,
        ),
        ("aborted settlement", true, None, true, true, false),
        ("unhealthy settlement", true, None, false, false, false),
    ] {
        let mut turn = Turn::default();
        if active {
            turn.observe(&serde_json::json!({"type":"agent_start"}), true);
        }
        if let Some(event) = event {
            turn.observe(&event, true);
        }
        let settle = serde_json::json!({"type":"agent_settled", "aborted":aborted});
        turn.observe(&settle, healthy);
        assert_eq!(turn.take_ready(), ready, "{name}");
        turn.observe(&settle, healthy);
        assert!(!turn.take_ready(), "duplicate settlement: {name}");
    }
}

#[test]
fn a_dialog_opened_after_settlement_excludes_a_pending_continuation() {
    let mut turn = Turn::default();
    turn.observe(&serde_json::json!({"type":"agent_start"}), true);
    turn.observe(&serde_json::json!({"type":"agent_settled"}), true);
    assert!(turn.take_ready());
    for (name, event, unobstructed) in [
        ("settled before dialog", None, true),
        (
            "dialog opened after settlement",
            Some(serde_json::json!({"type":"ui_prompt_start"})),
            false,
        ),
    ] {
        if let Some(event) = event {
            turn.observe(&event, true);
        }
        assert_eq!(turn.unobstructed(), unobstructed, "{name}");
    }
}

#[test]
fn active_or_incomplete_state_never_permits_input_and_model_ack_must_match() {
    let idle = serde_json::json!({"command":"get_state", "success":true, "data":{
        "sessionFile":"/task/session", "isStreaming":false, "isCompacting":false,
        "pendingMessageCount":0, "model":escalation()
    }});
    for (name, history, change, expected) in [
        ("idle", "/task/session", None, Some(escalation())),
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

    let unavailable = Some("Automatic continuation stopped: the escalation model is unavailable.");
    for (name, success, id, expected) in [
        ("matching ack", true, "strong", None),
        ("failed ack", false, "strong", unavailable),
        ("wrong model", true, "wrong-model", unavailable),
    ] {
        let ack = serde_json::json!({"command":"set_model", "success":success, "data":{"provider":"fixture", "id":id}});
        assert_eq!(
            escalation_failure(&ack, &escalation()).as_deref(),
            expected,
            "{name}"
        );
    }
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
        window.set_pending(Pending {
            id: "stale".into(),
            task: "/task".into(),
            history: "/task/session".into(),
            settings: Settings {
                cap: 1,
                escalation_model: None,
            },
            stage,
        });
        window.command(&serde_json::json!({"type":"get_state"}));
        assert!(
            window.take_pending(&serde_json::json!("other")).is_none(),
            "unrelated response before {command}"
        );
        assert!(
            window.pending.is_some(),
            "read-only command before {command}"
        );
        window.command(&serde_json::json!({"type":command}));
        assert!(
            window.take_pending(&serde_json::json!("stale")).is_none(),
            "{command}"
        );
    }
}

#[test]
fn settings_keep_the_persisted_and_transport_shape() {
    for (name, wire, expected) in [
        (
            "default",
            serde_json::json!({"cap":0,"escalationModel":null}),
            Settings::default(),
        ),
        (
            "model selected",
            serde_json::json!({"cap":10,"escalationModel":{"provider":"fixture","id":"strong"}}),
            Settings {
                cap: 10,
                escalation_model: Some(escalation()),
            },
        ),
    ] {
        let decoded: Settings = serde_json::from_value(wire.clone()).unwrap();
        assert_eq!(decoded, expected, "{name}");
        assert_eq!(serde_json::to_value(decoded).unwrap(), wire, "{name}");
    }
}
