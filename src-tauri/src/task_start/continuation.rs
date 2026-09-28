//! Native message-time observations and serialized same-worker persistence.
#[cfg(test)]
#[path = "continuation_tests.rs"]
mod tests;
use super::{read, write, Channel};
use pivan_application::task_authority::continuation as policy;
use pivan_domain::task_authority::{continuation::ContinueRequest, valid_request_id};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::Path,
};

#[derive(PartialEq, Eq)]
struct Snapshot {
    identity: String,
    checklist: String,
    metadata: String,
}

#[derive(Default)]
pub(super) struct Continuation {
    identity: Option<String>,
    messages: BTreeMap<String, Snapshot>,
    consumed: BTreeSet<String>,
    uncertain: bool,
}

pub(super) fn text(path: &Path) -> Result<String, String> {
    let file = fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .map_err(|_| "Continuation task file unavailable")?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 262144 {
        return Err("Continuation task file invalid or too large".into());
    }
    let mut text = String::new();
    file.take(262145)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    Ok(text)
}
fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

impl Continuation {
    pub(super) fn bound(task: Option<&str>) -> Self {
        Self {
            identity: task
                .and_then(|task| crate::task_successor::directory_identity(Path::new(task)).ok()),
            ..Self::default()
        }
    }
    pub(super) fn invalidate(&mut self) {
        self.identity = None;
        self.messages.clear();
    }
}

impl Channel {
    fn continuation_snapshot(&self) -> Result<Snapshot, String> {
        let task = self.context.task_path.as_deref().ok_or(
            "No task-bound live continuation capability; use disconnected Resume when available",
        )?;
        if self.invalidated || self.context.task_continue != Some(1) || self.continuation.uncertain
        {
            return Err("Live continuation unavailable or uncertain; inspect retained evidence, never relaunch blindly".into());
        }
        super::canonical_target(&self.context.workspace_root, task)?;
        let identity = crate::task_successor::directory_identity(Path::new(task))?;
        if self.continuation.identity.as_ref() != Some(&identity) {
            return Err("Live task directory or assignment changed".into());
        }
        let checklist = text(&Path::new(task).join("checklist.md"))?;
        let statuses: Vec<_> = checklist
            .lines()
            .filter_map(|line| line.strip_prefix("## Status:"))
            .collect();
        if statuses.len() != 1 {
            return Err("Ambiguous task status".into());
        }
        let metadata = text(&Path::new(task).join("kanban.json"))?;
        let value: Value = serde_json::from_str(&metadata).map_err(|_| "Invalid task metadata")?;
        policy::validate(&value, statuses[0].trim())?;
        let scheduler = &value["scheduler"];
        let rpc = scheduler["piSession"]
            .as_str()
            .unwrap_or("")
            .split_whitespace()
            .next();
        if scheduler["taskPath"].as_str() != Some(task)
            || scheduler["runId"].as_str() != self.context.run_id.as_deref()
            || self.context.run_id.is_none()
            || rpc != Some(self.context.rpc_session_id.as_str())
            || scheduler["piSessionPath"].as_str() != self.context.session_path.as_deref()
            || self.context.session_path.is_none()
        {
            return Err("Live continuation task/run/RPC/session ownership changed".into());
        }
        Ok(Snapshot {
            identity,
            checklist,
            metadata,
        })
    }

    pub(super) fn observe_continuation_message(&mut self, message: &str) {
        self.continuation
            .messages
            .retain(|id, _| self.messages.contains(id));
        if let Ok(snapshot) = self.continuation_snapshot() {
            self.continuation.messages.insert(message.into(), snapshot);
        }
    }

    pub(crate) fn invalidate_continuation(&mut self) {
        self.continuation.invalidate();
        self.recovery.invalidate();
    }

    pub(super) fn continue_worker(&mut self, id: &str) -> Result<Value, String> {
        let outcome = self.directory.join(format!("outcome-{id}.json"));
        if outcome.exists() {
            return Ok(json!({"status":"already-consumed"}));
        }
        let result = self.apply_continuation(id);
        match result {
            Ok(value) => Ok(value),
            Err(message) => {
                let value = json!({"status":if self.continuation.uncertain { "uncertain" } else { "rejected" },"message":message});
                write(&outcome, &value)?;
                Ok(value)
            }
        }
    }

