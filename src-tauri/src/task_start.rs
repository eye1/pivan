//! Shared session requests. The model interprets operator intent; native owns provenance,
//! target/snapshot binding, durable attempt evidence and the final launch boundary.
use pivan_application::task_authority::start;
use pivan_domain::task_authority::{
    valid_request_id as valid_id, StartAttempt as Attempt, StartRequest as Request,
    RETENTION_SECONDS,
};
use serde::{Deserialize, Serialize};
mod continuation;
mod evidence;
mod recovery;
use evidence::NativeStart;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

/// A reference to a live native claim, never a cached authorization token.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartClaim {
    pub(crate) session_id: String,
    pub(crate) request_id: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Context {
    schema_version: u8,
    workspace_root: PathBuf,
    rpc_session_id: String,
    task_path: Option<String>,
    run_id: Option<String>,
    session_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    task_continue: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    task_recover: Option<u8>,
}
pub(crate) struct Channel {
    pub(crate) directory: PathBuf,
    context: Context,
    messages: Vec<String>,
    attempts: BTreeMap<String, Attempt>,
    invalidated: bool,
    completion_enabled: bool,
    completion_identity: Option<String>,
    continuation: continuation::Continuation,
    recovery: recovery::Recovery,
    hosted_recovery: Option<crate::ci_recovery::Authority>,
    _owner: Option<fs::File>,
}
use crate::task_successor::{
    read_metadata, record_bytes, supported_kanban_schema, write_record, BINDING_LIMIT,
    REQUEST_LIMIT,
};

fn read(path: &Path) -> Result<Value, String> {
    serde_json::from_slice(&record_bytes(path, REQUEST_LIMIT, "request")?)
        .map_err(|_| "Invalid task-start record schema".into())
}
fn read_binding(path: &Path) -> Result<Value, String> {
    serde_json::from_slice(&record_bytes(path, BINDING_LIMIT, "binding")?)
        .map_err(|_| "Invalid task-start binding schema".into())
}
fn write(path: &Path, value: &impl Serialize) -> Result<(), String> {
    write_record(path, value, REQUEST_LIMIT, "request")
}

#[derive(Default)]
struct RetentionCleanup {
    removed: usize,
    protected: usize,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn retained_channel_entries(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut entries = fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .take(257)
        .map(|entry| entry.map(|entry| entry.path()).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    entries.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    Ok(entries)
}

fn retained_channel_count(root: &Path) -> Result<usize, String> {
    Ok(retained_channel_entries(root)?.len())
}

fn claim_retained_channel(directory: &Path) -> Result<Option<fs::File>, String> {
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(directory.join("owner.lock"))
        .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("task-start channel already active in another session".into());
        }
    }
    Ok(Some(file))
}

fn retained_channel_is_active(directory: &Path) -> bool {
    let Ok(file) = fs::OpenOptions::new()
        .write(true)
        .open(directory.join("owner.lock"))
    else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return true;
        }
    }
    false
}

fn cleanup_stale_retained_channels(root: &Path) -> Result<RetentionCleanup, String> {
    let mut cleanup = RetentionCleanup::default();
    for directory in retained_channel_entries(root)? {
        if stale_retained_channel_is_safe_to_remove(&directory).unwrap_or(false) {
            if fs::remove_dir_all(&directory).is_ok() {
                cleanup.removed += 1;
            } else {
                cleanup.protected += 1;
            }
        } else {
            cleanup.protected += 1;
        }
    }
    Ok(cleanup)
}

