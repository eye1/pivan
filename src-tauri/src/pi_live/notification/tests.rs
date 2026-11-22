use super::*;
#[test]
fn only_correlated_acceptance_arms_authority_suppression() {
    let mut rpc = NotificationRpc {
        pending_notification: Some(("ours".into(), 1)),
        ..Default::default()
    };
    rpc.command(&serde_json::json!({"type":"prompt"}));
    rpc.observe(
        &serde_json::json!({"type":"response","id":"other","command":"prompt","success":true}),
    );
    assert!(!rpc.notification_turn);
    rpc.observe(
        &serde_json::json!({"type":"response","id":"ours","command":"prompt","success":true}),
    );
    assert!(rpc.notification_turn);
    rpc.observe(&serde_json::json!({"type":"agent_settled"}));
    assert!(
        rpc.notification_turn,
        "settlement callbacks still need the authority fence"
    );
}

#[test]
fn rejection_never_clears_an_unrelated_run_or_arms_notification_authority() {
    let mut rpc = NotificationRpc {
        pending_notification: Some(("ours".into(), 1)),
        ..Default::default()
    };
    rpc.command(&serde_json::json!({"type":"prompt"}));
    rpc.observe(&serde_json::json!({"type":"agent_start"}));
    rpc.observe(
        &serde_json::json!({"type":"response","id":"ours","command":"prompt","success":false}),
    );
    assert!(!rpc.notification_turn);
    assert!(rpc.busy);
    assert!(rpc.pending_notification.is_none());
}

#[test]
fn liveness_never_treats_agent_end_or_retry_as_quiet() {
    let mut rpc = NotificationRpc::default();
    rpc.command(&serde_json::json!({"type":"prompt"}));
    rpc.observe(&serde_json::json!({"type":"agent_end"}));
    assert!(rpc.busy);
    rpc.observe(&serde_json::json!({"type":"agent_settled"}));
    assert!(!rpc.busy);
    rpc.observe(&serde_json::json!({"type":"extension_ui_request","method":"confirm"}));
    assert!(rpc.question);
    rpc.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"isStreaming":false}}));
    assert!(rpc.question);
}
