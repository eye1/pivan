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
    wake: bool,
    due: Option<Duration>,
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
    fn wake_requested(&mut self) -> bool {
        std::mem::take(&mut self.wake)
    }
    fn sweep(&mut self) -> Option<Duration> {
        self.runs += 1;
        self.clock += Duration::from_secs(10);
        if self.cancel_during_sweep {
            self.cancelled = true;
        }
        self.due
    }
    fn wait(&mut self, duration: Duration) -> bool {
        self.waits.push(duration);
        if let Some(advance) = self.advances.pop_front() {
            self.clock += advance;
            self.wake = self.due.is_none();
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
        wake: false,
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
fn committed_hints_coalesce_but_wake_before_daily_deadline() {
    let mut effects = fixture();
    effects.advances = [Duration::from_secs(1), Duration::from_secs(59)].into();
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 2);
    assert_eq!(effects.waits.len(), 3);
}
#[test]
fn physical_deadline_runs_without_an_event_and_without_stacking() {
    let mut effects = fixture();
    effects.due = Some(Duration::from_secs(120));
    effects.advances = [Duration::from_secs(119), Duration::from_secs(1), DAY * 5].into();
    run(DAY, &mut effects);
    assert_eq!(effects.runs, 3);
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
