use super::{launch_consent::Consent, Channel};
use pivan_application::task_authority::ready::{self, PlannerEvidence};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task_authority::{ready_outcome, ReadyRequest as Request};
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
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
        let selection: Self = serde_json::from_value(value)
            .inspect_err(|e| {
                eprintln!(
                    "[task-created ready] parse overrides: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "invalid implementation overrides schema")?;
        if selection.model.is_none() && selection.thinking_level.is_none() {
            return Ok(None);
        }
        if !selection.is_valid() {
            return Err("invalid implementation override identifier".into());
        }
        Ok(Some(selection))
    }

    pub(super) fn is_valid(&self) -> bool {
        let identifier = |value: &str, limit: usize| {
            !value.is_empty()
                && value.len() <= limit
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._-/:@+".contains(&byte))
        };
        (self.model.is_some() || self.thinking_level.is_some())
            && self
                .model
                .as_ref()
                .is_none_or(|model| identifier(&model.provider, 128) && identifier(&model.id, 256))
            && self
                .thinking_level
                .as_ref()
                .is_none_or(|level| identifier(level, 64))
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
    read_record(path, 262144, false)
}

pub(super) fn read_record<T: DeserializeOwned>(
    path: &Path,
    limit: u64,
    single_link: bool,
) -> Result<T, String> {
    let file = fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|error| error.to_string())?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    let invalid = || "invalid ready record size/type".to_string();
    if !metadata.is_file() || metadata.len() > limit || (single_link && metadata.nlink() != 1) {
        return Err(invalid());
    }
    let mut raw = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut raw)
        .map_err(|error| error.to_string())?;
    if raw.len() as u64 > limit {
        return Err(invalid());
    }
    serde_json::from_slice(&raw)
        .inspect_err(|e| {
            eprintln!(
                "[task-created ready] parse record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "invalid ready record".into())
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
    result
        .get("digest")
        .and_then(Value::as_str)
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
        if self.ready_consent != Consent::Fresh {
            return Err("creation consent can only be captured once, at launch".into());
        }
        let enabled = enabled == Some(true);
        let selection =
            ImplementationOverrides::parse(implementation_overrides)?.filter(|_| enabled);
        let descriptor = read_json(&runtime().join("task-created-protocol.json"))?;
        if descriptor.get("taskReady").and_then(Value::as_i64) != Some(1) {
            return Err(
                "task-ready unavailable; upgrade app/runtime together or use manual Kanban Start"
                    .into(),
            );
        }
        self.ready_consent = Consent::Unavailable(None);
        self.ensure_current_directory()?;
        let temporary = capability_temporary(&self.directory)?;
        write_json_file(
            &self.directory.join("ready-capability.json"),
            &json!({"taskReady":1,"enabled":enabled}),
            temporary,
        )?;
        super::launch_consent::save(self, enabled, selection.clone())
            .map_err(|error| error.to_string())?;
        self.ready_consent = Consent::Captured(enabled, selection);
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

    pub(super) fn expects_autostart(&self) -> bool {
        self.ready_consent.launch_choice().unwrap_or_else(|| {
            read_json(&self.directory.join("ready-capability.json"))
                .is_ok_and(|record| record == json!({"taskReady":1,"enabled":true}))
        })
    }

    fn readiness_paths(&self, event: &str) -> (PathBuf, PathBuf) {
        (
            self.directory.join(format!("ready-{event}.json")),
            self.directory.join(format!("outcome-{event}.json")),
        )
    }

    fn warning_slot(&self, event: &str) -> Option<PathBuf> {
        let (ready, outcome) = self.readiness_paths(event);
        let slot = self.directory.join(format!("lost-handoff-{event}"));
        let available = [&slot, &ready, &outcome].into_iter().all(|path| {
            fs::symlink_metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
        });
        available.then_some(slot)
    }

    fn ensure_warning_origin(&self, workspace: &Path) -> Result<(), String> {
        if workspace != self.context.workspace_root {
            return Err(
                "origin/workspace unavailable; inspect Kanban before manual recovery".into(),
            );
        }
        self.ensure_directory_binding()
    }

    fn pending_ready(&mut self, workspace: &Path, idle: bool, lost_consent: bool) -> Value {
        if lost_consent && !self.expects_autostart() {
            return json!([]);
        }
        let candidates: Vec<_> = self
            .origin_receipts(workspace, &mut vec![])
            .into_iter()
            .filter_map(|receipt| {
                let event = &receipt.event_id;
                let (flag, value) = if lost_consent {
                    self.warning_slot(event)?;
                    ("lostConsent", true)
                } else {
                    let (request, outcome) = self.readiness_paths(event);
                    let ready = request.is_file();
                    if (!ready && !idle) || outcome.exists() {
                        return None;
                    }
                    ("needsProduction", !ready)
                };
                Some(json!({"eventId":event, "taskPath":receipt.task_path,
                "workspaceRoot":receipt.workspace_root, (flag):value}))
            })
            .collect();
        json!(candidates)
    }

    fn warn_if_lost(&mut self, workspace: &Path, event: &str) -> Result<Value, String> {
        let skipped = || json!({"status":"skipped"});
        self.ensure_warning_origin(workspace)?;
        if !self.expects_autostart() {
            return Ok(skipped());
        }
        let Some(receipt) = self
            .origin_receipts(workspace, &mut vec![])
            .into_iter()
            .find(|receipt| receipt.event_id == event)
        else {
            return Ok(skipped());
        };
        if self.warning_slot(event).is_none() {
            return Ok(skipped());
        }
        let readiness = crate::app_operations::call(
            workspace,
            crate::app_operations::Operation::InspectIdleTaskReady(
                &workspace.join(&receipt.task_path),
            ),
        )?;
        if readiness.get("ready").and_then(Value::as_bool) != Some(true) {
            return Ok(skipped());
        }
        self.ensure_directory_binding()?;
        let Some(slot) = self.warning_slot(event) else {
            return Ok(skipped());
        };
        match fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(slot)
        {
            Ok(_) => Ok(json!({"status":"warn"})),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(skipped()),
            Err(error) => Err(format!("could not record lost-handoff warning: {error}")),
        }
    }

    pub(crate) fn ready_operation(
        &mut self,
        workspace: &Path,
        operation: &str,
        event_id: Option<&str>,
        outcome: Option<&str>,
    ) -> Result<Value, String> {
        let idle = operation == "pending-on-idle";
        let lost_consent = !self.ready_consent.enabled();
        if idle && lost_consent {
            self.ensure_warning_origin(workspace)?;
            return Ok(self.pending_ready(workspace, true, true));
        }
        if operation == "warn-if-lost" {
            let event_id = event_id.ok_or("missing publication identity")?;
            return if lost_consent {
                self.warn_if_lost(workspace, event_id)
            } else {
                Ok(json!({"status":"skipped"}))
            };
        }
        self.check_ready_origin(workspace)?;
        self.ensure_current_directory()?;
        let pending = idle || operation == "pending";
        if lost_consent {
            return Ok(if pending {
                json!([])
            } else {
                json!({"status":"rejected", "message":"no retained app-session consent; use manual Kanban recovery"})
            });
        }
        if pending {
            return Ok(self.pending_ready(workspace, idle, false));
        }
        let event_id = event_id.ok_or("missing publication identity")?;
        let receipt = self
            .origin_receipts(workspace, &mut vec![])
            .into_iter()
            .find(|r| r.event_id == event_id)
            .ok_or("request has no originating publication")?;
        let (request_path, outcome_path) = self.readiness_paths(event_id);
        if operation == "finish" {
            let previous = read_json(&outcome_path)?;
            if previous.get("status").and_then(Value::as_str) != Some("claimed") {
                return Ok(previous);
            }
            let status = ready_outcome(outcome);
            let result = json!({"status":status,"taskPath":receipt.task_path,"message":"Inspect the ticket's Kanban scheduler/session evidence. Never republish or blindly retry; use Resume for a recorded session."});
            write_json(&outcome_path, &result)?;
            return Ok(result);
        }
        match operation {
            "claim" | "idle-claim" if outcome_path.exists() => {
                return Ok(json!({"status":"already-consumed", "taskPath":receipt.task_path}));
            }
            "claim" | "idle-claim" => {}
            "verify" => {
                let previous = read_json(&outcome_path)?;
                if previous.get("status").and_then(Value::as_str) != Some("claimed") {
                    return Err("request is not claimed".into());
                }
            }
            _ => return Err("unsupported readiness operation".into()),
        }
        if operation == "idle-claim" && !request_path.exists() {
            let produced = self.produce_ready(workspace, &receipt);
            if !request_path.exists() {
                return Ok(
                    match produced
                        .ok()
                        .as_ref()
                        .and_then(|v| v.get("status").and_then(Value::as_str))
                    {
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
        self.validate_and_write_claim(workspace, event_id, &receipt, &request_path, &outcome_path)
    }

    fn validate_and_write_claim(
        &mut self,
        workspace: &Path,
        event_id: &str,
        receipt: &pivan_domain::task_authority::Receipt,
        request_path: &Path,
        outcome_path: &Path,
    ) -> Result<Value, String> {
        let validation = (|| {
            let request: Request = serde_json::from_value(read_json(request_path)?)
                .inspect_err(|e| {
                    eprintln!(
                        "[task-created ready] parse request: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "invalid readiness schema")?;
            ready::verify(self, workspace, event_id, receipt, &request)
        })();
        let mut result = match validation {
            Ok(()) => json!({"status":"claimed", "taskPath":receipt.task_path}),
            Err(message) => {
                json!({"status":"rejected", "taskPath":receipt.task_path,"message":message})
            }
        };
        write_json(outcome_path, &result)?;
        if let Consent::Captured(true, Some(selection)) = &self.ready_consent {
            if result.get("status").and_then(Value::as_str) == Some("claimed") {
                result
                    .as_object_mut()
                    .ok_or("invalid readiness schema")?
                    .insert("implementationOverrides".into(), json!(selection));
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
