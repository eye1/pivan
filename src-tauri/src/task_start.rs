use pivan_application::task_authority::start;
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::task::metadata::has_in_progress_heading;
use pivan_domain::task_authority::{
    valid_request_id as valid_id, StartAttempt as Attempt, StartRequest as Request,
};
use serde::{Deserialize, Serialize};
mod creation;
mod evidence;
mod models;
mod retention;
use evidence::NativeStart;
pub(crate) use retention::Lease as ChannelLease;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    start_selection: Option<u8>,
    workspace_root: PathBuf,
    rpc_session_id: String,
    task_path: Option<String>,
    run_id: Option<String>,
    session_path: Option<String>,
}
#[derive(Default)]
struct ChannelFlags {
    invalidated: bool,
    completion_enabled: bool,
    worker_started: bool,
}

pub(crate) struct Channel {
    pub(crate) directory: PathBuf,
    context: Context,
    messages: Vec<String>,
    attempts: BTreeMap<String, Attempt>,
    flags: ChannelFlags,
    models_enabled: bool,
    delegation_only: bool,
    lease: retention::Lease,
    creation: creation::Requests,
}
impl Drop for Channel {
    fn drop(&mut self) {
        if self.models_enabled {
            models::mark_closed(&self.directory);
        }
    }
}
const RECORD_LIMIT: u64 = 262144;
const TASK_METADATA_LIMIT: u64 = 1048576;

