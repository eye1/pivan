//! Bounded process-memory diagnostics only. No collector, persistence or reset authority.
use serde::Serialize;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const WINDOW_MS: u64 = 6 * 60 * 60 * 1000;
const MAX_SAMPLES: usize = 361;
const MAX_RELOADS: usize = 2048;
const JS_MAX: u64 = (1_u64 << 53) - 1;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Point {
    pub sample_id: String,
    pub value_kb: u64,
    pub backend_kb: u64,
    pub frontend_kb: u64,
    pub collected_at_ms: u64,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reload {
    pub sequence: u64,
    pub at_ms: u64,
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct History {
    pub app_identity: Option<String>,
    pub revision: u64,
    pub samples: Vec<Point>,
    pub reloads: Vec<Reload>,
}
#[derive(Default)]
struct Store {
    history: History,
    // Keep the high-water provenance even after expiry; rollback cannot replay it.
    last: Option<(String, u64)>,
}
static STORE: Mutex<Store> = Mutex::new(Store {
    history: History {
        app_identity: None,
        revision: 0,
        samples: Vec::new(),
        reloads: Vec::new(),
    },
    last: None,
});

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(JS_MAX as u128) as u64
}
impl Store {
    fn advance(&mut self) {
        self.history.revision = self.history.revision.saturating_add(1).min(JS_MAX);
    }
    fn prune(&mut self, now: u64) {
        let cutoff = now.saturating_sub(WINDOW_MS);
        let before = (self.history.samples.len(), self.history.reloads.len());
        self.history
            .samples
            .retain(|p| p.collected_at_ms >= cutoff && p.collected_at_ms <= now);
        self.history
            .reloads
            .retain(|p| p.at_ms >= cutoff && p.at_ms <= now);
        if before != (self.history.samples.len(), self.history.reloads.len()) {
            self.advance();
        }
    }
    fn observe(&mut self, identity: Option<&str>, point: Option<Point>, now: u64) -> History {
        if let Some(identity) = identity.filter(|s| !s.is_empty() && s.len() <= 128) {
            if self.history.app_identity.as_deref() != Some(identity) {
                // First identification preserves already-observed startup reloads.
                if self.history.app_identity.is_some() {
                    self.history.reloads.clear();
                }
                self.history.samples.clear();
                self.last = None;
                self.history.app_identity = Some(identity.to_owned());
                self.advance();
            }
            if let Some(point) = point {
                if !point.sample_id.is_empty()
                    && point.sample_id.len() <= 128
                    && point.value_kb > 0
                    && point.value_kb <= JS_MAX
                    && point.backend_kb.checked_add(point.frontend_kb) == Some(point.value_kb)
                    && point.collected_at_ms <= now
                    && point.collected_at_ms >= now.saturating_sub(WINDOW_MS)
                    && self.last.as_ref().is_none_or(|(id, at)| {
                        id != &point.sample_id && point.collected_at_ms > at.saturating_add(1500)
                    })
                {
                    self.last = Some((point.sample_id.clone(), point.collected_at_ms));
                    self.history.samples.push(point);
                    if self.history.samples.len() > MAX_SAMPLES {
                        self.history.samples.remove(0);
                    }
                    self.advance();
                }
            }
        }
        self.prune(now);
        self.history.clone()
    }
    fn reload(&mut self, sequence: u64, at_ms: u64, now: u64) {
        self.prune(now);
        if sequence == 0
            || sequence > JS_MAX
            || self.history.reloads.iter().any(|r| r.sequence == sequence)
        {
            return;
        }
        if at_ms > now || at_ms < now.saturating_sub(WINDOW_MS) {
            return;
        }
        self.history.reloads.push(Reload { sequence, at_ms });
        // Concurrent callbacks can finish out of order; retain newest sequence facts.
        self.history.reloads.sort_by_key(|r| r.sequence);
        if self.history.reloads.len() > MAX_RELOADS {
            self.history.reloads.remove(0);
        }
        self.advance();
    }
}
pub(crate) fn observe(identity: Option<&str>, point: Option<Point>) -> Option<History> {
    STORE
        .lock()
        .ok()
        .map(|mut store| store.observe(identity, point, now_ms()))
}
pub(crate) fn reload(sequence: u64) {
    let at_ms = now_ms();
    if let Ok(mut store) = STORE.lock() {
        store.reload(sequence, at_ms, now_ms());
    }
}

#[cfg(test)]
mod tests {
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
            assert_eq!(recovered.reloads.len(), sequence as usize);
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
}
