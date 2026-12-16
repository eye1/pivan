use super::CiMonitorStartRequest;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
const MIN_LOCAL_CHECK_INTERVAL_MS: u64 = 180_000;
#[derive(Debug)]
pub(crate) enum CiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

#[derive(Default)]
pub(crate) struct CiMonitorScheduler {
    command_tx: Option<Sender<CiMonitorSchedulerCommand>>,
    cancelled: Arc<AtomicBool>,
}

pub(crate) type CiMonitorSchedulerState = Mutex<CiMonitorScheduler>;

impl CiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        crate::scheduler_observations::inactive("local-check");
        if let Some(command_tx) = self.command_tx.take() {
            let _scheduler_already_stopped = command_tx.send(CiMonitorSchedulerCommand::Stop);
        }
    }

    pub(crate) fn replace(&mut self, command_tx: Sender<CiMonitorSchedulerCommand>) {
        self.stop();
        self.cancelled = Arc::new(AtomicBool::new(false));
        self.command_tx = Some(command_tx);
    }

    pub(crate) fn cancellation(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub(crate) fn request_run(&self) -> Result<(), String> {
        let Some(command_tx) = &self.command_tx else {
            return Err("CI monitor scheduler is not running".to_string());
        };
        command_tx
            .send(CiMonitorSchedulerCommand::RunRequested)
            .map_err(|err| format!("Failed to request local harness check: {err}"))
    }
}

pub(crate) fn scheduler_interval(request: &CiMonitorStartRequest) -> Duration {
    Duration::from_millis(
        request
            .interval_ms
            .unwrap_or(MIN_LOCAL_CHECK_INTERVAL_MS)
            .max(MIN_LOCAL_CHECK_INTERVAL_MS),
    )
}

fn wait_for_scheduler_cooldown(
    command_rx: &Receiver<CiMonitorSchedulerCommand>,
    last_started: Option<Instant>,
    interval: Duration,
) -> bool {
    let Some(last_started) = last_started else {
        return true;
    };
    loop {
        let elapsed = last_started.elapsed();
        if elapsed >= interval {
            return true;
        }
        match command_rx.recv_timeout(interval.saturating_sub(elapsed)) {
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return false;
            }
            Ok(CiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

fn drain_scheduler_commands(command_rx: &Receiver<CiMonitorSchedulerCommand>) -> bool {
    loop {
        match command_rx.try_recv() {
            Ok(CiMonitorSchedulerCommand::RunRequested) => continue,
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                return false;
            }
            Err(std::sync::mpsc::TryRecvError::Empty) => return true,
        }
    }
}

pub(crate) fn run_ci_monitor_scheduler<F>(
    command_rx: Receiver<CiMonitorSchedulerCommand>,
    interval: Duration,
    mut run_once: F,
) where
    F: FnMut(),
{
    let mut last_started: Option<Instant> = None;
    loop {
        if !wait_for_scheduler_cooldown(&command_rx, last_started, interval) {
            break;
        }
        if !drain_scheduler_commands(&command_rx) {
            break;
        }
        last_started = Some(Instant::now());
        run_once();

        match command_rx.recv_timeout(interval) {
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(CiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

pub(crate) fn stop_scheduler(state: &CiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn request_scheduler_run(state: &CiMonitorSchedulerState) -> Result<(), String> {
    let scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
    scheduler.request_run()
}

pub(crate) fn scheduler_channel() -> (
    Sender<CiMonitorSchedulerCommand>,
    Receiver<CiMonitorSchedulerCommand>,
) {
    channel()
}
