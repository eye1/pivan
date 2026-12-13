use super::{bridge_endpoints, bridge_mode_for_env, is_capture_only_safe_command, BridgeMode};

#[test]
fn debug_bridge_defaults_to_full_control() {
    assert_eq!(bridge_mode_for_env(true, None, None), BridgeMode::Full);
    assert_eq!(
        bridge_mode_for_env(true, Some("1"), Some("0")),
        BridgeMode::Full
    );
}

#[test]
fn debug_bridge_can_be_disabled() {
    assert_eq!(
        bridge_mode_for_env(true, Some("0"), Some("1")),
        BridgeMode::Disabled
    );
}

#[test]
fn release_bridge_is_capture_only_unless_capture_is_disabled() {
    for dev_flag in [None, Some("0"), Some("1"), Some("true")] {
        for capture_flag in [None, Some("1"), Some("true"), Some("unexpected")] {
            assert_eq!(
                bridge_mode_for_env(false, dev_flag, capture_flag),
                BridgeMode::CaptureOnly
            );
        }
        for disabled in ["0", "false", "FALSE", "no", "NO", "off", "OFF"] {
            assert_eq!(
                bridge_mode_for_env(false, dev_flag, Some(disabled)),
                BridgeMode::Disabled
            );
        }
    }
}

#[test]
fn native_snapshots_have_transport_headroom_without_changing_dom_defaults() {
    use super::response_timeout_ms;
    use serde_json::json;
    assert_eq!(
        response_timeout_ms(&json!({"type": "demo-capture"})),
        30_000
    );
    assert_eq!(
        response_timeout_ms(&json!({"type": "capture-self", "method": "native"})),
        30_000
    );
    assert_eq!(
        response_timeout_ms(&json!({"type": "capture-self"})),
        10_000
    );
    assert_eq!(
        response_timeout_ms(&json!({"type": "demo-capture", "method": "self-dom"})),
        10_000
    );
    assert_eq!(
        response_timeout_ms(&json!({"type": "demo-capture", "responseTimeoutMs": 60_000})),
        60_000
    );
}

#[test]
fn whole_window_dom_timeouts_keep_the_deadline_and_offer_capture_alternatives() {
    use super::{
        capture_timeout_guidance, next_request_id, register_pending_command,
        wait_for_command_result,
    };
    use serde_json::json;

    for payload in [
        json!({"type": "capture-self"}),
        json!({"type": "capture-self", "method": "self-dom", "selector": ""}),
    ] {
        let id = next_request_id();
        let pending = register_pending_command(&id);
        let (status, error) =
            wait_for_command_result(&id, pending, 1, capture_timeout_guidance(&payload))
                .expect_err("unanswered capture must time out");
        assert_eq!(status, 504);
        assert!(error.starts_with(&format!("command {id} timed out after 1ms")));
        assert!(error.contains("CSS selector"));
        assert!(error.contains("native"));
    }

    for payload in [
        json!({"type": "capture-self", "selector": ".app-shell"}),
        json!({"type": "capture-self", "method": "native"}),
        json!({"type": "get-state"}),
    ] {
        assert_eq!(capture_timeout_guidance(&payload), None, "{payload}");
    }
}

#[test]
fn capture_only_endpoint_list_is_narrow() {
    assert_eq!(
        bridge_endpoints(BridgeMode::CaptureOnly),
        vec![
            "GET /health",
            "POST /command capture-self",
            "POST /command memory-diagnostic-export",
        ]
    );
}

#[test]
fn capture_only_safe_commands_are_diagnostics_only() {
    assert!(is_capture_only_safe_command("capture-self"));
    assert!(is_capture_only_safe_command("memory-diagnostic-export"));
    assert!(!is_capture_only_safe_command("unknown-command"));
    assert!(!is_capture_only_safe_command("dispatch"));
    assert!(!is_capture_only_safe_command("open-cockpit"));
    assert!(!is_capture_only_safe_command("get-rendering-status"));
    assert!(!is_capture_only_safe_command("focus-selector"));
    assert!(!is_capture_only_safe_command("press-escape-selector"));
}
