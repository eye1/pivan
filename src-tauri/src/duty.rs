pub(crate) mod runs;
mod slots;
mod switch;
pub(crate) mod work;

pub(crate) use slots::{Lease, Slots};

use pivan_domain::duty::runs::RunKey;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, OnceLock},
};

static SLOTS: LazyLock<Arc<Slots>> = LazyLock::new(Default::default);
static NOTIFIER: OnceLock<Box<dyn Fn(Trigger) + Send + Sync>> = OnceLock::new();

pub(crate) enum Trigger {
    AllEpics,
    DecisionsChanged,
    PlannerWaiting {
        workspace: String,
        epic: String,
    },
    TaskChanged {
        workspace: PathBuf,
        path: PathBuf,
    },
    CreatorSettled {
        workspace: String,
        transcript: String,
    },
    RunsFailed {
        workspace: String,
        runs: BTreeSet<RunKey>,
    },
}

pub(crate) fn install(notify: impl Fn(Trigger) + Send + Sync + 'static) {
    if NOTIFIER.set(Box::new(notify)).is_err() {
        eprintln!("[duty] Trigger handler already installed");
    }
}

pub(crate) fn trigger(trigger: Trigger) {
    if let Some(notify) = NOTIFIER.get() {
        notify(trigger);
    }
}

pub(crate) fn note_change(workspace: &Path, path: &Path) {
    if pivan_application::workspace::task_path_for_hint(workspace, path).is_some() {
        trigger(Trigger::TaskChanged {
            workspace: workspace.into(),
            path: path.into(),
        });
    }
}

pub(crate) fn slots() -> &'static Arc<Slots> {
    &SLOTS
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(crate) fn enabled() -> Result<bool, String> {
    switch::on(&switch::path()?)
}

pub(crate) fn open_workspace(workspace: &str) -> Result<bool, String> {
    switch::open(&switch::path()?, workspace, now_ms())
}

pub(crate) fn opened(workspace: &Path) {
    if let Some(Err(error)) = workspace.to_str().map(open_workspace) {
        eprintln!("[duty] {error}");
    }
}

pub(crate) fn read_on_since(workspace: &str) -> Result<Option<i64>, String> {
    switch::since(&switch::path()?, workspace)
}

pub(crate) fn on_since(workspace: &str) -> Option<i64> {
    read_on_since(workspace).unwrap_or_else(|error| {
        eprintln!("[duty] {error}; treating Duty as off");
        None
    })
}

pub(crate) fn set_enabled(workspace: Option<&str>, on: bool) -> Result<(), String> {
    switch::set(&switch::path()?, on, workspace, now_ms())?;
    if !on {
        slots().withdraw_all();
    }
    Ok(())
}
