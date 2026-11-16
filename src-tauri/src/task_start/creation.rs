//! Background creator requests share only the live channel lifetime, not task Start consent.
//! Immutable input + durable claim precede launch. Reconciliation never replays a claim.
#[cfg(test)]
mod tests;
use super::{read, write, Channel};
use pivan_domain::task_authority::creation::{valid_id, Request, CAPACITY, RECORD_LIMIT as LIMIT};
use serde_json::{json, Value};
use std::{collections::BTreeMap, fs, path::Path};

const REVOKED: &str = "create-revoked.json";
const REVOKED_MESSAGE: &str = "Creator origin revoked by a conversation identity change (fork/new/switch) before any claim; no creator was launched for this request. Request retained; do not resubmit this ID from another conversation.";

/// Child-visible revocation marker. The optional successor is a fresh native
/// delegation-only channel for the resulting conversation, never a revived origin.
pub(super) fn revoke(directory: &Path, successor: Option<&Path>) -> Result<(), String> {
    let mut marker = json!({"taskCreateSession":1,"revoked":true});
    if let Some(successor) = successor {
        marker["successor"] = json!(successor);
    }
    write(&directory.join(REVOKED), &marker)
}

#[derive(Default)]
pub(super) struct Requests {
    enabled: bool,
    attempts: BTreeMap<String, (Request, Value)>,
}

