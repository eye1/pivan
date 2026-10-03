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
    pending: Arc<AtomicBool>,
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
    let pending = Arc::new(AtomicBool::new(false));
    {
        let mut scheduler = state.lock().map_err(|error| error.to_string())?;
        if scheduler.identity.as_ref() == Some(&(requested.clone(), run_id.clone())) {
            return Ok(());
        }
        scheduler.cancel();
        scheduler.identity = Some((requested.clone(), run_id));
        scheduler.cancelled = cancelled.clone();
        scheduler.pending = pending.clone();
        scheduler.stop = Some(send);
    }
    std::thread::spawn(move || {
        run_loop(receive, &cancelled, &pending, DAY, SystemTime::now, || {
            if crate::workspace_ops::current_workspace_root().ok().as_ref() != Some(&requested) {
                cancelled.store(true, Ordering::Release);
                return None;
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
                    report["nextWorktreeSweepAt"]
                        .as_str()
                        .and_then(|at| chrono::DateTime::parse_from_rfc3339(at).ok())
                        .map(|at| SystemTime::from(at.with_timezone(&chrono::Utc)))
                }
                Err(error) => {
                    eprintln!(
                        "Task retention {}: {}",
                        requested.display(),
                        error.chars().take(1000).collect::<String>()
                    );
                    None
                }
            }
        });
    });
    Ok(())
}

/// Event hints coalesce in the current selected-workspace lifecycle; no backlog.
pub(crate) fn request(state: &SchedulerState, workspace: &Path) {
    if let Ok(scheduler) = state.lock() {
        if scheduler
            .identity
            .as_ref()
            .is_some_and(|(root, _)| root == workspace)
        {
            scheduler.pending.store(true, Ordering::Release);
        }
    }
}

/// Only canonical lifecycle artifacts and committed-workspace provenance wake us.
pub(crate) fn observe_path(state: &SchedulerState, workspace: &Path, path: &Path) {
    let Ok(relative) = path.strip_prefix(workspace) else {
        return;
    };
    let parts: Vec<_> = relative.iter().filter_map(|part| part.to_str()).collect();
    let lifecycle = parts.len() == 4
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && matches!(parts[3], "checklist.md" | "kanban.json" | ".lock");
    let provenance = parts.first() == Some(&".git")
        && (matches!(parts.get(1), Some(&"HEAD" | &"index" | &"packed-refs"))
            || parts.get(1) == Some(&"refs")
            || parts.get(1) == Some(&"logs"));
    if lifecycle || provenance {
        request(state, workspace);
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
    receive: Receiver<()>,
    cancelled: &AtomicBool,
    pending: &AtomicBool,
    interval: Duration,
    now: N,
    run: F,
) where
    N: FnMut() -> SystemTime,
    F: FnMut() -> Option<SystemTime>,
{
    application::run(
        interval,
        &mut NativeMaintenance {
            receive,
            cancelled,
            pending,
            now,
            run,
            next_due: None,
        },
    );
}

struct NativeMaintenance<'a, N, F> {
    receive: Receiver<()>,
    cancelled: &'a AtomicBool,
    pending: &'a AtomicBool,
    now: N,
    run: F,
    next_due: Option<SystemTime>,
}
impl<N: FnMut() -> SystemTime, F: FnMut() -> Option<SystemTime>> Maintenance
    for NativeMaintenance<'_, N, F>
{
    fn cancelled(&mut self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
    fn stop_requested(&mut self) -> bool {
        self.receive.try_recv().is_ok()
    }
    fn wake_requested(&mut self) -> bool {
        self.pending.swap(false, Ordering::AcqRel)
    }
    fn sample_clock(&mut self) -> SystemTime {
        (self.now)()
    }
    fn sweep(&mut self) {
        self.next_due = (self.run)();
    }
    fn next_due(&mut self) -> Option<SystemTime> {
        self.next_due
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
            &AtomicBool::new(false),
            Duration::from_millis(1),
            SystemTime::now,
            || {
                runs += 1;
                send.send(()).unwrap();
                None
            },
        );
        assert_eq!(runs, 1);
    }

    #[test]
    fn lifecycle_hints_coalesce_and_reject_other_roots_and_scratch_churn() {
        let state = Mutex::new(Scheduler {
            identity: Some((PathBuf::from("/selected"), "run".into())),
            cancelled: Arc::new(AtomicBool::new(false)),
            pending: Arc::new(AtomicBool::new(false)),
            stop: None,
        });
        for path in [
            "/other/epics/E0005-demo/T0001-test/checklist.md",
            "/selected/tmp/E0005/T0001/log",
            "/selected/epics/E0005-demo/T0001-test/trace.md",
        ] {
            observe_path(&state, Path::new("/selected"), Path::new(path));
        }
        assert!(!state.lock().unwrap().pending.load(Ordering::Acquire));
        for _ in 0..100 {
            observe_path(
                &state,
                Path::new("/selected"),
                Path::new("/selected/epics/E0005-demo/T0001-test/checklist.md"),
            );
        }
        let pending = state.lock().unwrap().pending.clone();
        assert!(pending.swap(false, Ordering::AcqRel));
        assert!(!pending.swap(false, Ordering::AcqRel));
        observe_path(
            &state,
            Path::new("/selected"),
            Path::new("/selected/.git/logs/HEAD"),
        );
        assert!(pending.swap(false, Ordering::AcqRel));
        request(&state, Path::new("/old"));
        assert!(!pending.load(Ordering::Acquire));
        cancel_current(&state).unwrap();
        request(&state, Path::new("/selected"));
        assert!(!pending.load(Ordering::Acquire));
    }

    #[test]
    fn stale_cleanup_does_not_cancel_new_workspace() {
        let state = Mutex::new(Scheduler {
            identity: Some((PathBuf::from("/new"), "new-run".into())),
            cancelled: Arc::new(AtomicBool::new(false)),
            pending: Arc::new(AtomicBool::new(false)),
            stop: None,
        });
        stop(&state, "/old".into(), "old-run".into()).unwrap();
        assert!(state.lock().unwrap().identity.is_some());
        stop(&state, "/new".into(), "new-run".into()).unwrap();
        assert!(state.lock().unwrap().identity.is_none());
    }
}
