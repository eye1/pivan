mod epics;
mod pass;
mod reader;
mod store;

use pass::Progress;
use pivan_domain::task::session_details::DailyCostRow;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use store::Store;

const SELECTION_CHECK_EVERY: Duration = Duration::from_millis(500);

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    revision: u64,
    #[serde(skip)]
    workspace_root: PathBuf,
    days: Vec<DailyCostRow>,
    updating: bool,
    complete_from: Option<String>,
    reading_models: bool,
    failed_files: usize,
    error: Option<String>,
}

pub(crate) struct Target {
    workspace: PathBuf,
    sessions_root: PathBuf,
    directory: PathBuf,
    store_directory: PathBuf,
    records_root: PathBuf,
}

impl Target {
    pub(crate) fn new(workspace: &Path, store_directory: PathBuf) -> Result<Self, String> {
        let directory = super::super::default_session_dir_for_cwd(workspace);
        let workspace = workspace
            .canonicalize()
            .map_err(|error| format!("Workspace unavailable: {error}"))?;
        Ok(Self {
            workspace,
            sessions_root: directory
                .parent()
                .ok_or("Local Pi sessions directory unavailable")?
                .to_owned(),
            directory,
            store_directory,
            records_root: crate::pi_session_grouping::root(),
        })
    }
}

pub(crate) type Publish = Box<dyn Fn(&Snapshot) + Send>;
pub(crate) type Selected = Box<dyn Fn() -> bool + Send>;

#[derive(Clone, Default)]
pub(crate) struct DailyCost(Arc<Mutex<Inner>>);

#[derive(Default)]
struct Inner {
    quitting: bool,
    revision: u64,
    job: Option<Job>,
    latest: Option<Snapshot>,
}

struct Job {
    workspace: PathBuf,
    cancelled: Arc<AtomicBool>,
    again: bool,
}

impl Inner {
    fn snapshot(&mut self, workspace: &Path, progress: Progress, updating: bool) -> Snapshot {
        let mut snapshot = Snapshot {
            revision: self.revision,
            workspace_root: workspace.to_owned(),
            days: progress.rows,
            updating,
            complete_from: progress.complete_from,
            reading_models: progress.reading_models,
            failed_files: progress.failed_files,
            error: progress.error,
        };
        if self.latest.as_ref() != Some(&snapshot) {
            self.revision += 1;
            snapshot.revision = self.revision;
            self.latest = Some(snapshot.clone());
        }
        snapshot
    }

    fn known(&self, workspace: &Path) -> Option<Snapshot> {
        self.latest
            .clone()
            .filter(|latest| latest.workspace_root == workspace)
    }
}

struct Worker {
    cost: DailyCost,
    cancelled: Arc<AtomicBool>,
    target: Target,
    publish: Publish,
    selected: Selected,
}

impl DailyCost {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn shutdown(&self) {
        let mut inner = self.lock();
        inner.quitting = true;
        if let Some(job) = &inner.job {
            job.cancelled.store(true, Ordering::Release);
        }
    }

    pub(crate) fn request(
        &self,
        target: Target,
        publish: Publish,
        selected: Selected,
    ) -> Result<Snapshot, String> {
        let workspace = target.workspace.clone();
        let saved = || {
            let cache = Store::new(&target.store_directory, &target.workspace).peek();
            Progress::of(
                &cache,
                &epics::read(&target.workspace, &target.records_root),
            )
        };
        let needed = {
            let inner = self.lock();
            inner.quitting || inner.known(&workspace).is_none()
        };
        let mut prepared = needed.then(&saved);
        let mut inner = self.lock();
        if inner.quitting {
            let progress = prepared.take().unwrap_or_else(&saved);
            return Ok(inner.snapshot(&workspace, progress, false));
        }
        if let Some(job) = inner
            .job
            .as_mut()
            .filter(|job| job.workspace == workspace && !job.cancelled.load(Ordering::Acquire))
        {
            job.again = true;
            if let Some(known) = inner.known(&workspace) {
                return Ok(known);
            }
        }
        if let Some(job) = inner.job.take() {
            job.cancelled.store(true, Ordering::Release);
        }
        let first = match inner.known(&workspace) {
            Some(mut known) => {
                known.updating = true;
                inner.revision += 1;
                known.revision = inner.revision;
                inner.latest = Some(known.clone());
                known
            }
            None => {
                let progress = prepared.take().unwrap_or_else(&saved);
                inner.snapshot(&workspace, progress, true)
            }
        };
        let cancelled = Arc::new(AtomicBool::new(false));
        inner.job = Some(Job {
            workspace,
            cancelled: cancelled.clone(),
            again: false,
        });
        let worker = Worker {
            cost: self.clone(),
            cancelled,
            target,
            publish,
            selected,
        };
        std::thread::Builder::new()
            .name("session-cost".into())
            .spawn(move || worker.run())
            .map_err(|error| {
                inner.job = None;
                format!("Cannot start the cost update: {error}")
            })?;
        Ok(first)
    }
}

impl Worker {
    fn publish(&self, progress: Progress, updating: bool) {
        let snapshot = {
            let mut inner = self.cost.lock();
            if self.cancelled.load(Ordering::Acquire) {
                return;
            }
            let before = inner.revision;
            let snapshot = inner.snapshot(&self.target.workspace, progress, updating);
            (snapshot.revision != before).then_some(snapshot)
        };
        if let Some(snapshot) = snapshot {
            (self.publish)(&snapshot);
        }
    }

    fn pass(&self) -> Progress {
        let mut checked = Instant::now();
        let mut stop = || {
            if checked.elapsed() >= SELECTION_CHECK_EVERY {
                checked = Instant::now();
                if !(self.selected)() {
                    self.cancelled.store(true, Ordering::Release);
                }
            }
            self.cancelled.load(Ordering::Acquire)
        };
        let workspace = &self.target.workspace;
        pass::run(
            &self.target,
            &|path| crate::pi_session_grouping::saved_display_type(path, workspace),
            &mut stop,
            &mut |progress| self.publish(progress, true),
        )
    }

    fn run(self) {
        lower_priority();
        loop {
            let progress = self.pass();
            let mut inner = self.cost.lock();
            if self.cancelled.load(Ordering::Acquire) {
                return;
            }
            let Some(job) = inner.job.as_mut() else {
                return;
            };
            if job.again {
                job.again = false;
                continue;
            }
            inner.job = None;
            let before = inner.revision;
            let snapshot = inner.snapshot(&self.target.workspace, progress, false);
            drop(inner);
            if snapshot.revision != before {
                (self.publish)(&snapshot);
            }
            return;
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            return;
        }
        let mut inner = self.cost.lock();
        if inner
            .job
            .as_ref()
            .is_some_and(|job| Arc::ptr_eq(&job.cancelled, &self.cancelled))
        {
            inner.job = None;
        }
    }
}

fn lower_priority() {
    #[cfg(target_os = "macos")]
    if unsafe { libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_BACKGROUND, 0) }
        != 0
    {
        eprintln!("Session cost: could not lower the update's priority");
    }
}

#[cfg(test)]
mod tests;
