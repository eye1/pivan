//! Independent retention cadence. The helper alone owns deletion eligibility/parent lifetime.
use pivan_domain::task_retention::delay;
use std::time::{Duration, SystemTime};
const WAKE_CHECK: Duration = Duration::from_secs(60);

pub trait Maintenance {
    fn cancelled(&mut self) -> bool;
    fn stop_requested(&mut self) -> bool;
    /// Coalesced hint only; the helper freshly proves every deletion.
    fn wake_requested(&mut self) -> bool {
        false
    }
    fn sample_clock(&mut self) -> SystemTime;
    fn sweep(&mut self);
    /// False on stop or channel disconnection, true on timeout.
    fn wait(&mut self, duration: Duration) -> bool;
}

pub fn run(interval: Duration, effects: &mut impl Maintenance) {
    let mut last = None;
    let mut retry_at = None;
    loop {
        if effects.cancelled() || effects.stop_requested() {
            break;
        }
        let now = effects.sample_clock();
        let wake = effects.wake_requested();
        let retry = retry_at.is_some_and(|at| now >= at);
        if wake || retry || delay(last, now, interval).is_zero() {
            effects.sweep();
            let completed = effects.sample_clock();
            last = Some(completed);
            // One bounded follow-up after an event handles close-tail/commit or
            // lease-release races. Refusals never create a tight retry loop.
            retry_at = if wake {
                Some(completed + WAKE_CHECK)
            } else {
                None
            };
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
