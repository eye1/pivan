use super::store;
use pivan_domain::pi_live::task_watch::{relations::SessionRelations, Watches};
use std::{path::Path, sync::OnceLock};
use tauri::{AppHandle, Emitter, Runtime};

static NOTIFIER: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

pub(crate) fn install<R: Runtime>(app: AppHandle<R>) {
    if NOTIFIER.set(Box::new(move || emit_hint(&app))).is_err() {
        eprintln!("Session relations notifier already installed");
    }
}

fn emit_hint<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit("pi-rpc:session-relations-changed", ()) {
        eprintln!("Could not emit session relations change: {error}");
    }
}

pub(super) fn notify() {
    if let Some(notify) = NOTIFIER.get() {
        notify();
    }
}

pub(crate) fn read(workspace: &Path) -> Result<SessionRelations, String> {
    read_from(&store::path()?, workspace)
}

fn read_from(path: &Path, workspace: &Path) -> Result<SessionRelations, String> {
    let workspace = workspace.to_str().ok_or("Invalid workspace path")?;
    store::read(path, workspace, Watches::relations)
}

#[cfg(test)]
#[path = "relations/tests.rs"]
mod tests;
