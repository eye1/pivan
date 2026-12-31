mod cutoffs;
pub(crate) mod runs;
mod slots;
pub(crate) mod work;

pub(crate) use slots::{Lease, Slots};

use pivan_domain::duty::runs::RunKey;
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, OnceLock},
};

static SLOTS: LazyLock<Arc<Slots>> = LazyLock::new(Default::default);
static CUTOFFS: LazyLock<cutoffs::Cutoffs> = LazyLock::new(Default::default);
static NOTIFIER: OnceLock<Box<dyn Fn(Trigger) + Send + Sync>> = OnceLock::new();

pub(crate) enum Trigger {
    AllEpics,
    DecisionsChanged,
    EpicWork {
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

pub(crate) fn cutoff(workspace: &str) -> i64 {
    CUTOFFS.get(cutoffs::path().as_deref(), workspace, now_ms())
}

pub(crate) fn opened(workspace: &Path) {
    if let Some(workspace) = workspace.to_str() {
        cutoff(workspace);
    }
}