fn read(path: &Path) -> Result<Value, String> {
    read_limited(path, RECORD_LIMIT)
}
fn read_metadata(path: &Path) -> Result<Value, String> {
    read_limited(path, TASK_METADATA_LIMIT)
}
fn read_limited(path: &Path, limit: u64) -> Result<Value, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options
        .open(path)
        .inspect_err(|e| {
            eprintln!(
                "[task-start] open record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start record unavailable")?;
    let metadata = file
        .metadata()
        .inspect_err(|e| {
            eprintln!(
                "[task-start] record metadata: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start record unavailable")?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err(format!(
            "Invalid task-start record type/size (limit {limit} encoded bytes)"
        ));
    }
    let bytes = bounded_bytes(file, limit)?;
    serde_json::from_slice(&bytes)
        .inspect_err(|e| {
            eprintln!(
                "[task-start] parse record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid task-start record".into())
}
fn bounded_bytes(reader: impl std::io::Read, limit: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .inspect_err(|e| {
            eprintln!(
                "[task-start] read record: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start record unreadable")?;
    if bytes.len() as u64 > limit {
        return Err(format!(
            "Task-start record exceeds limit {limit} encoded bytes"
        ));
    }
    Ok(bytes)
}
fn write(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let mut temporary =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing channel parent")?)
            .map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut temporary, value).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    fs::File::open(path.parent().ok_or("Missing channel parent")?)
        .and_then(|f| f.sync_all())
        .map_err(|e| e.to_string())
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

fn collect_pending_starts(
    directory: &Path,
    workspace: &Path,
    attempts: &std::collections::BTreeMap<String, Attempt>,
) -> Result<Value, String> {
    let mut requests = Vec::new();
    let entries = fs::read_dir(directory)
        .inspect_err(|e| {
            eprintln!(
                "[task-start] read dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start channel unavailable")?
        .filter(|entry| {
            !entry.as_ref().is_ok_and(|entry| {
                models::record_limit(&entry.file_name().to_string_lossy()).is_some()
            })
        })
        .take(260)
        .collect::<Result<Vec<_>, _>>()
        .inspect_err(|e| {
            eprintln!(
                "[task-start] iter dir: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Task-start channel unreadable")?;
    if entries.len() >= 260 {
        return Err("Task-start request capacity reached".into());
    }
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(id) = name
            .strip_prefix("request-")
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|id| valid_id(id))
        {
            if !attempts.contains_key(id) && !directory.join(format!("outcome-{id}.json")).exists()
            {
                requests.push(json!({"id":id,"workspaceRoot":workspace}));
            }
        }
    }
    Ok(json!(requests))
}

impl Channel {
    pub(crate) fn provision(
        root: &Path,
        workspace: &Path,
        rpc: &str,
        task: Option<&str>,
        session: Option<&str>,
        runtime: &Path,
    ) -> Result<Option<Self>, String> {
        if read(&runtime.join("task-start-protocol.json")).ok() != Some(json!({"taskStart":1})) {
            return Ok(None);
        }
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        if fs::symlink_metadata(root)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err(
                "Task-start store root is an alias; preserve it for reviewed recovery".into(),
            );
        }
        let canonical_root = root.canonicalize().map_err(|e| e.to_string())?;
        let root = canonical_root.as_path();
        let _transaction = retention::prepare(root)?;
        let metadata =
            task.and_then(|path| read_metadata(&Path::new(path).join("kanban.json")).ok());
        let fresh = metadata.as_ref().is_some_and(|value| {
            value.pointer("/scheduler/runState").and_then(Value::as_str) == Some("preflight")
                && value
                    .pointer("/scheduler/piSession")
                    .and_then(Value::as_str)
                    == Some(rpc)
                && value
                    .pointer("/scheduler/piSessionPath")
                    .and_then(Value::as_str)
                    == session
        });
        let context = Context {
            schema_version: 1,
            start_selection: Some(1),
            workspace_root: workspace.to_path_buf(),
            rpc_session_id: rpc.into(),
            task_path: if fresh { task.map(str::to_owned) } else { None },
            run_id: if fresh {
                metadata.as_ref().and_then(|value| {
                    value
                        .pointer("/scheduler/runId")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
            } else {
                None
            },
            session_path: session.map(str::to_owned),
        };
        let mut channel = Self::open(root, context, runtime, None)?;
        channel.flags.completion_enabled = fresh;
        Ok(Some(channel))
    }

    fn open(
        root: &Path,
        context: Context,
        runtime: &Path,
        origin: Option<&Self>,
    ) -> Result<Self, String> {
        let temporary = tempfile::Builder::new()
            .prefix("session-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?;
        let directory = temporary.path().to_path_buf();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        let lease = match origin {
            Some(origin) => origin.lease.link(&origin.directory, &directory)?,
            None => retention::Lease::create(&directory)?,
        };
        write(&directory.join("start-context.json"), &context)?;
        let creation = creation::Requests::provision(&directory, &context.workspace_root, runtime)?;
        let models_enabled = models::provision(&directory, runtime)?;
        let directory = temporary.keep();
        Ok(Self {
            directory,
            context,
            messages: Vec::new(),
            attempts: BTreeMap::new(),
            flags: ChannelFlags::default(),
            models_enabled,
            delegation_only: false,
            lease,
            creation,
        })
    }

    pub(crate) fn renew_delegation(
        &self,
        workspace: &Path,
        runtime: &Path,
    ) -> Result<Self, String> {
        if !self.flags.invalidated
            || !self.creation.enabled()
            || workspace != self.context.workspace_root
        {
            return Err(
                "Delegation renewal requires a revoked same-workspace creator origin".into(),
            );
        }
        let root = self.directory.parent().ok_or("Missing channel store")?;
        let _transaction = retention::prepare(root)?;
        let context = Context {
            schema_version: 1,
            start_selection: None,
            workspace_root: self.context.workspace_root.clone(),
            rpc_session_id: self.context.rpc_session_id.clone(),
            task_path: self.context.task_path.clone(),
            run_id: None,
            session_path: None,
        };
        let mut fresh = Self::open(root, context, runtime, Some(self))?;
        if !fresh.creation.enabled() {
            return Err("Runtime no longer supports delegated creation".into());
        }
        fresh.delegation_only = true;
        Ok(fresh)
    }

    pub(crate) fn link_successor(&self, successor: &Path) -> Result<(), String> {
        creation::revoke(&self.directory, Some(successor))
    }

    pub(crate) fn operator_input(&mut self, message: &str) -> Result<(), String> {
        if self.flags.invalidated || self.delegation_only {
            return Ok(());
        }
        if message.trim().is_empty() {
            return Ok(());
        }
        if self.messages.len() >= 64 {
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
        self.messages.push(id.clone());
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
                .inspect_err(|e| {
                    eprintln!(
                        "[task-start] parse request schema: {}",
                        sanitize_diagnostic(&e.to_string())
                    )
                })
                .map_err(|_e| "Invalid task-start request schema")?;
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

    fn validate_claim_request(&mut self, id: &str, workspace: &Path) -> Result<Request, String> {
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
            return Err(
                "This message/target/action was already consumed; inspect remaining attempts"
                    .into(),
            );
        }
        start::apply_request(
            &NativeStart {
                workspace,
                directory: &self.directory,
            },
            &request,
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
        self.operation_with_subscription(workspace, operation, id, outcome, |_| Ok(()))
    }

    pub(crate) fn operation_with_subscription(
        &mut self,
        workspace: &Path,
        operation: &str,
        id: Option<&str>,
        outcome: Option<&str>,
        subscribe: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<Value, String> {
        if self.flags.invalidated
            || self.delegation_only
            || workspace != self.context.workspace_root
        {
            return if operation == "pending" {
                Ok(json!([]))
            } else {
                Err("Task-start origin/workspace changed; no automatic replay".into())
            };
        }
        if operation == "pending" {
            return collect_pending_starts(&self.directory, workspace, &self.attempts);
        }
        let id = id
            .filter(|id| valid_id(id))
            .ok_or("Invalid task-start request identity")?;
        let already_started = self
            .attempts
            .get(id)
            .is_some_and(|attempt| attempt.status == "started");
        if operation == "claim" {
            if self.attempts.contains_key(id)
                || self.directory.join(format!("outcome-{id}.json")).exists()
            {
                return Ok(json!({"status":"already-consumed"}));
            }
            let validation = self.validate_claim_request(id, workspace);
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
        let mut result = json!({"status":attempt.status,"taskPath":attempt.request.target,"launchIdentity":attempt.launch_identity});
        if let Some(selection) = &attempt.request.selection {
            result
                .as_object_mut()
                .ok_or("Invalid task-start outcome")?
                .insert(
                    "selection".into(),
                    serde_json::to_value(selection).map_err(|e| e.to_string())?,
                );
        }
        if !attempt.request.no_subscribe
            && !self.flags.invalidated
            && ((operation == "claim"
                && attempt.request.action == "approve-chain"
                && attempt.status == "applied")
                || (operation == "finish" && !already_started && attempt.status == "started"))
        {
            if let Err(message) = subscribe(&attempt.request.target) {
                result
                    .as_object_mut()
                    .ok_or("Invalid task-start outcome")?
                    .insert("subscriptionWarning".into(), json!(message));
            }
        }
        write(&self.directory.join(format!("outcome-{id}.json")), &result)?;
        Ok(result)
    }

    pub(crate) fn launch<T>(
        &mut self,
        id: &str,
        target: &str,
        rpc: &str,
        session: &str,
        spawn: impl FnOnce(&retention::Lease) -> Result<T, String>,
    ) -> Result<T, String> {
        if self.flags.invalidated || self.delegation_only {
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
            || spawn(&self.lease),
        )
    }

    pub(crate) fn inherit(&self, command: &mut std::process::Command) {
        self.lease.inherit(command);
    }
    pub(crate) fn worker_started(&mut self) {
        self.flags.worker_started = true;
    }
    fn revoke_helper_marker_best_effort(&self) {
        if creation::revoke(&self.directory, None).is_err() {
            eprintln!("[task-start] Could not revoke helper marker");
        }
    }

    pub(crate) fn invalidate(&mut self) {
        if !self.flags.invalidated && (self.creation.enabled() || self.models_enabled) {
            self.revoke_helper_marker_best_effort();
        }
        self.flags.invalidated = true;
        self.flags.completion_enabled = false;
    }
    pub(crate) fn is_invalidated(&self) -> bool {
        self.flags.invalidated
    }

    pub(crate) fn check_connection_recovery(&self, task: &str, rpc: &str) -> Result<(), String> {
        self.check_continuation(task, rpc, |metadata| {
            metadata.get("substate").and_then(Value::as_str) == Some("Running")
                && !matches!(
                    metadata.get("currentLane").and_then(Value::as_str),
                    Some("Done" | "Cancelled")
                )
        })
    }

    pub(crate) fn check_auto_continue(
        &self,
        task: &str,
        rpc: &str,
        history: &str,
    ) -> Result<(), String> {
        if self.context.session_path.as_deref() != Some(history) {
            return Err("Task session history changed".into());
        }
        self.check_continuation(task, rpc, |metadata| {
            auto_continue_card(metadata, task, rpc, history)
        })
    }

    fn check_continuation(
        &self,
        task: &str,
        rpc: &str,
        eligible: impl FnOnce(&Value) -> bool,
    ) -> Result<(), String> {
        if self.flags.invalidated
            || self.delegation_only
            || !self.flags.worker_started
            || self.context.task_path.as_deref() != Some(task)
            || self.context.rpc_session_id != rpc
        {
            return Err("Current task recovery authority unavailable".into());
        }
        canonical_target(&self.context.workspace_root, task)?;
        check_worker_controls(task)?;
        let metadata = read_metadata(&Path::new(task).join("kanban.json"))?;
        let run = self
            .context
            .run_id
            .as_deref()
            .ok_or("Current task run unavailable")?;
        if metadata.pointer("/scheduler/runId").and_then(Value::as_str) != Some(run)
            || metadata
                .pointer("/scheduler/runState")
                .and_then(Value::as_str)
                != Some("running")
            || !eligible(&metadata)
            || metadata
                .get("hitlGates")
                .and_then(Value::as_object)
                .is_none_or(|gates| gates.values().any(|gate| gate != &Value::Bool(false)))
        {
            return Err(
                "Task run changed, completed or has a human gate; use manual Resume".into(),
            );
        }
        let checklist =
            fs::read_to_string(Path::new(task).join("checklist.md")).map_err(|e| e.to_string())?;
        if !has_in_progress_heading(&checklist) {
            return Err("Task is not currently in progress".into());
        }
        Ok(())
    }
    pub(crate) fn settle(&mut self, cancelled: bool) -> Result<(), String> {
        if cancelled {
            self.flags.completion_enabled = false;
            self.messages.clear();
            return Ok(());
        }
        if self.flags.invalidated
            || !self.flags.completion_enabled
            || !self.directory.join("start-completion.json").exists()
        {
            return Ok(());
        }
        if read(&self.directory.join("start-completion.json"))?
            != serde_json::to_value(&self.context).map_err(|e| e.to_string())?
        {
            return Err("Task completion channel binding changed".into());
        }
        if let (Some(task), Some(run), Some(session)) = (
            &self.context.task_path,
            &self.context.run_id,
            &self.context.session_path,
        ) {
            crate::task_successor::complete_session(
                &self.context.workspace_root,
                task,
                run,
                &self.context.rpc_session_id,
                session,
            )?;
        }
        self.flags.completion_enabled = false;
        Ok(())
    }
}

fn auto_continue_card(metadata: &Value, task: &str, rpc: &str, history: &str) -> bool {
    let scheduler = metadata.get("scheduler").unwrap_or(&Value::Null);
    matches!(
        (
            metadata.get("currentLane").and_then(Value::as_str),
            metadata.get("substate").and_then(Value::as_str)
        ),
        (Some("Coding" | "QA"), Some("Running"))
            | (
                Some("Review/PR"),
                Some("Running" | "Delivering" | "PR open")
            )
    ) && scheduler.get("taskPath").and_then(Value::as_str) == Some(task)
        && scheduler.get("piSessionPath").and_then(Value::as_str) == Some(history)
        && scheduler
            .get("piSession")
            .and_then(Value::as_str)
            .is_some_and(|session| {
                session == rpc
                    || session
                        .split_once(" cockpit:")
                        .is_some_and(|(id, cockpit)| id == rpc && cockpit.parse::<u32>().is_ok())
            })
        && ["stopRequested", "pauseRequested"]
            .iter()
            .all(|key| matches!(scheduler.get(*key), Some(Value::Null | Value::Bool(false))))
        && metadata
            .get("hitlGates")
            .and_then(Value::as_object)
            .is_some_and(|gates| {
                ["reviewPr", "qaManualSmoke", "deployRelease"]
                    .iter()
                    .all(|key| gates.get(*key) == Some(&Value::Bool(false)))
            })
}

fn canonical_target(workspace: &Path, target: &str) -> Result<(), String> {
    let path = Path::new(target);
    let relative = path
        .strip_prefix(workspace)
        .map_err(|_e| "Cross-workspace task start forbidden")?
        .to_string_lossy();
    if !pivan_domain::task::identity::valid_task_reference(&relative)
        || path
            .canonicalize()
            .inspect_err(|e| {
                eprintln!(
                    "[task-start] canonicalize task: {}",
                    sanitize_diagnostic(&e.to_string())
                )
            })
            .map_err(|_e| "Task unavailable")?
            != path
        || !path.is_dir()
    {
        return Err("Task must be an existing canonical same-workspace directory".into());
    }
    Ok(())
}
#[cfg(test)]
#[path = "task_start/repair_tests.rs"]
mod repair_tests;
#[cfg(test)]
#[path = "task_start_tests.rs"]
mod tests;

static REPAIR_INTENTS: std::sync::Mutex<BTreeMap<String, (PathBuf, String)>> =
    std::sync::Mutex::new(BTreeMap::new());

pub(crate) fn capture_repair(workspace: &Path, result: &Value) -> Result<(), String> {
    let key = result
        .get("key")
        .and_then(Value::as_str)
        .filter(|key| key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("Invalid repair publication key")?;
    let target = result
        .get("taskPath")
        .and_then(Value::as_str)
        .ok_or("Missing published repair target")?;
    if result.pointer("/publication/state").and_then(Value::as_str) != Some("published")
        || result.pointer("/start/state").and_then(Value::as_str) != Some("authorized")
        || Path::new(target).parent().and_then(Path::parent)
            != Some(workspace.join("epics").as_path())
    {
        return Err("Repair intent is not bound to a published selected-workspace task".into());
    }
    let mut intents = REPAIR_INTENTS.lock().map_err(|error| error.to_string())?;
    if intents.len() >= 64 || intents.contains_key(key) {
        return Err(
            "Repair intent unavailable/already captured; inspect retained task before normal Start"
                .into(),
        );
    }
    intents.insert(key.into(), (workspace.into(), target.into()));
    Ok(())
}

pub(crate) fn begin_repair(
    workspace: &Path,
    key: &str,
    target: &str,
    rpc: &str,
    session: &str,
) -> Result<(), String> {
    let intent = REPAIR_INTENTS.lock().map_err(|error| error.to_string())?.remove(key)
        .ok_or("No live native repair gesture; retained records never authorize replay. Inspect the task/session and use normal recovery.")?;
    if intent != (workspace.to_path_buf(), target.to_string()) {
        return Err("Repair gesture target/workspace changed; no authority fallback".into());
    }
    let binding = json!({"key":key,"taskPath":target,"rpcSessionId":rpc,"sessionPath":session});
    let result = crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::BeginRemoteCiRepair(&binding),
    )?;
    if result.get("taskPath").and_then(Value::as_str) != Some(target)
        || result.get("rpcSessionId").and_then(Value::as_str) != Some(rpc)
        || result.get("sessionPath").and_then(Value::as_str) != Some(session)
    {
        return Err(
            "repair Start commitment response changed; inspect exact session, never replay".into(),
        );
    }
    Ok(())
}

pub(crate) fn check_worker_controls(target: &str) -> Result<(), String> {
    let path = Path::new(target).join("kanban.json");
    if path.exists() {
        let metadata = read_metadata(&path)?;
        if metadata
            .pointer("/scheduler/stopRequested")
            .and_then(Value::as_bool)
            == Some(true)
            || metadata
                .pointer("/scheduler/pauseRequested")
                .and_then(Value::as_bool)
                == Some(true)
        {
            return Err("Worker start paused by current Stop/Pause; inspection and reports remain available. Clear the saved control explicitly before execution.".into());
        }
    }
    Ok(())
}

fn verify_target(workspace: &Path, target: &str) -> Result<(), String> {
    canonical_target(workspace, target)?;
    check_worker_controls(target)?;
    let path = Path::new(target).join("kanban.json");
    if path.exists() {
        let metadata = read_metadata(&path)?;
        let scheduler = metadata.get("scheduler").unwrap_or(&Value::Null);
        if scheduler
            .get("runState")
            .and_then(Value::as_str)
            .is_some_and(|state| {
                matches!(
                    state,
                    "queued"
                        | "preflight"
                        | "starting"
                        | "running"
                        | "pausing"
                        | "stopping"
                        | "handoff-writing"
                )
            })
        {
            return Err("Task start has active or uncertain run ownership; preserve its transcript and use exact-session Resume/reconciliation, not another Start.".into());
        }
    }
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
    )?;
    Ok(())
}
