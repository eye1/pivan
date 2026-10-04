//! Per-ticket readiness ledger, independent of the latest-publication projection.
use super::Channel;
use pivan_application::task_authority::ready::{self, PlannerEvidence};
use pivan_domain::task_authority::{ready_outcome, ReadyRequest as Request};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

fn runtime() -> PathBuf {
    std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            if cfg!(test) {
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime")
            } else {
                PathBuf::from(crate::harness_runtime::INSTALLED_HARNESS_RUNTIME)
            }
        })
}

fn read_json(path: &Path) -> Result<Value, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 262144 {
        return Err("invalid ready record size/type".into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut raw = Vec::new();
    options
        .open(path)
        .map_err(|e| e.to_string())?
        .take(262145)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&raw).map_err(|_| "invalid ready record".into())
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let mut temporary = tempfile::NamedTempFile::new_in(path.parent().ok_or("missing parent")?)
        .map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut temporary, value).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn verified_digest(task: &Path, workspace: &Path) -> Result<String, String> {
    let result = crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::VerifyTaskReady(task),
    )
    .map_err(|error| format!("readiness rejected: {error}"))?;
    result["digest"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "readiness verifier returned no digest".to_string())
}

impl Channel {
    /// Only app intent may configure consent. Retained disk context is never authorization.
    pub(crate) fn ready_operation(
        &mut self,
        workspace: &Path,
        operation: &str,
        event_id: Option<&str>,
        enabled: Option<bool>,
        outcome: Option<&str>,
    ) -> Result<Value, String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return Err(
                "origin/workspace unavailable; inspect Kanban before manual recovery".into(),
            );
        }
        if operation == "configure" {
            if self.ready_consent.is_some() {
                return Err("creation consent already captured".into());
            }
            let descriptor = read_json(&runtime().join("task-created-protocol.json"))?;
            if descriptor["taskReady"] != 1 {
                return Err("task-ready unavailable; upgrade app/runtime together or use manual Kanban Start".into());
            }
            self.ready_consent = Some(enabled == Some(true));
            write_json(
                &self.directory.join("ready-capability.json"),
                &json!({"taskReady":1,"enabled":enabled == Some(true)}),
            )?;
            return Ok(json!({"status":"configured"}));
        }
        if self.ready_consent != Some(true) {
            return Ok(if operation == "pending" {
                json!([])
            } else {
                json!({"status":"rejected", "message":"no retained app-session consent; use manual Kanban recovery"})
            });
        }
        let snapshot = self.snapshot(workspace);
        if operation == "pending" {
            let requests: Vec<_> = snapshot.receipts.iter()
                .filter(|receipt| self.directory.join(format!("ready-{}.json", receipt.event_id)).is_file()
                    && !self.directory.join(format!("outcome-{}.json", receipt.event_id)).exists())
                .map(|receipt| json!({"eventId":receipt.event_id, "taskPath":receipt.task_path, "workspaceRoot":receipt.workspace_root}))
                .collect();
            return Ok(json!(requests));
        }
        let event_id = event_id.ok_or("missing publication identity")?;
        let receipt = snapshot
            .receipts
            .iter()
            .find(|r| r.event_id == event_id)
            .ok_or("request has no originating publication")?;
        let outcome_path = self.directory.join(format!("outcome-{event_id}.json"));
        if operation == "finish" {
            let previous = read_json(&outcome_path)?;
            if previous["status"] != "claimed" {
                return Ok(previous);
            }
            let status = ready_outcome(outcome);
            let result = json!({"status":status,"taskPath":receipt.task_path,"message":"Inspect the ticket's Kanban scheduler/session evidence. Never republish or blindly retry; use Resume for a recorded session."});
            write_json(&outcome_path, &result)?;
            return Ok(result);
        }
        if operation != "claim" && operation != "verify" {
            return Err("unsupported readiness operation".into());
        }
        if operation == "claim" && outcome_path.exists() {
            return Ok(json!({"status":"already-consumed", "taskPath":receipt.task_path}));
        }
        if operation == "verify" && read_json(&outcome_path)?["status"] != "claimed" {
            return Err("request is not claimed".into());
        }
        let validation = (|| {
            let request: Request = serde_json::from_value(read_json(
                &self.directory.join(format!("ready-{event_id}.json")),
            )?)
            .map_err(|_| "invalid readiness schema")?;
            ready::verify(self, workspace, event_id, receipt, &request)
        })();
        let result = match validation {
            Ok(()) => json!({"status":"claimed", "taskPath":receipt.task_path}),
            Err(message) => {
                json!({"status":"rejected", "taskPath":receipt.task_path,"message":message})
            }
        };
        // Channel mutex serializes claim; fsync precedes any dispatcher/session side effect.
        write_json(&outcome_path, &result)?;
        Ok(result)
    }
}

impl PlannerEvidence for Channel {
    fn revalidate_publication(
        &self,
        receipt: &super::Receipt,
        workspace: &Path,
    ) -> Result<(), String> {
        self.validate(receipt, workspace)
            .map(|_| ())
            .map_err(str::to_string)
    }
    fn verified_digest(&self, task: &Path, workspace: &Path) -> Result<String, String> {
        verified_digest(task, workspace)
    }
    fn chain_snapshot(
        &self,
        workspace: &Path,
        task: &str,
    ) -> Result<Vec<pivan_domain::task_authority::ChainNode>, String> {
        crate::task_successor::chain_snapshot(workspace, task)
    }
    fn approve_chain(
        &self,
        workspace: &Path,
        chain: &[pivan_domain::task_authority::ChainNode],
    ) -> Result<(), String> {
        crate::task_successor::approve_chain(workspace, chain).map(|_| ())
    }
}

#[cfg(test)]
#[path = "ready_tests.rs"]
mod tests;
