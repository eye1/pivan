use super::*;

#[test]
fn native_notification_requests_a_sound_at_the_bundle_resource_root() {
    let name = "pivan-needs-you.wav";
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    assert_eq!(
        config["bundle"]["resources"][format!("sounds/{name}")].as_str(),
        Some(name)
    );
    assert!(include_str!("../notification.m").contains(&format!("soundNamed:@\"{name}\"")));
}

#[test]
fn status_is_delivered_only_for_os_acceptance() {
    for (code, status) in [
        (0, "delivered"),
        (1, "not-permitted"),
        (2, "not-permitted"),
        (3, "unknown"),
        (4, "unknown"),
        (5, "unknown"),
        (6, "unknown"),
        (-1, "unknown"),
    ] {
        let result = serde_json::json!(native_result(code));
        assert_eq!(result["status"], status, "native result {code}");
        assert!(result["message"]
            .as_str()
            .is_some_and(|text| !text.is_empty()));
    }
}
