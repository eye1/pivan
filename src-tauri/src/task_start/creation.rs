#[cfg(test)]
mod tests;
use super::{read, refusal_timing::with_refusal_timing, write, Channel};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task_authority::creation::{valid_id, Request, CAPACITY, RECORD_LIMIT as LIMIT};
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, path::Path, time::SystemTime};

const REVOKED: &str = "create-revoked.json";
const REVOKED_MESSAGE: &str = "Creator origin revoked by a conversation identity change (fork/new/switch) before any claim; no creator was launched for this request. Request retained; do not resubmit this ID from another conversation.";

pub(super) fn revoke(directory: &Path, successor: Option<&Path>) -> Result<(), String> {
    let mut marker = json!({"taskCreateSession":1,"revoked":true});
    if let Some(successor) = successor {
        marker
            .as_object_mut()
            .ok_or("Invalid creator revocation record")?
            .insert("successor".into(), json!(successor));
    }
    write(&directory.join(REVOKED), &marker)
}

#[derive(Default)]
pub(super) struct Requests {
    enabled: bool,
    attempts: BTreeMap<String, (Request, Value)>,
}

fn observe_epic(workspace: &Path, epic: &str) -> Result<(), String> {
    let entries = fs::read_dir(workspace.join("epics"))
        .inspect_err(|e| {
            eprintln!(
                "[task-start creation] read epics dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Workspace epics unavailable")?;
    let mut matches = 0;
    for (index, entry) in entries.take(1025).enumerate() {
        if index == 1024 {
            return Err(
                "Workspace epic capacity exceeded; use manual Create after inspection".into(),
            );
        }
        let entry = entry.map_err(|_e| "Workspace epic unavailable")?;
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with(&format!("{epic}-"))
        {
            let metadata = fs::symlink_metadata(entry.path())
                .inspect_err(|e| {
                    eprintln!(
                        "[task-start creation] epic metadata: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Epic unavailable")?;
            if !metadata.is_dir() || metadata.file_type().is_symlink() {
                return Err("Epic must be a real same-workspace directory".into());
            }
            matches += 1;
        }
    }
    if matches != 1 {
        return Err("Select an existing unambiguous same-workspace epic".into());
    }
    Ok(())
}
impl Requests {
    pub(super) fn provision(
        directory: &Path,
        workspace: &Path,
        runtime: &Path,
    ) -> Result<Self, String> {
        let enabled = read(&runtime.join("task-create-session-protocol.json")).ok()
            == Some(json!({"taskCreateSession":1}));
        if enabled {
            write(
                &directory.join("create-context.json"),
                &json!({"taskCreateSession":1,"slugHint":1,"briefHint":1,"watchHint":1,"workspaceRoot":workspace}),
            )?;
        }
        Ok(Self {
            enabled,
            ..Self::default()
        })
    }
    pub(super) fn enabled(&self) -> bool {
        self.enabled
    }
}
impl Channel {
    pub(crate) fn creator_subscription_choice(&self, id: &str) -> Option<bool> {
        if self.flags.invalidated {
            return None;
        }
        let (request, result) = self.creation.attempts.get(id)?;
        matches!(result["status"].as_str(), Some("launching" | "started"))
            .then_some(!request.no_subscribe)
    }

    pub(crate) fn creators_in(&self, epic: &str) -> Vec<(String, String)> {
        self.creation
            .attempts
            .values()
            .filter(|(request, _)| request.input.epic_id == epic)
            .filter_map(|(request, result)| {
                let brief = request
                    .input
                    .brief
                    .clone()
                    .unwrap_or_else(|| request.input.idea.chars().take(300).collect());
                Some((result["creatorSessionId"].as_str()?.to_owned(), brief))
            })
            .collect()
    }

    pub(crate) fn creator_message_allowed(&self, id: &str) -> bool {
        !self.flags.invalidated
            && self
                .creation
                .attempts
                .get(id)
                .is_some_and(|(request, result)| {
                    !request.no_subscribe && result["status"] == "started"
                })
    }

    fn creator_observable(&self, workspace: &Path) -> Result<(), String> {
        if !self.creation.enabled || self.context.workspace_root != workspace {
            return Err("Creator caller/workspace is no longer live; inspect retained session, never relaunch automatically".into());
        }
        Ok(())
    }
    fn creator_live(&self, workspace: &Path) -> Result<(), String> {
        self.creator_observable(workspace)?;
        if self.flags.invalidated {
            return Err("Creator origin revoked by a conversation identity change; no creator launched. Inspect the retained request; fresh delegation uses the resulting conversation's new capability.".into());
        }
        if let Some(task) = self.context.task_path.as_deref() {
            super::check_worker_controls(task)?;
        }
        Ok(())
    }
    fn creator_request(&self, id: &str, workspace: &Path) -> Result<Request, String> {
        if !valid_id(id) {
            return Err("Invalid creator request ID".into());
        }
        let request = Request::decode(super::read_limited(
            &self.directory.join(format!("create-request-{id}.json")),
            LIMIT,
        )?)?;
        if request.id != id {
            return Err("Mismatched creator request ID".into());
        }
        request.validate()?;
        observe_epic(workspace, &request.input.epic_id)?;
        Ok(request)
    }
    fn creator_save(&mut self, request: Request, status: &str) -> Result<Value, String> {
        let message = match status {
            "started" => "Creator prompt dispatched; no ticket publication is implied. Open the background session to attend.",
            "rejected" if self.flags.invalidated => REVOKED_MESSAGE,
            "rejected" => "Creation rejected before launch; check input, current epic/preset and caller/workspace.",
            _ => "Inspect this exact creator session/request; never blindly launch another creator.",
        };
        self.creator_save_outcome(request, status, message)
    }

    fn creator_save_outcome(
        &mut self,
        request: Request,
        status: &str,
        message: &str,
    ) -> Result<Value, String> {
        let result = json!({
            "requestId": request.id,
            "status": status,
            "creatorSessionId": format!("guided-create-task-request-{}", request.id),
            "message": message,
        });
        let outcome = self
            .directory
            .join(format!("create-outcome-{}.json", request.id));
        write(&outcome, &result)?;
        let result = with_refusal_timing(
            result,
            &self
                .directory
                .join(format!("create-request-{}.json", request.id)),
            SystemTime::now(),
        );
        self.creation
            .attempts
            .insert(request.id.clone(), (request, result.clone()));
        Ok(result)
    }

    pub(crate) fn creator_model_refused(
        &mut self,
        workspace: &Path,
        id: &str,
        reason: &str,
    ) -> Result<(Value, bool), String> {
        self.creator_observable(workspace)?;
        let (request, result) = self
            .creation
            .attempts
            .get(id)
            .ok_or("Creator request not claimed")?;
        if matches!(
            result["status"].as_str(),
            Some("started" | "rejected" | "uncertain" | "model-refused")
        ) {
            return Ok((result.clone(), false));
        }
        if result["status"] != "launching"
            || request
                .input
                .planning_overrides
                .as_ref()
                .and_then(|selection| selection.model.as_ref())
                .is_none()
        {
            return Err(
                "Creator model refusal requires a launching request with a requested model".into(),
            );
        }
        let reason = sanitize_diagnostic(reason);
        let task = request.input.slug.as_deref().map_or_else(
            || "Task creation".to_owned(),
            |slug| format!("Task creation for {slug}"),
        );
        let message = format!("{task} was not started because the requested model could not be set. {reason} — It is safe to send a new request after correcting the model choice. Request ID: {id}");
        self.creator_save_outcome(request.clone(), "model-refused", &message)
            .map(|result| (result, true))
    }

    pub(crate) fn creator_pending(&mut self, workspace: &Path) -> Result<Value, String> {
        if self.creator_observable(workspace).is_err() {
            return Ok(json!([]));
        }
        if self.flags.invalidated {
            self.settle_revoked(workspace)?;
            return Ok(json!([]));
        }
        if self.creator_live(workspace).is_err() {
            return Ok(json!([]));
        }
        let mut pending = Vec::new();
        for entry in fs::read_dir(&self.directory)
            .map_err(|e| e.to_string())?
            .take(1024)
        {
            let path = entry.map_err(|e| e.to_string())?.path();
            let name = path.file_name().and_then(|v| v.to_str()).unwrap_or("");
            let Some(id) = name
                .strip_prefix("create-request-")
                .and_then(|v| v.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            if self.creation.attempts.contains_key(id)
                || self
                    .directory
                    .join(format!("create-outcome-{id}.json"))
                    .exists()
            {
                continue;
            }
            if self.creation.attempts.len() + pending.len() >= CAPACITY {
                break;
            }
            match self.creator_request(id, workspace) {
                Ok(request) => pending.push(json!({
                    "id": id,
                    "rpcSessionId": self.context.rpc_session_id,
                    "workspaceRoot": workspace,
                    "input": request.input,
                })),
                Err(reason) => {
                    write(
                        &self.directory.join(format!("create-outcome-{id}.json")),
                        &json!({
                            "requestId": id,
                            "status": "rejected",
                            "message": format!("{reason}. No launch attempted. Use documented input or manual Create."),
                        }),
                    )?;
                }
            }
        }
        Ok(json!(pending))
    }
    fn settle_revoked(&mut self, workspace: &Path) -> Result<(), String> {
        let claimed: Vec<_> = self
            .creation
            .attempts
            .iter()
            .filter(|(_, (_, result))| {
                result.get("status").and_then(Value::as_str) == Some("claimed")
            })
            .map(|(_, (request, _))| request.clone())
            .collect();
        for request in claimed {
            self.creator_save(request, "rejected")?;
        }
        let mut entries = Vec::new();
        for entry in fs::read_dir(&self.directory)
            .map_err(|e| e.to_string())?
            .take(1024)
        {
            entries.push(entry.map_err(|e| e.to_string())?.path());
        }
        for path in entries {
            let name = path.file_name().and_then(|v| v.to_str()).unwrap_or("");
            let Some(id) = name
                .strip_prefix("create-request-")
                .and_then(|v| v.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            if self.creation.attempts.contains_key(id)
                || self
                    .directory
                    .join(format!("create-outcome-{id}.json"))
                    .exists()
            {
                continue;
            }
            match self.creator_request(id, workspace) {
                Ok(request) if self.creation.attempts.len() < CAPACITY => {
                    self.creator_save(request, "rejected")?;
                }
                Ok(_) => break,
                Err(_) => write(
                    &self.directory.join(format!("create-outcome-{id}.json")),
                    &json!({
                        "requestId": id,
                        "status": "rejected",
                        "message": REVOKED_MESSAGE,
                    }),
                )?,
            }
        }
        Ok(())
    }
    pub(crate) fn creator_operation(
        &mut self,
        workspace: &Path,
        id: &str,
        operation: &str,
    ) -> Result<Value, String> {
        if operation == "claim" {
            self.creator_live(workspace)?;
        } else {
            self.creator_observable(workspace)?;
        }
        let request = self.creator_request(id, workspace)?;
        if let Some((original, result)) = self.creation.attempts.get(id) {
            if original != &request {
                return Err("Creator request ID reused with changed input".into());
            }
            if operation == "claim" {
                return Ok(
                    json!({"status":"already-consumed","requestId":id,"creatorSessionId":result.get("creatorSessionId")}),
                );
            }
            if matches!(
                result.get("status").and_then(Value::as_str),
                Some("started" | "rejected" | "uncertain" | "model-refused")
            ) {
                return Ok(result.clone());
            }
            if operation == "started"
                && result.get("status").and_then(Value::as_str) != Some("launching")
            {
                return Err("Creator startup not confirmed".into());
            }
            if operation == "rejected"
                && result.get("status").and_then(Value::as_str) != Some("claimed")
            {
                return Err(
                    "Already attempted creator cannot be reported rejected before launch".into(),
                );
            }
            if matches!(operation, "started" | "uncertain" | "rejected") {
                return self.creator_save(request, operation);
            }
            return Ok(result.clone());
        }
        if operation != "claim"
            || self.creation.attempts.len() >= CAPACITY
            || self
                .directory
                .join(format!("create-outcome-{id}.json"))
                .exists()
        {
            return Err(
                "Creator request already consumed or capacity exhausted; inspect retained outcome"
                    .into(),
            );
        }
        self.creator_save(request, "claimed")
    }
    pub(crate) fn launch_creator<T>(
        &mut self,
        workspace: &Path,
        id: &str,
        session: &str,
        spawn: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        if let Err(error) = self.creator_live(workspace) {
            if self.flags.invalidated && self.creator_observable(workspace).is_ok() {
                let claimed = self.creation.attempts.get(id).filter(|(_, result)| {
                    result.get("status").and_then(Value::as_str) == Some("claimed")
                });
                if let Some((request, _)) = claimed {
                    self.creator_save(request.clone(), "rejected")?;
                }
            }
            return Err(error);
        }
        let request = self.creator_request(id, workspace)?;
        let (original, result) = self
            .creation
            .attempts
            .get(id)
            .ok_or("Creator request not claimed")?;
        if original != &request
            || result.get("status").and_then(Value::as_str) != Some("claimed")
            || session != format!("guided-create-task-request-{id}")
        {
            return Err(
                "Creator request changed or already attempted; inspect exact session".into(),
            );
        }
        self.creator_save(request, "launching")?;
        spawn()
    }
}
