use super::*;

#[test]
fn matches_only_canonical_headings_after_the_last_reopen() {
    let decision = "### 2026-12-24 13:15 — Review decided\n\n- No review needed.";
    let reopen = "### 2026-12-24 13:15 — task reopened";
    for (trace, expected) in [
        (decision.to_owned(), true),
        (format!("{decision}\n{reopen}"), false),
        (format!("{reopen}\n{decision}"), true),
        (format!("{decision}\n~~~md\n{reopen}\n~~~"), true),
        (format!("````\n```\n{decision}\n````"), false),
        (format!("{reopen}\n- {decision}"), false),
        (decision.replace("13:15", "99:99"), false),
        (decision.replace("decided", "decided later"), false),
    ] {
        assert_eq!(review_decided_since_reopen(&trace), expected, "{trace}");
    }
}
