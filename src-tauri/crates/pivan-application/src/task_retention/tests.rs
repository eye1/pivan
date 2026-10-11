use super::*;
use std::collections::VecDeque;
const HOUR: Duration = Duration::from_secs(3600);
struct Fixture {
    clock: SystemTime,
    advances: VecDeque<Duration>,
    cancelled: bool,
    runs: Vec<SystemTime>,
    waits: Vec<Duration>,
    cancel_during_sweep: bool,
}
impl Maintenance for Fixture {
    fn cancelled(&mut self) -> bool {
        self.cancelled
    }
    fn stop_requested(&mut self) -> bool {
        false
    }
    fn sample_clock(&mut self) -> SystemTime {
        self.clock
    }
    fn sweep(&mut self) {
        self.runs.push(self.clock);
        self.clock += Duration::from_secs(10);
        if self.cancel_during_sweep {
            self.cancelled = true;
        }
    }
    fn wait(&mut self, duration: Duration) -> bool {
        self.waits.push(duration);
        if let Some(advance) = self.advances.pop_front() {
            self.clock += advance;
            true
        } else {
            false
        }
    }
}
fn fixture() -> Fixture {
    Fixture {
        clock: SystemTime::UNIX_EPOCH,
        advances: VecDeque::new(),
        cancelled: false,
        runs: vec![],
        waits: vec![],
        cancel_during_sweep: false,
    }
}
#[test]
fn first_open_and_missed_hours_do_not_stack_sweeps() {
    let mut effects = fixture();
    effects.advances = [HOUR * 5, Duration::from_secs(1)].into();
    run(HOUR, &mut effects);
    assert_eq!(effects.runs.len(), 2);
    assert_eq!(effects.waits, [Duration::from_secs(60); 3]);
}
#[test]
fn short_wakeups_do_not_accelerate_hourly_completion_cadence() {
    let mut effects = fixture();
    effects.advances = [
        Duration::from_secs(1),
        Duration::from_secs(59),
        Duration::from_secs(3539),
        Duration::from_secs(1),
    ]
    .into();
    run(HOUR, &mut effects);
    assert_eq!(
        effects.runs,
        [
            SystemTime::UNIX_EPOCH,
            SystemTime::UNIX_EPOCH + HOUR + Duration::from_secs(10)
        ]
    );
    assert_eq!(
        effects.waits,
        [
            Duration::from_secs(60),
            Duration::from_secs(60),
            Duration::from_secs(60),
            Duration::from_secs(1),
            Duration::from_secs(60)
        ]
    );
}
#[test]
fn restart_catches_up_immediately() {
    let mut effects = fixture();
    run(HOUR, &mut effects);
    run(HOUR, &mut effects);
    assert_eq!(effects.runs.len(), 2);
}
#[test]
fn cancellation_during_sweep_prevents_next_wait_and_run() {
    let mut effects = fixture();
    effects.cancel_during_sweep = true;
    run(HOUR, &mut effects);
    assert_eq!(effects.runs.len(), 1);
    assert!(effects.waits.is_empty());
    run(HOUR, &mut effects);
    assert_eq!(effects.runs.len(), 1);
}
#[test]
fn rollback_and_subsecond_interval_preserve_exact_duration() {
    let time = SystemTime::UNIX_EPOCH + HOUR;
    assert_eq!(delay(Some(time), time - HOUR, HOUR), HOUR);
    assert_eq!(
        delay(
            Some(time),
            time + Duration::from_nanos(1),
            Duration::from_nanos(2)
        ),
        Duration::from_nanos(1)
    );
}