fn stale_retained_channel_is_safe_to_remove(directory: &Path) -> Result<bool, String> {
    let metadata = fs::symlink_metadata(directory).map_err(|e| e.to_string())?;
    if !metadata.file_type().is_dir() || metadata.file_type().is_symlink() {
        return Ok(false);
    }
    if retained_channel_is_active(directory) {
        return Ok(false);
    }
    let context: Context =
        serde_json::from_value(read_binding(&directory.join("start-context.json"))?)
            .map_err(|_| "Invalid task-start retained context schema".to_string())?;
    if context.schema_version != 1 {
        return Ok(false);
    }
    let entries = fs::read_dir(directory)
        .map_err(|_| "Task-start retained channel unreadable".to_string())?
        .take(260)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "Task-start retained channel unreadable".to_string())?;
    if entries.len() >= 260 {
        return Ok(false);
    }
    let mut latest = metadata.modified().map_err(|e| e.to_string())?;
    let mut has_completion_binding = false;
    let mut has_completion_invalidation = false;
    for entry in &entries {
        let path = entry.path();
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        if !file_type.is_file() {
            return Ok(false);
        }
        if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
            if modified > latest {
                latest = modified;
            }
        } else {
            return Ok(false);
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        match retained_record(&name, &path)? {
            RetainedRecord::StartCompletion => has_completion_binding = true,
            RetainedRecord::CompletionInvalidation => has_completion_invalidation = true,
            RetainedRecord::Pending { id } => {
                if !directory.join(format!("outcome-{id}.json")).exists() {
                    return Ok(false);
                }
            }
            RetainedRecord::Outcome { terminal } => {
                if !terminal {
                    return Ok(false);
                }
            }
            RetainedRecord::Known => {}
            RetainedRecord::Ambiguous => return Ok(false),
        }
    }
    if has_completion_binding && !has_completion_invalidation {
        return Ok(false);
    }
    if now().saturating_sub(
        latest
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    ) <= RETENTION_SECONDS
    {
        return Ok(false);
    }
    Ok(true)
}

enum RetainedRecord {
    Known,
    Pending { id: String },
    Outcome { terminal: bool },
    StartCompletion,
    CompletionInvalidation,
    Ambiguous,
}

fn retained_record(name: &str, path: &Path) -> Result<RetainedRecord, String> {
    match name {
        "start-context.json" | "operator-message.json" => {
            read_binding(path)?;
            return Ok(RetainedRecord::Known);
        }
        "start-completion.json" => {
            read_binding(path)?;
            return Ok(RetainedRecord::StartCompletion);
        }
        "completion-invalidated.json" => {
            read_binding(path)?;
            return Ok(RetainedRecord::CompletionInvalidation);
        }
        "owner.lock" => return Ok(RetainedRecord::Known),
        _ => {}
    }
    if let Some(id) = name
        .strip_prefix("operator-")
        .and_then(|value| value.strip_suffix(".json"))
    {
        read(path)?;
        return Ok(if valid_id(id) {
            RetainedRecord::Known
        } else {
            RetainedRecord::Ambiguous
        });
    }
    if let Some(id) = name
        .strip_prefix("check-receipt-")
        .or_else(|| name.strip_prefix("commit-"))
        .and_then(|value| value.strip_suffix(".json"))
    {
        read(path)?;
        return Ok(if valid_id(id) {
            RetainedRecord::Known
        } else {
            RetainedRecord::Ambiguous
        });
    }
    for prefix in ["request-", "continue-", "check-", "recover-"] {
        if let Some(id) = name
            .strip_prefix(prefix)
            .and_then(|value| value.strip_suffix(".json"))
        {
            read(path)?;
            return Ok(if valid_id(id) {
                RetainedRecord::Pending { id: id.into() }
            } else {
                RetainedRecord::Ambiguous
            });
        }
    }
    if let Some(id) = name
        .strip_prefix("outcome-")
        .and_then(|value| value.strip_suffix(".json"))
    {
        let value = read(path)?;
        return Ok(if valid_id(id) {
            RetainedRecord::Outcome {
                terminal: terminal_outcome(&value),
            }
        } else {
            RetainedRecord::Ambiguous
        });
    }
    Ok(RetainedRecord::Ambiguous)
}

fn terminal_outcome(value: &Value) -> bool {
    match value["status"].as_str() {
        Some("applied" | "started" | "rejected" | "evidence-recorded" | "already-consumed") => true,
        Some("claimed" | "launching" | "checking" | "committing" | "uncertain" | "unknown") => {
            false
        }
        Some(_) => false,
        None => match value["outcome"].as_str() {
            Some("passed" | "failed") => true,
            Some("incomplete") => false,
            _ => false,
        },
    }
}

pub(crate) fn require_runtime() -> Result<(), String> {
    let runtime = std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(crate::harness_runtime::INSTALLED_HARNESS_RUNTIME));
    if read(&runtime.join("task-start-protocol.json")).ok() == Some(json!({"taskStart":1})) {
        Ok(())
    } else {
        Err(
            "Declared chains require a coordinated app/runtime upgrade; no authority was changed"
                .into(),
        )
    }
}

