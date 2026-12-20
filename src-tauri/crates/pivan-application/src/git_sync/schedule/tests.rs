use super::*;

#[test]
fn cadence_cooldown_latest_reason_and_suspend_are_distinct() {
    let mut schedule = Schedule::start(0);
    assert_eq!(schedule.due(999, false), None);
    assert_eq!(schedule.due(1000, false).as_deref(), Some("startup"));
    schedule.hint(2000, "a".into());
    schedule.hint(3000, "b".into());
    assert_eq!(schedule.pending.as_ref().unwrap().0, 301000);
    assert_eq!(schedule.due(60000, false), None);
    assert_eq!(
        schedule.due(120000, false).as_deref(),
        Some("scheduled-refresh")
    );
    assert_eq!(schedule.due(301000, false).as_deref(), Some("b"));
    assert_eq!(
        schedule.due(9 * MINUTE, false).as_deref(),
        Some("scheduled-refresh")
    );
    assert_eq!(schedule.due(9 * MINUTE, false), None);
}
#[test]
fn running_and_recent_failed_attempts_skip_periodic_without_stacking() {
    let mut schedule = Schedule::start(0);
    schedule.due(1000, false);
    schedule.last_attempt = Some(55000);
    assert_eq!(schedule.due(60000, false), None);
    assert_eq!(schedule.due(120000, true), None);
    assert_eq!(schedule.due(120001, false), None);
    assert_eq!(
        schedule.due(180000, false).as_deref(),
        Some("scheduled-refresh")
    );
}
#[test]
fn storm_is_one_latest_pending_hint() {
    let mut schedule = Schedule::start(0);
    schedule.due(1000, false);
    for index in 0..10000 {
        schedule.hint(2000 + index, index.to_string());
    }
    assert_eq!(schedule.due(301000, false).as_deref(), Some("9999"));
    assert!(schedule.pending.is_none());
}