fn observe_epic(workspace: &Path, epic: &str) -> Result<(), String> {
    let entries =
        fs::read_dir(workspace.join("epics")).map_err(|_| "Workspace epics unavailable")?;
    let mut matches = 0;
    for (index, entry) in entries.take(1025).enumerate() {
        if index == 1024 {
            return Err(
                "Workspace epic capacity exceeded; use manual Create after inspection".into(),
            );
        }
        let entry = entry.map_err(|_| "Workspace epic unavailable")?;
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with(&format!("{epic}-"))
        {
            let metadata = fs::symlink_metadata(entry.path()).map_err(|_| "Epic unavailable")?;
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
/// Retention recognizes only this version's complete terminal records. Unknown or
/// in-flight bytes stay protected; this never grants replay or launch authority.
pub(super) fn retained_record(file: &Path, workspace: &Path) -> Option<Result<(), String>> {
    let name = file.file_name()?.to_str()?;
    if name == REVOKED {
        let marker = read(file).ok();
        let valid = marker.as_ref().is_some_and(|marker| {
            marker["taskCreateSession"] == 1
                && marker["revoked"] == true
                && marker.as_object().is_some_and(|object| match object.len() {
                    2 => true,
                    3 => marker["successor"].is_string(),
                    _ => false,
                })
        });
        return Some(if valid {
            Ok(())
        } else {
            Err("Unknown creator revocation".into())
        });
    }
    if name == "create-context.json" {
        return Some(
            if read(file).ok() == Some(json!({"taskCreateSession":1,"workspaceRoot":workspace})) {
                Ok(())
            } else {
                Err("Unknown creator context".into())
            },
        );
    }
    let id = ["create-request-", "create-outcome-"]
        .iter()
        .find_map(|prefix| name.strip_prefix(prefix))?
        .strip_suffix(".json");
    Some((|| {
        let id = id
            .filter(|id| valid_id(id))
            .ok_or("Unknown creator record ID")?;
        let directory = file.parent().ok_or("Missing creator directory")?;
        let request: Request = serde_json::from_value(super::read_limited(
            &directory.join(format!("create-request-{id}.json")),
            LIMIT,
        )?)
        .map_err(|_| "Unknown creator request")?;
        request.validate()?;
        let outcome =
            super::read_limited(&directory.join(format!("create-outcome-{id}.json")), LIMIT)?;
        if request.id != id
            || outcome["requestId"] != id
            || !matches!(outcome["status"].as_str(), Some("started" | "rejected"))
            || outcome["creatorSessionId"] != format!("guided-create-task-request-{id}")
            || !outcome["message"].is_string()
            || outcome.as_object().is_none_or(|value| value.len() != 4)
        {
            return Err("Unknown or unresolved creator outcome".into());
        }
        Ok(())
    })())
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
                &json!({"taskCreateSession":1,"workspaceRoot":workspace}),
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
    pub(super) fn safe_to_close(&self) -> bool {
        self.attempts
            .values()
            .all(|(_, v)| matches!(v["status"].as_str(), Some("started" | "rejected")))
    }
}
impl Channel {
    /// Read/settlement scope: retained attempts stay observable after revocation
    /// without granting the revoked origin any new launch admission.
    fn creator_observable(&self, workspace: &Path) -> Result<(), String> {
        if !self.creation.enabled || self.context.workspace_root != workspace {
            return Err("Creator caller/workspace is no longer live; inspect retained session, never relaunch automatically".into());
        }
        Ok(())
    }
    fn creator_live(&self, workspace: &Path) -> Result<(), String> {
        self.creator_observable(workspace)?;
        if self.invalidated {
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
        let request: Request = serde_json::from_value(super::read_limited(
            &self.directory.join(format!("create-request-{id}.json")),
            LIMIT,
        )?)
        .map_err(|_| "Invalid creation request schema")?;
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
            // Only reachable on a revoked origin through native-proven pre-launch paths.
            "rejected" if self.invalidated => REVOKED_MESSAGE,
            "rejected" => "Creation rejected before launch; check input, current epic/preset and caller/workspace.",
            _ => "Inspect this exact creator session/request; never blindly launch another creator.",
        };
        let result = json!({
            "requestId": request.id,
            "status": status,
            "creatorSessionId": format!("guided-create-task-request-{}", request.id),
            "message": message,
        });
        // Retain memory even if persistence fails: uncertainty cannot become a new launch.
        self.creation
            .attempts
            .insert(request.id.clone(), (request.clone(), result.clone()));
        write(
            &self
                .directory
                .join(format!("create-outcome-{}.json", request.id)),
            &result,
        )?;
        Ok(result)
    }
    pub(crate) fn creator_pending(&mut self, workspace: &Path) -> Result<Value, String> {
        if self.creator_observable(workspace).is_err() {
            return Ok(json!([]));
        }
        if self.invalidated {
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
                Err(_) => {
                    write(
                        &self.directory.join(format!("create-outcome-{id}.json")),
                        &json!({
                            "requestId": id,
                            "status": "rejected",
                            "message": "Invalid creator input or unavailable epic; no launch attempted. Use documented input or manual Create.",
                        }),
                    )?;
                }
            }
        }
        Ok(json!(pending))
    }
    /// Invalidation is permanent and `claim`/`launch_creator` require liveness under
    /// this same channel mutex. Unclaimed requests and claimed-but-never-launching
    /// attempts are therefore proven not launched. Launching/uncertain/terminal
    /// evidence is preserved unchanged.
    fn settle_revoked(&mut self, workspace: &Path) -> Result<(), String> {
        let claimed: Vec<_> = self
            .creation
            .attempts
            .iter()
            .filter(|(_, (_, result))| result["status"] == "claimed")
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
                    json!({"status":"already-consumed","requestId":id,"creatorSessionId":result["creatorSessionId"]}),
                );
            }
            if matches!(
                result["status"].as_str(),
                Some("started" | "rejected" | "uncertain")
            ) {
                return Ok(result.clone());
            }
            if operation == "started" && result["status"] != "launching" {
                return Err("Creator startup not confirmed".into());
            }
            if operation == "rejected" && result["status"] != "claimed" {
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
    /// Holds the same live-channel mutex across final revalidation, durable commitment and spawn.
    pub(crate) fn launch_creator<T>(
        &mut self,
        workspace: &Path,
        id: &str,
        session: &str,
        spawn: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        if let Err(error) = self.creator_live(workspace) {
            // A revoked origin proves this claim never reached launching.
            if self.invalidated
                && self.creator_observable(workspace).is_ok()
                && self
                    .creation
                    .attempts
                    .get(id)
                    .is_some_and(|(_, result)| result["status"] == "claimed")
            {
                let request = self.creation.attempts[id].0.clone();
                self.creator_save(request, "rejected")?;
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
            || result["status"] != "claimed"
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
