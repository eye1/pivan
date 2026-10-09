use super::RemoteCiMonitorStartRequest;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
#[derive(Debug)]
pub(crate) enum RemoteCiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

#[derive(Default)]
pub(crate) struct RemoteCiMonitorScheduler {
    command_tx: Option<Sender<RemoteCiMonitorSchedulerCommand>>,
    cancelled: Arc<AtomicBool>,
}

pub(crate) type RemoteCiMonitorSchedulerState = Mutex<RemoteCiMonitorScheduler>;

const MIN_REMOTE_CI_INTERVAL_MS: u64 = 60 * 1000;

impl RemoteCiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        crate::scheduler_observations::inactive("remote-ci");
        if let Some(command_tx) = self.command_tx.take() {
            let _ = command_tx.send(RemoteCiMonitorSchedulerCommand::Stop);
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

    pub(crate) fn request_run(&self) -> Result<(), String> {
        let Some(command_tx) = &self.command_tx else {
            return Err("Remote CI monitor scheduler is not running".to_string());
        };
        command_tx
            .send(RemoteCiMonitorSchedulerCommand::RunRequested)
            .map_err(|err| format!("Failed to request remote CI observation: {err}"))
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

fn wait_for_scheduler_cooldown(
    command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>,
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
        match command_rx.recv_timeout(interval - elapsed) {
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return false,
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

fn drain_scheduler_commands(command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>) -> bool {
    loop {
        match command_rx.try_recv() {
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested) => continue,
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::TryRecvError::Disconnected) => return false,
            Err(std::sync::mpsc::TryRecvError::Empty) => return true,
        }
    }
}

pub(crate) fn run_remote_ci_monitor_scheduler<F>(
    command_rx: Receiver<RemoteCiMonitorSchedulerCommand>,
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
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

pub(crate) fn stop_scheduler(state: &RemoteCiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn request_scheduler_run(state: &RemoteCiMonitorSchedulerState) -> Result<(), String> {
    let scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
    scheduler.request_run()
}

pub(crate) fn scheduler_channel() -> (
    Sender<RemoteCiMonitorSchedulerCommand>,
    Receiver<RemoteCiMonitorSchedulerCommand>,
) {
    channel()
}
