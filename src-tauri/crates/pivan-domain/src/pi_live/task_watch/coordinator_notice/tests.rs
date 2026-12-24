use super::*;

#[test]
fn saved_notices_follow_conversation_branch_not_physical_history() {
    let mut saved = SavedNotices::default();
    let on = Notice::On.render();
    let off = Notice::Off(Some(GrantEnd::Stop)).render();
    for (record, expected) in [
        (serde_json::json!({"type":"session"}), None),
        (
            serde_json::json!({"type":"message","id":"root","parentId":null,"message":{"role":"user","content":"ordinary input"}}),
            None,
        ),
        (
            serde_json::json!({"type":"message","id":"on","parentId":"root","message":{"role":"user","content":[{"type":"text","text":on}]}}),
            Some(true),
        ),
        (
            serde_json::json!({"type":"message","id":"off","parentId":"on","message":{"role":"user","content":off}}),
            Some(false),
        ),
        (
            serde_json::json!({"type":"message","id":"fork","parentId":"on","message":{"role":"assistant","content":off}}),
            Some(true),
        ),
        (
            serde_json::json!({"type":"message","id":"other","parentId":"root","message":{"role":"user","content":format!("quoted: {on}")}}),
            None,
        ),
    ] {
        saved.observe(&record);
        assert_eq!(saved.latest(), expected, "{record}");
    }
}

#[test]
fn legacy_off_notices_still_allow_a_fresh_on_notice() {
    for status in [
        "Coordinator mode is off",
        "Coordinator mode is off (Stop)",
        "Coordinator mode is off (session closed)",
        "Coordinator mode is off (conversation reopened)",
        "Coordinator mode is off (conversation changed)",
    ] {
        let mut saved = SavedNotices::default();
        for content in [
            Notice::On.render(),
            format!("{SESSION_DELIVERY_HEADER}\n{APP_NOTICE_HEADER}\n{status}: send direction only and refer decisions to the operator."),
        ] {
            saved.observe(&serde_json::json!({"type":"message","message":{"role":"user","content":content}}));
        }
        assert_eq!(saved.latest(), Some(false), "{status}");
        assert_eq!(
            Notice::pending(true, None, saved.latest(), None),
            Some(Notice::On)
        );
    }
}

#[test]
fn current_grant_is_compared_to_latest_told_state() {
    let cases = [
        ("never told", false, None, None, None, None),
        ("enabled", true, None, None, None, Some(Notice::On)),
        ("disabled before send", false, None, None, None, None),
        (
            "reopened after on",
            false,
            None,
            Some(true),
            None,
            Some(Notice::Off(None)),
        ),
        ("reopened after off", false, None, Some(false), None, None),
        (
            "sent beats saved",
            false,
            Some(true),
            Some(false),
            Some(GrantEnd::Stop),
            Some(Notice::Off(Some(GrantEnd::Stop))),
        ),
        (
            "already sent off",
            false,
            Some(false),
            Some(true),
            Some(GrantEnd::Stop),
            None,
        ),
        ("already sent on", true, Some(true), None, None, None),
    ];
    for (case, enabled, sent, saved, ended, expected) in cases {
        assert_eq!(
            Notice::pending(enabled, sent, saved, ended),
            expected,
            "{case}"
        );
    }
}
