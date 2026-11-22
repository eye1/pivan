use super::*;

#[test]
fn readback_distinguishes_disabled_enabled_unavailable_and_failure() {
    for value in [0, 1, 1, 0, 0] {
        let status = decode_status(value).unwrap();
        assert!(status.available);
        assert_eq!(status.enabled, value == 1);
        assert!(status.reason.is_none());
    }
    let unavailable = decode_status(-1).unwrap();
    assert!(!unavailable.available);
    assert!(!unavailable.enabled);
    assert!(unavailable.reason.is_some());
    assert!(decode_status(-2).is_err());
    assert!(decode_status(2).is_err());
}

#[test]
fn borrowed_handle_ownership_is_audited_for_the_locked_runtime() {
    let lock = include_str!("../../Cargo.lock");
    let runtime = lock
        .split("[[package]]")
        .find(|package| package.contains("name = \"tauri-runtime-wry\""))
        .expect("locked runtime package");
    assert!(
        runtime.contains("version = \"2.12.3\""),
        "Re-audit WithWebview borrowed-handle ownership before changing the runtime version"
    );
    // The audited runtime uses Retained::as_ptr with scoped owners around
    // the callback, not into_raw. ARC must not consume a transferred +1.
    let native = include_str!("../web_inspector.m");
    assert!(native.contains("(__bridge WKWebView *)view"));
    assert!(!native.contains("__bridge_transfer"));
}

#[test]
fn every_new_webview_starts_with_framework_devtools_disabled() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    for window in config["app"]["windows"].as_array().unwrap() {
        assert_eq!(window["devtools"], false);
    }
    // The development launcher replaces (rather than merges) this array.
    assert!(include_str!("../../../launch-dev.sh").contains("\"devtools\": false"));
}
