pub(crate) mod runs;
mod slots;
mod switch;
pub(crate) mod work;

pub(crate) use slots::{Lease, Slots};

use pivan_domain::duty::runs::RunKey;
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, OnceLock},
};

static SLOTS: LazyLock<Arc<Slots>> = LazyLock::new(Default::default);
static NOTIFIER: OnceLock<Box<dyn Fn(Trigger) + Send + Sync>> = OnceLock::new();

pub(crate) enum Trigger {
    AllEpics,
    DecisionsChanged,
    TaskChanged {
        workspace: PathBuf,
        path: PathBuf,
    },
    RunsFailed {
        workspace: String,
        runs: BTreeSet<RunKey>,
    },
    SwitchedOff {
        workspace: String,
        epic: String,
        since: i64,
    },
    SessionLeft {
        workspace: String,
        epic: String,
        told: BTreeSet<(String, i64)>,
        told_runs: BTreeSet<RunKey>,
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

pub(crate) fn read_enabled_epics(workspace: &str) -> Result<BTreeMap<String, i64>, String> {
    switch::epics(&switch::path()?, workspace)
}

pub(crate) fn enabled_epics(workspace: &str) -> BTreeMap<String, i64> {
    read_enabled_epics(workspace).unwrap_or_else(|error| {
        eprintln!("[duty] {error}; treating Duty as off");
        BTreeMap::new()
    })
}

pub(crate) fn on_since(workspace: &str, epic: &str) -> Option<i64> {
    enabled_epics(workspace).get(epic).copied()
}

pub(crate) fn set_switch(workspace: &str, epic: &str, enabled: bool) -> Result<(), String> {
    if crate::pi_session_grouping::epic_folder(Path::new(workspace), epic).is_none() {
        return Err(format!("No epic {epic} in this workspace"));
    }
    let now = chrono::Utc::now().timestamp_millis();
    let since = on_since(workspace, epic);
    switch::save(&switch::path()?, workspace, epic, enabled, now)?;
    if !enabled {
        slots().withdraw(workspace, epic);
        if let Some(since) = since {
            trigger(Trigger::SwitchedOff {
                workspace: workspace.into(),
                epic: epic.into(),
                since,
            });
        }
    }
    Ok(())
}
