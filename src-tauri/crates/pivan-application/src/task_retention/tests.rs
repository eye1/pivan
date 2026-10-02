use super::*;
use std::collections::VecDeque;
const DAY: Duration = Duration::from_secs(86400);
struct Fixture {
    clock: SystemTime,
    advances: VecDeque<Duration>,
    cancelled: bool,
    runs: usize,
    waits: Vec<Duration>,
    cancel_during_sweep: bool,
    wake_after_wait: bool,
    pending: bool,
    due: Option<SystemTime>,
}
impl Maintenance for Fixture {
    fn cancelled(&mut self) -> bool {
        self.cancelled
    }
    fn stop_requested(&mut self) -> bool {
        false
    }
    fn wake_requested(&mut self) -> bool {
        std::mem::take(&mut self.pending)
    }
    fn sample_clock(&mut self) -> SystemTime {
        self.clock
    }
    fn next_due(&mut self) -> Option<SystemTime> {
        self.due
    }
    fn sweep(&mut self) {
        if self.due.is_some_and(|due| self.clock >= due) {
            self.due = None;
        }
        self.runs += 1;
        self.clock += Duration::from_secs(10);
        if self.cancel_during_sweep {
            self.cancelled = true;
        }
    }
    fn wait(&mut self, duration: Duration) -> bool {
        self.waits.push(duration);
        if std::mem::take(&mut self.wake_after_wait) {
            self.pending = true;
        }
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
        runs: 0,
        waits: vec![],
        cancel_during_sweep: false,
        wake_after_wait: false,
        pending: false,
        due: None,
    }
}
#[test]
fn first_open_and_missed_days_do_not_stack_sweeps() {
    let mut effects = fixture();
    effects.advances = [DAY * 5, Duration::from_secs(1)].into();
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 2);
    assert_eq!(effects.waits, [Duration::from_secs(60); 3]);
}
#[test]
fn cancellation_during_sweep_prevents_next_wait_and_run() {
    let mut effects = fixture();
    effects.cancel_during_sweep = true;
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 1);
    assert!(effects.waits.is_empty());
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 1);
}
#[test]
fn terminal_wake_has_one_settlement_retry_then_daily_not_a_poll_loop() {
    let mut effects = fixture();
    effects.wake_after_wait = true;
    effects.advances = [WAKE_CHECK, WAKE_CHECK, WAKE_CHECK, DAY * 3].into();
    run(DAY, &mut effects);
    // Open, terminal hint, one follow-up, then the missed-day catch-up only.
    assert_eq!(effects.runs, 4);
    assert_eq!(effects.waits, [WAKE_CHECK; 5]);
}

#[test]
fn helper_deadline_wakes_before_daily_cadence_and_resume_catches_up() {
    let mut effects = fixture();
    effects.due = Some(SystemTime::UNIX_EPOCH + Duration::from_secs(45));
    effects.advances = [Duration::from_secs(35), Duration::from_secs(60)].into();
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 2);
    assert_eq!(effects.waits[0], Duration::from_secs(35));
    assert_eq!(effects.waits[1..], [WAKE_CHECK; 2]);

    let mut resumed = fixture();
    resumed.clock = SystemTime::UNIX_EPOCH + DAY * 3;
    resumed.due = Some(SystemTime::UNIX_EPOCH + DAY);
    run(DAY, &mut resumed);
    assert_eq!(resumed.runs, 1);
    assert!(resumed.due.is_none());
}

#[test]
fn rollback_and_subsecond_interval_preserve_exact_duration() {
    let time = SystemTime::UNIX_EPOCH + DAY;
    assert_eq!(delay(Some(time), time - DAY, DAY), DAY);
    assert_eq!(
        delay(
            Some(time),
            time + Duration::from_nanos(1),
            Duration::from_nanos(2)
        ),
        Duration::from_nanos(1)
    );
}
