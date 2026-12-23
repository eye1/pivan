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
fn only_accepted_notifications_with_enabled_speech_enqueue_the_posted_body() {
    use std::{cell::RefCell, sync::mpsc};

    for needs_you in [false, true] {
        for (code, setting, expected) in [
            (0, Ok(true), true),
            (0, Ok(false), false),
            (0, Err("unreadable".into()), false),
            (1, Ok(true), false),
            (2, Ok(true), false),
            (5, Ok(true), false),
        ] {
            let audience = if needs_you {
                Audience::NeedsYou(Target {
                    workspace: "/workspace".into(),
                    session_id: "rpc".into(),
                    task: Some("/tasks/T2441-speech".into()),
                })
            } else {
                Audience::SessionsQuiet
            };
            let expected_body = if needs_you {
                "T2441 — The body"
            } else {
                "The body"
            };
            let posted = RefCell::new(None);
            let (_done, completion) = mpsc::channel();
            let (outcome, queued) = deliver_with(
                audience,
                "The body".into(),
                |_, body, _| {
                    assert_eq!(body.to_str().unwrap(), expected_body);
                    posted.replace(Some(Instant::now()));
                    code
                },
                || {
                    assert_eq!(
                        code, 0,
                        "unaccepted delivery must not consult speech settings"
                    );
                    setting
                },
                |body, accepted_at| {
                    assert!(expected);
                    assert_eq!(body, expected_body);
                    assert!(accepted_at >= posted.borrow().unwrap());
                    Some(completion)
                },
            );
            assert_eq!(outcome, native_result(code));
            assert_eq!(queued.is_some(), expected);
        }
    }
}

#[test]
fn a_dropped_utterance_keeps_the_delivered_result() {
    let (outcome, speech) = deliver_with(
        Audience::SessionsQuiet,
        "Quiet".into(),
        |_, _, _| 0,
        || Ok(true),
        |_, _| None,
    );
    assert_eq!(outcome, native_result(0));
    assert!(speech.is_none());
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
