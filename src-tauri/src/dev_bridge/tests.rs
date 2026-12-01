use super::{bridge_endpoints, bridge_mode_for_env, is_capture_only_safe_command, BridgeMode};

#[test]
fn debug_bridge_defaults_to_full_control() {
    assert_eq!(
        bridge_mode_for_env(true, None, None, None),
        BridgeMode::Full
    );
}

#[test]
fn debug_bridge_can_be_disabled() {
    assert_eq!(
        bridge_mode_for_env(true, Some("0"), None, None),
        BridgeMode::Disabled
    );
}

#[test]
fn release_bridge_defaults_to_capture_only() {
    assert_eq!(
        bridge_mode_for_env(false, None, None, None),
        BridgeMode::CaptureOnly
    );
}

#[test]
fn release_ignores_generic_dev_bridge_flag() {
    assert_eq!(
        bridge_mode_for_env(false, Some("1"), None, None),
        BridgeMode::CaptureOnly
    );
    assert_eq!(
        bridge_mode_for_env(false, Some("true"), None, None),
        BridgeMode::CaptureOnly
    );
    assert_eq!(
        bridge_mode_for_env(false, Some("0"), None, None),
        BridgeMode::CaptureOnly
    );
}

#[test]
fn release_full_bridge_requires_explicit_smoke_opt_in() {
    assert_eq!(
        bridge_mode_for_env(false, None, Some("1"), None),
        BridgeMode::Full
    );
    assert_eq!(
        bridge_mode_for_env(false, Some("1"), Some("true"), None),
        BridgeMode::Full
    );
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
fn release_capture_bridge_can_be_disabled() {
    assert_eq!(
        bridge_mode_for_env(false, Some("0"), Some("0"), Some("0")),
        BridgeMode::Disabled
    );
    assert_eq!(
        bridge_mode_for_env(false, Some("1"), None, Some("false")),
        BridgeMode::Disabled
    );
}

#[test]
fn capture_only_endpoint_list_is_narrow() {
    assert_eq!(
        bridge_endpoints(BridgeMode::CaptureOnly),
        vec![
            "GET /health",
            "POST /command capture-self",
            "POST /command memory-diagnostic-export",
            "POST /command web-inspector-status",
            "POST /command web-inspector-revoke",
            "POST /command ui-profiler-*"
        ]
    );
}

#[test]
fn inspection_contract_is_closed_identity_bound_and_cannot_enable() {
    use serde_json::json;
    for (command, expected) in [
        ("web-inspector-status", None),
        ("web-inspector-revoke", Some(false)),
    ] {
        let valid = json!({"type": command, "expectedAppIdentity": "123:456"});
        assert_eq!(
            super::inspection_action(&valid, "123:456").unwrap(),
            expected
        );
        assert_eq!(
            super::inspection_action(&valid, "123:999").unwrap_err().0,
            409
        );
        for (field, value) in [
            ("enabled", json!(true)),
            ("enabled", json!(false)),
            ("pid", json!(123)),
            ("requestId", json!(123)),
            ("responseTimeoutMs", json!(true)),
            ("window", json!("other")),
            ("expectedAppIdentity", json!(null)),
            ("expectedAppIdentity", json!(123)),
            ("type", json!("web-inspector-enable")),
            ("type", json!("set_web_inspector_enabled")),
        ] {
            let mut invalid = valid.clone();
            invalid[field] = value;
            assert_eq!(
                super::inspection_action(&invalid, "123:456").unwrap_err().0,
                400
            );
        }
        let mut missing = valid;
        missing
            .as_object_mut()
            .unwrap()
            .remove("expectedAppIdentity");
        assert_eq!(
            super::inspection_action(&missing, "123:456").unwrap_err().0,
            400
        );
    }
}

#[test]
fn capture_only_safe_commands_are_diagnostics_only() {
    assert!(is_capture_only_safe_command("web-inspector-status"));
    assert!(is_capture_only_safe_command("web-inspector-revoke"));
    assert!(!is_capture_only_safe_command("web-inspector-enable"));
    assert!(!is_capture_only_safe_command("set_web_inspector_enabled"));
    assert!(is_capture_only_safe_command("memory-diagnostic-export"));
    assert!(is_capture_only_safe_command("ui-profiler-enable"));
    assert!(is_capture_only_safe_command("ui-profiler-disable"));
    assert!(is_capture_only_safe_command("ui-profiler-reset"));
    assert!(is_capture_only_safe_command("ui-profiler-summary"));
    assert!(!is_capture_only_safe_command("dispatch"));
    assert!(!is_capture_only_safe_command("open-cockpit"));
    assert!(!is_capture_only_safe_command("get-rendering-status"));
    assert!(!is_capture_only_safe_command("focus-selector"));
    assert!(!is_capture_only_safe_command("press-escape-selector"));
}
