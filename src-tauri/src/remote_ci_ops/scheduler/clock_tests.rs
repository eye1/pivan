use super::*;
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::mpsc::RecvTimeoutError;

#[derive(Debug)]
pub(crate) enum RemoteCiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

struct Clock {
    now: Rc<Cell<Instant>>,
    waits: Vec<Duration>,
    events: VecDeque<(Duration, RemoteCiMonitorSchedulerCommand)>,
}
impl SchedulerClock for Clock {
    fn now(&self) -> Instant {
        self.now.get()
    }
    fn receive(
        &mut self,
        receiver: &Receiver<RemoteCiMonitorSchedulerCommand>,
        timeout: Duration,
    ) -> Result<RemoteCiMonitorSchedulerCommand, RecvTimeoutError> {
        if let Ok(command) = receiver.try_recv() {
            return Ok(command);
        }
        self.waits.push(timeout);
        if self
            .events
            .front()
            .is_some_and(|(delay, _)| *delay <= timeout)
        {
            let (delay, command) = self.events.pop_front().unwrap();
            self.now.set(self.now.get() + delay);
            Ok(command)
        } else {
            if let Some((delay, _)) = self.events.front_mut() {
                *delay -= timeout;
            }
            self.now.set(self.now.get() + timeout);
            Err(RecvTimeoutError::Timeout)
        }
    }
}

#[test]
fn immediate_then_start_spacing_under_fast_slow_and_overrun_work() {
    for (work, expected_wait, spacing) in
        [(0, 180, 180), (57, 123, 180), (180, 0, 180), (237, 0, 237)]
    {
        let now = Rc::new(Cell::new(Instant::now()));
        let mut clock = Clock {
            now: now.clone(),
            waits: vec![],
            events: VecDeque::new(),
        };
        let (tx, rx) = scheduler_channel();
        let starts = RefCell::new(vec![]);
        run_with_clock(
            rx,
            Duration::from_secs(180),
            |refresh| {
                assert!(!refresh);
                starts.borrow_mut().push(now.get());
                now.set(now.get() + Duration::from_secs(work));
                if starts.borrow().len() == 2 {
                    tx.send(RemoteCiMonitorSchedulerCommand::Stop).unwrap();
                }
            },
            &mut clock,
        );
        let starts = starts.borrow();
        assert_eq!(starts.len(), 2);
        assert_eq!(
            starts[1].duration_since(starts[0]),
            Duration::from_secs(spacing)
        );
        if expected_wait != 0 {
            assert_eq!(clock.waits[0], Duration::from_secs(expected_wait));
        }
    }
}

#[test]
fn requests_in_execution_and_cooldown_coalesce_into_one_admitted_refresh() {
    let now = Rc::new(Cell::new(Instant::now()));
    let mut clock = Clock {
        now: now.clone(),
        waits: vec![],
        events: VecDeque::from([
            (
                Duration::from_secs(10),
                RemoteCiMonitorSchedulerCommand::RunRequested,
            ),
            (
                Duration::from_secs(10),
                RemoteCiMonitorSchedulerCommand::RunRequested,
            ),
        ]),
    };
    let (tx, rx) = scheduler_channel();
    let calls = RefCell::new(vec![]);
    run_with_clock(
        rx,
        Duration::from_secs(180),
        |refresh| {
            calls.borrow_mut().push((now.get(), refresh));
            if calls.borrow().len() == 1 {
                now.set(now.get() + Duration::from_secs(57));
                for _ in 0..10 {
                    tx.send(RemoteCiMonitorSchedulerCommand::RunRequested)
                        .unwrap();
                }
            } else if calls.borrow().len() == 3 {
                tx.send(RemoteCiMonitorSchedulerCommand::Stop).unwrap();
            }
        },
        &mut clock,
    );
    let calls = calls.borrow();
    assert_eq!(
        calls
            .iter()
            .map(|(_, refresh)| *refresh)
            .collect::<Vec<_>>(),
        vec![false, true, false]
    );
    assert_eq!(
        calls[1].0.duration_since(calls[0].0),
        Duration::from_secs(180)
    );
    assert_eq!(
        calls[2].0.duration_since(calls[1].0),
        Duration::from_secs(180)
    );
}

#[test]
fn stop_during_cooldown_prevents_refresh_and_initial_disconnect_prevents_work() {
    let now = Rc::new(Cell::new(Instant::now()));
    let mut clock = Clock {
        now: now.clone(),
        waits: vec![],
        events: VecDeque::from([(
            Duration::from_secs(10),
            RemoteCiMonitorSchedulerCommand::Stop,
        )]),
    };
    let (_tx, rx) = scheduler_channel();
    let mut calls = 0;
    run_with_clock(
        rx,
        Duration::from_secs(180),
        |_| {
            calls += 1;
        },
        &mut clock,
    );
    assert_eq!(calls, 1);
    let (tx, rx) = scheduler_channel();
    drop(tx);
    run_with_clock(
        rx,
        Duration::from_secs(180),
        |_| panic!("disconnected scheduler ran"),
        &mut clock,
    );
}

#[test]
fn stop_after_overrun_wins_over_queued_refresh() {
    let now = Rc::new(Cell::new(Instant::now()));
    let mut clock = Clock {
        now: now.clone(),
        waits: vec![],
        events: VecDeque::new(),
    };
    let (tx, rx) = scheduler_channel();
    let mut calls = 0;
    run_with_clock(
        rx,
        Duration::from_secs(180),
        |_| {
            calls += 1;
            now.set(now.get() + Duration::from_secs(237));
            tx.send(RemoteCiMonitorSchedulerCommand::RunRequested)
                .unwrap();
            tx.send(RemoteCiMonitorSchedulerCommand::Stop).unwrap();
        },
        &mut clock,
    );
    assert_eq!(calls, 1);
    assert!(clock.waits.is_empty());
}
