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
    let notice = Notification::new(target(), " A\x00B\u{85}\r\n ").unwrap();
    assert_eq!(notice.text, "AB");
}

#[test]
fn disabled_or_unreadable_setting_never_calls_the_delivery_seam() {
    assert!(matches!(
        deliver_if_enabled(Ok(false), || panic!("macOS is not consulted")),
        Outcome::Suppressed(_)
    ));
    assert!(matches!(
        deliver_if_enabled(Err("bad file".into()), || panic!("macOS is not consulted")),
        Outcome::Unknown(_)
    ));
    let accepted = Outcome::Unknown("seam called");
    assert_eq!(
        deliver_if_enabled(Ok(true), || accepted),
        Outcome::Unknown("seam called")
    );
}
