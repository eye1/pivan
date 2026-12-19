use super::*;
fn record(
    attempt: u64,
    outcome: Outcome,
    duration: Option<u64>,
    first: Option<u64>,
    output: Option<f64>,
) -> Record {
    Record {
        key: Key {
            generation: 1,
            attempt,
        },
        outcome,
        duration_ms: duration,
        first_ms: first,
        output_tokens: output,
        answer: None,
        text: None,
    }
}
#[test]
fn call_and_first_wait_aggregates_remain_valid() {
    let mut s = Statistics::default();
    for r in [
        record(1, Outcome::Completed, Some(5000), Some(2000), Some(100.0)),
        record(2, Outcome::Failed, Some(1000), Some(500), None),
        record(3, Outcome::Completed, Some(2000), None, None),
        record(4, Outcome::Cancelled, None, None, None),
    ] {
        s.start();
        s.finish(r);
    }
    assert_eq!(
        s.summary.first_ms_sum / to_number(s.summary.first_measured_count),
        1250.0
    );
    assert_eq!(s.summary.duration_ms_sum, 8000.0);
    assert!(s.saved().valid());
}
#[test]
fn long_session_eviction_preserves_totals() {
    let mut s = Statistics::default();
    for attempt in 1..=10000 {
        s.start();
        s.start();
        let r = record(attempt, Outcome::Completed, Some(10), Some(5), None);
        s.finish(r.clone());
        s.finish(r);
    }
    assert_eq!(s.order.len(), RECORD_LIMIT);
    assert_eq!(s.records.len(), RECORD_LIMIT);
    assert_eq!(s.summary.calls, 10000);
    assert_eq!(s.summary.duration_ms_sum, 100000.0);
    assert!(s.saved().valid());
}
#[test]
fn restore_merges_fresh_observations_and_marks_lost_active_incomplete() {
    let mut old = Statistics::default();
    old.start();
    let mut fresh = Statistics::default();
    fresh.start();
    assert!(fresh.restore(old.saved()));
    assert_eq!(fresh.summary.calls, 2);
    assert_eq!(fresh.summary.incomplete, 1);
    assert_eq!(fresh.summary.pending, 1);
    assert!(fresh.summary.valid());
    let mut invalid = old.saved();
    invalid.summary.first_ms_sum = f64::NAN;
    assert!(!fresh.restore(invalid));
}

#[test]
fn millisecond_sums_convert_exactly_and_round_like_the_previous_cast() {
    assert_eq!(to_number(0), 0.0);
    assert_eq!(to_number(4_294_967_297), 4_294_967_297.0);
    assert_eq!(to_number(MAX_COUNT), MAX_NUMBER);
    assert_eq!(to_number(MAX_COUNT + 2), 9_007_199_254_740_992.0);
    assert_eq!(to_number(u64::MAX), 2.0_f64.powi(64));
}
