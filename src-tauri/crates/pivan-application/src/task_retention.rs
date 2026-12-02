use pivan_domain::task_retention::delay;
use std::time::{Duration, SystemTime};
const WAKE_CHECK: Duration = Duration::from_secs(60);

pub trait Maintenance {
    fn cancelled(&mut self) -> bool;
    fn stop_requested(&mut self) -> bool;
    fn sample_clock(&mut self) -> SystemTime;
    fn sweep(&mut self);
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
