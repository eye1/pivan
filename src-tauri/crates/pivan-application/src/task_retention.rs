//! Independent retention cadence. The helper alone owns deletion eligibility/parent lifetime.
use pivan_domain::task_retention::delay;
use std::time::{Duration, SystemTime};
const WAKE_CHECK: Duration = Duration::from_secs(60);

pub trait Maintenance {
    fn cancelled(&mut self) -> bool;
    fn stop_requested(&mut self) -> bool;
    fn sample_clock(&mut self) -> SystemTime;
    /// A committed lifecycle/CI hint; always revalidated by the helper.
    fn wake_requested(&mut self) -> bool {
        false
    }
    /// Optional next due deadline relative to completion; no deletion authority.
    fn sweep(&mut self) -> Option<Duration>;
    /// False on stop or channel disconnection, true on timeout or wake.
    fn wait(&mut self, duration: Duration) -> bool;
}

pub fn run(interval: Duration, effects: &mut impl Maintenance) {
    let mut last = None;
    let mut cadence = interval;
    let mut wake = false;
    loop {
        if effects.cancelled() || effects.stop_requested() {
            break;
        }
        wake |= effects.wake_requested();
        let sampled = effects.sample_clock();
        let remaining = delay(last, sampled, cadence);
        // Coalesce hints with a minimum interval; sustained writes cannot create
        // parallel sweeps or a busy retry loop. Startup is always immediate.
        if remaining.is_zero() || (wake && delay(last, sampled, WAKE_CHECK).is_zero()) {
            cadence = effects
                .sweep()
                .unwrap_or(interval)
                .max(WAKE_CHECK)
                .min(interval);
            last = Some(effects.sample_clock());
            wake = false;
        }
        if effects.cancelled() {
            break;
        }
        let wait = delay(last, effects.sample_clock(), cadence).min(WAKE_CHECK);
        if !effects.wait(wait) {
            break;
        }
    }
}

#[cfg(test)]
mod tests;
