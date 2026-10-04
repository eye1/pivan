//! Workspace-open maintenance, independent of Pi and Remote CI readiness.
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
use pivan_application::task_retention::{self as application, Maintenance};
#[cfg(test)]
use pivan_domain::task_retention::delay;

#[derive(Default)]
pub(crate) struct Scheduler {
    identity: Option<(PathBuf, String)>,
    cancelled: Arc<AtomicBool>,
    stop: Option<Sender<()>>,
}

pub(crate) type SchedulerState = Mutex<Scheduler>;

impl Scheduler {
    fn cancel(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        self.identity = None;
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
    let (send, receive) = channel();
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut scheduler = state.lock().map_err(|error| error.to_string())?;
        if scheduler.identity.as_ref() == Some(&(requested.clone(), run_id.clone())) {
            return Ok(());
        }
        scheduler.cancel();
        scheduler.identity = Some((requested.clone(), run_id));
        scheduler.cancelled = cancelled.clone();
        scheduler.stop = Some(send);
    }
    std::thread::spawn(move || {
        run_loop(receive, &cancelled, DAY, SystemTime::now, || {
            if crate::workspace_ops::current_workspace_root().ok().as_ref() != Some(&requested) {
                cancelled.store(true, Ordering::Release);
                return;
            }
            let result = crate::app_operations::call_cancellable(
                &requested,
                crate::app_operations::Operation::RetentionSweep,
                Some(&cancelled),
            );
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
                }
                Err(error) => eprintln!(
                    "Task retention {}: {}",
                    requested.display(),
                    error.chars().take(1000).collect::<String>()
                ),
            }
        });
    });
    Ok(())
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

fn run_loop<N, F>(receive: Receiver<()>, cancelled: &AtomicBool, interval: Duration, now: N, run: F)
where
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
    receive: Receiver<()>,
    cancelled: &'a AtomicBool,
    now: N,
    run: F,
}
impl<N: FnMut() -> SystemTime, F: FnMut()> Maintenance for NativeMaintenance<'_, N, F> {
    fn cancelled(&mut self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn stop_requested(&mut self) -> bool {
        self.receive.try_recv().is_ok()
    }
    fn sample_clock(&mut self) -> SystemTime {
        (self.now)()
    }
    fn sweep(&mut self) {
        (self.run)();
    }
    fn wait(&mut self, duration: Duration) -> bool {
        matches!(
            self.receive.recv_timeout(duration),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        )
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
        let (send, receive) = channel();
        let cancelled = AtomicBool::new(false);
        let mut runs = 0;
        run_loop(
            receive,
            &cancelled,
            Duration::from_millis(1),
            SystemTime::now,
            || {
                runs += 1;
                send.send(()).unwrap();
            },
        );
        assert_eq!(runs, 1);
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
