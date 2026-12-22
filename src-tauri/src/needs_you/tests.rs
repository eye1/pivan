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
    let needs_you = || Audience::NeedsYou(target());
    assert!(matches!(
        dispatch(
            needs_you(),
            || Ok(false),
            |_| panic!("macOS is not consulted")
        ),
        Outcome::Suppressed(_)
    ));
    assert!(matches!(
        dispatch(
            needs_you(),
            || Err("bad file".into()),
            |_| panic!("macOS is not consulted")
        ),
        Outcome::Unknown(_)
    ));
    assert_eq!(
        dispatch(
            needs_you(),
            || Ok(true),
            |audience| {
                assert!(matches!(audience, Audience::NeedsYou(_)));
                Outcome::Unknown("seam called")
            }
        ),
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
                Outcome::Unknown("seam called")
            }
        ),
        Outcome::Unknown("seam called")
    );
}
