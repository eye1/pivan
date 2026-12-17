use super::{read, read_limited, write, Channel};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde_json::{json, Value};
use std::{fs, path::Path, time::Duration};

const CONTEXT: &str = "models-context.json";
const TASK_MODELS_CONTEXT: &str = "task-models-context.json";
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
    fs::File::create(directory.join(LOCK))
        .inspect_err(|e| {
            eprintln!(
                "[models] create lock: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Cannot create model discovery lock")?;
    write(&directory.join(CONTEXT), &json!({"models":1}))?;
    write(
        &directory.join(TASK_MODELS_CONTEXT),
        &json!({"recentTaskModels":1}),
    )?;
    Ok(true)
}

fn request_fields(path: &Path) -> Option<(String, bool)> {
    let value = read_limited(path, REQUEST_LIMIT).ok()?;
    let id = value.get("id").and_then(Value::as_str)?;
    if id.len() != 32 || !pivan_domain::task_authority::creation::valid_id(id) {
        return None;
    }
    let recent_task_models = value == json!({"version":1,"id":id,"recentTaskModels":true});
    (recent_task_models || value == json!({"version":1,"id":id}))
        .then(|| (id.to_owned(), recent_task_models))
}

pub(super) fn mark_closed(directory: &Path) {
    if write(&directory.join(CLOSED), &json!({"closed":true})).is_err() {
        eprintln!("[task-start] Could not record model discovery closure");
    }
}

pub(super) fn record_limit(name: &str) -> Option<u64> {
    match name {
        CONTEXT | TASK_MODELS_CONTEXT | CLOSED | REQUEST => Some(REQUEST_LIMIT),
        LOCK => Some(0),
        OUTCOME => Some(OUTCOME_LIMIT as u64),
        _ => None,
    }
}

impl Channel {
    fn models_live(&self, workspace: &Path) -> bool {
        self.models_enabled && !self.flags.invalidated && self.context.workspace_root == workspace
    }

    pub(crate) fn models_pending(&self, workspace: &Path) -> Option<(String, bool)> {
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
        let request = request_fields(&request)?;
        if read_limited(&self.directory.join(OUTCOME), OUTCOME_LIMIT as u64).is_ok_and(|record| {
            record.get("requestId").and_then(Value::as_str) == Some(request.0.as_str())
        }) {
            return None;
        }
        if !self.models_live(workspace) {
            self.models_finish(workspace, &request, Value::Null).ok();
            return None;
        }
        Some(request)
    }

    pub(crate) fn models_finish(
        &self,
        workspace: &Path,
        request: &(String, bool),
        result: Value,
    ) -> Result<(), String> {
        if request_fields(&self.directory.join(REQUEST)).as_ref() != Some(request) {
            return Ok(());
        }
        let result = if !self.models_live(workspace) {
            json!({"status":"rejected","message":REVOKED})
        } else {
            result
        };
        let mut outcome = json!({"requestId": request.0, "result": result});
        if serde_json::to_vec(&outcome)
            .inspect_err(|e| {
                eprintln!(
                    "[models] encode outcome: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Cannot encode model choices")?
            .len()
            > OUTCOME_LIMIT
        {
            outcome.as_object_mut().ok_or("Invalid model discovery outcome")?.insert(
                "result".into(), json!({"status":"unavailable","message":"The Pivan model catalog exceeded the response size limit."}),
            );
        }
        write(&self.directory.join(OUTCOME), &outcome).inspect_err(|_| {
            eprintln!("[task-start] Could not record model discovery outcome");
        })
    }
}
