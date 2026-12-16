use super::*;
fn point(id: u64, at: u64) -> Point {
    Point {
        sample_id: id.to_string(),
        value_kb: 1024,
        backend_kb: 256,
        frontend_kb: 768,
        collected_at_ms: at,
    }
}
#[test]
fn rejects_inconsistent_components_and_retains_measured_zero() {
    let mut store = Store::default();
    let mut invalid = point(1, 10_000);
    invalid.backend_kb = 0;
    assert!(store
        .observe(Some("birth"), Some(invalid), 10_000)
        .samples
        .is_empty());
    let mut zero = point(2, 12_000);
    zero.backend_kb = 0;
    zero.frontend_kb = 1024;
    let history = store.observe(Some("birth"), Some(zero), 12_000);
    assert_eq!(history.samples[0].backend_kb, 0);
    assert_eq!(history.samples[0].frontend_kb, 1024);
}
#[test]
fn native_run_survives_documents_but_fresh_store_is_empty() {
    let mut store = Store::default();
    store.observe(Some("birth"), Some(point(1, 10_000)), 10_000);
    for sequence in 1..=2 {
        store.reload(sequence, 10_000 + sequence * 1000, 13_000);
        let recovered = store.observe(Some("birth"), Some(point(1, 10_000)), 13_000);
        assert_eq!(recovered.samples.len(), 1);
        assert_eq!(recovered.reloads.len(), usize::try_from(sequence).unwrap());
    }
    assert!(Store::default().history.samples.is_empty());
    assert!(Store::default().history.reloads.is_empty());
    let changed = store.observe(Some("new-birth"), None, 13_000);
    assert!(changed.samples.is_empty());
    assert!(changed.reloads.is_empty());
}
#[test]
fn inclusive_expiry_failure_cache_and_clock_boundaries() {
    let mut store = Store::default();
    store.observe(Some("birth"), Some(point(1, 100_000)), 100_000);
    store.reload(1, 100_000, 100_000);
    for p in [
        point(1, 102_000),
        point(2, 99_000),
        point(3, 101_500),
        point(4, 200_000),
    ] {
        assert_eq!(
            store.observe(Some("birth"), Some(p), 102_000).samples.len(),
            1
        );
    }
    assert_eq!(WINDOW_MS, 21_600_000);
    let boundary = store.observe(None, None, 100_000 + 21_600_000);
    assert_eq!(boundary.samples.len(), 1);
    assert_eq!(boundary.reloads.len(), 1);
    let expired = store.observe(None, None, 100_001 + 21_600_000);
    assert!(expired.samples.is_empty() && expired.reloads.is_empty());
    assert!(store
        .observe(Some("birth"), Some(point(1, 100_000)), 100_000)
        .samples
        .is_empty());
    store.observe(Some("birth"), Some(point(5, 200_000)), 200_000);
    assert!(store.observe(None, None, 150_000).samples.is_empty());
}
#[test]
fn finite_caps_and_ordered_events_do_not_synthesize_samples() {
    let mut store = Store::default();
    for id in 0..1500 {
        store.observe(Some("birth"), Some(point(id, id * 2000)), id * 2000);
    }
    assert_eq!(MAX_SAMPLES, 361);
    assert_eq!(store.history.samples.len(), 361);
    assert_eq!(store.history.samples.first().unwrap().sample_id, "1139");
    for seq in (1..=2200).rev() {
        store.reload(seq, 3_000_000, 3_000_000);
    }
    assert_eq!(store.history.reloads.len(), 2048);
    assert_eq!(store.history.reloads.first().unwrap().sequence, 153);
    let revision = store.history.revision;
    store.reload(2200, 3_000_000, 3_000_000);
    assert_eq!(store.history.revision, revision);
    let mut empty = Store::default();
    empty.reload(1, 100, 100);
    let cut = empty.observe(Some("birth"), None, 100);
    assert!(cut.samples.is_empty());
    assert_eq!(cut.reloads.len(), 1);
}
