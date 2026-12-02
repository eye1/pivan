//! One ephemeral request slot per live origin, independent of all launch records.
use super::{read, read_limited, write, Channel};
use serde_json::{json, Value};
use std::{fs, path::Path, time::Duration};

const CONTEXT: &str = "models-context.json";
const LOCK: &str = "models-client.lock";
const CLOSED: &str = "models-closed.json";
const REQUEST: &str = "models-request.json";
const OUTCOME: &str = "models-outcome.json";
const REQUEST_LIMIT: u64 = 256;
const OUTCOME_LIMIT: usize = 2 * 1024 * 1024;
const LIFETIME: Duration = Duration::from_secs(60);
const REVOKED: &str = "Model discovery origin is no longer live. Run pivan-harness models from the current Pivan GUI session.";

pub(super) fn provision(directory: &Path, runtime: &Path) -> Result<bool, String> {
    if read(&runtime.join("models-protocol.json")).ok() != Some(json!({"models":1})) {
        return Ok(false);
    }
    fs::File::create(directory.join(LOCK)).map_err(|_| "Cannot create model discovery lock")?;
    write(&directory.join(CONTEXT), &json!({"models":1}))?;
    Ok(true)
}

fn request_id(path: &Path) -> Option<String> {
    let value = read_limited(path, REQUEST_LIMIT).ok()?;
    let id = value["id"].as_str()?;
    (value == json!({"version":1,"id":id})
        && id.len() == 32
        && pivan_domain::task_authority::creation::valid_id(id))
    .then(|| id.to_owned())
}

pub(super) fn mark_closed(directory: &Path) {
    let _ = write(&directory.join(CLOSED), &json!({"closed":true}));
}

pub(super) fn record_limit(name: &str) -> Option<u64> {
    // Only fixed discovery slots, independent of task-start scan capacity.
    match name {
        CONTEXT | CLOSED | REQUEST => Some(REQUEST_LIMIT),
        LOCK => Some(0),
        OUTCOME => Some(OUTCOME_LIMIT as u64),
        _ => None,
    }
}

impl Channel {
    fn models_live(&self, workspace: &Path) -> bool {
        self.models_enabled && !self.invalidated && self.context.workspace_root == workspace
    }

    pub(crate) fn models_pending(&self, workspace: &Path) -> Option<String> {
        if !self.models_enabled {
            return None;
        }
        let request = self.directory.join(REQUEST);
        let age = fs::symlink_metadata(&request)
            .ok()?
            .modified()
            .ok()?
            .elapsed()
            .ok()?;
        if age >= LIFETIME {
            return None;
        }
        let id = request_id(&request)?;
        if read_limited(&self.directory.join(OUTCOME), OUTCOME_LIMIT as u64)
            .is_ok_and(|record| record["requestId"] == id)
        {
            return None;
        }
        if !self.models_live(workspace) {
            let _ = self.models_finish(workspace, &id, Value::Null);
            return None;
        }
        Some(id)
    }

    pub(crate) fn models_finish(
        &self,
        workspace: &Path,
        id: &str,
        result: Value,
    ) -> Result<(), String> {
        if request_id(&self.directory.join(REQUEST)).as_deref() != Some(id) {
            return Ok(()); // Caller timed out or has already given up this slot.
        }
        let result = if !self.models_live(workspace) {
            json!({"status":"rejected","message":REVOKED})
        } else {
            result
        };
        let mut outcome = json!({"requestId": id, "result": result});
        if serde_json::to_vec(&outcome)
            .map_err(|_| "Cannot encode model choices")?
            .len()
            > OUTCOME_LIMIT
        {
            outcome["result"] = json!({"status":"unavailable","message":"The Pivan model catalog exceeded the response size limit."});
        }
        write(&self.directory.join(OUTCOME), &outcome)
    }
}
