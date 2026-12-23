use super::*;

fn target() -> Target {
    Target {
        workspace: "/workspace".into(),
        session_id: "session-a".into(),
        task: None,
    }
}

#[test]
fn reasons_are_byte_bounded_and_plain() {
    assert!(Notification::new(target(), &"é".repeat(128)).is_ok());
    assert!(Notification::new(target(), &format!("{}x", "é".repeat(128))).is_err());
    assert!(Notification::new(target(), " \r\n\x00").is_err());
    let notice = Notification::new(target(), " A\x00B\u{85}C\nD\r\n ").unwrap();
    assert_eq!(notice.text, "A B C D");
}

#[test]
fn disabled_or_unreadable_setting_never_calls_the_delivery_seam() {
    let needs_you = || Audience::NeedsYou(target());
    assert!(matches!(
        dispatch(
            needs_you(),
            || Ok(false),
            |_| panic!("macOS is not consulted")
        )
        .0,
        Outcome::Suppressed(_)
    ));
    assert!(matches!(
        dispatch(
            needs_you(),
            || Err("bad file".into()),
            |_| panic!("macOS is not consulted")
        )
        .0,
        Outcome::Unknown(_)
    ));
    assert_eq!(
        dispatch(
            needs_you(),
            || Ok(true),
            |audience| {
                assert!(matches!(audience, Audience::NeedsYou(_)));
                (Outcome::Unknown("seam called"), None)
            }
        )
        .0,
        Outcome::Unknown("seam called")
    );
}

#[test]
fn completion_never_reads_the_needs_you_setting() {
    assert_eq!(
        dispatch(
            Audience::SessionsQuiet,
            || panic!("must not read the setting"),
            |audience| {
                assert!(matches!(audience, Audience::SessionsQuiet));
                (Outcome::Unknown("seam called"), None)
            }
        )
        .0,
        Outcome::Unknown("seam called")
    );
}

#[cfg(target_os = "macos")]
#[test]
fn notify_returns_its_receipt_before_speech_has_ended() {
    let (still_speaking, completion) = std::sync::mpsc::channel();
    let (reply, result) = std::sync::mpsc::channel();
    let caller = std::thread::spawn(move || {
        let notice = Notification::new(target(), "Answer").unwrap();
        reply
            .send(notice.deliver_with(
                || Ok(true),
                |_, _| {
                    (
                        Outcome::Delivered("macOS accepted the notification."),
                        Some(completion),
                    )
                },
            ))
            .unwrap();
    });
    let receipt = result.recv_timeout(std::time::Duration::from_secs(2));
    drop(still_speaking);
    caller.join().unwrap();
    assert_eq!(
        receipt.unwrap(),
        serde_json::json!({"status": "delivered", "message": "macOS accepted the notification."})
    );
}