impl Channel {
    #[cfg(test)]
    pub(crate) fn provision(
        root: &Path,
        workspace: &Path,
        rpc: &str,
        task: Option<&str>,
        session: Option<&str>,
        runtime: &Path,
    ) -> Result<Option<Self>, String> {
        Self::provision_with_resume(root, workspace, rpc, task, session, runtime, false)
    }

    pub(crate) fn provision_with_resume(
        root: &Path,
        workspace: &Path,
        rpc: &str,
        task: Option<&str>,
        session: Option<&str>,
        runtime: &Path,
        resume_owner_available: bool,
    ) -> Result<Option<Self>, String> {
        if read(&runtime.join("task-start-protocol.json")).ok() != Some(json!({"taskStart":1})) {
            return Ok(None);
        }
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        if retained_channel_count(root)? >= 256 {
            let cleanup = cleanup_stale_retained_channels(root)?;
            if retained_channel_count(root)? >= 256 {
                return Err(format!(
                    "Task-start retained channel capacity reached; preserved protected evidence (removed {} stale channel{}, preserved {} protected/ambiguous entr{}); inspect retained channels before manual cleanup",
                    cleanup.removed,
                    if cleanup.removed == 1 { "" } else { "s" },
                    cleanup.protected,
                    if cleanup.protected == 1 { "y" } else { "ies" },
                ));
            }
        }
        let directory = tempfile::Builder::new()
            .prefix("session-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?
            .keep();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        let owner = claim_retained_channel(&directory)?;
        let metadata =
            task.and_then(|path| read_metadata(&Path::new(path).join("kanban.json")).ok());
        let fresh = metadata.as_ref().is_some_and(|value| {
            value["scheduler"]["runState"] == "preflight"
                && value["scheduler"]["piSession"] == rpc
                && value["scheduler"]["piSessionPath"].as_str() == session
        });
        // A disconnected v2 task may bind observations to its exact retained
        // history in a new native channel. This is not restored receipt/consent
        // memory: no check is admitted until the normal Resume writer records
        // this new RPC owner as running. Old observations remain foreign until
        // revalidated; Start/successor completion authority is not enabled here.
        let resumed_validation = !fresh
            && resume_owner_available
            && read(&runtime.join("task-recover-protocol.json")).ok()
                == Some(json!({"taskRecover":2}))
            && session.is_some_and(|path| Path::new(path).is_file())
            && metadata.as_ref().is_some_and(|value| {
                matches!(value["schemaVersion"].as_u64(), Some(2 | 3))
                    && value["modeType"] == "Dispatcher-managed"
                    && value["autonomyLevel"] == "A3"
                    && value["scheduler"]["piSessionPath"].as_str() == session
                    && value["scheduler"]["runState"] != "cancelled"
            })
            && task.is_some_and(|path| {
                canonical_target(workspace, path).is_ok()
                    && continuation::text(&Path::new(path).join("checklist.md")).is_ok_and(|text| {
                        let statuses: Vec<_> = text
                            .lines()
                            .filter_map(|line| line.strip_prefix("## Status:"))
                            .collect();
                        statuses.len() == 1 && statuses[0].trim() == "🟡 In progress"
                    })
            });
        let bound_validation = fresh || resumed_validation;
        let context = Context {
            schema_version: 1,
            workspace_root: workspace.to_path_buf(),
            rpc_session_id: rpc.into(),
            task_path: if bound_validation {
                task.map(str::to_owned)
            } else {
                None
            },
            run_id: if bound_validation {
                metadata
                    .as_ref()
                    .and_then(|value| value["scheduler"]["runId"].as_str().map(str::to_owned))
            } else {
                None
            },
            session_path: session.map(str::to_owned),
            task_continue: (bound_validation
                && read(&runtime.join("task-continue-protocol.json")).ok()
                    == Some(json!({"taskContinue":1})))
            .then_some(1),
            task_recover: if bound_validation {
                match read(&runtime.join("task-recover-protocol.json")).ok() {
                    Some(value) if value == json!({"taskRecover":2}) => Some(2),
                    Some(value) if value == json!({"taskRecover":1}) => Some(1),
                    _ => None,
                }
            } else {
                None
            },
        };
        write_record(
            &directory.join("start-context.json"),
            &context,
            BINDING_LIMIT,
            "binding",
        )?;
        let continuation = continuation::Continuation::bound(context.task_path.as_deref());
        let recovery = recovery::Recovery::bound(context.task_path.as_deref(), metadata.as_ref());
        let hosted_recovery = if fresh
            && read(&runtime.join("hosted-ci-recovery-protocol.json")).ok()
                == Some(json!({"hostedCiRecovery":1}))
        {
            match (task, session, metadata.as_ref()) {
                (Some(task), Some(session), Some(metadata)) => {
                    crate::ci_recovery::Authority::capture(workspace, task, rpc, session, metadata)
                        .ok()
                }
                _ => None,
            }
        } else {
            None
        };
        Ok(Some(Self {
            directory,
            context,
            messages: Vec::new(),
            attempts: BTreeMap::new(),
            invalidated: false,
            completion_enabled: fresh,
            completion_identity: task
                .and_then(|path| crate::task_successor::directory_identity(Path::new(path)).ok()),
            continuation,
            recovery,
            hosted_recovery,
            _owner: owner,
        }))
    }

    /// Called only by the explicit operator-input command, never generated prompts/tool output.
    /// No semantic inference: the trusted coding model cites this message in its request.
    pub(crate) fn operator_input(&mut self, message: &str) -> Result<(), String> {
        // A session switch disables this authority, not ordinary operator chat.
        if self.invalidated {
            return Ok(());
        }
        if message.trim().is_empty() {
            return Ok(());
        }
        if let Some(authority) = self.hosted_recovery.take() {
            authority.revoke()?;
        }
        if self.messages.len() >= 64 {
            // Bound live consent references without making long sessions unsendable.
            // Retained records remain evidence; expired IDs cannot authorize requests.
            self.messages.remove(0);
        }
        let token = tempfile::Builder::new()
            .prefix("")
            .rand_bytes(32)
            .tempfile_in(&self.directory)
            .map_err(|e| e.to_string())?;
        let id: String = token
            .path()
            .file_name()
            .ok_or("Missing native message identity")?
            .to_string_lossy()
            .bytes()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        write(
            &self.directory.join(format!("operator-{id}.json")),
            &json!({"id":id,"message":message}),
        )?;
        // Native memory, not editable evidence files, proves this message's provenance.
        self.messages.push(id.clone());
        self.observe_continuation_message(&id);
        self.observe_recovery_message(&id);
        write(
            &self.directory.join("operator-message.json"),
            &json!({"id":id}),
        )
    }

    fn request(&self, id: &str) -> Result<Request, String> {
        if !valid_id(id) {
            return Err("Invalid task-start request identity".into());
        }
        let request: Request =
            serde_json::from_value(read(&self.directory.join(format!("request-{id}.json")))?)
                .map_err(|_| "Invalid task-start request schema")?;
        start::validate_request(
            &NativeStart {
                workspace: &self.context.workspace_root,
                directory: &self.directory,
            },
            &request,
            id,
            &self.messages,
        )?;
        Ok(request)
    }

    pub(crate) fn operation(
        &mut self,
        workspace: &Path,
        operation: &str,
        id: Option<&str>,
        outcome: Option<&str>,
    ) -> Result<Value, String> {
        if self.invalidated || workspace != self.context.workspace_root {
            return if operation == "pending" {
                Ok(json!([]))
            } else {
                Err("Task-start origin/workspace changed; no automatic replay".into())
            };
        }
        if operation == "pending" {
            let mut requests = Vec::new();
            let entries = fs::read_dir(&self.directory)
                .map_err(|_| "Task-start channel unavailable")?
                .take(260)
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| "Task-start channel unreadable")?;
            if entries.len() >= 260 {
                return Err("Task-start request capacity reached".into());
            }
            for entry in entries {
                let name = entry.file_name().to_string_lossy().into_owned();
                if let Some(id) = name
                    .strip_prefix("request-")
                    .or_else(|| name.strip_prefix("continue-"))
                    .or_else(|| name.strip_prefix("check-"))
                    .or_else(|| name.strip_prefix("recover-"))
                    .and_then(|s| s.strip_suffix(".json"))
                    .filter(|id| valid_id(id))
                {
                    if !self.attempts.contains_key(id)
                        && !self.directory.join(format!("outcome-{id}.json")).exists()
                    {
                        let kind = if name.starts_with("continue-") {
                            "continue"
                        } else if name.starts_with("check-") {
                            "check"
                        } else if name.starts_with("recover-") {
                            "recover"
                        } else {
                            "start"
                        };
                        let mut request = json!({"id":id,"workspaceRoot":workspace,"kind":kind});
                        if kind == "check" {
                            if let Some(task) = self.context.task_path.as_deref() {
                                request["taskPath"] = json!(task);
                            }
                        }
                        requests.push(request);
                    }
                }
            }
            return Ok(json!(requests));
        }
        let id = id
            .filter(|id| valid_id(id))
            .ok_or("Invalid task-start request identity")?;
        if operation == "claim" && self.directory.join(format!("recover-{id}.json")).exists() {
            return self.recover_worker(id);
        }
        if operation == "claim" && self.directory.join(format!("continue-{id}.json")).exists() {
            return self.continue_worker(id);
        }
        if operation == "claim" {
            if self.attempts.contains_key(id)
                || self.directory.join(format!("outcome-{id}.json")).exists()
            {
                return Ok(json!({"status":"already-consumed"}));
            }
            let validation = (|| {
                if self.attempts.len() >= 64 {
                    return Err("Task-start attempt capacity reached".to_string());
                }
                let request = self.request(id)?;
                if self.attempts.values().any(|a| {
                    a.request.operator_message_id == request.operator_message_id
                        && a.request.target == request.target
                        && a.request.action == request.action
                        && a.request.snapshot == request.snapshot
                }) {
                    return Err("This message/target/action was already consumed; inspect retained evidence".into());
                }
                start::apply_request(
                    &NativeStart {
                        workspace,
                        directory: &self.directory,
                    },
                    &request,
                )?;
                Ok(request)
            })();
            match validation {
                Ok(request) => {
                    let status = if request.action == "start" {
                        "claimed"
                    } else {
                        "applied"
                    };
                    self.attempts.insert(
                        id.into(),
                        Attempt {
                            request,
                            status: status.into(),
                            launch_identity: None,
                        },
                    );
                }
                Err(message) => {
                    let result = json!({"status":"rejected","message":message});
                    write(&self.directory.join(format!("outcome-{id}.json")), &result)?;
                    return Ok(result);
                }
            }
        } else if operation == "verify" {
            let attempt = self.attempts.get(id).ok_or("Request has no native claim")?;
            if attempt.status != "claimed" || self.request(id)? != attempt.request {
                return Err("Task-start request changed or already consumed".into());
            }
            verify_target(workspace, &attempt.request.target)?;
        } else if operation == "finish" {
            let attempt = self
                .attempts
                .get_mut(id)
                .ok_or("Request has no native claim")?;
            start::finish(
                &NativeStart {
                    workspace,
                    directory: &self.directory,
                },
                attempt,
                outcome,
            )?;
        } else {
            return Err("Unsupported task-start operation".into());
        }
        let attempt = self.attempts.get(id).ok_or("Unknown task-start attempt")?;
        let result = json!({"status":attempt.status,"taskPath":attempt.request.target,"launchIdentity":attempt.launch_identity});
        write(&self.directory.join(format!("outcome-{id}.json")), &result)?;
        Ok(result)
    }

