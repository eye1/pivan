//! Independent retention cadence. The helper alone owns deletion eligibility/parent lifetime.
use pivan_domain::task_retention::delay;
use std::time::{Duration, SystemTime};
const WAKE_CHECK: Duration = Duration::from_secs(60);

pub trait Maintenance {
    fn cancelled(&mut self) -> bool;
    fn stop_requested(&mut self) -> bool;
    fn sample_clock(&mut self) -> SystemTime;
    /// The helper owns eligibility, not the next routine sweep time.
    fn sweep(&mut self);
    /// False on stop or channel disconnection, true on timeout.
    fn wait(&mut self, duration: Duration) -> bool;
}

pub fn run(interval: Duration, effects: &mut impl Maintenance) {
    let mut last = None;
    loop {
        if effects.cancelled() || effects.stop_requested() {
            break;
        }
        if delay(last, effects.sample_clock(), interval).is_zero() {
            effects.sweep();
            // Completion-based cadence; missed opportunities never queue.
            last = Some(effects.sample_clock());
        }
        if effects.cancelled() {
            break;
        }
        let wait = delay(last, effects.sample_clock(), interval).min(WAKE_CHECK);
        if !effects.wait(wait) {
            break;
        }
    }
}

#[cfg(test)]
mod tests;
