use super::{one_voice, store, PiRpcSessionHandle, Sessions};
use pivan_domain::pi_live::task_watch::relations::SessionRelations;
use std::{collections::HashMap, path::Path, sync::OnceLock};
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

pub(crate) fn read(workspace: &Path, sessions: &Sessions) -> Result<SessionRelations, String> {
    let handles = sessions.lock().map_err(|error| error.to_string())?;
    read_from(&store::path()?, workspace, &handles)
}

pub(super) fn read_from(
    path: &Path,
    workspace: &Path,
    handles: &HashMap<String, PiRpcSessionHandle>,
) -> Result<SessionRelations, String> {
    let workspace = workspace.to_str().ok_or("Invalid workspace path")?;
    store::read(path, workspace, |watches| {
        watches.relations(|task| {
            one_voice::handoff(handles, watches, workspace, task).map(|(_, duty)| duty.to_owned())
        })
    })
}

#[cfg(test)]
#[path = "relations/tests.rs"]
mod tests;
