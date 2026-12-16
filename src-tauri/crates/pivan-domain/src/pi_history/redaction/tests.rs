use super::*;

#[test]
fn diagnostics_are_bounded_and_do_not_serialize_secrets() {
    assert_eq!(
        sanitize_diagnostic(&"🦀".repeat(9000)),
        format!("{}…", "🦀".repeat(600))
    );
    assert_eq!(
        sanitize_diagnostic(&format!("token=\"{}\"; outside input", "x".repeat(9000))),
        "token=\"[redacted]"
    );
    for detail in [
        "Failure Authorization: Bearer fake-secret",
        "Failure api_key=fake-secret",
        "Failure token=sample",
        "Failure access_token=sample",
    ] {
        let clean = sanitize_diagnostic(detail);
        assert!(clean.contains("[redacted]"));
        assert!(!clean.contains("fake-secret"));
        assert!(!clean.contains("sample"));
    }
    assert_eq!(
        sanitize_diagnostic("\u{1b}[31mFailure\u{1b}[0m\0"),
        "Failure"
    );
    assert!(sanitize_diagnostic(&"é".repeat(9000)).chars().count() <= 601);
}
