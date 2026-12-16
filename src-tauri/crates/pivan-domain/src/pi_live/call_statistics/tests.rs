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
fn formulas_coverage_and_delta_corrections() {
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
    assert_eq!(
        s.summary.output_tokens_sum / (s.summary.rate_duration_ms_sum / 1000.0),
        20.0
    );
    assert!(s.late_usage(
        Key {
            generation: 1,
            attempt: 3
        },
        Some(0.0)
    ));
    assert!(!s.late_usage(
        Key {
            generation: 1,
            attempt: 3
        },
        Some(900.0)
    ));
    assert_eq!(s.summary.rate_measured_count, 2);
    assert_eq!(s.summary.rate_duration_ms_sum, 7000.0);
    assert!(s.saved().valid());
}
#[test]
fn text_rate_weights_matching_intervals_and_survives_restore() {
    let mut s = Statistics::default();
    for (attempt, outcome, ms, tokens) in [
        (1, Outcome::Completed, 1000, Some(100.0)),
        (2, Outcome::Completed, 9000, Some(100.0)),
        (3, Outcome::Interrupted, 500, None),
        (4, Outcome::Failed, 500, None),
        (5, Outcome::Completed, 0, Some(900.0)),
        (6, Outcome::Completed, 1000, None),
    ] {
        let output = (outcome == Outcome::Completed).then_some(9999.0);
        let mut r = record(attempt, outcome, Some(ms + 2000), None, output);
        r.text = Some(TextOutput {
            output_ms: ms,
            output_tokens: tokens,
        });
        s.start();
        s.finish(r.clone());
        s.finish(r);
    }
    assert_eq!(s.summary.text.rate_measured_count, 2);
    assert_eq!(s.summary.text.output_tokens_sum, 200.0);
    assert_eq!(s.summary.text.output_ms_sum, 10000.0);
    assert_eq!(
        s.summary.text.output_tokens_sum / (s.summary.text.output_ms_sum / 1000.0),
        20.0
    );
    assert!(s.saved().valid());
    let mut restored = Statistics::default();
    assert!(restored.restore(s.saved()));
    assert_eq!(restored.summary.text, s.summary.text);
    let mut zero = record(7, Outcome::Completed, Some(3000), None, None);
    zero.text = Some(TextOutput {
        output_ms: 1000,
        output_tokens: Some(0.0),
    });
    restored.start();
    restored.finish(zero);
    assert_eq!(restored.summary.text.output_tokens_sum, 200.0);
    assert_eq!(restored.summary.text.output_ms_sum, 11000.0);
    assert_eq!(restored.summary.text.rate_measured_count, 3);
    assert!(restored.saved().valid());
}
#[test]
fn long_session_eviction_preserves_totals_and_rejects_old_corrections() {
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
    assert!(!s.late_usage(
        Key {
            generation: 1,
            attempt: 1
        },
        Some(1.0)
    ));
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
