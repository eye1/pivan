use super::RemoteCiMonitorStartRequest;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(not(test))]
#[derive(Debug)]
pub(crate) enum RemoteCiMonitorSchedulerCommand {
    Stop,
}

#[cfg(test)]
pub(crate) use clock_tests::RemoteCiMonitorSchedulerCommand;

impl RemoteCiMonitorSchedulerCommand {
    fn stops_scheduler(&self) -> bool {
        matches!(self, Self::Stop)
    }
}

#[derive(Default)]
pub(crate) struct RemoteCiMonitorScheduler {
    command_tx: Option<Sender<RemoteCiMonitorSchedulerCommand>>,
    cancelled: Arc<AtomicBool>,
}

pub(crate) type RemoteCiMonitorSchedulerState = Mutex<RemoteCiMonitorScheduler>;
const MIN_REMOTE_CI_INTERVAL_MS: u64 = 180 * 1000;

impl RemoteCiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        crate::scheduler_observations::inactive("remote-ci");
        if let Some(command_tx) = self.command_tx.take() {
            let _scheduler_already_stopped = command_tx.send(RemoteCiMonitorSchedulerCommand::Stop);
        }
    }

    pub(crate) fn replace(&mut self, command_tx: Sender<RemoteCiMonitorSchedulerCommand>) {
        self.stop();
        self.cancelled = Arc::new(AtomicBool::new(false));
        self.command_tx = Some(command_tx);
    }

    pub(crate) fn cancellation(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }
}

pub(crate) fn scheduler_interval(request: &RemoteCiMonitorStartRequest) -> Duration {
    Duration::from_millis(
        request
            .interval_ms
            .unwrap_or(MIN_REMOTE_CI_INTERVAL_MS)
            .max(MIN_REMOTE_CI_INTERVAL_MS),
    )
}

trait SchedulerClock {
    fn now(&self) -> Instant;
    fn receive(
        &mut self,
        receiver: &Receiver<RemoteCiMonitorSchedulerCommand>,
        timeout: Duration,
    ) -> Result<RemoteCiMonitorSchedulerCommand, std::sync::mpsc::RecvTimeoutError>;
}
struct MonotonicClock;
impl SchedulerClock for MonotonicClock {
    fn now(&self) -> Instant {
        Instant::now()
    }
    fn receive(
        &mut self,
        receiver: &Receiver<RemoteCiMonitorSchedulerCommand>,
        timeout: Duration,
    ) -> Result<RemoteCiMonitorSchedulerCommand, std::sync::mpsc::RecvTimeoutError> {
        receiver.recv_timeout(timeout)
    }
}

fn wait_for_scheduler_cooldown(
    command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>,
    last_started: Option<Instant>,
    interval: Duration,
    clock: &mut impl SchedulerClock,
    refresh_metadata: &mut bool,
) -> bool {
    let Some(last_started) = last_started else {
        return true;
    };
    loop {
        let elapsed = clock.now().saturating_duration_since(last_started);
        if elapsed >= interval {
            return true;
        }
        match clock.receive(command_rx, interval.saturating_sub(elapsed)) {
            Ok(command) if command.stops_scheduler() => return false,
            Ok(_) => *refresh_metadata = true,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return false,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

fn drain_scheduler_commands(
    command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>,
    refresh_metadata: &mut bool,
) -> bool {
    loop {
        match command_rx.try_recv() {
            Ok(command) if command.stops_scheduler() => return false,
            Ok(_) => *refresh_metadata = true,
            Err(std::sync::mpsc::TryRecvError::Disconnected) => return false,
            Err(std::sync::mpsc::TryRecvError::Empty) => return true,
        }
    }
}

pub(crate) fn run_remote_ci_monitor_scheduler<F: FnMut(bool)>(
    command_rx: Receiver<RemoteCiMonitorSchedulerCommand>,
    interval: Duration,
    run_once: F,
) {
    run_with_clock(command_rx, interval, run_once, &mut MonotonicClock);
}

fn run_with_clock<F: FnMut(bool)>(
    command_rx: Receiver<RemoteCiMonitorSchedulerCommand>,
    interval: Duration,
    mut run_once: F,
    clock: &mut impl SchedulerClock,
) {
    let mut last_started = None;
    let mut refresh_metadata = false;
    loop {
        if !wait_for_scheduler_cooldown(
            &command_rx,
            last_started,
            interval,
            clock,
            &mut refresh_metadata,
        ) || !drain_scheduler_commands(&command_rx, &mut refresh_metadata)
        {
            break;
        }
        last_started = Some(clock.now());
        run_once(std::mem::take(&mut refresh_metadata));
    }
}

pub(crate) fn stop_scheduler(state: &RemoteCiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn scheduler_channel() -> (
    Sender<RemoteCiMonitorSchedulerCommand>,
    Receiver<RemoteCiMonitorSchedulerCommand>,
) {
    channel()
}

#[cfg(test)]
#[path = "scheduler/clock_tests.rs"]
mod clock_tests;
