//! Workspace-open maintenance, independent of Pi and Remote CI readiness.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
#[derive(Clone, Copy)]
enum Signal {
    Stop,
    Wake,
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
            let _ = stop.try_send(Signal::Stop);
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
            "Immediate; next-due delay up to 24h; coalesced hints (minimum 60s)",
        )
    };
    std::thread::spawn(move || {
        run_loop(receive, &cancelled, DAY, SystemTime::now, || {
            if crate::workspace_ops::current_workspace_root().ok().as_ref() != Some(&requested) {
                cancelled.store(true, Ordering::Release);
                return None;
            }
            let attempt = observer.start();
            let result = crate::app_operations::call_cancellable(
                &requested,
                crate::app_operations::Operation::RetentionSweep,
                Some(&cancelled),
            );
            let outcome = if cancelled.load(Ordering::Acquire) {
                "cancelled"
            } else if result.as_ref().map_or(true, |report| {
                report["counts"]["failed"].as_u64().unwrap_or(0) > 0
            }) {
                "failure"
            } else {
                "success"
            };
            observer.finish(attempt, outcome);
            match result {
                Ok(report) => {
                    let diagnostics = report["items"]
                        .as_array()
                        .map(|items| {
                            items
                                .iter()
                                .take(3)
                                .map(|item| {
                                    item["reason"]
                                        .as_str()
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
                        "Task retention {}: {}; {}",
                        requested.display(),
                        report["counts"],
                        diagnostics
                    );
                    report["nextSweepSeconds"]
                        .as_f64()
                        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
                        .map(|seconds| {
                            Duration::from_secs_f64(seconds.clamp(60.0, DAY.as_secs_f64()))
                        })
                }
                Err(error) => {
                    eprintln!(
                        "Task retention {}: {}",
                        requested.display(),
                        error.chars().take(1000).collect::<String>()
                    );
                    Some(Duration::from_secs(900))
                }
            }
        });
    });
    Ok(())
}

/// A fact hint after committed workspace/CI changes, never cleanup permission.
/// The bounded channel coalesces bursts; foreign workspaces cannot wake a run.
pub(crate) fn wake(state: &SchedulerState, workspace: &Path) {
    if let Ok(scheduler) = state.lock() {
        if scheduler
            .identity
            .as_ref()
            .is_some_and(|(root, _)| root == workspace)
        {
            if let Some(send) = &scheduler.stop {
                let _ = send.try_send(Signal::Wake);
            }
        }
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
    // An old React cleanup cannot stop the replacement workspace's scheduler.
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
    F: FnMut() -> Option<Duration>,
{
    application::run(
        interval,
        &mut NativeMaintenance {
            receive,
            cancelled,
            pending_wake: false,
            now,
            run,
        },
    );
}

struct NativeMaintenance<'a, N, F> {
    receive: Receiver<Signal>,
    cancelled: &'a AtomicBool,
    pending_wake: bool,
    now: N,
    run: F,
}
impl<N: FnMut() -> SystemTime, F: FnMut() -> Option<Duration>> Maintenance
    for NativeMaintenance<'_, N, F>
{
    fn cancelled(&mut self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn stop_requested(&mut self) -> bool {
        match self.receive.try_recv() {
            Ok(Signal::Stop) => true,
            Ok(Signal::Wake) => {
                self.pending_wake = true;
                false
            }
            Err(std::sync::mpsc::TryRecvError::Disconnected) => true,
            Err(std::sync::mpsc::TryRecvError::Empty) => false,
        }
    }
    fn sample_clock(&mut self) -> SystemTime {
        (self.now)()
    }
    fn wake_requested(&mut self) -> bool {
        std::mem::take(&mut self.pending_wake)
    }
    fn sweep(&mut self) -> Option<Duration> {
        (self.run)()
    }
    fn wait(&mut self, duration: Duration) -> bool {
        match self.receive.recv_timeout(duration) {
            Ok(Signal::Wake) => {
                self.pending_wake = true;
                true
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => true,
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_open_daily_wake_and_clock_rollback() {
        let start = SystemTime::UNIX_EPOCH + DAY * 10;
        assert_eq!(delay(None, start, DAY), Duration::ZERO);
        assert_eq!(
            delay(Some(start), start + DAY - Duration::from_secs(1), DAY),
            Duration::from_secs(1)
        );
        assert_eq!(delay(Some(start), start + DAY * 5, DAY), Duration::ZERO);
        assert_eq!(delay(Some(start), start - DAY, DAY), DAY);
    }

    #[test]
    fn no_pi_or_remote_requests_required_and_stop_cancels_next_run() {
        let (send, receive) = sync_channel(1);
        let cancelled = AtomicBool::new(false);
        let mut runs = 0;
        run_loop(
            receive,
            &cancelled,
            Duration::from_millis(1),
            SystemTime::now,
            || {
                runs += 1;
                send.send(Signal::Stop).unwrap();
                None
            },
        );
        assert_eq!(runs, 1);
    }

    #[test]
    fn committed_wake_is_bounded_and_workspace_scoped() {
        let (send, receive) = sync_channel(1);
        let state = Mutex::new(Scheduler {
            identity: Some((PathBuf::from("/selected"), "run".into())),
            cancelled: Arc::new(AtomicBool::new(false)),
            stop: Some(send),
        });
        wake(&state, Path::new("/foreign"));
        assert!(receive.try_recv().is_err());
        for _ in 0..100 {
            wake(&state, Path::new("/selected"));
        }
        assert!(matches!(receive.try_recv(), Ok(Signal::Wake)));
        assert!(receive.try_recv().is_err());
        cancel_current(&state).unwrap();
        assert!(state.lock().unwrap().cancelled.load(Ordering::Acquire));
    }

    #[test]
    fn stale_cleanup_does_not_cancel_new_workspace() {
        let state = Mutex::new(Scheduler {
            identity: Some((PathBuf::from("/new"), "new-run".into())),
            cancelled: Arc::new(AtomicBool::new(false)),
            stop: None,
        });
        stop(&state, "/old".into(), "old-run".into()).unwrap();
        assert!(state.lock().unwrap().identity.is_some());
        stop(&state, "/new".into(), "new-run".into()).unwrap();
        assert!(state.lock().unwrap().identity.is_none());
    }
}
