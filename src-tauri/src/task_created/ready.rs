//! Per-ticket readiness ledger, independent of the latest-publication projection.
use super::Channel;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    schema_version: u8,
    publication_id: String,
    task_path: String,
    digest: String,
}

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
    if !metadata.is_file() || metadata.len() > 16384 {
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
        .take(16385)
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
    let interpreter = if cfg!(debug_assertions) {
        std::env::var("PIVAN_HARNESS_PYTHON")
            .unwrap_or_else(|_| crate::harness_runtime::INSTALLED_HARNESS_PYTHON.into())
    } else {
        crate::harness_runtime::INSTALLED_HARNESS_PYTHON.into()
    };
    let (interpreter, managed) = if cfg!(debug_assertions)
        && std::env::var_os("PIVAN_HARNESS_PYTHON").is_none()
        && !Path::new(&interpreter).is_file()
    {
        (
            crate::exec_env::resolved_path("python3").ok_or("Python verifier unavailable")?,
            false,
        )
    } else {
        (interpreter, true)
    };
    let output = crate::managed_python::owned_command(&interpreter, managed)
        .arg(runtime().join("agent/rh-task-ready.py"))
        .arg(task)
        .arg("--verify-only")
        .arg(workspace)
        .env("PIVAN_WORKSPACE_ROOT", workspace)
        .output()
        .map_err(|e| format!("readiness verifier unavailable: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "readiness rejected: {}",
            String::from_utf8_lossy(&output.stdout)
                .chars()
                .take(600)
                .collect::<String>()
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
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
            let status = match outcome {
                Some("started") => "started",
                Some("skipped") => "skipped",
                _ => "uncertain",
            };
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
            if request.schema_version != 1
                || request.publication_id != event_id
                || request.task_path != receipt.task_path
            {
                return Err("foreign readiness request".to_string());
            }
            // Revalidate paths/publication, not just the cached assignment receipt.
            self.validate(receipt, workspace).map_err(str::to_string)?;
            if verified_digest(&workspace.join(&receipt.task_path), workspace)? != request.digest {
                return Err("task artifacts changed since verification".into());
            }
            Ok(())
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

#[cfg(test)]
#[path = "ready_tests.rs"]
mod tests;
