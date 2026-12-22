use crate::app_paths::pivan_app_support_dir;
use crate::pi_history::pi_agent_dir;

use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ChildStdin;
use std::sync::{Arc, Mutex};

use crate::workspace_ops::current_workspace_root;

use crate::harness_runtime::INSTALLED_HARNESS_PYTHON;
mod boundary_assets;
#[cfg(test)]
use boundary_assets::BOUNDARY_ASSETS;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcShellContextInput {
    pub(crate) task_path: Option<String>,
    pub(crate) epic_id: Option<String>,
    pub(crate) epic_path: Option<String>,
    pub(crate) repo_name: Option<String>,
    pub(crate) repo_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) template_repair_root: Option<String>,
}

type SharedStartChannel = Arc<Mutex<crate::task_start::Channel>>;

pub(crate) struct PiRpcSessionHandle {
    pub(crate) recovery: recovery::Shared,
    pub(crate) tool_boundary_guard:
        Option<Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>>,
    pub(crate) stdin: ChildStdin,
    pub(crate) child_pid: u32,
    pub(crate) ownership: Option<Arc<ownership::Ownership>>,
    pub(crate) shell_context_path: Option<PathBuf>,
    pub(crate) task_created_channel: Option<Arc<Mutex<crate::task_created::Channel>>>,
    pub(crate) resource_lease: Option<crate::task_resource_fence::AdmissionLease>,
    pub(crate) successor_channel: Option<PathBuf>,
    pub(crate) start_channel: Option<SharedStartChannel>,
    pub(crate) delegation: delegation::Renewal,
    pub(crate) task_path: Option<String>,
    pub(crate) notification: notification::NotificationRpc,
    pub(crate) task_watch: task_watch::WatchSession,
    pub(crate) guided_images: Option<crate::pi_attachments::GuidedImages>,
    pub(crate) prompt_images: crate::pi_attachments::PromptImages,
    pub(crate) chat_files: chat_drop::SessionDropFiles,
}

impl Drop for PiRpcSessionHandle {
    fn drop(&mut self) {
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.close_timing();
        }
        if let Some(path) = &self.shell_context_path {
            for (file, label) in [
                (path.to_path_buf(), "shell context"),
                (
                    crate::tool_boundary_context::manifest_path(path),
                    "tool boundary manifest",
                ),
            ] {
                match fs::remove_file(file) {
                    Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                        eprintln!("[pi-rpc] Could not remove {label}: {:?}", error.kind());
                    }
                    _ => {}
                }
            }
            crate::managed_python::cleanup(path);
        }
    }
}

impl PiRpcSessionHandle {
    pub(crate) fn reset_auto_continue(&mut self) -> Result<(), String> {
        self.recovery
            .lock()
            .map_err(|error| error.to_string())?
            .auto_continue
            .operator_input();
        Ok(())
    }

    pub(crate) fn terminate_child(&self) {
        self.task_watch
            .revoke_operator(task_watch::coordinator::GrantEnd::SessionClosed);
        if let Some(channel) = &self.start_channel {
            if let Ok(mut channel) = channel.lock() {
                channel.invalidate();
            }
        }
        drop(self.cancel_successor());
        signal_child_process(self.child_pid);
    }

    fn cancel_successor(&self) -> Result<(), String> {
        if let Some(channel) = &self.successor_channel {
            crate::task_successor::settle(channel, None, true).inspect_err(|_| {
                eprintln!("[pi-rpc] Could not cancel pending successor");
            })?;
        }
        Ok(())
    }

    fn write_stdin(&mut self, json: &str) -> Result<(), String> {
        writeln!(self.stdin, "{json}").map_err(|e| format!("Failed to write to pi stdin: {e}"))?;
        self.stdin
            .flush()
            .map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }

    pub(crate) fn send_answer(&mut self, id: &str, value: &str) -> Result<(), String> {
        let payload = serde_json::json!({
            "type": "extension_ui_response",
            "id": id,
            "value": value
        });
        self.notification.command(&payload);
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.command(&payload);
        }
        writeln!(
            self.stdin,
            "{}",
            serde_json::to_string(&payload).map_err(|e| e.to_string())?
        )
        .map_err(|e| format!("Failed to write answer to pi stdin: {e}"))?;
        self.stdin
            .flush()
            .map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }

    pub(crate) fn send_abort(&mut self) -> Result<(), String> {
        self.task_watch
            .revoke_operator(task_watch::coordinator::GrantEnd::Stop);
        drop(self.cancel_successor());
        let payload = serde_json::json!({"type": "abort"});
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.command(&payload);
        }
        writeln!(
            self.stdin,
            "{}",
            serde_json::to_string(&payload).map_err(|e| e.to_string())?
        )
        .map_err(|e| format!("Failed to write abort to pi stdin: {e}"))?;
        self.stdin
            .flush()
            .map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }
}