    fn apply_continuation(&mut self, id: &str) -> Result<Value, String> {
        let request_path = self.directory.join(format!("continue-{id}.json"));
        let request: ContinueRequest = serde_json::from_value(read(&request_path)?)
            .map_err(|_| "Invalid continuation request schema")?;
        if request.id != id
            || !valid_request_id(id)
            || !self.messages.contains(&request.operator_message_id)
            || self
                .continuation
                .consumed
                .contains(&request.operator_message_id)
            || self.continuation.consumed.len() >= 64
        {
            return Err("Missing, expired or already-consumed native operator message".into());
        }
        let task = self
            .context
            .task_path
            .as_deref()
            .ok_or("No live task binding")?;
        if request.target != task
            || Some(&request.run_id) != self.context.run_id.as_ref()
            || request.rpc_session_id != self.context.rpc_session_id
            || Some(&request.session_path) != self.context.session_path.as_ref()
        {
            return Err("Continuation request has foreign task/run/session identity".into());
        }
        let workspace = &self.context.workspace_root;
        let path = Path::new(task).join("kanban.json");
        let lease = crate::task_resource_fence::admit(workspace)?;
        lease.record_write(workspace, &path)?;
        let snapshot = self.continuation_snapshot()?;
        if self.continuation.messages.get(&request.operator_message_id) != Some(&snapshot)
            || request.target_identity != snapshot.identity
            || request.checklist_sha256 != digest(&snapshot.checklist)
            || request.kanban_sha256 != digest(&snapshot.metadata)
        {
            return Err("Gate or task changed since operator input/read; inspect fresh state and obtain a new explicit resolution".into());
        }
        let original: Value =
            serde_json::from_str(&snapshot.metadata).map_err(|e| e.to_string())?;
        let at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let candidate = policy::apply(&original, &request, &at)?;
        if read(&request_path)? != serde_json::to_value(&request).map_err(|e| e.to_string())?
            || self.continuation_snapshot()? != snapshot
        {
            return Err("Concurrent request/task change; continuation refused".into());
        }
        let task_path = Path::new(task);
        let epic = task_path
            .parent()
            .and_then(Path::file_name)
            .and_then(|v| v.to_str())
            .ok_or("Missing epic")?;
        let name = task_path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or("Missing task")?;
        let scratch = workspace.join("tmp").join(&epic[..5]).join(&name[..5]);
        fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
        let recovery = scratch.join("checkpoint-incomplete.json");
        // Commitment precedes replacement. Any subsequent failure fences supported
        // writers and this channel, even if outcome persistence itself fails.
        self.continuation
            .consumed
            .insert(request.operator_message_id.clone());
        self.continuation.uncertain = true;
        write(
            &recovery,
            &json!({"kind":"same-worker-continuation","task":task,"requestId":id,
            "originalChecklist":snapshot.checklist,"candidateChecklist":snapshot.checklist,
            "originalKanban":snapshot.metadata,"candidateKanban":serde_json::to_string_pretty(&candidate).map_err(|e| e.to_string())?}),
        )?;
        write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"committing","taskPath":task}),
        )?;
        if text(&path)? != snapshot.metadata
            || text(&task_path.join("checklist.md"))? != snapshot.checklist
            || crate::task_successor::directory_identity(task_path)? != snapshot.identity
        {
            return Err("INCOMPLETE continuation: external task edit; inspect recovery record before further writes".into());
        }
        write(&path, &candidate)?;
        if read(&path)? != candidate
            || text(&task_path.join("checklist.md"))? != snapshot.checklist
            || crate::task_successor::directory_identity(task_path)? != snapshot.identity
        {
            return Err("INCOMPLETE continuation: metadata changed after replacement".into());
        }
        let result = json!({"status":"applied","taskPath":task,"runId":request.run_id,"rpcSessionId":request.rpc_session_id,"requestId":id});
        write(&self.directory.join(format!("outcome-{id}.json")), &result)?;
        fs::remove_file(&recovery)
            .map_err(|e| format!("INCOMPLETE continuation recovery cleanup: {e}"))?;
        self.continuation.uncertain = false;
        Ok(result)
    }
}
