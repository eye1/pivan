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
fn a_decision_counts_only_outside_fences_and_after_the_last_reopening() {
    let decided = "### 2026-01-02 10:00 — Review decided\n\n- Kept.\n";
    let reopened = "### 2026-01-02 11:00 — task reopened\n\n- Reason: fix\n";
    assert!(!review_decided(""));
    assert!(!review_decided(
        "### 2026-01-02 10:00 — Review\n\n- Verdict: Keep\n"
    ));
    assert!(!review_decided(&format!("```\n{decided}```\n")));
    assert!(review_decided(decided));
    assert!(!review_decided(&format!("{decided}\n{reopened}")));
    assert!(review_decided(&format!("{reopened}\n{decided}")));
}

#[test]
fn a_task_with_both_marks_is_not_open_work() {
    let decided = "### 2026-01-02 10:00 — Review decided\n\n- Kept.\n";
    let friction = "### 2026-01-02 09:00 — slow\n\n- Cost: retries\n";
    let processed = format!("{friction}- Processed: 2026-01-02 · nothing to do: once\n");
    assert_eq!(open_item("t", SINCE, decided, ""), None);
    assert_eq!(open_item("t", SINCE, decided, &processed), None);
    let unreviewed = open_item("t", SINCE, "", &processed).unwrap();
    assert!(!unreviewed.review_decided);
    let pending = open_item("t", SINCE, decided, friction).unwrap();
    assert_eq!(pending.unprocessed_friction, 1);
}

#[test]
fn duty_starts_only_reviews_of_items_and_workers_for_what_it_reopened() {
    let item = StartTarget {
        item: ItemState::Current,
        done: true,
        coordinator_watched: false,
    };
    let reopened = StartTarget {
        item: ItemState::Earlier,
        done: false,
        ..item
    };
    assert!(check_start("review", item).is_ok());
    assert!(check_start("start", reopened).is_ok());
    assert!(check_start("start", item).is_err());
    assert!(check_start("review", reopened).is_err());
    let unknown = StartTarget {
        item: ItemState::Never,
        ..reopened
    };
    assert!(check_start("start", unknown).is_err());
    for action in ["resume", "approve-chain", "revoke"] {
        assert!(check_start(action, item).is_err(), "{action}");
    }
    let watched = StartTarget {
        coordinator_watched: true,
        ..item
    };
    assert!(check_start("review", watched).is_err());
}

#[test]
fn duty_closes_its_helpers_and_the_original_worker_of_an_item() {
    for (role, started, item, allowed) in [
        (Role::Review, true, false, true),
        (Role::Review, false, true, false),
        (Role::Planning, true, false, true),
        (Role::Planning, false, true, false),
        (Role::Implementation, false, true, true),
        (Role::Implementation, true, false, false),
    ] {
        assert_eq!(may_close(role, started, item), allowed, "{role:?}");
    }
}