#[path = "pi_rpc_ops/command_input.rs"]
mod command_input;

pub(crate) struct RpcGlobalState(pub(crate) Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>);

impl RpcGlobalState {
    pub(crate) fn tool_boundary_guard(
        &self,
        session_id: &str,
        enabled: Option<bool>,
    ) -> Result<bool, String> {
        self.tool_boundary_guard_with_mode(session_id, enabled, None)
    }

    pub(crate) fn tool_boundary_guard_with_mode(
        &self,
        session_id: &str,
        enabled: Option<bool>,
        mode: Option<&str>,
    ) -> Result<bool, String> {
        let mut sessions = self.0.lock().map_err(|e| e.to_string())?;
        let handle = sessions
            .get_mut(session_id)
            .ok_or("Tool-boundary guard target is not live")?;
        let mut guard = handle
            .tool_boundary_guard
            .as_ref()
            .ok_or("Session tool-boundary guard is unavailable")?
            .lock()
            .map_err(|e| e.to_string())?;
        if enabled.is_some() || mode.is_some() {
            let enabled = enabled.unwrap_or_else(|| guard.enabled());
            guard.publish_options(enabled, mode)?;
        }
        Ok(guard.enabled())
    }

    pub(crate) fn timing_owner(&self, session_id: &str) -> Result<recovery::Shared, String> {
        self.0
            .lock()
            .map_err(|_e| "Timing registry unavailable")?
            .get(session_id)
            .map(|handle| handle.recovery.clone())
            .ok_or_else(|| "Timing target is not live".into())
    }

    pub(crate) fn new() -> Self {
        RpcGlobalState(Arc::new(Mutex::new(HashMap::new())))
    }

    pub(crate) fn start_channel(&self, session: &str) -> Result<SharedStartChannel, String> {
        self.0.lock().map_err(|e| e.to_string())?.get(session).and_then(|handle| handle.start_channel.clone()).ok_or_else(|| "Task-start channel unavailable; upgrade app/runtime together or inspect preserved session".into())
    }

    pub(crate) fn creator_channels(&self) -> Result<Vec<(String, SharedStartChannel)>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .iter()
            .flat_map(|(id, handle)| {
                handle
                    .delegation
                    .origins
                    .iter()
                    .chain(handle.start_channel.iter())
                    .map(move |channel| (id.clone(), channel.clone()))
            })
            .collect())
    }

    pub(crate) fn start_channels(&self) -> Result<Vec<(String, SharedStartChannel)>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .iter()
            .filter_map(|(id, handle)| {
                handle
                    .start_channel
                    .as_ref()
                    .map(|channel| (id.clone(), channel.clone()))
            })
            .collect())
    }
}

#[path = "pi_rpc_ops/attachment_input.rs"]
mod attachment_input;
#[path = "pi_live/auto_continue.rs"]
pub(crate) mod auto_continue;
#[path = "pi_rpc_ops/chat_drop.rs"]
pub(crate) mod chat_drop;
#[cfg(debug_assertions)]
#[path = "pi_rpc_ops/chat_drop_fixture.rs"]
pub(crate) mod chat_drop_fixture;
#[path = "pi_live/commands.rs"]
mod commands;
#[path = "pi_live/connection_recovery.rs"]
pub(crate) mod connection_recovery;
#[path = "pi_live/delegation.rs"]
pub(crate) mod delegation;
#[path = "pi_live/events.rs"]
mod events;
#[path = "pi_live/measurement.rs"]
mod measurement;
#[path = "pi_live/measurement_storage.rs"]
mod measurement_storage;
#[path = "pi_live/notification.rs"]
pub(crate) mod notification;
#[path = "pi_live/ownership.rs"]
mod ownership;
mod prompt_context;
#[path = "pi_live/recovery.rs"]
pub(crate) mod recovery;
mod session_catalog;
#[path = "pi_live/startup_install.rs"]
mod startup_install;
#[path = "pi_live/stream_read.rs"]
mod stream_read;
#[path = "pi_live/task_watch.rs"]
pub(crate) mod task_watch;
#[path = "pi_live/timing_storage.rs"]
pub(crate) mod timing_storage;
#[path = "pi_live/wire.rs"]
mod wire;
use events::EventLoopEmitter;
use live_process::signal_child_process;
use pivan_application::pi_live;

