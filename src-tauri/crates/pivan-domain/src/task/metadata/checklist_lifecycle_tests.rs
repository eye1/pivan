use super::{
    checklist_lifecycle, has_in_progress_heading, has_not_started_heading, ChecklistLifecycle,
};

#[test]
fn admission_headings_match_whole_lines_anywhere() {
    let content = "**Status:** ✅ Done\r\n## Status: 🟡 Not started\r\n```\r\n## Status: 🟡 In progress\r\n```";
    assert!(has_not_started_heading(content));
    assert!(has_in_progress_heading(content));
    assert!(has_in_progress_heading("## Status: 🟡 In progress"));
    assert!(!has_not_started_heading("## Status: 🟡 In progress"));
    assert!(!has_in_progress_heading("## Status: 🟡 Not started"));
    for status in ["🟡 In progress", "🟡 Not started"] {
        for line in [
            format!("**Status:** {status}"),
            format!(" ## Status: {status}"),
            format!("## Status: {status} "),
            format!("## Status: {status} again"),
        ] {
            assert!(!has_not_started_heading(&line), "{line}");
            assert!(!has_in_progress_heading(&line), "{line}");
        }
    }
}

#[test]
fn lifecycle_uses_first_visible_parsed_status() {
    for status in ["🟡 Not started", "🟡 In progress", "🔴 Blocked"] {
        let text = format!("```\n## Status: ✅ Done\n```\n**Status:** {status}  \n## Status: ❌ Cancelled\n**Closed at:** gibberish\n");
        assert_eq!(checklist_lifecycle(&text), ChecklistLifecycle::Active);
    }
    for content in [
        "",
        "## Status: gibberish\n## Status: 🟡 In progress",
        "## Status: In progress",
        "## Status: 🟡 In progress again",
    ] {
        assert_eq!(
            checklist_lifecycle(content),
            ChecklistLifecycle::Unknown,
            "{content}"
        );
    }
}

#[test]
fn terminal_lifecycle_requires_one_exact_bounded_date_field() {
    let date = "2026-01-01T00:00:00Z";
    let prefix = "**Closed at:** ";
    let long_date = |digits| format!("2026-01-01T00:00:00.{}Z", "0".repeat(digits));
    let max = long_date(107);
    assert_eq!(max.len(), 128);
    for content in [
        format!("## Status: ✅ Done\n{prefix}{date}\n"),
        format!("## Status: ✅ Done\r\n{prefix}2026-01-01T01:00:00+01:00\r\n"),
        format!("**Status:** ❌ Cancelled\n{prefix}{date}"),
        format!("## Status: previously CANCELLED\n```\n{prefix}{date}\n```"),
        format!("## Status: ✅ Done\n{prefix}{max}"),
    ] {
        assert_eq!(
            checklist_lifecycle(&content),
            ChecklistLifecycle::Closed(1767225600000),
            "{content}"
        );
    }
    for content in [
        "## Status: ✅ Done".to_string(),
        format!("{prefix}{date}"),
        format!("## Status: ✅ Done\n {prefix}{date}"),
        format!("## Status: ✅ Done\n**Closed at:**{date}"),
        format!("## Status: ✅ Done\n{prefix}{date} "),
        format!("## Status: ✅ Done\n{prefix}{date}\n{prefix}invalid"),
        format!("## Status: ✅ Done\n{prefix}{date}\n{prefix}{date}"),
        format!("## Status: ✅ Done\n{prefix}2026-02-30T00:00:00Z"),
        format!("## Status: ✅ Done\n{prefix}2026-01-01T00:00:00"),
        format!("## Status: ✅ Done\n{prefix}{}", long_date(108)),
    ] {
        assert_eq!(
            checklist_lifecycle(&content),
            ChecklistLifecycle::Unknown,
            "{content}"
        );
    }
}
