//! Fixed cadence is based on completion, not queued missed ticks or eligibility.
use std::time::{Duration, SystemTime};

pub fn delay(last: Option<SystemTime>, observed: SystemTime, interval: Duration) -> Duration {
    match last {
        None => Duration::ZERO,
        Some(last) => interval.saturating_sub(observed.duration_since(last).unwrap_or_default()),
    }
}
