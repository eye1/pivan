//! Scoped-idle Pi participation. Active/uncertain runs retain workspace admission.
//! This is cooperative command serialization, never a filesystem sandbox.
#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
use super::{state_directory, AdmissionLease};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Write;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

pub(super) struct Session {
    workspace: PathBuf,
    receipt: String,
    group: u32,
    leader_start: String,
    tasks: Vec<Value>,
    current_task: PathBuf,
    model_config: PathBuf,
    unrestricted: bool,
    idle: bool,
    sequence: u64,
    pending: HashMap<String, String>,
    used_ids: HashSet<String>,
    probe: Option<(String, u64)>,
}

fn binding(workspace: &Path, task: &Path) -> Result<Value, String> {
    let relative = task.strip_prefix(workspace).map_err(|e| e.to_string())?;
    // Check every ancestor, not only the final directory's inode.
    let mut path = workspace.to_path_buf();
    for part in relative.components() {
        if !matches!(part, std::path::Component::Normal(_)) {
            return Err("Invalid scoped task path".into());
        }
        path.push(part);
        if !path.symlink_metadata().map_err(|e| e.to_string())?.is_dir() {
            return Err("Redirected scoped task path".into());
        }
    }
    let info = task.symlink_metadata().map_err(|e| e.to_string())?;
    Ok(json!({"path": relative.to_string_lossy(), "identity": [info.dev(), info.ino()]}))
}

fn acquire(root: &File, workspace: &Path) -> Result<(), String> {
    if unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_SH | libc::LOCK_NB) } != 0 {
        return Err(
            "Workspace maintenance is reclaiming task resources; retry admission shortly".into(),
        );
    }
    let opened = root.metadata().map_err(|e| e.to_string())?;
    let current = workspace.symlink_metadata().map_err(|e| e.to_string())?;
    if !current.is_dir() || (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Err("Workspace admission identity changed".into());
    }
    Ok(())
}

