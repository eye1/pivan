//! Shared session requests. The model interprets operator intent; native owns provenance,
//! target/snapshot binding, durable attempt evidence and the final launch boundary.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Context {
    schema_version: u8,
    workspace_root: PathBuf,
    rpc_session_id: String,
    task_path: Option<String>,
    run_id: Option<String>,
    session_path: Option<String>,
}
#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    task_start: u8,
    id: String,
    operator_message_id: String,
    target: String,
    target_identity: String,
    action: String,
    snapshot: Vec<crate::task_successor::ChainNode>,
}
struct Attempt {
    request: Request,
    status: String,
    launch_identity: Option<(String, String)>,
}
pub(crate) struct Channel {
    pub(crate) directory: PathBuf,
    context: Context,
    messages: Vec<String>,
    attempts: BTreeMap<String, Attempt>,
    invalidated: bool,
    completion_enabled: bool,
}
fn read(path: &Path) -> Result<Value, String> {
    use std::io::Read;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = options
        .open(path)
        .map_err(|_| "Task-start record unavailable")?;
    let metadata = file
        .metadata()
        .map_err(|_| "Task-start record unavailable")?;
    if !metadata.is_file() || metadata.len() > 262144 {
        return Err("Invalid task-start record type/size".into());
    }
    let mut bytes = Vec::new();
    file.take(262145)
        .read_to_end(&mut bytes)
        .map_err(|_| "Task-start record unreadable")?;
    serde_json::from_slice(&bytes).map_err(|_| "Invalid task-start record".into())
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

fn valid_id(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit())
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
        if fs::read_dir(root)
            .map_err(|e| e.to_string())?
            .take(257)
            .count()
            >= 256
        {
            return Err(
                "Task-start retained channel capacity reached; inspect evidence before cleanup"
                    .into(),
            );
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
        let metadata = task.and_then(|path| read(&Path::new(path).join("kanban.json")).ok());
        let fresh = metadata.as_ref().is_some_and(|value| {
            value["scheduler"]["runState"] == "preflight"
                && value["scheduler"]["piSession"] == rpc
                && value["scheduler"]["piSessionPath"].as_str() == session
        });
        let context = Context {
            schema_version: 1,
            workspace_root: workspace.to_path_buf(),
            rpc_session_id: rpc.into(),
            task_path: if fresh { task.map(str::to_owned) } else { None },
            run_id: if fresh {
                metadata
                    .as_ref()
                    .and_then(|value| value["scheduler"]["runId"].as_str().map(str::to_owned))
            } else {
                None
            },
            session_path: session.map(str::to_owned),
        };
        write(&directory.join("start-context.json"), &context)?;
        Ok(Some(Self {
            directory,
            context,
            messages: Vec::new(),
            attempts: BTreeMap::new(),
            invalidated: false,
            completion_enabled: fresh,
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
        if request.task_start != 1
            || request.id != id
            || !self.messages.contains(&request.operator_message_id)
        {
            return Err("No native operator message for this request; generated input and foreign sessions grant no authority".into());
        }
        canonical_target(&self.context.workspace_root, &request.target)?;
        if crate::task_successor::directory_identity(Path::new(&request.target))?
            != request.target_identity
        {
            return Err("Task directory replaced since request consent".into());
        }
        if !matches!(
            request.action.as_str(),
            "start" | "approve-chain" | "revoke"
        ) {
            return Err("Unsupported task-start action".into());
        }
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
                    .and_then(|s| s.strip_suffix(".json"))
                    .filter(|id| valid_id(id))
                {
                    if !self.attempts.contains_key(id)
                        && !self.directory.join(format!("outcome-{id}.json")).exists()
                    {
                        requests.push(json!({"id":id,"workspaceRoot":workspace}));
                    }
                }
            }
            return Ok(json!(requests));
        }
        let id = id
            .filter(|id| valid_id(id))
            .ok_or("Invalid task-start request identity")?;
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
                match request.action.as_str() {
                    "start" => {
                        if !request.snapshot.is_empty() {
                            return Err("Immediate start does not implicitly approve a new chain; use explicit approve-chain intent".into());
                        }
                        verify_target(workspace, &request.target)?;
                    }
                    "approve-chain" => {
                        if request.snapshot.first().map(|n| n.task_path.as_str())
                            != Some(request.target.as_str())
                        {
                            return Err("Approval snapshot has a different root".into());
                        }
                        crate::task_successor::approve_chain(workspace, &request.snapshot)?;
                    }
                    "revoke" => {
                        crate::task_successor::configure(workspace, &request.target, None)?;
                    }
                    _ => unreachable!(),
                }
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
            if matches!(attempt.status.as_str(), "claimed" | "launching") {
                if outcome == Some("started") {
                    let (rpc, session) = attempt
                        .launch_identity
                        .as_ref()
                        .ok_or("No native launch commitment")?;
                    let metadata = read(&Path::new(&attempt.request.target).join("kanban.json"))?;
                    if metadata["scheduler"]["piSessionPath"] != *session
                        || !metadata["scheduler"]["piSession"]
                            .as_str()
                            .is_some_and(|value| value.starts_with(&format!("{rpc} cockpit:")))
                    {
                        return Err(
                            "No confirmed target session; retained attempt remains uncertain"
                                .into(),
                        );
                    }
                }
                attempt.status = if attempt.status == "launching" && outcome == Some("started") {
                    "started"
                } else {
                    "uncertain"
                }
                .into();
            }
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
        if attempt.status != "claimed" || attempt.request != request || request.target != target {
            return Err("Task-start consent already consumed or target changed".into());
        }
        let metadata = read(&Path::new(target).join("kanban.json"))?;
        if metadata["scheduler"]["runState"] != "preflight"
            || metadata["scheduler"]["piSession"] != rpc
            || metadata["scheduler"]["piSessionPath"] != session
        {
            return Err("Task-start dispatcher identity changed".into());
        }
        crate::app_operations::call(
            &self.context.workspace_root,
            crate::app_operations::Operation::VerifyTaskReady(Path::new(target)),
        )?;
        attempt.status = "launching".into();
        attempt.launch_identity = Some((rpc.into(), session.into()));
        write(
            &self.directory.join(format!("outcome-{id}.json")),
            &json!({"status":"launching","taskPath":target,"rpcSessionId":rpc,"sessionPath":session}),
        )?;
        let result = spawn();
        if result.is_err() {
            attempt.status = "uncertain".into();
        }
        result
    }

    pub(crate) fn invalidate(&mut self) {
        self.invalidated = true;
    }
    pub(crate) fn settle(&mut self, cancelled: bool) -> Result<(), String> {
        if cancelled {
            self.completion_enabled = false;
            self.messages.clear();
            return Ok(());
        }
        if self.invalidated
            || !self.completion_enabled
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
    if !crate::task_identity::valid_task_reference(&relative)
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
