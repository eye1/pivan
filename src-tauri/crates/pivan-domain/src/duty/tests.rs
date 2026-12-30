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

#[test]
fn duty_starts_only_reviews_of_items_and_workers_for_what_it_reopened() {
    let item = StartTarget {
        item: ItemState::Current,
        done: true,
        coordinator_watched: false,
        unstarted_repair: false,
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
    let repair = StartTarget {
        item: ItemState::Never,
        done: false,
        unstarted_repair: true,
        ..item
    };
    assert!(check_start("start", repair).is_ok());
    for action in ["review", "resume"] {
        assert!(check_start(action, repair).is_err(), "{action}");
    }
    let watched_repair = StartTarget {
        coordinator_watched: true,
        ..repair
    };
    assert!(check_start("start", watched_repair).is_err());
}

#[test]
fn duty_closes_helpers_in_scope_and_previous_workers_only_after_its_own_follow_up() {
    use CloseTarget::{Helper, ReplacedWorker};
    for (target, started, allowed) in [
        (Helper(Role::Review), true, true),
        (Helper(Role::Review), false, false),
        (Helper(Role::Friction), true, true),
        (Helper(Role::Friction), false, false),
        (Helper(Role::Planning), true, true),
        (Helper(Role::Planning), false, false),
        (Helper(Role::Implementation), true, false),
        (Helper(Role::Implementation), false, false),
        (ReplacedWorker, true, true),
        (ReplacedWorker, false, false),
    ] {
        assert_eq!(may_close(target, started), allowed, "{target:?}");
    }
}
