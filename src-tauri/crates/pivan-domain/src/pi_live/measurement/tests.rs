use super::*;

#[test]
fn attachment_projection_is_read_only_and_identity_bound() {
    let mut measurements = Measurements {
        generation: 1,
        ..Default::default()
    };
    measurements.start(10);
    measurements.first_output(20);
    measurements.finish_outcome(40, Outcome::Completed);
    let published = measurements.snapshot(40);
    let revision = measurements.statistics.revision;
    let first = measurements.current_snapshot(50);
    let second = measurements.current_snapshot(60);
    assert_eq!(first.sequence, published.sequence);
    assert_eq!(second.sequence, published.sequence);
    assert_eq!(second.call_statistics.summary.calls, 1);
    assert_eq!(second.call_statistics.summary.answer.first_ms_sum, 10.0);
    assert_eq!(measurements.statistics.revision, revision);
    measurements.reset();
    let fresh = measurements.current_snapshot(70);
    assert_ne!(fresh.generation, first.generation);
    assert_eq!(fresh.call_statistics.summary.calls, 0);
}

#[test]
fn first_output_ignores_thinking_duplicates_and_later_output() {
    for delay in [0, 10_000] {
        let mut m = Measurements::default();
        m.start(0);
        m.thinking(100);
        assert_eq!(m.current_snapshot(100).first_ms, None);
        m.text_start(500 + delay, 0);
        m.start(750 + delay);
        assert_eq!(m.current_snapshot(900 + delay).first_ms, None);
        m.first_output(1000 + delay);
        m.first_output(2000 + delay);
        m.text_end(3000 + delay, 0);
        m.finish_outcome(10_000 + delay, Outcome::Completed);
        let s = m.current_snapshot(10_000 + delay).call_statistics.summary;
        assert_eq!(
            s.answer.first_ms_sum,
            super::super::call_statistics::to_number(1000 + delay)
        );
        assert_eq!(s.answer.first_measured_count, 1);
        assert!(m.statistics.saved().valid());
    }
}

#[test]
fn thinking_only_and_legacy_any_output_do_not_supply_first() {
    let mut m = Measurements::default();
    m.start(0);
    m.thinking(1000);
    m.finish_outcome(6000, Outcome::Completed);
    assert_eq!(m.statistics.summary.answer, Default::default());
    let mut legacy = m.statistics.saved();
    legacy.summary.first_ms_sum = 4000.0;
    legacy.summary.first_measured_count = 1;
    legacy.records[0].first_ms = Some(4000);
    legacy.records[0].answer = None;
    let mut fresh = Measurements {
        generation: 2,
        ..Default::default()
    };
    assert!(fresh.statistics.restore(legacy));
    fresh.start(10_000);
    fresh.first_output(12_000);
    fresh.finish_outcome(13_000, Outcome::Completed);
    assert_eq!(fresh.statistics.summary.answer.first_ms_sum, 2000.0);
    assert_eq!(fresh.statistics.summary.answer.first_measured_count, 1);
    assert_eq!(fresh.statistics.summary.calls, 2);
}

#[test]
fn tools_and_retry_clear_current_timing_without_changing_saved_waits() {
    let mut m = Measurements::default();
    m.start(0);
    m.first_output(2000);
    m.pause_at(5000, Phase::Tools, Outcome::Interrupted);
    let s = m.snapshot(6500);
    assert_eq!(s.phase, Phase::Tools);
    assert_eq!(s.first_ms, None);
    assert_eq!(s.elapsed_ms, 0);
    assert_eq!(s.call_statistics.summary.answer.first_ms_sum, 2000.0);
    m.retry(Some(2), Some(1000), true);
    assert_eq!(m.snapshot(9000).retry_attempt, Some(2));
    m.start(10_000);
    let s = m.snapshot(11_000);
    assert_eq!(s.phase, Phase::Waiting);
    assert_eq!(s.first_ms, None);
    assert_eq!(s.elapsed_ms, 1000);
    assert!(!s.rate_limited);
    assert_eq!(s.call_statistics.summary.calls, 2);
}
