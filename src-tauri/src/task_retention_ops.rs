use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

const HOUR: Duration = Duration::from_secs(60 * 60);
#[derive(Clone, Copy)]
enum Signal {
    Stop,
}
use pivan_application::task_retention::{self as application, Maintenance};
#[cfg(test)]
use pivan_domain::task_retention::delay;

#[derive(Default)]
pub(crate) struct Scheduler {
    identity: Option<(PathBuf, String)>,
    cancelled: Arc<AtomicBool>,
    stop: Option<SyncSender<Signal>>,
}

pub(crate) type SchedulerState = Mutex<Scheduler>;

impl Scheduler {
    fn cancel(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(stop) = self.stop.take() {
            let _stop_already_pending_or_stopped = stop.try_send(Signal::Stop);
        }
        self.identity = None;
        crate::scheduler_observations::inactive("retention");
    }
}

impl Drop for Scheduler {
    fn drop(&mut self) {
        self.cancel();
    }
}

pub(crate) fn start(
    state: &SchedulerState,
    workspace: String,
    run_id: String,
) -> Result<(), String> {
    let selected = crate::workspace_ops::current_workspace_root()?;
    let requested = Path::new(&workspace)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if requested != selected || run_id.is_empty() || run_id.len() > 200 {
        return Err("Retention start does not match the selected workspace/lifecycle".into());
    }
    let (send, receive) = sync_channel(1);
    let cancelled = Arc::new(AtomicBool::new(false));
    let observer = {
        let mut scheduler = state.lock().map_err(|error| error.to_string())?;
        if scheduler.identity.as_ref() == Some(&(requested.clone(), run_id.clone())) {
            return Ok(());
        }
        scheduler.cancel();
        scheduler.identity = Some((requested.clone(), run_id));
        scheduler.cancelled = cancelled.clone();
        scheduler.stop = Some(send);
        crate::scheduler_observations::observe(
            "retention",
            Some(&workspace),
            true,
            "Immediate at open/resume; hourly after completion",
        )
    };
    std::thread::spawn(move || {
        run_loop(receive, &cancelled, HOUR, SystemTime::now, || {
            if crate::workspace_ops::current_workspace_root().ok().as_ref() != Some(&requested) {
                cancelled.store(true, Ordering::Release);
                return;
            }
            let attempt = observer.start();
            let result = crate::app_operations::call_cancellable(
                &requested,
                crate::app_operations::Operation::RetentionSweep,
                Some(&cancelled),
            );
            let outcome = attempt_outcome(cancelled.load(Ordering::Acquire), &result);
            observer.finish(attempt, outcome);
            match result {
                Ok(report) => {
                    let diagnostics = report
                        .get("items")
                        .and_then(serde_json::Value::as_array)
                        .map(|items| {
                            items
                                .iter()
                                .take(3)
                                .map(|item| {
                                    item.get("reason")
                                        .and_then(serde_json::Value::as_str)
                                        .unwrap_or("")
                                        .chars()
                                        .take(500)
                                        .collect::<String>()
                                })
                                .collect::<Vec<_>>()
                                .join("; ")
                        })
                        .unwrap_or_default();
                    eprintln!(
                        "Task retention {}: {}; system temp: {}; {}",
                        requested.display(),
                        report.get("counts").unwrap_or(&serde_json::Value::Null),
                        report.get("systemTemp").unwrap_or(&serde_json::Value::Null),
                        diagnostics
                    );
                }
                Err(error) => {
                    eprintln!(
                        "Task retention {}: {}",
                        requested.display(),
                        error.chars().take(1000).collect::<String>()
                    );
                }
            }
        });
    });
    Ok(())
}

fn attempt_outcome(cancelled: bool, result: &Result<serde_json::Value, String>) -> &'static str {
    if cancelled {
        "cancelled"
    } else if result.as_ref().map_or(true, |report| {
        report
            .pointer("/counts/failed")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0)
            > 0
            || report
                .pointer("/systemTemp/errors")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(0)
                > 0
    }) {
        "failure"
    } else if result.as_ref().is_ok_and(|report| {
        report.get("deferred").and_then(serde_json::Value::as_bool) == Some(true)
    }) {
        "cancelled"
    } else {
        "success"
    }
}

pub(crate) fn cancel_current(state: &SchedulerState) -> Result<(), String> {
    state.lock().map_err(|error| error.to_string())?.cancel();
    Ok(())
}

pub(crate) fn stop(
    state: &SchedulerState,
    workspace: String,
    run_id: String,
) -> Result<(), String> {
    let mut scheduler = state.lock().map_err(|error| error.to_string())?;
    if scheduler.identity.as_ref() == Some(&(PathBuf::from(workspace), run_id)) {
        scheduler.cancel();
    }
    Ok(())
}

fn run_loop<N, F>(
    receive: Receiver<Signal>,
    cancelled: &AtomicBool,
    interval: Duration,
    now: N,
    run: F,
) where
    N: FnMut() -> SystemTime,
    F: FnMut(),
{
    application::run(
        interval,
        &mut NativeMaintenance {
            receive,
            cancelled,
            now,
            run,
        },
    );
}

struct NativeMaintenance<'a, N, F> {
    receive: Receiver<Signal>,
    cancelled: &'a AtomicBool,
    now: N,
    run: F,
}
impl<N: FnMut() -> SystemTime, F: FnMut()> Maintenance for NativeMaintenance<'_, N, F> {
    fn cancelled(&mut self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn stop_requested(&mut self) -> bool {
        match self.receive.try_recv() {
            Ok(Signal::Stop) => true,
            Err(std::sync::mpsc::TryRecvError::Disconnected) => true,
            Err(std::sync::mpsc::TryRecvError::Empty) => false,
        }
    }
    fn sample_clock(&mut self) -> SystemTime {
        (self.now)()
    }
    fn sweep(&mut self) {
        (self.run)()
    }
    fn wait(&mut self, duration: Duration) -> bool {
        matches!(
            self.receive.recv_timeout(duration),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        )
    }
}

#[cfg(test)]
mod tests;
