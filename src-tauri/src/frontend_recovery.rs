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

/// Native-lifetime admission only; the current frontend performs its synchronous
/// final unsaved check and reload. No arbitrary URL/window/process target exists.
pub(crate) fn memory_attempt(
    lease: Lease,
    sample_id: String,
    measured_at_ms: u64,
    below: bool,
) -> Result<bool, String> {
    use std::time::{Instant, SystemTime, UNIX_EPOCH};
    let wall = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis() as u64;
    if measured_at_ms > wall || wall.saturating_sub(measured_at_ms) > 30_000 {
        return Err("Stale memory reset observation".into());
    }
    static START: OnceLock<Instant> = OnceLock::new();
    let now = START.get_or_init(Instant::now).elapsed().as_millis() as u64;
    owner()
        .lock()
        .map_err(|e| e.to_string())?
        .memory_reset_observation(&lease, &sample_id, measured_at_ms, below, now)
        .map_err(str::to_owned)
}

pub(crate) fn save(lease: Lease, revision: u64, checkpoint: Checkpoint) -> Result<(), String> {
    owner()
        .lock()
        .map_err(|e| e.to_string())?
        .write(&lease, revision, checkpoint)
        .map_err(str::to_owned)
}
