use super::*;

const SINCE: i64 = 1_767_225_600_000;

fn checklist(status: &str, closed: &str) -> String {
    format!("# T\n\n## Status: {status}\n**Closed at:** {closed}\n")
}

#[test]
fn only_tasks_done_after_the_switch_count() {
    let after = "2026-01-01T00:00:01Z";
    for (status, closed, expected) in [
        ("✅ Done", after, Some(SINCE + 1000)),
        ("✅ Done", "2026-01-01T00:00:00Z", None),
        ("✅ Done", "2025-12-31T23:59:59Z", None),
        ("❌ Cancelled", after, None),
        ("🟡 In progress", after, None),
    ] {
        assert_eq!(
            finished_since(&checklist(status, closed), SINCE),
            expected,
            "{status} {closed}"
        );
    }
}

#[test]
fn a_task_with_both_marks_is_not_open_work() {
    let decided = "### 2026-01-02 10:00 — Review decided\n\n- Kept.\n";
    let friction = "### 2026-01-02 09:00 — slow\n\n- Cost: retries\n";
    let processed = format!("{friction}- Processed: 2026-01-02 · nothing to do: once\n");
    assert_eq!(open_item("t", SINCE, decided, ""), None);
    assert_eq!(open_item("t", SINCE, decided, &processed), None);
    let malformed_decision = decided.replace("10:00", "99:99");
    let unreviewed = open_item("t", SINCE, &malformed_decision, &processed).unwrap();
    assert!(!unreviewed.review_decided);
    let pending = open_item("t", SINCE, decided, friction).unwrap();
    assert_eq!(pending.unprocessed_friction, 1);
}
