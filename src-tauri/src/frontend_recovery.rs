//! Native-lifetime checkpoint adapter. No file persistence and no session commands.
use pivan_domain::frontend_recovery::{Checkpoint, CheckpointOwner, Lease};
use serde::Serialize;
use std::sync::{Mutex, OnceLock};

fn owner() -> &'static Mutex<CheckpointOwner> {
    static OWNER: OnceLock<Mutex<CheckpointOwner>> = OnceLock::new();
    OWNER.get_or_init(|| Mutex::new(CheckpointOwner::default()))
}

pub(crate) fn document_started() {
    if let Ok(mut owner) = owner().lock() {
        owner.document_started();
    }
}

pub(crate) fn workspace_changed(root: Option<String>) {
    if let Ok(mut owner) = owner().lock() {
        owner.workspace_changed(root);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Bootstrap {
    backend_id: String,
    workspace_root: String,
    lease: Lease,
    checkpoint: Option<Checkpoint>,
}

pub(crate) fn begin(root: String) -> Result<Bootstrap, String> {
    let owner = owner().lock().map_err(|e| e.to_string())?;
    if !owner.workspace_matches(&root) {
        return Err("Selected workspace changed during frontend bootstrap".into());
    }
    let (lease, checkpoint) = owner.read();
    static BACKEND_ID: OnceLock<String> = OnceLock::new();
    let backend_id = BACKEND_ID
        .get_or_init(|| format!("{}-{:?}", std::process::id(), std::time::SystemTime::now()))
        .clone();
    Ok(Bootstrap {
        backend_id,
        workspace_root: root,
        lease,
        checkpoint,
    })
}

pub(crate) fn verify(lease: &Lease) -> Result<(), String> {
    if owner().lock().map_err(|e| e.to_string())?.current(lease) {
        Ok(())
    } else {
        Err("Frontend recovery belongs to an obsolete document or workspace".into())
    }
}

pub(crate) fn save(lease: Lease, revision: u64, checkpoint: Checkpoint) -> Result<(), String> {
    owner()
        .lock()
        .map_err(|e| e.to_string())?
        .write(&lease, revision, checkpoint)
        .map_err(str::to_owned)
}
