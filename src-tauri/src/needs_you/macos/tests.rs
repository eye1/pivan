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
fn only_needs_you_has_a_navigation_target_and_task_prefix() {
    let target = Target {
        workspace: "/workspace".into(),
        session_id: "rpc".into(),
        task: Some("/tasks/T2430-awake".into()),
    };
    let (title, body, payload) = encode(Audience::NeedsYou(target), "Answer".into()).unwrap();
    assert_eq!(title, c"Pivan needs you");
    assert_eq!(body.to_str().unwrap(), "T2430 — Answer");
    let decoded: Target = serde_json::from_slice(payload.unwrap().to_bytes()).unwrap();
    assert_eq!(decoded.session_id, "rpc");
    let (title, body, payload) = encode(Audience::SessionsQuiet, "Quiet".into()).unwrap();
    assert_eq!(title, c"Pivan");
    assert_eq!(body.as_c_str(), c"Quiet");
    assert!(payload.is_none());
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
