use super::Channel;
use pivan_application::task_authority::ready::{self, PlannerEvidence};
use pivan_domain::task_authority::{ready_outcome, ReadyRequest as Request};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, serde::Deserialize, serde::Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ImplementationOverrides {
    #[serde(skip_serializing_if = "Option::is_none")]
    model: Option<ImplementationModel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thinking_level: Option<String>,
}

#[derive(Clone, serde::Deserialize, serde::Serialize, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct ImplementationModel {
    provider: String,
    id: String,
}

impl ImplementationOverrides {
    fn parse(value: Option<Value>) -> Result<Option<Self>, String> {
        let Some(value) = value.filter(|value| !value.is_null()) else {
            return Ok(None);
        };
        let selection: Self =
            serde_json::from_value(value).map_err(|_| "invalid implementation overrides schema")?;
        let identifier = |value: &str, limit: usize| {
            !value.is_empty()
                && value.len() <= limit
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._-/:@+".contains(&byte))
        };
        if selection
            .model
            .as_ref()
            .is_some_and(|model| !identifier(&model.provider, 128) || !identifier(&model.id, 256))
            || selection
                .thinking_level
                .as_ref()
                .is_some_and(|level| !identifier(level, 64))
        {
            return Err("invalid implementation override identifier".into());
        }
        Ok((selection.model.is_some() || selection.thinking_level.is_some()).then_some(selection))
    }
}