impl Session {
    fn publish(&self, root: &File) -> Result<(), String> {
        let info = root.metadata().map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec(&json!({"schemaVersion": 2,
            "workspaceIdentity": [info.dev(), info.ino()], "processGroup": self.group,
            "leaderStart": self.leader_start, "tasks": self.tasks,
            "idle": self.idle && !self.unrestricted}))
        .map_err(|e| e.to_string())?;
        if bytes.len() > 4096 {
            return Err("Scoped participant receipt exceeds safety bound".into());
        }
        let directory = state_directory(root)?;
        let name = std::ffi::CString::new(self.receipt.as_str()).map_err(|e| e.to_string())?;
        let temp = std::ffi::CString::new(format!(".{}-{}.tmp", self.receipt, self.sequence))
            .map_err(|e| e.to_string())?;
        let fd = unsafe {
            libc::openat(
                directory.as_raw_fd(),
                temp.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let result = (|| {
            let mut file = unsafe { File::from_raw_fd(fd) };
            file.write_all(&bytes)
                .and_then(|()| file.sync_all())
                .map_err(|e| e.to_string())?;
            if unsafe {
                libc::renameat(
                    directory.as_raw_fd(),
                    temp.as_ptr(),
                    directory.as_raw_fd(),
                    name.as_ptr(),
                )
            } != 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            Ok(())
        })();
        unsafe {
            libc::unlinkat(directory.as_raw_fd(), temp.as_ptr(), 0);
        }
        result
    }

    fn probe(&mut self) -> Option<String> {
        if self.unrestricted || !self.pending.is_empty() || self.idle || self.probe.is_some() {
            return None;
        }
        self.sequence += 1;
        let id = format!("pivan-retention-{}-{}", self.group, self.sequence);
        self.probe = Some((id.clone(), self.sequence));
        Some(json!({"type":"get_state", "id":id}).to_string())
    }
}

impl AdmissionLease {
    pub(crate) fn configure_session(
        &self,
        workspace: &Path,
        task: Option<&Path>,
        group: u32,
        model_config: &Path,
    ) -> Result<(), String> {
        let Some(task) = task else {
            return Ok(());
        };
        let Some(receipt) = self.participant.borrow().clone() else {
            return Ok(());
        };
        let start = std::process::Command::new("ps")
            .args(["-p", &group.to_string(), "-o", "lstart="])
            .output()
            .map_err(|e| e.to_string())?;
        if !start.status.success() || !start.stderr.is_empty() {
            return Ok(());
        }
        let leader_start = String::from_utf8_lossy(&start.stdout).trim().to_owned();
        if leader_start.is_empty() {
            return Ok(());
        }
        let session = Session {
            workspace: workspace.to_path_buf(),
            receipt,
            group,
            leader_start,
            tasks: vec![binding(workspace, task)?],
            current_task: task.to_path_buf(),
            model_config: model_config.to_path_buf(),
            unrestricted: false,
            idle: false,
            sequence: 0,
            pending: HashMap::new(),
            used_ids: HashSet::new(),
            probe: None,
        };
        session.publish(&self.root)?;
        *self.session.borrow_mut() = Some(session);
        Ok(())
    }

    pub(crate) fn retain_unrestricted(&self) -> Result<(), String> {
        let mut state = self.session.borrow_mut();
        if let Some(state) = state.as_mut() {
            acquire(&self.root, &state.workspace)?;
            state.unrestricted = true;
            state.idle = false;
            state.probe = None;
            self.invalidate(&state.workspace, None)?;
            state.publish(&self.root)?;
        }
        Ok(())
    }

    pub(crate) fn session_command(&self, original: &str) -> Result<String, String> {
        let mut state = self.session.borrow_mut();
        let Some(state) = state.as_mut() else {
            return Ok(original.into());
        };
        let mut value: Value = serde_json::from_str(original).map_err(|e| e.to_string())?;
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if !state.unrestricted && state.model_config.try_exists().unwrap_or(true) {
            acquire(&self.root, &state.workspace)?;
            state.unrestricted = true;
            state.idle = false;
            state.probe = None;
            self.invalidate(&state.workspace, None)?;
            state.publish(&self.root)?;
        }
        // These inspect in-memory/session-owned state and cannot acquire task resources.
        if matches!(
            kind,
            "get_state"
                | "get_messages"
                | "get_available_models"
                | "get_session_stats"
                | "get_last_assistant_text"
                | "get_fork_messages"
                | "get_entries"
                | "get_tree"
                | "get_commands"
                | "get_available_thinking_levels"
                | "abort"
                | "abort_retry"
                | "clear_queue"
                | "set_model"
                | "cycle_model"
                | "set_thinking_level"
                | "cycle_thinking_level"
                | "set_steering_mode"
                | "set_follow_up_mode"
                | "set_auto_compaction"
                | "set_auto_retry"
                | "set_session_name"
        ) {
            return Ok(original.into());
        }
        acquire(&self.root, &state.workspace)?;
        state.sequence += 1;
        state.probe = None;
        state.idle = false;
        if state.used_ids.len() >= 4096 {
            state.unrestricted = true;
        }
        if !state.unrestricted && matches!(kind, "prompt" | "steer" | "follow_up" | "compact") {
            let id = value
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| format!("pivan-admission-{}-{}", state.group, state.sequence));
            if !state.used_ids.insert(id.clone()) {
                state.unrestricted = true;
            }
            state.pending.insert(id.clone(), kind.to_owned());
            value["id"] = json!(id);
        } else {
            // Direct Bash, session replacement, unknown extensions/settings, etc.
            // may acquire arbitrary paths or leave helpers. Never infer quiescence.
            state.unrestricted = true;
        }
        self.invalidate(
            &state.workspace,
            if state.unrestricted {
                None
            } else {
                Some(&state.current_task)
            },
        )?;
        state.publish(&self.root)?;
        Ok(value.to_string())
    }

    pub(crate) fn session_observe(&self, value: &Value) -> Result<Option<String>, String> {
        let mut state = self.session.borrow_mut();
        let Some(state) = state.as_mut() else {
            return Ok(None);
        };
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "tool_execution_start"
            && !matches!(
                value.get("toolName").and_then(Value::as_str),
                Some("read" | "write" | "edit")
            )
        {
            // This event is observed while the run still holds global admission.
            state.unrestricted = true;
            self.invalidate(&state.workspace, None)?;
            state.publish(&self.root)?;
        }
        if kind == "response" {
            if let Some(id) = value.get("id").and_then(Value::as_str) {
                if state
                    .probe
                    .as_ref()
                    .is_some_and(|(probe, revision)| probe == id && *revision == state.sequence)
                {
                    state.probe = None;
                    let data = &value["data"];
                    if !state.unrestricted
                        && !state.model_config.try_exists().unwrap_or(true)
                        && state.pending.is_empty()
                        && value["success"] == true
                        && value["command"] == "get_state"
                        && data["isStreaming"] == false
                        && data["isCompacting"] == false
                        && data["pendingMessageCount"] == 0
                    {
                        state.idle = true;
                        state.publish(&self.root)?;
                        if unsafe { libc::flock(self.root.as_raw_fd(), libc::LOCK_UN) } != 0 {
                            return Err(std::io::Error::last_os_error().to_string());
                        }
                    }
                    return Ok(None);
                }
                if value["success"].is_boolean()
                    && state
                        .pending
                        .get(id)
                        .is_some_and(|command| value["command"].as_str() == Some(command.as_str()))
                {
                    state.pending.remove(id);
                    return Ok(state.probe());
                }
            }
        }
        if kind == "agent_settled" {
            return Ok(state.probe());
        }
        Ok(None)
    }

    pub(crate) fn session_probe(&self) -> Option<String> {
        self.session.borrow_mut().as_mut().and_then(Session::probe)
    }

    pub(crate) fn session_task(&self, workspace: &Path, task: Option<&Path>) -> Result<(), String> {
        let mut state = self.session.borrow_mut();
        let Some(state) = state.as_mut() else {
            return self.invalidate(workspace, task);
        };
        if state.workspace != workspace {
            return Err("Session workspace changed".into());
        }
        acquire(&self.root, workspace)?;
        state.idle = false;
        state.sequence += 1;
        state.probe = None;
        self.invalidate(workspace, task)?;
        if let Some(task) = task {
            let next = binding(workspace, task)?;
            if !state.tasks.contains(&next) {
                if state.tasks.len() < 8 {
                    state.tasks.push(next);
                } else {
                    state.unrestricted = true;
                }
            }
            state.current_task = task.to_path_buf();
        } else {
            state.unrestricted = true;
        }
        state.publish(&self.root)
    }
}