const APP_SUPPORT_HOME_ERROR: &str = "Cannot resolve home directory for Pivan app support";

fn require_app_support_dir() -> Result<PathBuf, &'static str> {
    pivan_app_support_dir().ok_or(APP_SUPPORT_HOME_ERROR)
}

mod launch_origin;
mod primary_checkout;
pub(crate) use launch_origin::LaunchOriginInput;
mod live_process;
mod model_refresh;
pub(crate) mod session_launch;

fn installed_harness_python() -> &'static str {
    INSTALLED_HARNESS_PYTHON
}

fn default_session_dir_for_cwd(cwd: &Path) -> PathBuf {
    let resolved_cwd = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
    let cwd_string = resolved_cwd.to_string_lossy();
    let trimmed = cwd_string
        .trim_start_matches(std::path::MAIN_SEPARATOR)
        .replace(['/', '\\', ':'], "-");
    pi_agent_dir()
        .join("sessions")
        .join(format!("--{}--", trimmed))
}

fn sanitize_session_file_segment(value: &str) -> String {
    let mut sanitized = String::new();
    let mut previous_dash = false;
    for ch in value.chars() {
        let mapped = if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            ch
        } else {
            '-'
        };
        if mapped == '-' {
            if previous_dash {
                continue;
            }
            previous_dash = true;
        } else {
            previous_dash = false;
        }
        sanitized.push(mapped);
    }
    let trimmed = sanitized.trim_matches(['.', '_', '-']).to_string();
    if trimmed.is_empty() {
        "session".to_string()
    } else {
        trimmed.chars().take(180).collect()
    }
}

pub(crate) fn build_kanban_session_path(
    task_path: &str,
    run_id: &str,
    attempt: u32,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let task_path = Path::new(task_path);
    let absolute_task_path = if task_path.is_absolute() {
        task_path.to_path_buf()
    } else {
        workspace_root.join(task_path)
    };
    let relative_task_path = absolute_task_path
        .strip_prefix(&workspace_root)
        .map_err(|_e| {
            format!(
                "Kanban task path {} is outside workspace root {}",
                absolute_task_path.display(),
                workspace_root.display()
            )
        })?;
    let parts: Vec<String> = relative_task_path
        .components()
        .filter_map(|component| component.as_os_str().to_str().map(str::to_string))
        .collect();
    let epic_index = parts
        .iter()
        .position(|part| part == "epics")
        .ok_or_else(|| {
            format!(
                "Kanban task path {} has no epics/ segment",
                task_path.display()
            )
        })?;
    let epic_slug = parts.get(epic_index + 1).ok_or_else(|| {
        format!(
            "Kanban task path {} has no epic segment",
            task_path.display()
        )
    })?;
    let task_slug = parts.get(epic_index + 2).ok_or_else(|| {
        format!(
            "Kanban task path {} has no task segment",
            task_path.display()
        )
    })?;

    let stem = sanitize_session_file_segment(&format!(
        "kanban__{}__attempt-{}__{}__epic.md__{}",
        run_id, attempt, epic_slug, task_slug
    ));
    let directory = default_session_dir_for_cwd(&workspace_root);
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Cannot prepare Kanban session directory: {error}"))?;
    let session_path = directory.join(format!("{stem}.jsonl"));
    Ok(session_path.to_string_lossy().to_string())
}

pub(crate) fn get_available_models_snapshot(
    resource_dir: Option<&Path>,
) -> Result<JsonValue, String> {
    model_catalog::snapshot(resource_dir)
}

mod context_update;
#[path = "pi_rpc_ops/model_catalog.rs"]
pub(crate) mod model_catalog;
pub(crate) use context_update::update_pi_rpc_shell_context;
mod shell_context;
#[cfg(test)]
use shell_context::write_pi_rpc_shell_context_file;

#[cfg(test)]
#[path = "pi_live/tests.rs"]
mod lifecycle_tests;
#[cfg(test)]
#[path = "pi_live/start_tests.rs"]
mod start_tests;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::handle_stdout_line;