pub(super) fn runtime() -> PathBuf {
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

#[cfg(any(target_os = "macos", test))]
fn create_with_fresh_directory_settlement<T>(
    directory_age: Option<std::time::Duration>,
    mut create: impl FnMut() -> std::io::Result<T>,
    wait: impl FnOnce(std::time::Duration),
) -> std::io::Result<T> {
    let settlement = std::time::Duration::from_secs(1);
    match create() {
        Err(error)
            if error.kind() == std::io::ErrorKind::PermissionDenied
                && directory_age.is_some_and(|age| age < settlement) =>
        {
            wait(settlement);
            create()
        }
        result => result,
    }
}

fn capability_temporary(directory: &Path) -> Result<tempfile::NamedTempFile, String> {
    #[cfg(target_os = "macos")]
    let result = {
        let age = fs::symlink_metadata(directory)
            .ok()
            .filter(|metadata| metadata.is_dir())
            .and_then(|metadata| metadata.created().ok())
            .and_then(|created| created.elapsed().ok());
        create_with_fresh_directory_settlement(
            age,
            || tempfile::NamedTempFile::new_in(directory),
            std::thread::sleep,
        )
    };
    #[cfg(not(target_os = "macos"))]
    let result = tempfile::NamedTempFile::new_in(directory);
    result.map_err(|error| error.to_string())
}

fn write_json_file(
    path: &Path,
    value: &Value,
    mut temporary: tempfile::NamedTempFile,
) -> Result<(), String> {
    serde_json::to_writer(&mut temporary, value).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let temporary = tempfile::NamedTempFile::new_in(path.parent().ok_or("missing parent")?)
        .map_err(|e| e.to_string())?;
    write_json_file(path, value, temporary)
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
    fn check_ready_origin(&self, workspace: &Path) -> Result<(), String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return Err(
                "origin/workspace unavailable; inspect Kanban before manual recovery".into(),
            );
        }
        Ok(())
    }

    pub(crate) fn configure_ready(
        &mut self,
        workspace: &Path,
        enabled: Option<bool>,
        implementation_overrides: Option<Value>,
    ) -> Result<Value, String> {
        self.check_ready_origin(workspace)?;
        if self.ready_consent.is_some() {
            return Err("creation consent already captured".into());
        }
        let selection = ImplementationOverrides::parse(implementation_overrides)?;
        let descriptor = read_json(&runtime().join("task-created-protocol.json"))?;
        if descriptor["taskReady"] != 1 {
            return Err(
                "task-ready unavailable; upgrade app/runtime together or use manual Kanban Start"
                    .into(),
            );
        }
        self.ready_consent = Some(enabled == Some(true));
        self.implementation_overrides = if enabled == Some(true) {
            selection
        } else {
            None
        };
        self.ensure_current_directory()?;
        let temporary = capability_temporary(&self.directory)?;
        write_json_file(
            &self.directory.join("ready-capability.json"),
            &json!({"taskReady":1,"enabled":enabled == Some(true)}),
            temporary,
        )?;
        Ok(json!({"status":"configured"}))
    }

    fn produce_ready(&self, workspace: &Path, receipt: &super::Receipt) -> Result<Value, String> {
        self.ensure_current_directory()?;
        let result = crate::app_operations::call(
            workspace,
            crate::app_operations::Operation::ProduceTaskReady {
                task: &workspace.join(&receipt.task_path),
                channel: &self.directory,
                origin: &self.context.origin,
                event_id: &receipt.event_id,
            },
        );
        self.ensure_current_directory()?;
        result
    }

    pub(crate) fn ready_operation(
        &mut self,
        workspace: &Path,
        operation: &str,
        event_id: Option<&str>,
        enabled: Option<bool>,
        outcome: Option<&str>,
    ) -> Result<Value, String> {
        self.check_ready_origin(workspace)?;
        if operation == "configure" {
            return self.configure_ready(workspace, enabled, None);
        }
        self.ensure_current_directory()?;
        let pending = matches!(operation, "pending" | "pending-on-idle");
        if self.ready_consent != Some(true) {
            return Ok(if pending {
                json!([])
            } else {
                json!({"status":"rejected", "message":"no retained app-session consent; use manual Kanban recovery"})
            });
        }
        let snapshot = self.snapshot(workspace);
        if pending {
            let requests: Vec<_> = snapshot
                .receipts
                .iter()
                .filter_map(|receipt| {
                    let event = &receipt.event_id;
                    let ready = self.directory.join(format!("ready-{event}.json")).is_file();
                    if (!ready && operation == "pending")
                        || self
                            .directory
                            .join(format!("outcome-{event}.json"))
                            .exists()
                    {
                        return None;
                    }
                    Some(json!({"eventId":event, "taskPath":receipt.task_path,
                        "workspaceRoot":receipt.workspace_root, "needsProduction": !ready}))
                })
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
        let claiming = matches!(operation, "claim" | "idle-claim");
        if !claiming && operation != "verify" {
            return Err("unsupported readiness operation".into());
        }
        if claiming && outcome_path.exists() {
            return Ok(json!({"status":"already-consumed", "taskPath":receipt.task_path}));
        }
        if operation == "verify" && read_json(&outcome_path)?["status"] != "claimed" {
            return Err("request is not claimed".into());
        }
        let request_path = self.directory.join(format!("ready-{event_id}.json"));
        if operation == "idle-claim" && !request_path.exists() {
            let produced = self.produce_ready(workspace, receipt);
            if !request_path.exists() {
                return Ok(
                    match produced.ok().as_ref().and_then(|v| v["status"].as_str()) {
                        Some("skipped") => json!({"status":"skipped"}),
                        Some("sync-failed") => {
                            json!({"status":"not handed off", "message":"Could not update task progress. Pivan will check again when this creator next goes idle."})
                        }
                        _ => {
                            json!({"status":"not handed off", "message":"Creator handoff is busy or unavailable. Check the session and Kanban. Use Start only if no worker exists."})
                        }
                    },
                );
            }
            self.ensure_current_directory()?;
        }
        let validation = (|| {
            let request: Request = serde_json::from_value(read_json(&request_path)?)
                .map_err(|_| "invalid readiness schema")?;
            ready::verify(self, workspace, event_id, receipt, &request)
        })();
        let result = match validation {
            Ok(()) => json!({"status":"claimed", "taskPath":receipt.task_path}),
            Err(message) => {
                json!({"status":"rejected", "taskPath":receipt.task_path,"message":message})
            }
        };
        write_json(&outcome_path, &result)?;
        let mut result = result;
        if result["status"] == "claimed" {
            if let Some(selection) = &self.implementation_overrides {
                result["implementationOverrides"] = json!(selection);
            }
        }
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