    pub(crate) fn launch<T>(
        &mut self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
        spawn: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        if self.invalidated {
            return Err("Task-start consent invalidated".into());
        }
        let request = self.request(id)?;
        let attempt = self.attempts.get_mut(id).ok_or("Unknown operator intent")?;
        start::launch(
            &NativeStart {
                workspace: &self.context.workspace_root,
                directory: &self.directory,
            },
            attempt,
            &request,
            target,
            rpc,
            session,
            spawn,
        )
    }

    fn mark_completion_invalidated(&self) {
        // Diagnostic refusal for helpers; failed persistence never prevents native invalidation.
        let _ = write_record(
            &self.directory.join("completion-invalidated.json"),
            &json!({"schemaVersion":1}),
            BINDING_LIMIT,
            "binding",
        );
    }

    pub(crate) fn invalidate_disconnected(&mut self) {
        // A sealed CI-only stop may survive a process/app disconnect. This never
        // reconstructs a live channel or backfills legacy execution authority.
        self.invalidated = true;
        self.mark_completion_invalidated();
        self.recovery.invalidate();
        self.hosted_recovery = None;
    }
    pub(crate) fn invalidate(&mut self) {
        self.invalidated = true;
        self.mark_completion_invalidated();
        self.recovery.invalidate();
        if let Some(authority) = self.hosted_recovery.take() {
            if let Err(error) = authority.revoke() {
                eprintln!("Hosted recovery revocation failed: {error}");
            }
        }
    }
    pub(crate) fn seal_hosted(&self, cancelled: bool, owner_pid: u32) {
        if !self.invalidated {
            if let Some(authority) = &self.hosted_recovery {
                if let Err(error) = authority.seal(cancelled, owner_pid) {
                    eprintln!("Hosted recovery not admitted: {error}");
                }
            }
        }
    }
    pub(crate) fn resume_hosted(
        &mut self,
        grant: &crate::ci_recovery::ResumeGrant,
    ) -> Result<(), String> {
        let authority = grant.authority();
        let (task, run, rpc, history) = authority.binding();
        grant.validate(
            &self.context.workspace_root,
            Some(task),
            Some(history),
            &self.context.rpc_session_id,
        )?;
        self.context.task_path = Some(task.into());
        self.context.run_id = Some(run.into());
        self.context.rpc_session_id = rpc.into();
        self.context.session_path = Some(history.into());
        // Original execution completion survives; no old operator messages or local-check receipts are backfilled.
        self.completion_enabled = true;
        self.hosted_recovery = Some(authority);
        write(&self.directory.join("start-context.json"), &self.context)
    }
    pub(crate) fn settle(&mut self, cancelled: bool) -> Result<(), String> {
        if cancelled {
            self.completion_enabled = false;
            self.mark_completion_invalidated();
            self.messages.clear();
            self.invalidate_continuation();
            return Ok(());
        }
        if self.invalidated
            || !self.completion_enabled
            || !self.directory.join("start-completion.json").exists()
        {
            return Ok(());
        }
        if read_binding(&self.directory.join("start-completion.json"))?
            != serde_json::to_value(&self.context).map_err(|e| e.to_string())?
        {
            return Err("Task completion channel binding changed".into());
        }
        if let (Some(task), Some(run), Some(session)) = (
            &self.context.task_path,
            &self.context.run_id,
            &self.context.session_path,
        ) {
            let path = Path::new(task);
            canonical_target(&self.context.workspace_root, task)?;
            if self.completion_identity.as_ref()
                != Some(&crate::task_successor::directory_identity(path)?)
            {
                return Err("Task completion directory identity changed".into());
            }
            let metadata = read_metadata(&path.join("kanban.json"))?;
            let scheduler = &metadata["scheduler"];
            if !supported_kanban_schema(&metadata)
                || metadata["currentLane"] != "Done"
                || metadata["substate"] != "Complete"
                || scheduler["runState"] != "succeeded"
                || scheduler["runId"] != *run
                || scheduler["piSessionPath"] != *session
                || !scheduler["pauseRequested"].is_null()
                || !scheduler["stopRequested"].is_null()
                || path.join(".lock").exists()
            {
                return Err("Task completion/run/release changed".into());
            }
            crate::task_successor::complete_session(
                &self.context.workspace_root,
                task,
                run,
                &self.context.rpc_session_id,
                session,
            )?;
        }
        self.completion_enabled = false;
        Ok(())
    }
}

fn canonical_target(workspace: &Path, target: &str) -> Result<(), String> {
    let path = Path::new(target);
    let relative = path
        .strip_prefix(workspace)
        .map_err(|_| "Cross-workspace task start forbidden")?
        .to_string_lossy();
    if !pivan_domain::task::identity::valid_task_reference(&relative)
        || path.canonicalize().map_err(|_| "Task unavailable")? != path
        || !path.is_dir()
    {
        return Err("Task must be an existing canonical same-workspace directory".into());
    }
    Ok(())
}
#[cfg(test)]
#[path = "task_start_tests.rs"]
mod tests;

fn verify_target(workspace: &Path, target: &str) -> Result<(), String> {
    canonical_target(workspace, target)?;
    crate::task_successor::verify_unattempted(target)?;
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
    )?;
    Ok(())
}
