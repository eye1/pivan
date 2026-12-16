use super::*;

impl RootSession {
    pub(super) fn cycle_at(
        &mut self,
        binding: ScanBinding<&Path>,
        cancelled: &AtomicBool,
        now: i64,
        budget: Option<usize>,
        cache_dir: Option<&Path>,
    ) -> Cycle {
        let mono = self
            .last_mono
            .zip(self.last_wall)
            .map(|(at, previous)| {
                at.checked_add(Duration::from_millis(
                    now.saturating_sub(previous).max(0).unsigned_abs(),
                ))
                .unwrap_or(at)
            })
            .unwrap_or_else(Instant::now);
        self.cycle_with_clock(binding, cancelled, || now, || mono, budget, cache_dir)
    }
}
