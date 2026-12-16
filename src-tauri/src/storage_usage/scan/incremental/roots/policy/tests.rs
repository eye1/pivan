use super::*;
#[test]
fn final_episode_expires_persists_and_reopen_rearms() {
    let mut p = Policy::default();
    p.hint(Life::Closed("one".into()), 10);
    let until = p.final_until;
    p.hint(Life::Closed("one".into()), 20);
    assert_eq!(p.final_until, until);
    let bytes = serde_json::to_vec(&p).unwrap();
    let mut p: Policy = serde_json::from_slice(&bytes).unwrap();
    p.complete();
    p.hint(Life::Closed("one".into()), 30);
    assert_eq!(p.final_until, None);
    p.hint(Life::Unknown, 31);
    p.hint(Life::Closed("one".into()), 32);
    assert_eq!(p.final_until, None);
    p.hint(Life::Active, 40);
    p.hint(Life::Closed("two".into()), 50);
    assert_eq!(p.final_until, Some(50 + FINAL_WINDOW));
}

#[test]
fn clock_conversions_saturate_out_of_range_values() {
    assert_eq!(millis(-5), Duration::ZERO);
    assert_eq!(
        millis(i64::MAX),
        Duration::from_millis(i64::MAX.unsigned_abs())
    );
    assert_eq!(ms(Duration::from_millis(7)), 7);
    assert_eq!(ms(Duration::MAX), i64::MAX);
}

#[test]
fn birth_seconds_keep_their_exact_value() {
    assert_eq!(seconds([1_700_000_000, 500_000_000]), 1_700_000_000.5);
    assert_eq!(seconds([-1, 0]), -1.0);
    assert_eq!(seconds([i64::MIN, 0]), -(2.0_f64.powi(63)));
    assert_eq!(seconds([i64::MAX, 0]), 2.0_f64.powi(63));
}
