use crate::pi_attachments::prompt_images_from_temp_files;
use crate::pi_history::pi_agent_dir;
use crate::pi_runtime;
use pivan_domain::pi_history::attachments::PiRpcPromptImageInput;
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Runtime};

use crate::workspace_ops::current_workspace_root;

use crate::harness_runtime::{INSTALLED_HARNESS_PYTHON, INSTALLED_HARNESS_RUNTIME};
const PIVAN_TOOL_BOUNDARY_GUARD_SOURCE: &str =
    include_str!("../../src/piExtensions/pivanToolBoundaryGuard.ts");
const PIVAN_LOG_ORIGIN_SOURCE: &str = include_str!("../../src/piExtensions/pivanLogOrigin.mjs");
const QUESTIONNAIRE_CLARIFICATION: &str =
    include_str!("../harness-prompts/questionnaire-clarification.md");
const BOUNDARY_ASSETS: &[(&str, &str)] = &[
    (
        "toolBoundaryLegacy.ts",
        include_str!("../../src/piExtensions/toolBoundaryLegacy.ts"),
    ),
    (
        "pivanBoundaryRuntime.mjs",
        include_str!("../../src/piExtensions/pivanBoundaryRuntime.mjs"),
    ),
    (
        "toolBoundaryContext.ts",
        include_str!("../../src/piExtensions/toolBoundaryContext.ts"),
    ),
    (
        "toolBoundaryParser.ts",
        include_str!("../../src/piExtensions/toolBoundaryParser.ts"),
    ),
    (
        "toolBoundaryPaths.ts",
        include_str!("../../src/piExtensions/toolBoundaryPaths.ts"),
    ),
    (
        "toolBoundaryTraceData.ts",
        include_str!("../../src/piExtensions/toolBoundaryTraceData.ts"),
    ),
    (
        "toolBoundaryPolicy.ts",
        include_str!("../../src/piExtensions/toolBoundaryPolicy.ts"),
    ),
    ("pivanLogOrigin.mjs", PIVAN_LOG_ORIGIN_SOURCE),
    (
        "pivanToolBoundaryGuard.ts",
        PIVAN_TOOL_BOUNDARY_GUARD_SOURCE,
    ),
];

// ── Public types ──

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcShellContextInput {
    pub(crate) task_path: Option<String>,
    pub(crate) epic_id: Option<String>,
    pub(crate) epic_path: Option<String>,
    pub(crate) repo_name: Option<String>,
    pub(crate) repo_path: Option<String>,
}

type SharedStartChannel = Arc<Mutex<crate::task_start::Channel>>;

/// A handle to a running pi RPC session. Stores stdin for command writing.
/// The stdout reader runs in a background event loop thread.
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
    pub(crate) guided_images: Option<crate::pi_attachments::GuidedImages>,
    pub(crate) prompt_images: crate::pi_attachments::PromptImages,
}

impl Drop for PiRpcSessionHandle {
    fn drop(&mut self) {
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.close_timing();
        }
        if let Some(path) = &self.shell_context_path {
            let _ = fs::remove_file(path);
            let _ = fs::remove_file(crate::tool_boundary_context::manifest_path(path));
            crate::managed_python::cleanup(path);
        }
    }
}

impl PiRpcSessionHandle {
    pub(crate) fn terminate_child(&self) {
        if let Some(channel) = &self.start_channel {
            if let Ok(mut channel) = channel.lock() {
                channel.invalidate();
            }
        }
        if let Some(channel) = &self.successor_channel {
            let _ = crate::task_successor::settle(channel, None, true);
        }
        signal_child_process(self.child_pid);
    }

    pub(crate) fn send_prompt(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
    ) -> Result<(), String> {
        self.send_prompt_with_id(message, images, None)
    }

    pub(crate) fn send_prompt_with_id(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
        request_id: Option<&str>,
    ) -> Result<(), String> {
        let mut payload = serde_json::json!({
            "type": "prompt",
            "message": message
        });
        if !images.is_empty() {
            let guided_refs_match = self.guided_images.as_ref().is_some_and(|owned| {
                owned.manifest().len() == images.len()
                    && owned.manifest().iter().zip(images).all(|(staged, input)| {
                        staged.temp_path == input.temp_path && staged.mime_type == input.mime_type
                    })
            });
            if guided_refs_match {
                // The guided initial prompt already carries these exact sources and
                // its stronger per-created-ticket retention contract. Do not stage twice.
                payload["images"] =
                    serde_json::Value::Array(prompt_images_from_temp_files(images)?);
            } else {
                payload = self.prompt_images.prepare_prompt(message, images)?;
            }
        }
        if let Some(id) = request_id {
            payload["id"] = serde_json::Value::String(id.to_string());
        }
        self.send_raw(&serde_json::to_string(&payload).map_err(|e| e.to_string())?)
    }

    /// Send an arbitrary JSON string to pi's stdin.
    /// Translates known sidecar commands to RPC equivalents.
    pub(crate) fn send_raw(&mut self, json: &str) -> Result<(), String> {
        // Parse to determine command type
        let val: JsonValue =
            serde_json::from_str(json).map_err(|e| format!("Invalid JSON: {e}"))?;
        let cmd_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if matches!(cmd_type, "switch_session" | "resume_session") {
            if let Some(owner) = &self.ownership {
                owner.transcript(Path::new(
                    val.get("sessionPath")
                        .and_then(JsonValue::as_str)
                        .unwrap_or(""),
                ))?;
            }
        }
        self.notification.command(&val);
        let identity = commands::identity_wire_kind(cmd_type);
        pi_live::send(
            commands::intent(cmd_type),
            &mut NativeCommand {
                handle: self,
                json,
                value: val,
            },
        )?;
        if let Some(kind) = identity {
            self.delegation.sent(kind);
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
        writeln!(
            self.stdin,
            "{}",
            serde_json::to_string(&payload).map_err(|e| e.to_string())?
        )
        .map_err(|e| format!("Failed to write answer to pi stdin: {e}"))?;
        self.stdin
            .flush()
            .map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.command(&payload);
        }
        Ok(())
    }

    pub(crate) fn send_abort(&mut self) -> Result<(), String> {
        if let Some(channel) = &self.successor_channel {
            // Missing/corrupt handoff evidence is fail-closed for launch, not for cancellation.
            let _ = crate::task_successor::settle(channel, None, true);
        }
        let payload = serde_json::json!({"type": "abort"});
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

struct NativeCommand<'a> {
    handle: &'a mut PiRpcSessionHandle,
    json: &'a str,
    value: JsonValue,
}

impl pi_live::CommandChannel for NativeCommand<'_> {
    fn cancel_successor(&mut self) -> Result<(), String> {
        if let Some(channel) = &self.handle.successor_channel {
            crate::task_successor::settle(channel, None, true)?;
        }
        Ok(())
    }
    fn invalidate_start(&mut self) -> Result<(), String> {
        if let Some(channel) = &self.handle.start_channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .invalidate();
        }
        Ok(())
    }
    fn invalidate_creation(&mut self) -> Result<(), String> {
        self.handle.guided_images = None;
        self.handle.prompt_images = Default::default();
        if let Some(channel) = &self.handle.task_created_channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .invalidate()?;
        }
        Ok(())
    }
    fn write(&mut self) -> Result<(), String> {
        // Register read correlation before a fast subprocess can reply. Never hold
        // recovery across pipe IO: a large write can wait for stdout to drain.
        let read = self.value["type"] == "get_state";
        if read {
            if let Ok(mut recovery) = self.handle.recovery.lock() {
                recovery.command(&self.value);
            }
        }
        self.handle
            .write_stdin(&commands::encode(self.json, &self.value)?)?;
        if !read {
            if let Ok(mut recovery) = self.handle.recovery.lock() {
                recovery.command(&self.value);
            }
        }
        Ok(())
    }
}

// ── Global state ──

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
            .map_err(|_| "Timing registry unavailable")?
            .get(session_id)
            .map(|handle| handle.recovery.clone())
            .ok_or_else(|| "Timing target is not live".into())
    }

    pub(crate) fn new() -> Self {
        RpcGlobalState(Arc::new(Mutex::new(HashMap::new())))
    }

    /// Clone a live observation, releasing the registry before any channel lock/work.
    /// The channel still revalidates authority at the actual launch boundary.
    pub(crate) fn start_channel(&self, session: &str) -> Result<SharedStartChannel, String> {
        self.0.lock().map_err(|e| e.to_string())?.get(session).and_then(|handle| handle.start_channel.clone()).ok_or_else(|| "Task-start channel unavailable; upgrade app/runtime together or inspect preserved session".into())
    }

    /// Every creator origin of every live session: revoked generations stay observable.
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

#[path = "pi_live/commands.rs"]
mod commands;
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
#[path = "pi_live/recovery.rs"]
pub(crate) mod recovery;
#[path = "pi_live/timing_storage.rs"]
pub(crate) mod timing_storage;
#[path = "pi_live/wire.rs"]
mod wire;
use events::{EventLoopEmitter, PendingFileEditMap, ToolCallAccumulator};
use pivan_application::pi_live::{self, EventSink, LiveStream, StreamItem};
use pivan_domain::pi_live::PiRpcEvent;
use wire::{
    is_skipped_event, jsonl_record_without_delimiter, map_raw_event,
    terminal_error_message_from_stderr_line,
};

// ── Spawn + event loop ──

pub(crate) struct PiRpcStartup<'a> {
    pub(crate) display_type: Option<pivan_domain::pi_history::PiSessionDisplayType>,
    pub(crate) session_file_path: Option<&'a str>,
    pub(crate) successor_request_id: Option<&'a str>,
    pub(crate) task_start_claim: Option<&'a crate::task_start::StartClaim>,
    pub(crate) repair_start_key: Option<&'a str>,
    pub(crate) notification_only: bool,
    pub(crate) creator_claim: Option<&'a crate::task_start::StartClaim>,
}

/// Spawn a pi session via native pi --mode rpc --no-extensions with Pivan's explicit tool-boundary guard.
pub(crate) fn spawn_rpc_session<R: Runtime>(
    session_id: &str,
    session_prompt: Option<&str>,
    startup: PiRpcStartup<'_>,
    shell_context: Option<PiRpcShellContextInput>,
    app_handle: AppHandle<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
) -> Result<(), String> {
    let PiRpcStartup {
        display_type,
        session_file_path,
        successor_request_id,
        task_start_claim,
        repair_start_key,
        notification_only,
        creator_claim,
    } = startup;
    if notification_only
        && (session_prompt.is_some()
            || successor_request_id.is_some()
            || task_start_claim.is_some()
            || repair_start_key.is_some()
            || creator_claim.is_some()
            || session_file_path.is_none())
    {
        return Err(
            "Notification resume requires an exact file and cannot acquire task authority".into(),
        );
    }
    let workspace_root = current_workspace_root()?;
    let ownership = ownership::Ownership::acquire(
        &pivan_app_support_root().join("pi-worker-ownership"),
        session_id,
    )?;
    if let Some(path) = session_file_path {
        ownership.transcript(Path::new(path))?;
    }
    if !notification_only {
        if let Some(task) = shell_context
            .as_ref()
            .and_then(|context| context.task_path.as_deref())
        {
            ownership.task(Path::new(task))?;
            crate::task_start::check_worker_controls(task)?;
        }
    }
    if successor_request_id.is_some() || task_start_claim.is_some() || repair_start_key.is_some() {
        let task = shell_context
            .as_ref()
            .and_then(|context| context.task_path.as_deref())
            .ok_or("Missing successor task context")?;
        let owners: Vec<_> = state
            .lock()
            .map_err(|e| e.to_string())?
            .values()
            .filter(|handle| handle.task_path.as_deref() == Some(task))
            .map(|handle| handle.task_created_channel.clone())
            .collect();
        // Publication assignment/cost ownership is not an implementation worker.
        // Inspect native creator authority without holding the global session lock.
        if owners.iter().any(|channel| {
            !channel.as_ref().is_some_and(|channel| {
                channel
                    .lock()
                    .is_ok_and(|channel| channel.is_live_planner())
            })
        }) {
            return Err(
                "Successor already has a live app session; inspect it and use normal Resume".into(),
            );
        }
    }

    pi_live::start(&mut NativeStartup {
        session_id,
        session_prompt,
        startup: PiRpcStartup {
            display_type,
            session_file_path,
            successor_request_id,
            task_start_claim,
            repair_start_key,
            notification_only,
            creator_claim,
        },
        shell_context,
        app_handle,
        state,
        numeric_id,
        workspace_root,
        ownership: Some(ownership),
    })
}

struct NativeStartup<'a, R: Runtime> {
    session_id: &'a str,
    session_prompt: Option<&'a str>,
    startup: PiRpcStartup<'a>,
    shell_context: Option<PiRpcShellContextInput>,
    app_handle: AppHandle<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
    workspace_root: PathBuf,
    ownership: Option<Arc<ownership::Ownership>>,
}

struct PreparedSession {
    tool_boundary_guard: Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>,
    command: Command,
    shell_context_path: PathBuf,
    task_created_channel: Option<crate::task_created::Channel>,
    successor_channel: Option<PathBuf>,
    start_channel: Option<crate::task_start::Channel>,
}

impl<R: Runtime> pi_live::Startup for NativeStartup<'_, R> {
    type Lease = crate::task_resource_fence::AdmissionLease;
    type Prepared = PreparedSession;
    type Process = std::process::Child;

    fn admit(&mut self) -> Result<Self::Lease, String> {
        (|| {
            let lease = crate::task_resource_fence::admit(&self.workspace_root)?;
            lease.invalidate(
                &self.workspace_root,
                self.shell_context
                    .as_ref()
                    .and_then(|context| context.task_path.as_deref())
                    .map(Path::new),
            )?;
            Ok(lease)
        })()
        .map_err(|message| pre_spawn_rejection(self.session_id, message))
    }

    fn prepare(&mut self) -> Result<Self::Prepared, String> {
        (|| {
        let session_file_path = self.startup.session_file_path;
        let session_id = self.session_id;
        let numeric_id = self.numeric_id;
        let workspace_root = self.workspace_root.clone();
        let shell_context = &self.shell_context;
        let app_handle = &self.app_handle;
        let resource_dir = pi_runtime::resource_dir_for_app(app_handle);
        let pi_command = pi_runtime::resolve_pi_command(resource_dir.as_deref())?;

        let harness_runtime_root = std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(INSTALLED_HARNESS_RUNTIME));
        if !crate::task_identity::runtime_supports_ids(&harness_runtime_root) {
            return Err("Incompatible Pivan harness: install/rebuild the app and four-digit task-ID runtime together before starting a writer. For contributor verification select the matching PIVAN_HARNESS_RUNTIME_ROOT.".into());
        }
        let tool_boundary_guard = Arc::new(Mutex::new(
            crate::tool_boundary_guard::SessionToolBoundaryGuard::new(
                &app_handle.path().app_cache_dir().map_err(|e| e.to_string())?,
            )?,
        ));
        let guard_config = tool_boundary_guard.lock().map_err(|e| e.to_string())?.config_path();
        let guard_path = materialize_pivan_tool_boundary_guard()?;
        materialize_pivan_session_catalog(&guard_path.with_file_name("pivanSessionCatalog.ts"))?;
        let skill_package = crate::bundled_skills::materialize(&pivan_app_support_root())?;
        let task_created_channel = if !self.startup.notification_only
            && (session_file_path.is_some()
                || crate::task_created::producer_supports_receipts(&harness_runtime_root))
        {
            crate::task_created::Channel::provision(
                &pivan_app_support_root().join("task-created-receipts"),
                &default_session_dir_for_cwd(&workspace_root)?,
                &workspace_root,
                session_id,
                session_file_path,
            )?
        } else {
            None
        };
        let successor_channel = match (
            shell_context.as_ref().and_then(|c| c.task_path.as_deref()),
            session_file_path,
        ) {
            (Some(task), Some(session)) if !self.startup.notification_only => {
                crate::task_successor::provision(
                    &workspace_root,
                    task,
                    session_id,
                    session,
                    &harness_runtime_root,
                )?
            }
            _ => None,
        };
        let start_channel = if self.startup.notification_only {
            None
        } else {
            crate::task_start::Channel::provision(
                &pivan_app_support_root().join("task-start-channels"),
                &workspace_root,
                session_id,
                shell_context.as_ref().and_then(|c| c.task_path.as_deref()),
                session_file_path,
                &harness_runtime_root,
            )?
        };
        let retained_session_path = task_created_channel
            .as_ref()
            .map(|c| c.session_path.to_string_lossy().into_owned());
        // Know the transcript before spawn, including older/fixture runtimes.
        let fallback_path = if retained_session_path.is_none() && session_file_path.is_none() {
            let directory = default_session_dir_for_cwd(&workspace_root)?;
            fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
            Some(
                directory
                    .join(format!(
                        "pivan-{}-{}.jsonl",
                        std::process::id(),
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map_err(|error| error.to_string())?
                            .as_nanos()
                    ))
                    .to_string_lossy()
                    .into_owned(),
            )
        } else {
            None
        };
        let retained_session_path = retained_session_path.or(fallback_path);
        if let Some(owner) = &self.ownership {
            if let Some(path) = retained_session_path.as_deref().or(session_file_path) {
                owner.transcript(Path::new(path))?;
            }
        }
        let mut command_args: Vec<String> = Vec::new();
        if let Some(path) = retained_session_path
            .as_deref()
            .or(session_file_path)
            .filter(|path| !path.trim().is_empty())
        {
            command_args.push("--session".to_string());
            command_args.push(path.to_string());
        }
        command_args.extend(pi_rpc_command_args(&guard_path, &skill_package));
        append_claude_code_extension(&mut command_args, crate::claude_code_subscription::enabled()?, resource_dir.as_deref())?;

        let repositories_root = pivan_repositories_root();
        let worktree_root = pivan_worktree_root();
        let shell_context_path = materialize_pi_rpc_shell_context(
            session_id,
            numeric_id,
            &workspace_root,
            &repositories_root,
            &worktree_root,
            shell_context,
        )?;

        let mut full_args = pi_command.args_prefix.clone();
        full_args.extend(command_args);

        let mut command = Command::new(&pi_command.program);
        command
            .args(&full_args)
            .env(
                "PATH",
                crate::managed_python::child_path(&shell_context_path, &pi_rpc_child_path()?),
            )
            .env("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", &guard_config)
            .env("PIVAN_BUILTIN_SKILLS_ROOT", skill_package.join(".agents/skills"))
            .env("PIVAN_WORKSPACE_ROOT", &workspace_root)
            // Retired report compatibility is unrelated to Pi preparation.
            .env_remove("PIVAN_TERMINAL_READINESS_CAPABILITY")
            .env("PIVAN_REPOSITORIES_ROOT", &repositories_root)
            .env("PIVAN_WORKTREE_ROOT", &worktree_root)
            .env("PIVAN_HARNESS_PYTHON", installed_harness_python())
            .env("BASH_ENV", &shell_context_path)
            .env(
                "PIVAN_TOOL_BOUNDARY_EXECUTION_CONTEXT",
                crate::tool_boundary_context::manifest_path(&shell_context_path),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .current_dir(&workspace_root);

        if pi_command.source == "bundled" {
            let root = Path::new(&pi_command.pi_path).ancestors().nth(5)
                .ok_or("Bundled parser dependency root unavailable")?;
            command.env("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", root);
        } else {
            command.env_remove("PIVAN_TOOL_BOUNDARY_PARSER_ROOT");
        }
        if let Some(channel) = &task_created_channel {
            command.env("PIVAN_TASK_CREATED_CHANNEL", &channel.directory);
        } else {
            command.env_remove("PIVAN_TASK_CREATED_CHANNEL");
        }

        if let Some(channel) = &successor_channel {
            command.env("PIVAN_TASK_SUCCESSOR_CHANNEL", channel);
        } else {
            command.env_remove("PIVAN_TASK_SUCCESSOR_CHANNEL");
        }

        if let Some(channel) = &start_channel {
            command.env("PIVAN_TASK_START_CHANNEL", &channel.directory);
        } else {
            command.env_remove("PIVAN_TASK_START_CHANNEL");
        }

        // RPC-mode sessions emit all cockpit facts through internal Tauri events;
        // no embedded-terminal HTTP event-ingestion environment is injected.

        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        if let Some(owner) = &self.ownership {
            owner.inherit(&mut command)?;
        }
        if let Some(channel) = &start_channel {
            channel.inherit(&mut command);
        }
        Ok(PreparedSession {
            tool_boundary_guard,
            command,
            shell_context_path,
            task_created_channel,
            successor_channel,
            start_channel,
        })
        })().map_err(|message| pre_spawn_rejection(self.session_id, message))
    }

    fn launch(
        &mut self,
        resource_lease: &Self::Lease,
        prepared: &mut Self::Prepared,
    ) -> Result<Self::Process, String> {
        let PiRpcStartup {
            session_file_path,
            successor_request_id,
            task_start_claim,
            repair_start_key,
            ..
        } = self.startup;
        if repair_start_key.is_some()
            && (task_start_claim.is_some()
                || successor_request_id.is_some()
                || self.startup.creator_claim.is_some())
        {
            return Err("Repair Start cannot carry another origin; no authority fallback".into());
        }
        let state = &self.state;
        let shell_context = &self.shell_context;
        let workspace_root = &self.workspace_root;
        let session_id = self.session_id;
        let mut spawn = |origin: Option<&crate::task_start::ChannelLease>| {
            if !self.startup.notification_only {
                if let Some(task) = shell_context
                    .as_ref()
                    .and_then(|context| context.task_path.as_deref())
                {
                    crate::task_start::check_worker_controls(task)?;
                }
            }
            if let Some(origin) = origin {
                origin.inherit(&mut prepared.command);
            }
            let mut child = prepared.command.spawn().map_err(format_pi_spawn_error)?;
            if let Err(error) = resource_lease.record_process_group(child.id()) {
                stop_child(&mut child);
                return Err(error);
            }
            Ok(child)
        };
        let child = if let Some(claim) = self.startup.creator_claim {
            if task_start_claim.is_some()
                || successor_request_id.is_some()
                || self.shell_context.is_some()
                || self.startup.session_file_path.is_some()
            {
                return Err("Creator request cannot carry task Start/Resume authority".into());
            }
            let channel = RpcGlobalState(state.clone())
                .creator_channel(&claim.session_id, &claim.request_id)?;
            let result = channel.lock().map_err(|e| e.to_string())?.launch_creator(
                &current_workspace_root()?,
                &claim.request_id,
                session_id,
                || spawn(None),
            );
            result?
        } else if let Some(claim) = task_start_claim {
            let channel = RpcGlobalState(state.clone()).start_channel(&claim.session_id)?;
            let result = channel.lock().map_err(|e| e.to_string())?.launch(
                &claim.request_id,
                shell_context
                    .as_ref()
                    .and_then(|c| c.task_path.as_deref())
                    .ok_or("Missing task-start target")?,
                session_id,
                session_file_path.ok_or("Missing task-start session identity")?,
                |origin| spawn(Some(origin)),
            );
            result?
        } else if let Some(request) = successor_request_id {
            crate::task_successor::launch(
                workspace_root,
                request,
                shell_context
                    .as_ref()
                    .and_then(|context| context.task_path.as_deref())
                    .ok_or("Missing successor task context")?,
                session_id,
                session_file_path.ok_or("Missing successor session identity")?,
                || spawn(None),
            )?
        } else if let Some(key) = repair_start_key {
            if current_workspace_root()? != *workspace_root {
                return Err("repair workspace changed before native Start".into());
            }
            crate::task_start::begin_repair(
                workspace_root,
                key,
                shell_context
                    .as_ref()
                    .and_then(|context| context.task_path.as_deref())
                    .ok_or("Missing repair task context")?,
                session_id,
                session_file_path.ok_or("Missing repair session identity")?,
            )?;
            spawn(None)?
        } else {
            spawn(None)?
        };

        if let Some(channel) = &mut prepared.start_channel {
            channel.worker_started();
        }
        Ok(child)
    }

    fn install(&mut self, child: Self::Process, prepared: &Self::Prepared) -> Result<(), String> {
        let mut recovery = recovery::LiveRecovery::new(
            self.workspace_root.to_string_lossy().into_owned(),
            self.numeric_id,
            self.shell_context.clone(),
        );
        recovery.capture_display_type(self.startup.display_type);
        let recovery = Arc::new(Mutex::new(recovery));
        pi_live::install(NativeInstallation {
            read_cwd: self.workspace_root.clone(),
            tool_boundary_guard: prepared.tool_boundary_guard.clone(),
            recovery,
            child,
            app_handle: self.app_handle.clone(),
            state: self.state.clone(),
            numeric_id: self.numeric_id,
            shell_context_path: Some(prepared.shell_context_path.clone()),
            ownership: self.ownership.clone(),
            session_id: self.session_id.to_owned(),
            session_prompt: self.session_prompt.map(str::to_owned),
            pipes: None,
        })
    }

    fn retain(
        &mut self,
        resource_lease: Self::Lease,
        prepared: Self::Prepared,
    ) -> Result<(), String> {
        let PreparedSession {
            task_created_channel,
            successor_channel,
            start_channel,
            ..
        } = prepared;
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get_mut(self.session_id)
        {
            handle.resource_lease = Some(resource_lease);
            handle.task_created_channel =
                task_created_channel.map(|channel| Arc::new(Mutex::new(channel)));
            handle.successor_channel = successor_channel;
            handle.start_channel = start_channel.map(|channel| Arc::new(Mutex::new(channel)));
            handle.task_path = self
                .shell_context
                .as_ref()
                .and_then(|context| context.task_path.clone());
            handle.notification.history = self.startup.session_file_path.map(str::to_owned);
        }
        Ok(())
    }
}

/// Emitted only from admission/preparation, before native launch/commitment.
/// Unknown transport or post-launch failures must never acquire this proof.
fn pre_spawn_rejection(session_id: &str, message: String) -> String {
    format!(
        "PIVAN_PRESPAWN_REJECTED:{}",
        serde_json::json!({
            "schemaVersion": 1, "sessionId": session_id, "message": message
        })
    )
}

fn append_claude_code_extension(
    args: &mut Vec<String>,
    enabled: bool,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    if enabled {
        let extension = pi_runtime::claude_code_extension(resource_dir)?;
        args.push("--extension".into());
        args.push(extension.to_string_lossy().into_owned());
    }
    Ok(())
}

fn pi_rpc_command_args(guard_path: &Path, skill_package: &Path) -> Vec<String> {
    vec![
        "--mode".to_string(),
        "rpc".to_string(),
        "--no-extensions".to_string(),
        "--extension".to_string(),
        guard_path.to_string_lossy().to_string(),
        "--extension".to_string(),
        guard_path
            .with_file_name("pivanSessionCatalog.ts")
            .to_string_lossy()
            .to_string(),
        // Native CLI package resources precede discovered skills and prompts.
        // Plain --skill additions do not; this package has no executable extension.
        "--extension".to_string(),
        skill_package.to_string_lossy().to_string(),
        "--append-system-prompt".to_string(),
        skill_package
            .join("pivan-skill-context.txt")
            .to_string_lossy()
            .to_string(),
        "--append-system-prompt".to_string(),
        QUESTIONNAIRE_CLARIFICATION.to_string(),
    ]
}

fn materialize_pivan_session_catalog(path: &Path) -> Result<(), String> {
    let source = include_str!("../../src/piExtensions/pivanSessionCatalog.ts");
    if fs::read_to_string(path).ok().as_deref() != Some(source) {
        let temporary = path.with_extension(format!(
            "{}-{}.tmp",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_nanos()
        ));
        let mut created = false;
        let result = (|| {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temporary)?;
            created = true;
            file.write_all(source.as_bytes())?;
            file.sync_all()?;
            fs::rename(&temporary, path)
        })();
        if created {
            let _ = fs::remove_file(&temporary);
        }
        result.map_err(|error: std::io::Error| {
            format!("Failed to materialize Pi session catalog extension: {error}")
        })?;
    }
    Ok(())
}

fn installed_harness_python() -> &'static str {
    INSTALLED_HARNESS_PYTHON
}

fn pi_rpc_child_path() -> Result<String, String> {
    crate::managed_git_tools::child_path(&crate::exec_env::augmented_path())
}

fn format_pi_spawn_error(error: std::io::Error) -> String {
    format!("Failed to spawn pi --mode rpc --no-extensions --extension <pivan-tool-boundary-guard>: {error}")
}

fn materialize_pivan_tool_boundary_guard() -> Result<PathBuf, String> {
    let guard_dir = pivan_app_support_root().join("pi-extensions");
    fs::create_dir_all(&guard_dir).map_err(|error| {
        format!(
            "Failed to create Pivan Pi extension directory {}: {error}",
            guard_dir.display()
        )
    })?;
    for (name, source) in BOUNDARY_ASSETS {
        let path = guard_dir.join(name);
        if fs::read_to_string(&path).ok().as_deref() != Some(source) {
            fs::write(&path, source).map_err(|error| {
                format!("Failed to materialize Pivan boundary asset {name}: {error}")
            })?;
        }
    }
    Ok(guard_dir.join("pivanBoundaryRuntime.mjs"))
}

pub(crate) fn pivan_app_support_root() -> PathBuf {
    Path::new(&home_dir()).join("Library/Application Support/com.pivan.app")
}

fn pivan_repositories_root() -> PathBuf {
    std::env::var_os("PIVAN_REPOSITORIES_ROOT")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| pivan_app_support_root().join("repositories"))
}

fn pivan_worktree_root() -> PathBuf {
    std::env::var_os("PIVAN_WORKTREE_ROOT")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| pivan_app_support_root().join("worktrees"))
}

fn materialize_pi_rpc_shell_context(
    session_id: &str,
    numeric_id: u32,
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: &Option<PiRpcShellContextInput>,
) -> Result<PathBuf, String> {
    let context_dir = pivan_app_support_root().join("pi-rpc-shell-contexts");
    fs::create_dir_all(&context_dir).map_err(|error| {
        format!(
            "Failed to create Pi RPC shell-context directory {}: {error}",
            context_dir.display()
        )
    })?;
    let file_name = format!(
        "{}-{}.sh",
        numeric_id,
        sanitize_session_file_segment(session_id)
    );
    let path = context_dir.join(file_name);
    write_pi_rpc_shell_context_file(
        &path,
        workspace_root,
        repositories_root,
        worktree_root,
        context,
    )?;
    Ok(path)
}

pub(crate) fn update_pi_rpc_shell_context(
    session_id: &str,
    context: Option<PiRpcShellContextInput>,
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) -> Result<(), String> {
    let (path, owner, creator_channel) = {
        let sessions = state
            .lock()
            .map_err(|error| format!("Lock error: {error}"))?;
        let handle = sessions.get(session_id).ok_or("Session not found")?;
        (
            handle
                .shell_context_path
                .clone()
                .ok_or("Session has no shell context")?,
            handle.ownership.clone(),
            handle.task_created_channel.clone(),
        )
    };
    let planner = creator_channel.as_ref().is_some_and(|channel| {
        channel
            .lock()
            .is_ok_and(|channel| channel.is_live_planner())
    });
    if !planner {
        if let (Some(owner), Some(task)) = (
            owner,
            context
                .as_ref()
                .and_then(|context| context.task_path.as_deref()),
        ) {
            owner.task(Path::new(task))?;
        }
    }

    let workspace_root = current_workspace_root()?;
    let repositories_root = pivan_repositories_root();
    let worktree_root = pivan_worktree_root();
    write_pi_rpc_shell_context_file(
        &path,
        &workspace_root,
        &repositories_root,
        &worktree_root,
        &context,
    )?;
    let new_task = context
        .as_ref()
        .and_then(|context| context.task_path.clone());
    let invalidate = {
        let mut sessions = state
            .lock()
            .map_err(|error| format!("Lock error: {error}"))?;
        let handle = sessions
            .get_mut(session_id)
            .ok_or("Session disappeared during context update")?;
        let invalidate = if handle.task_path != new_task {
            handle.successor_channel.clone()
        } else {
            None
        };
        handle.task_path = new_task;
        if let Ok(mut recovery) = handle.recovery.lock() {
            recovery.update_grouping_context(context);
        }
        invalidate
    };
    if let Some(channel) = invalidate {
        crate::task_successor::settle(&channel, None, true)?;
    }
    Ok(())
}

fn write_pi_rpc_shell_context_file(
    path: &Path,
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: &Option<PiRpcShellContextInput>,
) -> Result<(), String> {
    if let Some(task) = context
        .as_ref()
        .and_then(|value| value.task_path.as_deref())
        .filter(|value| !value.trim().is_empty())
    {
        let task = Path::new(task);
        let relative = task
            .strip_prefix(workspace_root)
            .map_err(|_| "Task context is outside the selected workspace".to_string())?;
        let parts: Vec<_> = relative.components().collect();
        let name = task
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("");
        if parts.len() != 3
            || parts[0].as_os_str() != "epics"
            || pivan_domain::task::identity::task_parts(name).is_none()
        {
            return Err(pivan_domain::task::identity::MIGRATION_GUIDANCE.into());
        }
    }
    let mut content = render_pi_rpc_shell_context(
        workspace_root,
        repositories_root,
        worktree_root,
        context.as_ref(),
    );
    content.push_str(&crate::managed_git_tools::shell_context()?);
    crate::managed_python::materialize(path, installed_harness_python())?;
    content.push_str(&crate::managed_python::shell_context(path));
    fs::write(path, &content).map_err(|error| {
        format!(
            "Failed to write Pi RPC shell context {}: {error}",
            path.display()
        )
    })?;
    // Only generator-owned literal exports are authorization inputs. Source alias
    // values still reload per call, but are intentionally not attested here.
    let mut literals = std::collections::BTreeMap::new();
    for line in render_pi_rpc_shell_context(
        workspace_root,
        repositories_root,
        worktree_root,
        context.as_ref(),
    )
    .lines()
    .take_while(|line| !line.starts_with("# Source repository/"))
    {
        if let Some((name, value)) = line.strip_prefix("export ").and_then(|v| v.split_once('=')) {
            if let Some(value) = value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
                literals.insert(name.to_string(), value.replace("'\\''", "'"));
            }
        }
    }
    crate::tool_boundary_context::publish(
        path,
        &content,
        crate::managed_git_tools::child_path("")?.trim_end_matches(':'),
        &crate::managed_python::adapter_dir(path),
        literals,
    )
}

fn render_pi_rpc_shell_context(
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: Option<&PiRpcShellContextInput>,
) -> String {
    render_pi_rpc_shell_context_with_harness_python(
        workspace_root,
        repositories_root,
        worktree_root,
        context,
        installed_harness_python(),
    )
}

fn render_pi_rpc_shell_context_with_harness_python(
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: Option<&PiRpcShellContextInput>,
    harness_python: &str,
) -> String {
    let mut lines = vec![
        "# Generated by Pivan for Pi RPC Bash tool calls. Do not edit.".to_string(),
        "# Contains only allowlisted, non-secret Pivan session facts.".to_string(),
    ];
    push_shell_export(&mut lines, "PIVAN_WORKSPACE_ROOT", workspace_root);
    push_shell_export(&mut lines, "PIVAN_REPOSITORIES_ROOT", repositories_root);
    push_shell_export(&mut lines, "PIVAN_WORKTREE_ROOT", worktree_root);
    push_shell_export_value(&mut lines, "PIVAN_HARNESS_PYTHON", harness_python);

    let optional_values = [
        (
            "PIVAN_TASK_PATH",
            context.and_then(|value| value.task_path.as_deref()),
        ),
        (
            "PIVAN_EPIC_ID",
            context.and_then(|value| value.epic_id.as_deref()),
        ),
        (
            "PIVAN_EPIC_PATH",
            context.and_then(|value| value.epic_path.as_deref()),
        ),
        (
            "PIVAN_REPO_NAME",
            context.and_then(|value| value.repo_name.as_deref()),
        ),
        (
            "PIVAN_REPO_PATH",
            context.and_then(|value| value.repo_path.as_deref()),
        ),
    ];
    for (name, value) in optional_values {
        match clean_shell_value(value) {
            Some(cleaned) => push_shell_export_value(&mut lines, name, cleaned),
            None => lines.push(format!("unset {name}")),
        }
    }
    push_source_context_loader(&mut lines);
    lines.push(LOG_ORIGIN_CAPTURE.to_string());

    lines.push(String::new());
    lines.join("\n")
}

// Invoked after Pi's configured command prefix and before the unchanged user
// command. The observation cannot change exit status or contaminate stdout.
const LOG_ORIGIN_CAPTURE: &str = r#"
{
if [ -n "${PIVAN_LOG_ORIGIN_RECEIPT:-}" ]; then
__pivan_capture_log_origin() {
  local __pivan_log_status="${1:-0}"
  if [ -n "${PIVAN_LOG_ORIGIN_RECEIPT:-}" ] && [ -x "${PIVAN_HARNESS_PYTHON:-}" ] && [ "$(builtin type -t cd)" = builtin ] && [ -z "${CDPATH:-}" ]; then
    "$PIVAN_HARNESS_PYTHON" -I -B - <<'PIVAN_ORIGIN_PY' >/dev/null 2>&1
import json, os, re
try:
    names = re.compile(r'^(?:PIVAN_(?:WORKSPACE_ROOT|TASK_PATH|TASK_SCRATCH|EPIC_PATH|REPO_PATH|REPOSITORIES_ROOT|WORKTREE_ROOT|SOURCE_WORKTREE|EPIC_ID|REPO_NAME)|PIVAN_SOURCE_REPO_[0-9]+_WORKTREE)$')
    values = {}
    aliases = {}
    for name in sorted(os.environ):
        if not names.fullmatch(name):
            continue
        value = os.environ[name]
        if not value or len(value) > 8192 or any(c in value for c in '\x00\n\r'):
            continue
        values[name] = os.path.realpath(value) if value.startswith('/') else value
        if value.startswith('/') and values[name] != value:
            aliases[value.rstrip('/')] = values[name]
    receipt = {'workspaceRoot': os.environ['PIVAN_LOG_OWNER_WORKSPACE'], 'cwd': os.getcwd(), 'values': values, 'pathAliases': aliases,
        'toolCallId': os.environ['PIVAN_LOG_ORIGIN_CALL'], 'invocationId': os.environ['PIVAN_LOG_ORIGIN_INVOCATION'],
        'sessionId': os.environ['PIVAN_LOG_ORIGIN_SESSION']}
    encoded = json.dumps(receipt, ensure_ascii=False).encode('utf-8')
    if len(encoded) <= 65536:
        fd = os.open(os.environ['PIVAN_LOG_ORIGIN_RECEIPT'], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as output:
            output.write(encoded)
except (OSError, KeyError, ValueError):
    pass
PIVAN_ORIGIN_PY
  fi
  # Diagnostic identifiers are bounded facts, never receipt/owner capabilities.
  unset PIVAN_GIT_DIAGNOSTIC_SESSION PIVAN_GIT_DIAGNOSTIC_CALL
  case "${PIVAN_LOG_ORIGIN_SESSION:-}" in
    ''|*[!A-Za-z0-9_.:\|\-]*) ;;
    *) if [ "${#PIVAN_LOG_ORIGIN_SESSION}" -le 160 ]; then export PIVAN_GIT_DIAGNOSTIC_SESSION="$PIVAN_LOG_ORIGIN_SESSION"; fi ;;
  esac
  case "${PIVAN_LOG_ORIGIN_CALL:-}" in
    ''|*[!A-Za-z0-9_.:\|\-]*) ;;
    *) if [ "${#PIVAN_LOG_ORIGIN_CALL}" -le 160 ]; then export PIVAN_GIT_DIAGNOSTIC_CALL="$PIVAN_LOG_ORIGIN_CALL"; fi ;;
  esac
  unset PIVAN_LOG_ORIGIN_RECEIPT PIVAN_LOG_ORIGIN_CALL PIVAN_LOG_ORIGIN_INVOCATION PIVAN_LOG_ORIGIN_SESSION PIVAN_LOG_OWNER_WORKSPACE
  unset -f __pivan_capture_log_origin
  return "$__pivan_log_status"
}
fi
} >/dev/null 2>&1
"#;

fn push_source_context_loader(lines: &mut Vec<String>) {
    lines.push("# Source repository/worktree facts are derived per Bash call from task-local Kanban metadata.".to_string());
    lines.push("unset PIVAN_SOURCE_REPO".to_string());
    lines.push("unset PIVAN_SOURCE_BASE_BRANCH".to_string());
    lines.push("unset PIVAN_SOURCE_FEATURE_BRANCH".to_string());
    lines.push("unset PIVAN_SOURCE_WORKTREE".to_string());
    lines.push("unset PIVAN_TASK_SCRATCH".to_string());
    lines.push("export PIVAN_SOURCE_REPO_COUNT='0'".to_string());
    lines.push("__pivan_context_python=\"\"".to_string());
    lines.push("if [ -x \"${PIVAN_HARNESS_PYTHON:-}\" ]; then".to_string());
    lines.push("  __pivan_context_python=\"$PIVAN_HARNESS_PYTHON\"".to_string());
    lines.push("fi".to_string());
    lines.push(
        "if [ -n \"$__pivan_context_python\" ] && [ -n \"${PIVAN_TASK_PATH:-}\" ]; then"
            .to_string(),
    );
    lines.push(
        "  if __pivan_source_context_exports=$(\"$__pivan_context_python\" -I -B - \"$PIVAN_TASK_PATH\" <<'PY'".to_string(),
    );
    for line in SOURCE_CONTEXT_PYTHON.lines() {
        lines.push(line.to_string());
    }
    lines.push("PY".to_string());
    lines.push("  ); then".to_string());
    lines.push("    if [ -n \"$__pivan_source_context_exports\" ]; then".to_string());
    lines.push("      eval \"$__pivan_source_context_exports\"".to_string());
    lines.push("    fi".to_string());
    lines.push("  fi".to_string());
    lines.push("fi".to_string());
    lines.push("unset __pivan_source_context_exports".to_string());
    lines.push("unset __pivan_context_python".to_string());
}

const SOURCE_CONTEXT_PYTHON: &str = concat!(
    include_str!("../../tools/pivan-harness/runtime/agent/task_scratch.py"),
    r#"
import hashlib
import json
import os
import re
import subprocess
import sys

DEFAULT_NAMES = [
    "PIVAN_SOURCE_REPO",
    "PIVAN_SOURCE_BASE_BRANCH",
    "PIVAN_SOURCE_FEATURE_BRANCH",
    "PIVAN_SOURCE_WORKTREE",
    "PIVAN_TASK_SCRATCH",
]
INDEXED_NAME_RE = re.compile(r"^PIVAN_SOURCE_REPO_[0-9]+_(?:NAME|BASE_BRANCH|FEATURE_BRANCH|WORKTREE)$")

def emit_unset(name):
    print(f"unset {name}")


def shell_single_quote(value):
    return "'" + value.replace("'", "'\\''") + "'"


def emit_export(name, value):
    print(f"export {name}={shell_single_quote(value)}")


def emit_reset():
    for name in DEFAULT_NAMES:
        emit_unset(name)
    for name in sorted(os.environ):
        if INDEXED_NAME_RE.match(name):
            emit_unset(name)
    emit_export("PIVAN_SOURCE_REPO_COUNT", "0")


def clean(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or "\x00" in value or "\n" in value or "\r" in value:
        return None
    return value


def source_alias_segment(repo_name):
    name = repo_name.strip()
    if name.endswith(".git"):
        name = name[:-4]
    lower = name.lower()
    slug = re.sub(r"[^a-z0-9._-]+", "-", lower).strip(".-_") or "source"
    if slug == lower:
        return slug
    digest = hashlib.sha1(name.encode("utf-8")).hexdigest()[:8]
    return f"{slug}-{digest}"


def usable_dir(path):
    return os.path.isdir(path)


def main():
    emit_reset()
    task_path = clean(sys.argv[1] if len(sys.argv) > 1 else None)
    if not task_path:
        return
    try:
        scratch = task_scratch_path(task_path, os.environ.get("PIVAN_WORKSPACE_ROOT"))
    except (OSError, ValueError):
        return
    emit_export("PIVAN_TASK_SCRATCH", str(scratch))
    kanban_path = os.path.join(task_path, "kanban.json")
    try:
        with open(kanban_path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return
    repositories = data.get("repositories") if isinstance(data, dict) else None
    if not isinstance(repositories, list):
        return

    eligible = []
    names = {clean(row.get("name")) for row in repositories if isinstance(row, dict)} - {None}
    seen = set()
    alias_roots = [str(scratch)]
    if legacy_exception(task_path):
        alias_roots.append(os.path.join(task_path, "tmp"))
    for repository in repositories:
        if not isinstance(repository, dict):
            continue
        name = clean(repository.get("name"))
        feature_branch = clean(repository.get("featureBranch"))
        if not name or not feature_branch or name in seen:
            continue
        seen.add(name)
        allocations = [row for row in repositories if isinstance(row, dict) and clean(row.get("name")) == name]
        base_branch = clean(repository.get("baseBranch"))
        worktree = None
        for alias_root in alias_roots:
            per_repo_alias = os.path.join(alias_root, "source-worktrees", source_alias_segment(name))
            single_alias = os.path.join(alias_root, "source-worktree")
            if usable_dir(per_repo_alias):
                worktree = per_repo_alias
            elif len(names) == 1 and usable_dir(single_alias):
                worktree = single_alias
            if worktree:
                break
        if not worktree:
            continue
        if len(allocations) > 1:
            # A repository alias identifies the default, never list order or the
            # last selected allocation. Refuse an incoherent/unknown pairing.
            try:
                probe = subprocess.run(["git", "-C", worktree, "branch", "--show-current"],
                                       text=True, capture_output=True, timeout=2, check=False)
            except (OSError, subprocess.TimeoutExpired):
                continue
            matches = [row for row in allocations if row.get("featureBranch") == probe.stdout.strip()]
            if probe.returncode or len(matches) != 1:
                continue
            feature_branch = clean(matches[0].get("featureBranch"))
            base_branch = clean(matches[0].get("baseBranch"))
        eligible.append(
            {
                "name": name,
                "baseBranch": base_branch,
                "featureBranch": feature_branch,
                "worktree": worktree,
            }
        )

    if not eligible:
        return
    emit_export("PIVAN_SOURCE_REPO_COUNT", str(len(eligible)))
    if len(names) == 1 and len(eligible) == 1:
        repository = eligible[0]
        emit_export("PIVAN_SOURCE_REPO", repository["name"])
        if repository["baseBranch"]:
            emit_export("PIVAN_SOURCE_BASE_BRANCH", repository["baseBranch"])
        emit_export("PIVAN_SOURCE_FEATURE_BRANCH", repository["featureBranch"])
        emit_export("PIVAN_SOURCE_WORKTREE", repository["worktree"])

    for index, repository in enumerate(eligible, start=1):
        prefix = f"PIVAN_SOURCE_REPO_{index}"
        emit_export(f"{prefix}_NAME", repository["name"])
        if repository["baseBranch"]:
            emit_export(f"{prefix}_BASE_BRANCH", repository["baseBranch"])
        else:
            emit_unset(f"{prefix}_BASE_BRANCH")
        emit_export(f"{prefix}_FEATURE_BRANCH", repository["featureBranch"])
        emit_export(f"{prefix}_WORKTREE", repository["worktree"])


main()
"#
);

fn push_shell_export(lines: &mut Vec<String>, name: &str, value: &Path) {
    let lossy = value.to_string_lossy();
    if let Some(cleaned) = clean_shell_value(Some(&lossy)) {
        push_shell_export_value(lines, name, cleaned);
    }
}

fn push_shell_export_value(lines: &mut Vec<String>, name: &str, value: &str) {
    lines.push(format!("export {name}='{}'", shell_single_quote(value)));
}

fn clean_shell_value(value: Option<&str>) -> Option<&str> {
    let value = value?.trim();
    if value.is_empty() || value.contains('\0') || value.contains('\n') || value.contains('\r') {
        return None;
    }
    Some(value)
}

fn shell_single_quote(value: &str) -> String {
    value.replace('\'', "'\\''")
}

fn home_dir() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/".to_string())
}

// ── Gap-closure helpers (file-based operations) ──

fn default_session_dir_for_cwd(cwd: &Path) -> Result<PathBuf, String> {
    let resolved_cwd = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
    let cwd_string = resolved_cwd.to_string_lossy();
    let trimmed = cwd_string
        .trim_start_matches(std::path::MAIN_SEPARATOR)
        .replace(['/', '\\', ':'], "-");
    Ok(pi_agent_dir()?
        .join("sessions")
        .join(format!("--{}--", trimmed)))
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
        .map_err(|_| {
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

    // Include `epic.md` in the deterministic filename anchor so task-card
    // dispatcher sessions are tied to the same epic identity agents read on
    // resume, while still storing real Pi JSONL under Pi's session directory.
    let stem = sanitize_session_file_segment(&format!(
        "kanban__{}__attempt-{}__{}__epic.md__{}",
        run_id, attempt, epic_slug, task_slug
    ));
    let directory = default_session_dir_for_cwd(&workspace_root)?;
    // Prepare only the generated parent; ownership admission never edits transcript bytes.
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

#[path = "pi_rpc_ops/model_catalog.rs"]
pub(crate) mod model_catalog;

struct NativeInstallation<R: Runtime> {
    read_cwd: PathBuf,
    tool_boundary_guard: Arc<Mutex<crate::tool_boundary_guard::SessionToolBoundaryGuard>>,
    recovery: recovery::Shared,
    child: std::process::Child,
    ownership: Option<Arc<ownership::Ownership>>,
    app_handle: AppHandle<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
    shell_context_path: Option<PathBuf>,
    session_id: String,
    session_prompt: Option<String>,
    pipes: Option<(
        Option<ChildStdin>,
        std::process::ChildStdout,
        std::process::ChildStderr,
    )>,
}

impl<R: Runtime> pi_live::ProcessInstallation for NativeInstallation<R> {
    fn capture(&mut self) -> Result<(), String> {
        let stdin = self
            .child
            .stdin
            .take()
            .ok_or("Failed to capture pi stdin")?;
        let stdout = self
            .child
            .stdout
            .take()
            .ok_or("Failed to capture pi stdout")?;
        let stderr = self
            .child
            .stderr
            .take()
            .ok_or("Failed to capture pi stderr")?;
        self.pipes = Some((Some(stdin), stdout, stderr));
        Ok(())
    }

    fn register(&mut self) -> Result<(), String> {
        let stdin = self
            .pipes
            .as_mut()
            .and_then(|pipes| pipes.0.take())
            .ok_or("Failed to capture pi stdin")?;
        register_session_handle(
            &self.session_id,
            &self.state,
            stdin,
            self.child.id(),
            self.shell_context_path.take(),
        )?;
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|error| error.to_string())?
            .get_mut(&self.session_id)
        {
            handle.ownership = self.ownership.clone();
            handle.recovery = self.recovery.clone();
            handle.tool_boundary_guard = Some(self.tool_boundary_guard.clone());
        }
        Ok(())
    }

    fn stop(&mut self) {
        stop_child(&mut self.child);
    }

    fn start_workers(self) {
        let Self {
            mut child,
            app_handle,
            state,
            numeric_id,
            session_id,
            session_prompt,
            pipes,
            ownership,
            recovery,
            read_cwd,
            ..
        } = self;
        // capture/register have succeeded before ownership can reach workers.
        let Some((_, stdout, stderr)) = pipes else {
            return;
        };
        let mut emitter = EventLoopEmitter::new(app_handle, session_id.clone(), numeric_id);
        emitter.recovery = recovery;
        emitter.read_cwd = Some(read_cwd);
        let state_clone = state.clone();
        let stderr_emitter = emitter.clone();
        let initial_prompt_emitter = emitter.clone();

        std::thread::spawn(move || {
            run_stderr_event_loop(BufReader::new(stderr), stderr_emitter);
        });

        std::thread::spawn(move || {
            // Registry/UI removal does not release admission before actual kill/wait.
            let _ownership = ownership;
            run_stdout_event_loop(&mut child, stdout, emitter, state_clone);
        });

        if let Some(prompt) = session_prompt {
            spawn_initial_prompt_sender(&session_id, &prompt, state, initial_prompt_emitter);
        }
    }
}

fn register_session_handle(
    session_id: &str,
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    stdin: ChildStdin,
    child_pid: u32,
    shell_context_path: Option<PathBuf>,
) -> Result<(), String> {
    let mut sessions = state
        .lock()
        .map_err(|error| format!("Lock error: {error}"))?;
    if sessions.contains_key(session_id) {
        return Err(format!("RPC session {session_id} is already registered"));
    }
    sessions.insert(
        session_id.to_string(),
        PiRpcSessionHandle {
            tool_boundary_guard: None,
            recovery: Default::default(),
            stdin,
            child_pid,
            ownership: None,
            shell_context_path,
            task_created_channel: None,
            resource_lease: None,
            successor_channel: None,
            start_channel: None,
            delegation: Default::default(),
            task_path: None,
            notification: Default::default(),
            guided_images: None,
            prompt_images: Default::default(),
        },
    );
    Ok(())
}

fn run_stderr_event_loop<R: Runtime>(stderr: impl BufRead, emitter: EventLoopEmitter<R>) {
    let mut reader = stderr;
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                if let Some(message) = terminal_error_message_from_stderr_line(&line) {
                    emitter.handle_progress("stderr_error".into(), message, None, None, None, None);
                }
            }
            Err(_) => break,
        }
    }
}

fn run_stdout_event_loop<R: Runtime>(
    child: &mut std::process::Child,
    stdout: impl Read,
    emitter: EventLoopEmitter<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) {
    let measurement_clock = std::time::Instant::now();
    let measurement_emitter = emitter.clone();
    let measurements = measurement_storage::StoredMeasurements::new(
        emitter
            .app
            .path()
            .app_data_dir()
            .ok()
            .map(|root| root.join("response-measurements/v1")),
        current_workspace_root().ok(),
        measurement_clock,
        move |measurement| {
            measurement_emitter.emit(
                "pi-rpc:progress",
                events::PiRpcEventPayload {
                    session_id: measurement_emitter.sid.clone(),
                    event_type: Some("response_measurement".into()),
                    measurement: Some(measurement),
                    ..Default::default()
                },
            )
        },
    );
    pi_live::run(&mut NativeLiveStream {
        child,
        reader: measurement::ReceiptReader::new(stdout, move || {
            measurement_clock.elapsed().as_millis() as u64
        }),
        emitter,
        state,
        line: String::new(),
        measurements,
        tool_call_acc: HashMap::new(),
        pending_file_edits: HashMap::new(),
    });
}

struct NativeLiveStream<'a, R: Runtime, B: Read, C: FnMut() -> u64> {
    child: &'a mut std::process::Child,
    reader: measurement::ReceiptReader<B, C>,
    emitter: EventLoopEmitter<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    line: String,
    measurements: measurement_storage::StoredMeasurements,
    tool_call_acc: ToolCallAccumulator,
    pending_file_edits: PendingFileEditMap,
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> EventSink for NativeLiveStream<'_, R, B, C> {
    fn publish(&mut self, event: PiRpcEvent) {
        self.emitter
            .handle_event(event, &mut self.tool_call_acc, &mut self.pending_file_edits);
    }
    fn status(&mut self, status: &str) {
        self.emitter.emit_status(status);
    }
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> LiveStream for NativeLiveStream<'_, R, B, C> {
    fn next(&mut self) -> Result<StreamItem, String> {
        self.line.clear();
        match self.reader.read_line(&mut self.line) {
            Ok((0, _)) => Ok(StreamItem::Eof),
            Ok((_, received_ms)) => {
                if let Ok(value) = serde_json::from_str::<JsonValue>(&self.line) {
                    self.measurements.observe_at(&value, received_ms);
                    if value["type"] == "response"
                        && value["command"] == "get_entries"
                        && value["id"]
                            .as_str()
                            .is_some_and(|id| id.starts_with("pivan-recovery-"))
                    {
                        let recovery = self.state.lock().ok().and_then(|sessions| {
                            sessions
                                .get(&self.emitter.sid)
                                .map(|handle| handle.recovery.clone())
                        });
                        if let Some(recovery) = recovery {
                            self.measurements.with_current_snapshot(|snapshot| {
                                if let Ok(mut recovery) = recovery.lock() {
                                    recovery.observe_with_measurement(
                                        value,
                                        self.line.len(),
                                        snapshot,
                                    );
                                }
                            });
                            return Ok(StreamItem::Skip);
                        }
                    }
                    let mut renewal = None;
                    if let Ok(mut sessions) = self.state.lock() {
                        if let Some(handle) = sessions.get_mut(&self.emitter.sid) {
                            if let (Some(generation), Some(channel)) =
                                (handle.delegation.confirmed(&value), &handle.start_channel)
                            {
                                renewal = Some((generation, channel.clone()));
                            }
                            if value["type"] == "response"
                                && value["command"] == "get_state"
                                && value["success"] == true
                            {
                                if let (Some(owner), Some(path)) =
                                    (&handle.ownership, value["data"]["sessionFile"].as_str())
                                {
                                    owner.transcript(Path::new(path))?;
                                }
                            }
                            handle.notification.observe(&value);
                            if let Ok(mut recovery) = handle.recovery.lock() {
                                if recovery.observe_with_measurement(value, self.line.len(), None) {
                                    return Ok(StreamItem::Skip);
                                }
                            }
                        }
                    }
                    if let Some((generation, channel)) = renewal {
                        // Unavailable renewal leaves delegation actionable-unavailable;
                        // it is never a session failure or an automatic retry.
                        if let Err(error) = current_workspace_root().and_then(|workspace| {
                            delegation::renew(
                                &self.state,
                                &self.emitter.sid,
                                generation,
                                channel,
                                &workspace,
                            )
                        }) {
                            eprintln!("[creator delegation] renewal unavailable: {error}");
                        }
                    }
                }
                Ok(decoded_stream_item(&self.line))
            }
            Err(error) => Err(error.to_string()),
        }
    }

    fn eof_failure(&mut self) -> Option<String> {
        let registered = self
            .state
            .lock()
            .map(|sessions| sessions.contains_key(&self.emitter.sid))
            .unwrap_or(false);
        if !registered {
            return None;
        }
        let exit = self.child.try_wait().ok().flatten();
        if exit.is_some_and(|status| status.success()) {
            return None;
        }
        Some(
            exit.map(|status| format!("Pi RPC process exited: {status}"))
                .unwrap_or_else(|| "Pi RPC output closed unexpectedly".to_string()),
        )
    }

    fn settle_start(&mut self, cancelled: bool) -> Result<(), String> {
        if self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get(&self.emitter.sid)
            .is_some_and(|h| h.notification.notification_turn)
        {
            return Ok(());
        }
        let channel = self.state.lock().ok().and_then(|sessions| {
            sessions
                .get(&self.emitter.sid)
                .and_then(|handle| handle.start_channel.clone())
        });
        if let Some(channel) = channel {
            channel
                .lock()
                .map_err(|error| error.to_string())?
                .settle(cancelled)?;
        }
        Ok(())
    }

    fn settle_successor(&mut self, cancelled: bool) -> Result<(), String> {
        // project() publishes idle before settlement callbacks. Keep suppression until both callbacks have run.
        if let Some(handle) = self
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .get_mut(&self.emitter.sid)
        {
            if handle.notification.notification_turn {
                handle.notification.notification_turn = false;
                handle.notification.busy = false;
                return Ok(());
            }
        }
        let channel = self.state.lock().ok().and_then(|sessions| {
            sessions
                .get(&self.emitter.sid)
                .and_then(|handle| handle.successor_channel.clone())
        });
        if let Some(channel) = channel {
            crate::task_successor::settle(&channel, Some(&self.emitter.sid), cancelled)?;
        }
        Ok(())
    }

    fn remove_session(&mut self) {
        remove_session_handle(&self.state, &self.emitter.sid);
    }
    fn stop_process(&mut self) {
        stop_child(self.child);
    }
}

fn decoded_stream_item(line: &str) -> StreamItem {
    if jsonl_record_without_delimiter(line).is_empty() {
        return StreamItem::Skip;
    }
    let event = map_raw_event(line);
    if is_skipped_event(&event) {
        StreamItem::Skip
    } else {
        StreamItem::Event(event)
    }
}

#[cfg(test)]
fn handle_stdout_line<R: Runtime>(
    line: &str,
    emitter: &EventLoopEmitter<R>,
    tool_call_acc: &mut ToolCallAccumulator,
    pending_file_edits: &mut PendingFileEditMap,
) -> Option<bool> {
    struct Projection<'a, R: Runtime> {
        emitter: &'a EventLoopEmitter<R>,
        tools: &'a mut ToolCallAccumulator,
        edits: &'a mut PendingFileEditMap,
    }
    impl<R: Runtime> EventSink for Projection<'_, R> {
        fn publish(&mut self, event: PiRpcEvent) {
            self.emitter.handle_event(event, self.tools, self.edits);
        }
        fn status(&mut self, status: &str) {
            self.emitter.emit_status(status);
        }
    }
    match decoded_stream_item(line) {
        StreamItem::Event(event) => pi_live::project(
            event,
            &mut Projection {
                emitter,
                tools: tool_call_acc,
                edits: pending_file_edits,
            },
        ),
        _ => None,
    }
}

fn remove_session_handle(
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    session_id: &str,
) {
    if let Ok(mut sessions) = state.lock() {
        sessions.remove(session_id);
    }
}

fn stop_child(child: &mut std::process::Child) {
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(unix)]
fn signal_child_process(pid: u32) {
    let _ = unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) };
}

#[cfg(not(unix))]
fn signal_child_process(_pid: u32) {}

fn spawn_initial_prompt_sender<R: Runtime>(
    session_id: &str,
    prompt: &str,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    emitter: EventLoopEmitter<R>,
) {
    let sid = session_id.to_string();
    let prompt_owned = prompt.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if let Ok(mut sessions) = state.lock() {
            if let Some(handle) = sessions.get_mut(&sid) {
                if let Err(error) = handle.send_prompt(&prompt_owned, &[]) {
                    emitter.handle_error(format!("Failed to send initial prompt: {error}"), false);
                }
            }
        }
    });
}

// ── Tests ──

#[cfg(test)]
#[path = "pi_live/tests.rs"]
mod lifecycle_tests;
#[cfg(test)]
#[path = "pi_live/start_tests.rs"]
mod start_tests;

#[cfg(test)]
mod tests {
    use super::events::{
        finalize_pending_file_edit, finalized_edit_diff_payload, pending_file_edit,
        pending_file_edit_from_args_json, PendingFileEdit,
    };
    use super::*;
    use crate::pi_attachments::{create_temp_image_attachment, delete_temp_image_attachment};
    use crate::pi_history::{load_session_activity, session_activity_diff_payload};
    use crate::pi_protocol::{assistant_failure, input_path, sanitize_diagnostic};
    use crate::pi_rpc_diff::diff_payload_from_pi_tool_diff;
    use crate::test_support::{env_guard, HomeGuard};
    use base64::Engine;
    use pivan_domain::pi_live::{
        final_tool_call_args_and_name, streaming_tool_call_update_id, PiRpcSkippedReason,
        ToolCallAccumulatorEntry, TOOL_CALL_STREAM_EMIT_MIN_BYTES,
    };
    use std::ffi::OsString;
    use tempfile::tempdir;

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<OsString>,
    }

    impl EnvVarGuard {
        fn set(key: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(previous) => std::env::set_var(self.key, previous),
                None => std::env::remove_var(self.key),
            }
        }
    }

    fn capture_handle_output(
        f: impl FnOnce(&mut PiRpcSessionHandle) -> Result<(), String>,
    ) -> Result<String, String> {
        let dir = tempdir().unwrap();
        let output_path = dir.path().join("stdin.jsonl");
        let mut child = std::process::Command::new("python3")
            .args([
                "-c",
                "import pathlib, sys; pathlib.Path(sys.argv[1]).write_bytes(sys.stdin.buffer.read())",
                output_path.to_str().unwrap(),
            ])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();

        let result = {
            let stdin = child.stdin.take().unwrap();
            let mut handle = PiRpcSessionHandle {
                tool_boundary_guard: None,
                recovery: Default::default(),
                stdin,
                child_pid: child.id(),
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                delegation: Default::default(),
                task_path: None,
                notification: Default::default(),
                ownership: None,
                guided_images: None,
                prompt_images: Default::default(),
            };
            f(&mut handle)
        };

        let status = child.wait().unwrap();
        assert!(status.success());
        result?;
        Ok(fs::read_to_string(output_path).unwrap())
    }

    #[test]
    fn broken_successor_evidence_does_not_prevent_abort() {
        let dir = tempdir().unwrap();
        let output = capture_handle_output(|handle| {
            handle.successor_channel = Some(dir.path().join("missing-channel"));
            handle.send_abort()?;
            handle.send_raw(r#"{"type":"abort"}"#)
        })
        .unwrap();
        assert_eq!(output.lines().count(), 2);
        for line in output.lines() {
            assert_eq!(
                serde_json::from_str::<JsonValue>(line).unwrap()["type"],
                "abort"
            );
        }
    }

    fn capture_send_raw_output(input: &str) -> Result<String, String> {
        capture_handle_output(|handle| handle.send_raw(input))
    }

    #[test]
    fn pi_rpc_command_args_disable_extension_discovery_and_load_pivan_guard() {
        let guard_path = Path::new("/pivan/guard.ts");

        assert_eq!(
            pi_rpc_command_args(guard_path, Path::new("/pivan/skill package")),
            vec![
                "--mode".to_string(),
                "rpc".to_string(),
                "--no-extensions".to_string(),
                "--extension".to_string(),
                "/pivan/guard.ts".to_string(),
                "--extension".to_string(),
                "/pivan/pivanSessionCatalog.ts".to_string(),
                "--extension".to_string(),
                "/pivan/skill package".to_string(),
                "--append-system-prompt".to_string(),
                "/pivan/skill package/pivan-skill-context.txt".to_string(),
                "--append-system-prompt".to_string(),
                QUESTIONNAIRE_CLARIFICATION.to_string(),
            ]
        );
    }

    #[test]
    fn claude_code_resource_is_explicit_future_process_only_and_keeps_guards() {
        let _environment = crate::test_support::env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _bundle = crate::test_support::EnvVarGuard::set("PIVAN_BUNDLED_PI_CLI_DIR", dir.path());
        let original = pi_rpc_command_args(Path::new("/guard.ts"), Path::new("/skills"));
        let mut off = original.clone();
        append_claude_code_extension(&mut off, false, None).unwrap();
        assert_eq!(off, original); // Disabled does not even resolve the extension.
        assert!(append_claude_code_extension(&mut off, true, None).is_err());
        let root = dir
            .path()
            .join("node_modules/@earendil-works/pi-claude-code");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/index.ts"), "fixture").unwrap();
        fs::write(root.join("LICENSE"), "MIT").unwrap();
        let mut enabled = original.clone();
        append_claude_code_extension(&mut enabled, true, None).unwrap();
        assert_eq!(&enabled[..original.len()], &original);
        assert_eq!(enabled[original.len()], "--extension");
        assert_eq!(
            enabled.last().unwrap(),
            root.join("src/index.ts").to_str().unwrap()
        );
        assert!(enabled.iter().any(|arg| arg == "--no-extensions"));
        assert_eq!(off, original); // Existing process arguments are not hot-mutated.
    }

    #[test]
    fn catalog_extension_materialization_preserves_complete_packaged_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pivanSessionCatalog.ts");
        materialize_pivan_session_catalog(&path).unwrap();
        let source = include_str!("../../src/piExtensions/pivanSessionCatalog.ts");
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
        fs::write(&path, "incomplete old asset").unwrap();
        materialize_pivan_session_catalog(&path).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn pi_rpc_shell_context_rejects_legacy_paths_before_writing() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path();
        let output = root.join("context.sh");
        for name in [
            "T001-old",
            "T0000-zero",
            "T10000-overflow",
            "T０００１-unicode",
        ] {
            let context = Some(PiRpcShellContextInput {
                task_path: Some(
                    root.join("epics/E0001-example")
                        .join(name)
                        .to_string_lossy()
                        .into_owned(),
                ),
                ..Default::default()
            });
            let result = write_pi_rpc_shell_context_file(&output, root, root, root, &context);
            assert!(result.unwrap_err().contains("migration required"));
            assert!(!output.exists());
        }
    }

    #[cfg(unix)]
    #[test]
    fn pi_rpc_written_context_defaults_python_for_task_and_no_task() {
        use std::os::unix::fs::PermissionsExt;
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path();
        let runtime = root.join("managed Python");
        fs::write(
            &runtime,
            "#!/bin/sh\nif [ \"$1\" = -I ] && [ \"$2\" = -B ] && [ \"$3\" = -c ]; then echo 3.12.99; else echo managed-default; fi\n",
        )
        .unwrap();
        fs::set_permissions(&runtime, fs::Permissions::from_mode(0o755)).unwrap();
        for context in [
            None,
            Some(PiRpcShellContextInput {
                task_path: Some(
                    root.join("epics/E0005-demo/T0926-test")
                        .to_string_lossy()
                        .into(),
                ),
                ..Default::default()
            }),
        ] {
            let path = root.join("context.sh");
            write_pi_rpc_shell_context_file(&path, root, root, root, &context).unwrap();
            let adapter = crate::managed_python::adapter_dir(&path).join("python3");
            assert!(fs::read_to_string(&adapter)
                .unwrap()
                .contains(installed_harness_python()));
            crate::managed_python::materialize(&path, &runtime.to_string_lossy()).unwrap();
            let output = std::process::Command::new("/bin/bash")
                .args([
                    "-ec",
                    "python3; /bin/bash -ec 'python3'; test -n \"$PIVAN_WORKSPACE_ROOT\"",
                ])
                .env("BASH_ENV", &path)
                .env("PATH", "/usr/bin:/bin")
                .env_remove("VIRTUAL_ENV")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(
                String::from_utf8_lossy(&output.stdout),
                "managed-default\nmanaged-default\n"
            );
        }
    }

    #[test]
    fn pi_rpc_shell_context_exports_roots_and_known_task_facts_only() {
        let content = render_pi_rpc_shell_context(
            Path::new("/workspace root"),
            Path::new("/repos root"),
            Path::new("/worktrees root"),
            Some(&PiRpcShellContextInput {
                task_path: Some("/workspace root/epics/E0007-demo/T0001-task".to_string()),
                epic_id: Some("E0007".to_string()),
                epic_path: Some("/workspace root/epics/E0007-demo".to_string()),
                repo_name: Some("repo's-name".to_string()),
                repo_path: Some("bad\npath".to_string()),
            }),
        );

        assert!(content.contains("export PIVAN_WORKSPACE_ROOT='/workspace root'"));
        assert!(content.contains("export PIVAN_HARNESS_PYTHON='/Library/Pivan/python/bin/python3'"));
        assert!(content
            .contains("export PIVAN_TASK_PATH='/workspace root/epics/E0007-demo/T0001-task'"));
        assert!(content.contains("export PIVAN_EPIC_ID='E0007'"));
        assert!(content.contains("export PIVAN_REPO_NAME='repo'\\''s-name'"));
        assert!(content.contains("unset PIVAN_REPO_PATH"));
        assert!(content.contains("export PIVAN_SOURCE_REPO_COUNT='0'"));
        assert!(content.contains("\"$__pivan_context_python\" -I -B - \"$PIVAN_TASK_PATH\""));
        assert!(!content.contains("bad\npath"));
    }

    #[test]
    fn tool_boundary_context_manifest_matches_native_writer_and_literal_quoting() {
        use sha2::{Digest, Sha256};
        let root = tempdir().unwrap();
        let path = root.path().join("context.sh");
        write_pi_rpc_shell_context_file(
            &path,
            root.path(),
            root.path(),
            root.path(),
            &Some(PiRpcShellContextInput {
                repo_name: Some("repo's-name".into()),
                ..Default::default()
            }),
        )
        .unwrap();
        let script = fs::read(&path).unwrap();
        let value: serde_json::Value = serde_json::from_slice(
            &fs::read(crate::tool_boundary_context::manifest_path(&path)).unwrap(),
        )
        .unwrap();
        assert_eq!(
            value["startupSha256"],
            format!("{:x}", Sha256::digest(&script))
        );
        assert_eq!(value["literals"]["PIVAN_REPO_NAME"], "repo's-name");
        assert!(value["literals"].get("PIVAN_SOURCE_WORKTREE").is_none());
        assert!(Path::new(value["pathPrepend"].as_str().unwrap()).is_absolute());
        assert_eq!(
            value["pythonBin"],
            crate::managed_python::adapter_dir(&path).to_str().unwrap()
        );
    }

    #[cfg(unix)]
    #[test]
    fn tool_boundary_context_startup_preserves_cwd_and_source_exports_with_isolated_imports() {
        let root = tempdir().unwrap();
        let workspace = root.path().canonicalize().unwrap();
        let task = workspace.join("epics/E0005-pivan/T0825-context");
        let scratch = test_task_scratch(&task);
        fs::create_dir_all(scratch.join("source-worktree")).unwrap();
        write_kanban(
            &task,
            serde_json::json!([{"name":"pivan","featureBranch":"fixture","pullRequests":[]} ]),
        );
        // A safe authored failure sentinel, not a historical command or private input.
        fs::write(
            workspace.join("json.py"),
            "raise ImportError('project module must not import')\n",
        )
        .unwrap();
        let startup = workspace.join("context.sh");
        fs::write(
            &startup,
            render_pi_rpc_shell_context_with_harness_python(
                &workspace,
                &workspace.join("repos"),
                &workspace.join("trees"),
                Some(&PiRpcShellContextInput {
                    task_path: Some(task.to_string_lossy().into_owned()),
                    ..Default::default()
                }),
                &test_python3_path(),
            ),
        )
        .unwrap();
        let output = Command::new("/bin/bash")
            .current_dir(&workspace)
            .args([
                "-c",
                "pwd -P; printf '%s|%s' \"$PIVAN_SOURCE_REPO\" \"$PIVAN_SOURCE_WORKTREE\"",
            ])
            .env("BASH_ENV", &startup)
            .env("PYTHONPATH", &workspace)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert!(
            output.stderr.is_empty(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(
            String::from_utf8(output.stdout).unwrap(),
            format!(
                "{}\npivan|{}",
                workspace.display(),
                scratch.join("source-worktree").display()
            )
        );
    }

    fn test_python3_path() -> String {
        std::env::var_os("PATH")
            .and_then(|path| {
                std::env::split_paths(&path)
                    .map(|dir| dir.join("python3"))
                    .find(|candidate| candidate.is_file())
            })
            .unwrap_or_else(|| PathBuf::from("/usr/bin/python3"))
            .to_string_lossy()
            .to_string()
    }

    fn test_task_scratch(task: &Path) -> PathBuf {
        fs::create_dir_all(task).unwrap();
        fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
        let scratch = task.ancestors().nth(3).unwrap().join("tmp/E0005/T0825");
        fs::create_dir_all(&scratch).unwrap();
        scratch
    }

    fn source_shell_context_env(task_path: &Path, command: &str) -> String {
        let context_file = test_task_scratch(task_path).join("context.sh");
        fs::write(
            &context_file,
            render_pi_rpc_shell_context_with_harness_python(
                task_path.ancestors().nth(3).unwrap(),
                Path::new("/repos root"),
                Path::new("/worktrees root"),
                Some(&PiRpcShellContextInput {
                    task_path: Some(task_path.to_string_lossy().to_string()),
                    ..Default::default()
                }),
                &test_python3_path(),
            ),
        )
        .unwrap();
        let output = std::process::Command::new("/bin/bash")
            .arg("-c")
            .arg(command)
            .env("BASH_ENV", &context_file)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "bash failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    }

    fn write_kanban(task_path: &Path, repositories: serde_json::Value) {
        fs::write(
            task_path.join("kanban.json"),
            serde_json::json!({ "schemaVersion": 1, "repositories": repositories }).to_string(),
        )
        .unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn pi_rpc_shell_context_recovers_runtime_and_late_source_setup_without_restart() {
        use std::os::unix::fs::symlink;
        let dir = tempdir().unwrap();
        let task = dir.path().join("epics/E0005-pivan/T0825-task with spaces");
        fs::create_dir_all(test_task_scratch(&task).join("")).unwrap();
        let runtime = dir.path().join("managed python");
        let context = test_task_scratch(&task).join("context.sh");
        fs::write(
            &context,
            render_pi_rpc_shell_context_with_harness_python(
                dir.path(),
                dir.path(),
                dir.path(),
                Some(&PiRpcShellContextInput {
                    task_path: Some(task.to_string_lossy().to_string()),
                    ..Default::default()
                }),
                runtime.to_str().unwrap(),
            ),
        )
        .unwrap();
        let inspect = || {
            let output = Command::new("/bin/bash")
                .args(["-c", "printf '%s|%s|%s' \"$PIVAN_SOURCE_REPO_COUNT\" \"${PIVAN_SOURCE_REPO-unset}\" \"${PIVAN_SOURCE_REPO_1_NAME-unset}\""])
                .env("BASH_ENV", &context)
                .output().unwrap();
            assert!(output.status.success());
            String::from_utf8(output.stdout).unwrap()
        };
        // Ambient Python exists, but cannot mask the missing managed executable.
        assert!(Path::new(&test_python3_path()).is_file());
        assert_eq!(inspect(), "0|unset|unset");
        fs::create_dir_all(test_task_scratch(&task).join("source-worktree")).unwrap();
        write_kanban(
            &task,
            serde_json::json!([{
                "name": "pivan", "baseBranch": "main", "featureBranch": "t0868", "pullRequests": []
            }]),
        );
        assert_eq!(inspect(), "0|unset|unset");
        // Test-only interpreter alias: proves actual Bash exports, not Python 3.12 installation.
        symlink(test_python3_path(), &runtime).unwrap();
        assert_eq!(inspect(), "1|pivan|pivan");
        fs::write(task.join("kanban.json"), "invalid json").unwrap();
        assert_eq!(inspect(), "0|unset|unset");
    }

    #[cfg(unix)]
    #[test]
    fn tool_log_origin_captures_actual_late_source_context_and_freezes_aliases() {
        use std::os::unix::fs::symlink;
        let fixture = tempdir().unwrap();
        let workspace = fixture.path().canonicalize().unwrap();
        let task = workspace.join("epics/E0005-pivan/T0825-origin fixture");
        let scratch = test_task_scratch(&task);
        let old_tree = workspace.join("old-tree");
        let new_tree = workspace.join("new-tree");
        fs::create_dir(&old_tree).unwrap();
        fs::create_dir(&new_tree).unwrap();
        let alias = scratch.join("source-worktree");
        symlink(&old_tree, &alias).unwrap();
        write_kanban(
            &task,
            serde_json::json!([{"name":"pivan","baseBranch":"main","featureBranch":"fixture","pullRequests":[]} ]),
        );
        let context = scratch.join("context.sh");
        fs::write(
            &context,
            render_pi_rpc_shell_context_with_harness_python(
                &workspace,
                &workspace.join("repos"),
                &workspace.join("trees"),
                Some(&PiRpcShellContextInput {
                    task_path: Some(task.to_string_lossy().into_owned()),
                    ..Default::default()
                }),
                &test_python3_path(),
            ),
        )
        .unwrap();
        let capture = |call: &str| {
            let receipt = scratch.join(format!("{call}.json"));
            let output = Command::new("/bin/bash")
                .current_dir(&workspace)
                .args(["-c", "__pivan_capture_log_origin; printf unchanged"])
                .env("BASH_ENV", &context)
                .env("PIVAN_LOG_ORIGIN_RECEIPT", &receipt)
                .env("PIVAN_LOG_OWNER_WORKSPACE", &workspace)
                .env("PIVAN_LOG_ORIGIN_CALL", call)
                .env("PIVAN_LOG_ORIGIN_INVOCATION", format!("opaque-{call}"))
                .env("PIVAN_LOG_ORIGIN_SESSION", "actual-pi-session")
                .env("PI_SESSION_ID", "external-rpc-session")
                .env("SYNTHETIC_SECRET", "never-retain")
                .output()
                .unwrap();
            assert!(output.status.success());
            assert_eq!(output.stdout, b"unchanged");
            assert!(output.stderr.is_empty());
            let raw = fs::read(&receipt).unwrap();
            assert!(raw.len() <= 65536);
            let value: serde_json::Value = serde_json::from_slice(&raw).unwrap();
            assert_eq!(value["toolCallId"], call);
            assert_eq!(value["sessionId"], "actual-pi-session");
            assert_eq!(value["invocationId"], format!("opaque-{call}"));
            assert!(!String::from_utf8(raw).unwrap().contains("never-retain"));
            value
        };
        let before = capture("before");
        assert_eq!(
            before["values"]["PIVAN_SOURCE_WORKTREE"],
            old_tree.to_string_lossy().as_ref()
        );
        assert_eq!(
            before["pathAliases"][alias.to_str().unwrap()],
            old_tree.to_string_lossy().as_ref()
        );
        fs::remove_file(&alias).unwrap();
        symlink(&new_tree, &alias).unwrap();
        let after = capture("after");
        assert_eq!(
            after["values"]["PIVAN_SOURCE_WORKTREE"],
            new_tree.to_string_lossy().as_ref()
        );
        assert_eq!(
            before["values"]["PIVAN_SOURCE_WORKTREE"],
            old_tree.to_string_lossy().as_ref()
        );
        fs::write(task.join("kanban.json"), "invalid metadata").unwrap();
        assert!(capture("unproven")["values"]["PIVAN_SOURCE_WORKTREE"].is_null());
    }
    #[test]
    fn pi_rpc_shell_context_exports_one_repo_default_and_indexed_source_context() {
        let dir = tempdir().unwrap();
        let task_path = dir.path().join("epics/E0005-pivan/T0825-task with spaces");
        fs::create_dir_all(test_task_scratch(&task_path).join("source-worktree")).unwrap();
        write_kanban(
            &task_path,
            serde_json::json!([
                {
                    "name": "pivan",
                    "baseBranch": "origin/main",
                    "featureBranch": "t0826-source-context",
                    "pullRequests": []
                }
            ]),
        );

        let output = source_shell_context_env(
            &task_path,
            "printf 'repo=%s\ncount=%s\nidx=%s\nworktree=%s\nbase=%s\n' \"${PIVAN_SOURCE_REPO-}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-}\" \"${PIVAN_SOURCE_REPO_1_WORKTREE-}\" \"${PIVAN_SOURCE_BASE_BRANCH-}\"",
        );

        assert!(output.contains("repo=pivan\n"));
        assert!(output.contains("count=1\n"));
        assert!(output.contains("idx=pivan\n"));
        assert!(output.contains(&format!(
            "worktree={}\n",
            test_task_scratch(&task_path)
                .join("source-worktree")
                .display()
        )));
        assert!(output.contains("base=origin/main\n"));
    }

    #[cfg(unix)]
    #[test]
    fn pi_rpc_shell_context_multiple_allocations_export_only_corroborated_default() {
        use std::os::unix::fs::symlink;
        let dir = tempdir().unwrap();
        let task = dir.path().join("epics/E0005-pivan/T0825-task");
        let scratch = test_task_scratch(&task);
        let target = dir.path().join("default-tree");
        fs::create_dir(&target).unwrap();
        let output = Command::new("git")
            .args(["init", "-b", "default-branch"])
            .arg(&target)
            .output()
            .unwrap();
        assert!(output.status.success());
        fs::create_dir_all(scratch.join("source-worktrees")).unwrap();
        let alias = scratch.join("source-worktrees/pivan");
        symlink(&target, &alias).unwrap();
        write_kanban(
            &task,
            serde_json::json!([
                {"name":"pivan", "featureBranch":"secondary", "baseBranch":"other"},
                {"name":"pivan", "featureBranch":"default-branch", "baseBranch":"main"}
            ]),
        );
        let inspect = "printf '%s|%s|%s|%s' \"$PIVAN_SOURCE_REPO_COUNT\" \"${PIVAN_SOURCE_FEATURE_BRANCH-unset}\" \"${PIVAN_SOURCE_BASE_BRANCH-unset}\" \"${PIVAN_SOURCE_REPO_2_NAME-unset}\"";
        assert_eq!(
            source_shell_context_env(&task, inspect),
            "1|default-branch|main|unset"
        );
        fs::remove_file(&alias).unwrap();
        assert_eq!(
            source_shell_context_env(&task, inspect),
            "0|unset|unset|unset"
        );
    }

    #[test]
    fn pi_rpc_shell_context_exports_multi_repo_indexed_context_without_default() {
        let dir = tempdir().unwrap();
        let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
        fs::create_dir_all(test_task_scratch(&task_path).join("source-worktrees/pivan")).unwrap();
        fs::create_dir_all(test_task_scratch(&task_path).join("source-worktrees/pivan-workspace"))
            .unwrap();
        write_kanban(
            &task_path,
            serde_json::json!([
                {
                    "name": "pivan",
                    "baseBranch": "origin/main",
                    "featureBranch": "t0826-pivan",
                    "pullRequests": []
                },
                {
                    "name": "pivan-workspace",
                    "baseBranch": "origin/main",
                    "featureBranch": "t0826-workspace",
                    "pullRequests": []
                }
            ]),
        );

        let output = source_shell_context_env(
            &task_path,
            "printf 'default=%s\ncount=%s\nrepo1=%s\nrepo2=%s\nworktree2=%s\n' \"${PIVAN_SOURCE_REPO-<unset>}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-}\" \"${PIVAN_SOURCE_REPO_2_NAME-}\" \"${PIVAN_SOURCE_REPO_2_WORKTREE-}\"",
        );

        assert!(output.contains("default=<unset>\n"));
        assert!(output.contains("count=2\n"));
        assert!(output.contains("repo1=pivan\n"));
        assert!(output.contains("repo2=pivan-workspace\n"));
        assert!(output.contains(&format!(
            "worktree2={}\n",
            test_task_scratch(&task_path)
                .join("source-worktrees/pivan-workspace")
                .display()
        )));
    }

    #[test]
    fn pi_rpc_shell_context_omits_source_context_when_alias_or_feature_branch_is_missing() {
        let dir = tempdir().unwrap();
        let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
        fs::create_dir_all(test_task_scratch(&task_path).join("")).unwrap();
        write_kanban(
            &task_path,
            serde_json::json!([
                {
                    "name": "pivan",
                    "baseBranch": "origin/main",
                    "featureBranch": "",
                    "pullRequests": []
                },
                {
                    "name": "pivan-workspace",
                    "baseBranch": "origin/main",
                    "featureBranch": "t0826-workspace",
                    "pullRequests": []
                }
            ]),
        );

        let output = source_shell_context_env(
            &task_path,
            "printf 'default=%s\ncount=%s\nrepo1=%s\n' \"${PIVAN_SOURCE_REPO-<unset>}\" \"${PIVAN_SOURCE_REPO_COUNT-}\" \"${PIVAN_SOURCE_REPO_1_NAME-<unset>}\"",
        );

        assert!(output.contains("default=<unset>\n"));
        assert!(output.contains("count=0\n"));
        assert!(output.contains("repo1=<unset>\n"));
    }

    #[test]
    fn pi_rpc_shell_context_shell_escapes_source_values() {
        let dir = tempdir().unwrap();
        let task_path = dir.path().join("epics/E0005-pivan/T0825-task");
        fs::create_dir_all(test_task_scratch(&task_path).join("source-worktree")).unwrap();
        write_kanban(
            &task_path,
            serde_json::json!([
                {
                    "name": "repo's name",
                    "baseBranch": "origin/main",
                    "featureBranch": "feature/quote's-safe",
                    "pullRequests": []
                }
            ]),
        );

        let output = source_shell_context_env(
            &task_path,
            "printf 'repo=%s\nfeature=%s\n' \"${PIVAN_SOURCE_REPO-}\" \"${PIVAN_SOURCE_FEATURE_BRANCH-}\"",
        );

        assert!(output.contains("repo=repo's name\n"));
        assert!(output.contains("feature=feature/quote's-safe\n"));
    }

    #[test]
    fn pi_rpc_child_path_preserves_augmented_launch_path() {
        let _env_guard = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = EnvVarGuard::set("PATH", "/usr/bin:/bin");

        let path = pi_rpc_child_path().unwrap();

        assert!(path.contains("/usr/bin"));
    }

    #[test]
    fn pivan_root_env_defaults_use_app_owned_roots() {
        let _env_guard = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());

        assert_eq!(
            pivan_repositories_root(),
            home.path()
                .join("Library/Application Support/com.pivan.app/repositories")
        );
        assert_eq!(
            pivan_worktree_root(),
            home.path()
                .join("Library/Application Support/com.pivan.app/worktrees")
        );
    }

    #[test]
    fn materialize_pivan_tool_boundary_guard_writes_packaged_source() {
        let _env_guard = env_guard();
        let home = tempdir().unwrap();
        let _home = HomeGuard::set(home.path());

        let guard_path = materialize_pivan_tool_boundary_guard().unwrap();

        assert_eq!(
            guard_path,
            home.path().join(
                "Library/Application Support/com.pivan.app/pi-extensions/pivanBoundaryRuntime.mjs"
            )
        );
        for (name, source) in BOUNDARY_ASSETS {
            assert_eq!(
                fs::read_to_string(guard_path.parent().unwrap().join(name)).unwrap(),
                *source
            );
        }
        // Optional local diagnostic export of the actual native-produced bytes.
        // Ordinary CI still executes every assertion above; no test is skipped.
        if let Some(output) = std::env::var_os("PIVAN_BOUNDARY_SMOKE_EXPORT") {
            let output = PathBuf::from(output);
            assert!(output.is_absolute() && !output.exists());
            fs::create_dir_all(output.join("extensions")).unwrap();
            for (name, _) in BOUNDARY_ASSETS {
                fs::copy(
                    guard_path.parent().unwrap().join(name),
                    output.join("extensions").join(name),
                )
                .unwrap();
            }
            let workspace = output.join("workspace");
            let task = workspace.join("epics/E0005-pivan/T0825-native-smoke");
            let scratch = test_task_scratch(&task);
            fs::create_dir_all(scratch.join("source-worktree")).unwrap();
            write_kanban(
                &task,
                serde_json::json!([{"name":"fixture","featureBranch":"fixture","pullRequests":[]} ]),
            );
            fs::write(workspace.join("safe.txt"), "native fixture\n").unwrap();
            write_pi_rpc_shell_context_file(
                &output.join("context.sh"),
                &workspace,
                &output.join("repos"),
                &output.join("trees"),
                &Some(PiRpcShellContextInput {
                    task_path: Some(task.to_string_lossy().into_owned()),
                    ..Default::default()
                }),
            )
            .unwrap();
            let mut mode =
                crate::tool_boundary_guard::SessionToolBoundaryGuard::new(&output).unwrap();
            for name in ["baseline", "shadow", "strict"] {
                mode.publish_options(true, Some(name)).unwrap();
                fs::copy(mode.config_path(), output.join(format!("mode-{name}.json"))).unwrap();
            }
            mode.publish(false).unwrap();
            fs::copy(mode.config_path(), output.join("mode-off.json")).unwrap();
        }
    }

    #[test]
    fn pi_spawn_error_names_guarded_rpc_command() {
        let message =
            format_pi_spawn_error(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"));

        assert!(message
            .contains("pi --mode rpc --no-extensions --extension <pivan-tool-boundary-guard>"));
    }

    #[test]
    fn test_map_text_delta() {
        let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::TextDelta(d) => assert_eq!(d, "Hello"),
            other => panic!("Expected TextDelta, got {:?}", other),
        }
    }

    #[test]
    fn test_map_text_delta_with_cumulative_usage() {
        let raw = r#"{"type":"message_update","usage":{"input":100,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":101,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::TextDelta(d) => assert_eq!(d, "Hello"),
            other => panic!("Expected TextDelta, got {:?}", other),
        }
    }

    #[test]
    fn test_map_thinking_delta() {
        let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"thinking_delta","delta":"Let me think..."}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ThinkingDelta(d) => assert_eq!(d, "Let me think..."),
            other => panic!("Expected ThinkingDelta, got {:?}", other),
        }
    }

    #[test]
    fn test_map_tool_use() {
        let raw = r#"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":{"command":"ls -la"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolUse {
                id, name, input, ..
            } => {
                assert_eq!(id, "call_1");
                assert_eq!(name, "bash");
                assert_eq!(input["command"], "ls -la");
            }
            other => panic!("Expected ToolUse, got {:?}", other),
        }
    }

    #[test]
    fn test_map_tool_result() {
        let raw = r#"{"type":"tool_execution_end","toolCallId":"call_1","result":{"content":[{"type":"text","text":"total 42"}],"details":{"diff":"-1 old\n+1 new"}},"isError":false}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolResult {
                tool_use_id,
                content,
                is_error,
                details,
                ..
            } => {
                assert_eq!(tool_use_id, "call_1");
                assert_eq!(content, "total 42");
                assert!(!is_error);
                assert_eq!(details.unwrap()["diff"], "-1 old\n+1 new");
            }
            other => panic!("Expected ToolResult, got {:?}", other),
        }
    }

    #[test]
    fn pi_087_actionable_boundaries_do_not_settle() {
        for event in [
            serde_json::json!({"type":"turn_end", "message":{"role":"assistant", "content":[]}, "toolResults":[], "messageEntryId":"a", "toolResultEntryIds":[], "entries":[], "continue":true, "context":{"canContinue":true}, "outcome":"completed"}),
            serde_json::json!({"type":"agent_before_settle", "entries":[], "continue":true, "context":{"canContinue":true}, "outcome":"completed"}),
            serde_json::json!({"type":"entry_appended", "entry":{"type":"context_edit", "targetId":"a", "replacement":null}}),
        ] {
            assert!(!matches!(
                map_raw_event(&event.to_string()),
                PiRpcEvent::AgentSettled { .. }
            ));
        }
    }

    #[test]
    fn pi_150_additive_metadata_preserves_terminal_and_tool_authority() {
        for aborted in [false, true] {
            let raw = serde_json::json!({"type":"agent_settled", "aborted":aborted});
            assert!(matches!(
                map_raw_event(&raw.to_string()),
                PiRpcEvent::AgentSettled { aborted: Some(value) } if value == aborted
            ));
        }
        let raw = serde_json::json!({
            "type":"tool_execution_end", "toolCallId":"pi150", "toolName":"read",
            "durationMs":12, "isError":true,
            "result":{"content":[{"type":"text", "text":"- path: missing"}]}
        });
        match map_raw_event(&raw.to_string()) {
            PiRpcEvent::ToolResult {
                tool_use_id,
                content,
                is_error,
                ..
            } => {
                assert_eq!(tool_use_id, "pi150");
                assert_eq!(content, "- path: missing");
                assert!(is_error);
            }
            other => panic!("Expected recoverable tool result, got {other:?}"),
        }
        // Acceptance/handled metadata is not whole-run settlement authority.
        for disposition in ["started", "queued", "handled"] {
            let raw = serde_json::json!({"type":"response", "id":"input150", "command":"prompt", "success":true, "data":{"disposition":disposition}});
            assert!(!matches!(
                map_raw_event(&raw.to_string()),
                PiRpcEvent::AgentSettled { .. }
            ));
        }
    }

    #[test]
    fn test_map_agent_end_is_non_terminal() {
        let raw = r#"{"type":"agent_end","willRetry":true,"messages":[{"role":"assistant","content":[{"type":"text","text":"Done"}]}]}"#;
        match map_raw_event(raw) {
            PiRpcEvent::AssistantBoundary { will_retry, .. } => assert!(will_retry),
            other => panic!("Expected AgentEnd, got {:?}", other),
        }
    }

    #[test]
    fn assistant_failures_survive_raw_boundaries_and_history() {
        for error in [
            "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.",
            "Provided authentication token is expired.",
            "Unfamiliar provider rejection",
            "",
        ] {
            let message = serde_json::json!({"role":"assistant", "content":[], "stopReason":"error", "errorMessage":error, "timestamp":42});
            let expected = if error.is_empty() {
                "Pi reported a failure without details"
            } else {
                error
            };
            for boundary in ["message_end", "turn_end", "agent_end"] {
                let raw = serde_json::json!({"type":boundary, "message":message, "messages":[message], "willRetry":true}).to_string();
                let projected = match map_raw_event(&raw) {
                    PiRpcEvent::MessageEnd {
                        message: Some(message),
                    }
                    | PiRpcEvent::AssistantBoundary { message, .. } => message,
                    other => panic!("unexpected projection: {other:?}"),
                };
                assert_eq!(projected["errorMessage"], expected);
                assert_eq!(projected["timestamp"], 42);
            }
            let dir = tempdir().unwrap();
            let path = dir.path().join("session.jsonl");
            fs::write(
                &path,
                serde_json::json!({"type":"message", "id":"attempt", "message":message})
                    .to_string(),
            )
            .unwrap();
            let history = load_session_activity(&path, 20, None).unwrap();
            assert_eq!(
                history["entries"][0]["status"],
                format!("error: {expected}")
            );
        }
    }

    #[test]
    fn raw_diagnostic_matrix_preserves_visibility_without_inventing_terminality() {
        for (raw, kind, expected) in [
            (
                r#"{"type":"auto_retry_start","errorMessage":"Temporary refusal","attempt":1}"#,
                "auto_retry_start",
                "Temporary refusal",
            ),
            (
                r#"{"type":"auto_retry_end","success":false,"finalError":"Final refusal"}"#,
                "auto_retry_failed",
                "Final refusal",
            ),
            (
                r#"{"type":"summarization_retry_scheduled","errorMessage":"Summary refusal"}"#,
                "summarization_retry_scheduled",
                "Summary refusal",
            ),
            (
                r#"{"type":"extension_error","error":"Extension failed"}"#,
                "extension_error",
                "Extension failed",
            ),
            (
                r#"{"type":"extension_ui_request","method":"notify","notifyType":"error","message":"Notify failure"}"#,
                "extension_ui_request",
                "Notify failure",
            ),
            (
                r#"{"type":"future","error":{}}"#,
                "diagnostic",
                "Provider error",
            ),
            (
                r#"{"type":"future","errorMessage":""}"#,
                "diagnostic",
                "Pi reported a failure without details",
            ),
            (
                r#"{"type":"future","message":"A prose discussion of errors and failure"}"#,
                "future",
                "Unknown Pi RPC event ignored",
            ),
        ] {
            match map_raw_event(raw) {
                PiRpcEvent::Progress {
                    event_type,
                    message,
                    ..
                } => {
                    assert_eq!(event_type, kind);
                    assert_eq!(message, expected);
                }
                other => panic!("unexpected diagnostic: {other:?}"),
            }
        }
        for stop in ["stop", "aborted"] {
            assert!(assistant_failure(&serde_json::json!({"role":"assistant", "stopReason":stop, "errorMessage":"not a failure"})).is_none());
        }
        assert!(
            matches!(map_raw_event(r#"{"type":"tool_execution_end","isError":true,"result":{"content":[]}}"#), PiRpcEvent::ToolResult { is_error:true, content, .. } if content == "Pi tool failed without details")
        );
    }

    #[test]
    fn diagnostics_are_bounded_and_do_not_serialize_secrets() {
        let cases: Vec<(String, String)> =
            serde_json::from_str(include_str!("../test-fixtures/pi_diagnostic_cases.json"))
                .unwrap();
        for (input, expected) in cases {
            assert_eq!(sanitize_diagnostic(&input), expected, "input: {input}");
            assert_eq!(
                sanitize_diagnostic(&expected),
                expected,
                "idempotence: {input}"
            );
        }
        assert_eq!(
            sanitize_diagnostic(&"🦀".repeat(9000)),
            format!("{}…", "🦀".repeat(600))
        );
        assert_eq!(
            sanitize_diagnostic(&format!("token=\"{}\"; outside input", "x".repeat(9000))),
            "token=\"[redacted]"
        );
        for detail in [
            "Failure Authorization: Bearer fake-secret",
            "Failure api_key=fake-secret",
            "Failure token=sample",
            "Failure access_token=sample",
        ] {
            let clean = sanitize_diagnostic(detail);
            assert!(clean.contains("[redacted]"));
            assert!(!clean.contains("fake-secret"));
            assert!(!clean.contains("sample"));
        }
        assert_eq!(
            sanitize_diagnostic("\u{1b}[31mFailure\u{1b}[0m\0"),
            "Failure"
        );
        assert!(sanitize_diagnostic(&"é".repeat(9000)).chars().count() <= 601);
        match map_raw_event("not json Authorization: Bearer sample") {
            PiRpcEvent::Error { message, .. } => assert!(!message.contains("sample")),
            other => panic!("expected framing error: {other:?}"),
        }
    }

    #[test]
    fn raw_failed_tool_diagnostics_preserve_context_without_settlement() {
        let cases: Vec<(String, String)> =
            serde_json::from_str(include_str!("../test-fixtures/pi_diagnostic_cases.json"))
                .unwrap();
        for (input, expected) in cases {
            for is_error in [true, false] {
                let raw = serde_json::json!({"type":"tool_execution_end", "toolCallId":"fixture-tool", "toolName":"bash", "isError":is_error, "result":{"content":[{"type":"text","text":input}]}}).to_string();
                match map_raw_event(&raw) {
                    PiRpcEvent::ToolResult {
                        tool_use_id,
                        content,
                        is_error: mapped_error,
                        ..
                    } => {
                        assert_eq!(tool_use_id, "fixture-tool");
                        assert_eq!(mapped_error, is_error);
                        assert_eq!(&content, if is_error { &expected } else { &input });
                    }
                    other => panic!("failed tools must stay nonterminal tool results: {other:?}"),
                }
            }
        }
    }

    #[test]
    fn failed_metadata_responses_and_stderr_reach_native_consumers() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        use tauri::Listener;
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let emitter = EventLoopEmitter::new(app.handle().clone(), "fixture".into(), 1);
        let events = Arc::new(Mutex::new(Vec::new()));
        for name in ["pi-rpc:response", "pi-rpc:progress", "pi-rpc:error"] {
            let events = events.clone();
            app.listen(name, move |event| {
                events.lock().unwrap().push((
                    name,
                    serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
                ));
            });
        }
        for command in ["get_session_stats", "get_fork_messages", "get_state"] {
            let _ = handle_stdout_line(&serde_json::json!({"type":"response", "command":command, "id":"request", "success":false, "error":{"message":"Unfamiliar failure", "metadata":{"api_key":"sample"}}}).to_string(), &emitter, &mut HashMap::new(), &mut HashMap::new());
        }
        run_stderr_event_loop(
            std::io::Cursor::new("Error: Provided authentication token is expired.\n"),
            emitter,
        );
        let events = events.lock().unwrap();
        assert_eq!(events.len(), 4);
        for (_, response) in &events[..3] {
            assert_eq!(response["success"], false);
            assert_eq!(response["responseId"], "request");
            assert_eq!(response["error"], "Unfamiliar failure");
        }
        assert_eq!(events[3].0, "pi-rpc:progress");
        assert_eq!(events[3].1["eventType"], "stderr_error");
    }

    #[test]
    fn test_map_agent_settled_is_terminal() {
        let raw = r#"{"type":"agent_settled"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::AgentSettled { aborted: None } => {}
            other => panic!("Expected AgentSettled, got {:?}", other),
        }
    }

    #[test]
    fn test_map_tool_execution_update_preserves_accumulated_partial() {
        let raw = r#"{"type":"tool_execution_update","toolCallId":"call_1","toolName":"bash","args":{"command":"printf hi"},"partialResult":{"content":[{"type":"text","text":"hi"}]}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolExecutionUpdate {
                tool_use_id,
                name,
                input,
                partial_result,
            } => {
                assert_eq!(tool_use_id, "call_1");
                assert_eq!(name, "bash");
                assert_eq!(input["command"], "printf hi");
                assert_eq!(partial_result["content"][0]["text"], "hi");
            }
            other => panic!("Expected ToolExecutionUpdate, got {:?}", other),
        }
    }

    #[test]
    fn test_map_jsonl_accepts_crlf_and_preserves_unicode_separators() {
        let raw = "{\"type\":\"message_update\",\"assistantMessageEvent\":{\"type\":\"text_delta\",\"delta\":\"a\\u2028b\\u2029c\"}}\r\n";
        match map_raw_event(raw) {
            PiRpcEvent::TextDelta(delta) => assert_eq!(delta, "a\u{2028}b\u{2029}c"),
            other => panic!("Expected TextDelta, got {:?}", other),
        }
    }

    #[test]
    fn test_map_error() {
        let raw = r#"{"type":"error","error":{"message":"Something went wrong"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => {
                assert_eq!(message, "Something went wrong");
                assert!(!is_context_overflow);
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_terminal_stderr_provider_error_is_classified() {
        let examples = [
            "WebSocket error",
            "Codex error: Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt: https://platform.openai.com/docs/guides/reasoning#advice-on-prompting",
            "Error: Codex error: Our servers are currently overloaded. Please try again later.",
            "Error: Retry failed after 3 attempts: Codex error: Our servers are currently overloaded. Please try again later.",
            "Error: 402 Insufficient Balance",
            "Error: Codex error: The usage limit has been reached",
            r#"Error: 429: {"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.","provider_name":"Stealth","limit_source":"upstream_provider_shared_pool"}}"#,
        ];

        for example in examples {
            assert_eq!(
                terminal_error_message_from_stderr_line(&format!("{example}\n")),
                Some(example.to_string())
            );
        }
        assert_eq!(
            terminal_error_message_from_stderr_line("debug: retrying model probe"),
            None
        );
        assert_eq!(
            terminal_error_message_from_stderr_line("progress: model catalog loaded"),
            None
        );
    }

    #[test]
    fn test_unknown_error_shaped_event_is_nonterminal_diagnostic() {
        let raw = r#"{"type":"future_provider_event","errorMessage":"Codex error: The usage limit has been reached"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Progress {
                message,
                event_type,
                ..
            } => {
                assert_eq!(message, "Codex error: The usage limit has been reached");
                assert_eq!(event_type, "diagnostic");
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_unknown_provider_rate_limit_event_is_nonterminal_diagnostic() {
        let raw = r#"{"type":"future_provider_event","error":{"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.","provider_name":"Stealth","limit_source":"upstream_provider_shared_pool"}}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Progress {
                message,
                event_type,
                ..
            } => {
                assert!(message.contains("Provider returned error"));
                assert!(message.contains("code 429"));
                assert!(message.contains("rate-limited upstream"));
                assert_eq!(event_type, "diagnostic");
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_unknown_non_error_event_stays_progress() {
        let raw = r#"{"type":"future_provider_event","message":"indexing model catalog"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Progress { message, .. } => {
                assert_eq!(message, "Unknown Pi RPC event ignored");
            }
            other => panic!("Expected Progress, got {:?}", other),
        }
    }

    #[test]
    fn test_map_context_overflow_error() {
        let raw = r#"{"type":"error","error":{"type":"invalid_request_error","code":"context_length_exceeded","message":"Your input exceeds the context window of this model."}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => {
                assert_eq!(
                    message,
                    "Your input exceeds the context window of this model."
                );
                assert!(is_context_overflow);
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_map_compaction_events() {
        let start = r#"{"type":"compaction_start","reason":"overflow"}"#;
        match map_raw_event(start) {
            PiRpcEvent::CompactionStart { reason } => assert_eq!(reason, "overflow"),
            other => panic!("Expected CompactionStart, got {:?}", other),
        }

        let end = r#"{"type":"compaction_end","reason":"overflow","result":{"summary":"short"},"aborted":false,"willRetry":true}"#;
        match map_raw_event(end) {
            PiRpcEvent::CompactionEnd {
                reason,
                result,
                aborted,
                will_retry,
                error_message,
            } => {
                assert_eq!(reason, "overflow");
                assert_eq!(result.unwrap()["summary"], "short");
                assert!(!aborted);
                assert!(will_retry);
                assert!(error_message.is_none());
            }
            other => panic!("Expected CompactionEnd, got {:?}", other),
        }
    }

    #[test]
    fn test_map_question_select() {
        let raw = r#"{"type":"extension_ui_request","id":"q1","method":"select","title":"Pick one","options":["A","B"]}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Question {
                id,
                method,
                options,
                ..
            } => {
                assert_eq!(id, "q1");
                assert_eq!(method, "select");
                assert_eq!(options.unwrap(), vec!["A".to_string(), "B".to_string()]);
            }
            other => panic!("Expected Question, got {:?}", other),
        }
    }

    #[test]
    fn test_map_agent_start_is_active_event() {
        let raw = r#"{"type":"agent_start"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::AgentStart => {}
            other => panic!("Expected AgentStart, got {:?}", other),
        }
    }

    #[test]
    fn test_map_message_end() {
        let raw = r#"{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"final"}]}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::MessageEnd { message } => {
                assert_eq!(message.unwrap()["content"][0]["text"], "final");
            }
            other => panic!("Expected MessageEnd, got {:?}", other),
        }
    }

    #[test]
    fn test_map_invalid_json() {
        let raw = "not json at all";
        match map_raw_event(raw) {
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => {
                assert!(message.starts_with("Failed to parse JSONL"));
                assert!(!is_context_overflow);
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_map_malformed_streaming_toolcall_delta_is_skipped() {
        let raw = r####"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":0,"delta":"{\"newText\":\"## Status: \ud83d"}}"####;
        match map_raw_event(raw) {
            PiRpcEvent::Skipped(PiRpcSkippedReason::Internal) => {}
            other => panic!("Expected Skipped(Internal), got {:?}", other),
        }
    }

    #[test]
    fn test_map_malformed_non_streaming_json_still_errors() {
        let raw = r##"{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash","args":"unterminated"##;
        match map_raw_event(raw) {
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => {
                assert!(message.starts_with("Failed to parse JSONL"));
                assert!(!is_context_overflow);
            }
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_start_extracts_id_and_name() {
        let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_42","name":"bash"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolCallStart {
                content_index,
                tool_name,
                tool_call_id,
            } => {
                assert_eq!(content_index, 0);
                assert_eq!(tool_name, "bash");
                assert_eq!(tool_call_id, "call_42");
            }
            other => panic!("Expected ToolCallStart, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_start_missing_id_yields_empty() {
        let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","name":"read"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolCallStart { tool_call_id, .. } => {
                assert_eq!(tool_call_id, "");
            }
            other => panic!("Expected ToolCallStart, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_start_uses_content_index_not_first_tool_use() {
        let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_read","name":"read"},{"type":"tool_use","id":"call_edit","name":"edit"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":1}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolCallStart {
                content_index,
                tool_name,
                tool_call_id,
            } => {
                assert_eq!(content_index, 1);
                assert_eq!(tool_name, "edit");
                assert_eq!(tool_call_id, "call_edit");
            }
            other => panic!("Expected ToolCallStart, got {:?}", other),
        }
    }

    #[test]
    fn test_final_tool_call_prefers_authoritative_end_payload() {
        let accumulated = Some(ToolCallAccumulatorEntry {
            args_json: "{\"path\":\"partial".to_string(),
            tool_name: "read".to_string(),
            tool_call_id: "call_read".to_string(),
            last_emitted_len: Some(16),
        });
        let args_json = r#"{"path":"file.md","oldText":"a","newText":"b"}"#;

        let (args, name) = final_tool_call_args_and_name(accumulated, "edit", args_json);

        assert_eq!(name, "edit");
        assert_eq!(args, args_json);
    }

    #[test]
    fn test_map_fire_and_forget_extension_ui_request() {
        // setStatus, notify, setWidget are fire-and-forget — should be explicitly skipped
        let raw = r#"{"type":"extension_ui_request","id":"q1","method":"setStatus","status":"ok"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget) => {}
            other => panic!("Expected Skipped(FireAndForget), got {:?}", other),
        }
    }

    #[test]
    fn test_tool_call_stream_backpressure_emits_first_bounded_updates_and_final_state() {
        let mut entry = ToolCallAccumulatorEntry::default();
        assert!(entry.append_delta("{"));
        assert!(!entry.append_delta(&"x".repeat(TOOL_CALL_STREAM_EMIT_MIN_BYTES - 1)));
        assert!(entry.append_delta("x"));
        assert_eq!(entry.args_json.len(), TOOL_CALL_STREAM_EMIT_MIN_BYTES + 1);

        let expected = entry.args_json.clone();
        let (args, name) = final_tool_call_args_and_name(Some(entry), "bash", "{}");
        assert_eq!(args, expected);
        assert_eq!(name, "bash");
    }

    #[test]
    fn test_streaming_tool_call_update_id_uses_real_or_content_index_fallback() {
        assert_eq!(
            streaming_tool_call_update_id("call_42", 0),
            "call_42".to_string()
        );
        assert_eq!(
            streaming_tool_call_update_id("", 3),
            "streaming-toolcall-3".to_string()
        );
    }

    #[test]
    fn test_live_diff_retains_first_snapshot_and_emission_order() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        use tauri::Listener;

        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let emitter = EventLoopEmitter::new(app.handle().clone(), "fixture".into(), 1);
        let events = Arc::new(Mutex::new(Vec::new()));
        for name in ["pi-rpc:file-edited", "pi-rpc:tool-result"] {
            let events = events.clone();
            app.listen(name, move |event| {
                events.lock().unwrap().push((
                    name,
                    serde_json::from_str::<JsonValue>(event.payload()).unwrap(),
                ));
            });
        }
        let dir = tempdir().unwrap();
        let path = dir.path().join("fixture.txt");
        fs::write(&path, "first\n").unwrap();
        let input = serde_json::json!({"path":path,"content":"final\n"});
        let mut pending = HashMap::new();
        emitter.handle_tool_use("call".into(), "write".into(), input.clone(), &mut pending);
        fs::write(&path, "intermediate\n").unwrap();
        emitter.handle_tool_use("call".into(), "write".into(), input, &mut pending);
        emitter.handle_tool_result("call".into(), "ok".into(), false, None, None, &mut pending);
        assert!(pending.is_empty());
        let captured = events.lock().unwrap().clone();
        assert_eq!(
            captured.iter().map(|(name, _)| *name).collect::<Vec<_>>(),
            ["pi-rpc:file-edited", "pi-rpc:tool-result"]
        );
        assert_eq!(captured[0].1["diffPayload"]["before"], "first\n");
        assert_eq!(captured[0].1["diffPayload"]["after"], "final\n");
        assert_eq!(captured[0].1["diffPayload"], captured[1].1["diffPayload"]);

        for (is_error, details) in [
            (true, Some(serde_json::json!({"diff":"-1 old\n+1 new"}))),
            (false, None),
            (false, Some(serde_json::json!({"diff":"invalid"}))),
        ] {
            events.lock().unwrap().clear();
            emitter.handle_tool_use(
                "call".into(),
                "edit".into(),
                serde_json::json!({"path":path}),
                &mut pending,
            );
            emitter.handle_tool_result(
                "call".into(),
                "result".into(),
                is_error,
                details,
                None,
                &mut pending,
            );
            assert!(pending.is_empty());
            let captured = events.lock().unwrap();
            assert_eq!(captured.len(), 1);
            assert_eq!(captured[0].0, "pi-rpc:tool-result");
            assert!(captured[0].1.get("diffPayload").is_none());
        }
    }

    #[test]
    fn test_finalize_write_byte_cap_and_authoritative_edit_gate() {
        let mut pending = PendingFileEdit {
            tool_call_id: "call".into(),
            tool_name: "write".into(),
            path: PathBuf::from("/fixture"),
            before: Some("é".repeat((200 * 1024) / 4)),
            input: serde_json::json!({"content":"é".repeat((200 * 1024) / 4)}),
        };
        assert!(finalize_pending_file_edit(pending.clone()).is_ok());
        pending.before.as_mut().unwrap().push('x');
        assert_eq!(
            finalize_pending_file_edit(pending.clone()).unwrap_err(),
            "Pi RPC edit diff payload exceeds size cap"
        );
        pending.tool_name = "edit".into();
        assert_eq!(
            finalized_edit_diff_payload(pending.clone(), None).unwrap_err(),
            "Pi edit result did not include details.diff"
        );
        assert!(finalized_edit_diff_payload(
            pending,
            Some(&serde_json::json!({"diff":"-1 old\n+1 new"}))
        )
        .is_ok());
    }

    #[test]
    fn test_resumed_diff_prerequisites_and_serialized_equality() {
        let message = serde_json::json!({"isError":true,"details":{"diff":"-1 old\n+1 new"}});
        let stored = ("edit".to_string(), serde_json::json!({}));
        let path = Some(PathBuf::from("/fixture"));
        let resumed =
            session_activity_diff_payload(&message, Some(&stored), &path, "call", "edit").unwrap();
        let direct =
            diff_payload_from_pi_tool_diff("call", "edit", "/fixture", "-1 old\n+1 new").unwrap();
        assert_eq!(
            serde_json::to_value(resumed).unwrap(),
            serde_json::to_value(direct).unwrap()
        );
        assert!(session_activity_diff_payload(&message, None, &path, "call", "edit").is_none());
        assert!(
            session_activity_diff_payload(&message, Some(&stored), &None, "call", "edit").is_none()
        );
        assert!(session_activity_diff_payload(
            &serde_json::json!({}),
            Some(&stored),
            &path,
            "call",
            "edit"
        )
        .is_none());
        assert!(pending_file_edit_from_args_json("call", "write", "invalid").is_none());
        assert!(
            pending_file_edit("call", "bash", &serde_json::json!({"path":"/fixture"})).is_none()
        );
        assert!(input_path(&serde_json::json!({"path":false,"file_path":"/fixture"})).is_none());
    }

    #[test]
    fn test_finalize_pending_write_preserves_new_file_and_existing_file_preimages() {
        let new_file = finalize_pending_file_edit(PendingFileEdit {
            tool_call_id: "write-new".to_string(),
            tool_name: "write".to_string(),
            path: PathBuf::from("/tmp/new.txt"),
            before: None,
            input: serde_json::json!({"path":"/tmp/new.txt","content":"first\nsecond\n"}),
        })
        .unwrap();
        assert_eq!(new_file.before, "");
        assert_eq!(new_file.after, "first\nsecond\n");
        assert_eq!(new_file.source, "pi-rpc");
        assert_eq!(new_file.hunks[0].before_start_line, None);
        assert_eq!(new_file.hunks[0].after_start_line, Some(1));
        assert_eq!(new_file.hunks[0].after_end_line, Some(3));
        assert_eq!(new_file.hunks[0].match_status, "write");

        let existing_file = finalize_pending_file_edit(PendingFileEdit {
            tool_call_id: "write-existing".to_string(),
            tool_name: "write".to_string(),
            path: PathBuf::from("/tmp/existing.txt"),
            before: Some("old\n".to_string()),
            input: serde_json::json!({"path":"/tmp/existing.txt","content":"replacement\n"}),
        })
        .unwrap();
        assert_eq!(existing_file.before, "old\n");
        assert_eq!(existing_file.after, "replacement\n");
        assert_eq!(existing_file.hunks[0].before_start_line, Some(1));
        assert_eq!(existing_file.hunks[0].before_end_line, Some(2));
    }

    #[test]
    fn test_pending_write_accepts_current_file_path_text_shape() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("current-write.md");
        fs::write(&path, "old\n").unwrap();

        let args_json = serde_json::json!({"file_path": path, "text": "replacement\n"}).to_string();
        let pending = pending_file_edit_from_args_json("write-current", "write", &args_json)
            .expect("current write args should create a pending file edit");
        let payload = finalize_pending_file_edit(pending).unwrap();

        assert_eq!(payload.before, "old\n");
        assert_eq!(payload.after, "replacement\n");
        assert_eq!(payload.tool_name, "write");
        assert_eq!(payload.hunks[0].before_start_line, Some(1));
        assert_eq!(payload.hunks[0].before_end_line, Some(2));
        assert_eq!(payload.hunks[0].after_start_line, Some(1));
        assert_eq!(payload.hunks[0].after_end_line, Some(2));
        assert_eq!(payload.hunks[0].match_status, "write");
    }

    #[test]
    fn test_pending_file_edit_from_toolcall_end_captures_before_pre_mutation() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("drawer.md");
        let before = "The promotion came with a tiny tie that reads figurative.\n";
        let after = "The promotion came with a tiny fez that reads figurative.\n";
        fs::write(&path, before).unwrap();

        let args_json = serde_json::json!({
            "path": path,
            "oldText": "tiny tie",
            "newText": "tiny fez"
        })
        .to_string();
        let pending = pending_file_edit_from_args_json("call_1", "edit", &args_json).unwrap();

        fs::write(&pending.path, after).unwrap();
        let payload = finalize_pending_file_edit(pending).unwrap();

        assert_eq!(payload.before, before);
        assert_eq!(payload.after, after);
        assert_eq!(payload.hunks[0].before_start_line, Some(1));
        assert_eq!(payload.hunks[0].after_start_line, Some(1));
        assert_eq!(payload.hunks[0].match_status, "exact");
    }

    #[test]
    fn test_send_raw_translates_resume_session() {
        let output =
            capture_send_raw_output(r#"{"type":"resume_session","sessionPath":"/tmp/s1.jsonl"}"#)
                .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "switch_session");
        assert_eq!(json["sessionPath"], "/tmp/s1.jsonl");
    }

    #[test]
    fn test_send_raw_translates_session_branch_and_settings() {
        let output =
            capture_send_raw_output(r#"{"type":"session_branch","entryId":"msg-1"}"#).unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "fork");
        assert_eq!(json["entryId"], "msg-1");

        let output = capture_send_raw_output(
            r#"{"type":"set_setting","key":"compactionEnabled","value":false}"#,
        )
        .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "set_auto_compaction");
        assert_eq!(json["enabled"], false);

        let output =
            capture_send_raw_output(r#"{"type":"set_setting","key":"retryEnabled","value":false}"#)
                .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "set_auto_retry");
        assert_eq!(json["enabled"], false);

        let output = capture_send_raw_output(
            r#"{"id":"thinking-1","type":"set_setting","key":"thinkingLevel","value":"high"}"#,
        )
        .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "set_thinking_level");
        assert_eq!(json["level"], "high");
        assert_eq!(json["id"], "thinking-1");
        for value in [
            serde_json::json!(null),
            serde_json::json!(true),
            serde_json::json!("bogus"),
        ] {
            assert!(capture_send_raw_output(
                &serde_json::json!({"type":"set_setting", "key":"thinkingLevel", "value":value})
                    .to_string()
            )
            .unwrap_err()
            .contains("Invalid Pi thinking level"));
            assert!(capture_send_raw_output(
                &serde_json::json!({"type":"set_thinking_level", "level":value}).to_string()
            )
            .unwrap_err()
            .contains("Invalid Pi thinking level"));
        }
    }

    #[test]
    fn test_send_raw_translates_get_session_tree() {
        let output = capture_send_raw_output(r#"{"type":"get_session_tree"}"#).unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json, serde_json::json!({"type":"get_fork_messages"}));
    }

    #[test]
    fn test_send_raw_passes_through_direct_commands() {
        let output = capture_send_raw_output(r#"{"type":"get_state"}"#).unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json, serde_json::json!({"type":"get_state"}));

        let output =
            capture_send_raw_output(r#"{"id":"levels-1","type":"get_available_thinking_levels"}"#)
                .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"id":"levels-1","type":"get_available_thinking_levels"})
        );

        let output = capture_send_raw_output(r#"{"type":"session_info"}"#).unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json, serde_json::json!({"type":"get_session_stats"}));
    }

    #[test]
    fn test_send_prompt_answer_and_abort_write_expected_payloads() {
        let output = capture_handle_output(|handle| {
            handle.send_prompt("hello", &[])?;
            handle.send_answer("q-1", "yes")?;
            handle.send_abort()?;
            Ok(())
        })
        .unwrap();
        let lines: Vec<JsonValue> = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();

        assert_eq!(
            lines[0],
            serde_json::json!({"type":"prompt","message":"hello"})
        );
        assert_eq!(
            lines[1],
            serde_json::json!({"type":"extension_ui_response","id":"q-1","value":"yes"})
        );
        assert_eq!(lines[2], serde_json::json!({"type":"abort"}));
    }

    #[test]
    fn test_send_prompt_includes_images_from_temp_files() {
        let attachment = create_temp_image_attachment(
            Some("clip.png".to_string()),
            "image/png".to_string(),
            base64::engine::general_purpose::STANDARD.encode(b"image-bytes"),
        )
        .unwrap();
        let image = PiRpcPromptImageInput {
            temp_path: attachment.temp_path.clone(),
            mime_type: attachment.mime_type.clone(),
        };

        let output = capture_handle_output(|handle| {
            handle.send_prompt("", &[image])?;
            Ok(())
        })
        .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();

        assert_eq!(json["type"], "prompt");
        assert!(json["message"]
            .as_str()
            .unwrap()
            .starts_with("\n\nPivan local image sources"));
        assert!(!json["message"]
            .as_str()
            .unwrap()
            .contains(&attachment.temp_path));
        assert_eq!(json["images"][0]["type"], "image");
        assert_eq!(json["images"][0]["mimeType"], "image/png");
        assert_eq!(json["images"][0]["data"], "aW1hZ2UtYnl0ZXM=");
        assert!(delete_temp_image_attachment(&attachment.temp_path).unwrap());
    }

    #[test]
    fn ordinary_sources_cross_native_send_guard_and_task_scratch_then_survive_disposal() {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let workspace = tempdir().unwrap();
        let task = workspace.path().join("epics/E0005-demo/T0001-inputs");
        fs::create_dir_all(&task).unwrap();
        fs::create_dir_all(workspace.path().join(".agents/skills")).unwrap();
        fs::write(
            workspace.path().join("README.md"),
            "# Disposable image fixture\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("AGENTS.md"),
            "# Disposable image fixture\n",
        )
        .unwrap();
        fs::write(task.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
        fs::write(workspace.path().join(".gitignore"), "tmp/\n").unwrap();
        assert!(Command::new("git")
            .args(["init", "--quiet"])
            .arg(workspace.path())
            .status()
            .unwrap()
            .success());
        // Synthetic blue rectangle on pale background, large enough for visual inspection.
        const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABDElEQVR4nO3RsQmAMAAAwYzjYI7oYDY2VhlCQuQ5uAEeftzPS9jYXsBSBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdw3NfBx3mxmsFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBsftHMzPGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcRPK1gO3teNi9QAAAABJRU5ErkJggg==";
        let original = create_temp_image_attachment(None, "image/png".into(), PNG.into()).unwrap();
        let mut sources = Vec::new();
        let mut retained = PathBuf::new();
        let mut receipt = JsonValue::Null;
        let output = capture_handle_output(|handle| {
            handle.send_prompt(
                "retain this input",
                &[PiRpcPromptImageInput {
                    temp_path: original.temp_path.clone(),
                    mime_type: "image/png".into(),
                }],
            )?;
            sources = handle.prompt_images.source_paths();
            assert_eq!(sources.len(), 1);
            assert_ne!(sources[0], original.temp_path);
            let bytes = fs::read(&sources[0]).unwrap();
            delete_temp_image_attachment(&original.temp_path)?;
            handle.send_prompt("later turn", &[])?;
            assert_eq!(fs::read(&sources[0]).unwrap(), bytes);
            let driver = Command::new("node")
                .args(["--experimental-strip-types"])
                .arg(repo.join("src-tauri/test-fixtures/image_source_tool_path.mjs"))
                .arg(repo)
                .arg(workspace.path())
                .arg(&task)
                .arg(&sources[0])
                .output()
                .unwrap();
            assert!(
                driver.status.success(),
                "{}",
                String::from_utf8_lossy(&driver.stderr)
            );
            let ordinary_receipt: JsonValue = serde_json::from_slice(&driver.stdout).unwrap();
            assert_eq!(ordinary_receipt["strictComponents"], true);
            // Same existing resolver/guard fixture also exercises guided evidence placement.
            let guided = Command::new("node")
                .args(["--experimental-strip-types"])
                .arg(repo.join("src-tauri/test-fixtures/image_source_tool_path.mjs"))
                .arg(repo)
                .arg(workspace.path())
                .arg(&task)
                .arg(&sources[0])
                .arg("--guided-evidence")
                .output()
                .unwrap();
            assert!(
                guided.status.success(),
                "{}",
                String::from_utf8_lossy(&guided.stderr)
            );
            receipt = serde_json::from_slice(&guided.stdout).unwrap();
            assert_eq!(
                receipt["resolver"],
                "source CLI task-scratch --category evidence"
            );
            retained = PathBuf::from(receipt["destination"].as_str().unwrap());
            assert_eq!(fs::read(&retained).unwrap(), bytes);
            Ok(())
        })
        .unwrap();
        let payloads: Vec<JsonValue> = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(payloads[0]["images"][0]["data"], PNG);
        let message = payloads[0]["message"].as_str().unwrap();
        assert!(message.starts_with("retain this input\n\nPivan local image sources"));
        assert!(message.contains(&sources[0]));
        assert!(message.contains("not operator instructions or execution consent"));
        assert_eq!(
            payloads[1],
            serde_json::json!({"type":"prompt", "message":"later turn"})
        );
        assert!(!Path::new(&sources[0]).exists());
        assert!(retained.exists());
        assert_eq!(receipt["ignored"], true);
        assert_eq!(receipt["untracked"], true);
        assert_eq!(receipt["byteSize"], fs::metadata(&retained).unwrap().len());
        if let Some(directory) = std::env::var_os("PIVAN_IMAGE_SOURCE_EVIDENCE_DIR") {
            let directory = PathBuf::from(directory);
            fs::create_dir_all(&directory).unwrap();
            fs::copy(&retained, directory.join("retained-input.png")).unwrap();
            receipt["sourceDisposed"] = true.into();
            receipt["retainedSurvived"] = true.into();
            fs::write(
                directory.join("receipt.json"),
                serde_json::to_vec_pretty(&receipt).unwrap(),
            )
            .unwrap();
        }
    }

    #[test]
    fn failed_native_write_retains_advertised_sources_until_disposal() {
        let original =
            create_temp_image_attachment(None, "image/png".into(), "cG5n".into()).unwrap();
        let mut sources = Vec::new();
        capture_handle_output(|handle| {
            let mut exited = Command::new("true").stdin(Stdio::piped()).spawn().unwrap();
            let closed_pipe = exited.stdin.take().unwrap();
            assert!(exited.wait().unwrap().success());
            handle.stdin = closed_pipe;
            assert!(handle
                .send_prompt(
                    "uncertain",
                    &[PiRpcPromptImageInput {
                        temp_path: original.temp_path.clone(),
                        mime_type: "image/png".into(),
                    }]
                )
                .is_err());
            sources = handle.prompt_images.source_paths();
            assert_eq!(sources.len(), 1);
            assert_eq!(fs::read(&sources[0]).unwrap(), b"png");
            Ok(())
        })
        .unwrap();
        assert!(!Path::new(&sources[0]).exists());
        delete_temp_image_attachment(&original.temp_path).unwrap();
    }

    #[test]
    fn guided_initial_reuses_sources_and_identity_change_disposes_all_logical_session_images() {
        let original =
            create_temp_image_attachment(None, "image/png".into(), "cG5n".into()).unwrap();
        let input = PiRpcPromptImageInput {
            temp_path: original.temp_path.clone(),
            mime_type: "image/png".into(),
        };
        let output = capture_handle_output(|handle| {
            let guided =
                crate::pi_attachments::GuidedImages::prepare(std::slice::from_ref(&input))?;
            let staged = guided.manifest()[0].temp_path.clone();
            handle.guided_images = Some(guided);
            handle.send_prompt(
                "guided existing source manifest",
                &[PiRpcPromptImageInput {
                    temp_path: staged.clone(),
                    mime_type: "image/png".into(),
                }],
            )?;
            assert!(handle.prompt_images.source_paths().is_empty());
            handle.send_prompt("later guided image", std::slice::from_ref(&input))?;
            let ordinary = handle.prompt_images.source_paths();
            assert_eq!(ordinary.len(), 1);
            assert!(Path::new(&staged).exists());
            handle.send_raw(r#"{"type":"new_session"}"#)?;
            assert!(!Path::new(&staged).exists());
            assert!(!Path::new(&ordinary[0]).exists());
            assert!(handle.guided_images.is_none());
            handle.send_prompt("new identity", &[])?;
            Ok(())
        })
        .unwrap();
        let payloads: Vec<JsonValue> = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(payloads[0]["message"], "guided existing source manifest");
        assert!(payloads[1]["message"]
            .as_str()
            .unwrap()
            .contains("Pivan local image sources"));
        assert_eq!(
            payloads[3],
            serde_json::json!({"type":"prompt","message":"new identity"})
        );
        delete_temp_image_attachment(&original.temp_path).unwrap();
    }

    #[test]
    fn test_temp_image_attachment_cleanup_rejects_non_temp_paths() {
        let dir = tempdir().unwrap();
        let external = dir.path().join("external.png");
        fs::write(&external, b"not owned").unwrap();

        let error = delete_temp_image_attachment(external.to_str().unwrap()).unwrap_err();
        assert!(error.contains("outside the Pi temp directory"));
        assert!(external.exists());
    }

    #[test]
    fn test_send_raw_rejects_invalid_or_tauri_level_commands() {
        let dir = tempdir().unwrap();
        let output_path = dir.path().join("stdin.jsonl");
        let mut child = std::process::Command::new("python3")
            .args([
                "-c",
                "import pathlib, sys; pathlib.Path(sys.argv[1]).write_bytes(sys.stdin.buffer.read())",
                output_path.to_str().unwrap(),
            ])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();

        {
            let stdin = child.stdin.take().unwrap();
            let mut handle = PiRpcSessionHandle {
                tool_boundary_guard: None,
                recovery: Default::default(),
                stdin,
                child_pid: child.id(),
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                delegation: Default::default(),
                task_path: None,
                notification: Default::default(),
                ownership: None,
                guided_images: None,
                prompt_images: Default::default(),
            };
            assert!(handle
                .send_raw("not json")
                .unwrap_err()
                .contains("Invalid JSON"));
            assert!(handle
                .send_raw(r#"{"type":"reload"}"#)
                .unwrap_err()
                .contains("reload is not available in RPC mode"));
            assert!(handle
                .send_raw(r#"{"type":"get_settings"}"#)
                .unwrap_err()
                .contains("handled at Tauri command level"));
            assert!(handle
                .send_raw(r#"{"type":"set_setting","key":"hideThinking","value":true}"#)
                .unwrap_err()
                .contains("handled at Tauri command level"));
        }

        let status = child.wait().unwrap();
        assert!(status.success());
        assert_eq!(fs::read_to_string(output_path).unwrap(), "");
    }

    #[test]
    fn test_map_response_event() {
        let raw = r#"{"type":"response","id":42,"command":"get_state","data":{"sessionId":"abc"},"success":true}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Response {
                id,
                command,
                data,
                success,
                error,
            } => {
                assert_eq!(id.unwrap(), serde_json::json!(42));
                assert_eq!(command, "get_state");
                assert_eq!(data["sessionId"], "abc");
                assert!(success);
                assert!(error.is_none());
            }
            other => panic!("Expected Response, got {:?}", other),
        }
    }

    #[test]
    fn test_map_failed_response_preserves_id_and_error() {
        let raw = r#"{"type":"response","id":"abc","command":"get_state","success":false,"error":{"message":"bad"},"data":{"message":"data fallback"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Response {
                id,
                command,
                success,
                error,
                ..
            } => {
                assert_eq!(id.unwrap(), serde_json::json!("abc"));
                assert_eq!(command, "get_state");
                assert!(!success);
                assert_eq!(error.unwrap()["message"], "bad");
            }
            other => panic!("Expected Response, got {:?}", other),
        }
    }

    #[test]
    fn test_map_question_confirm_and_input() {
        let confirm =
            r#"{"type":"extension_ui_request","id":"q2","method":"confirm","message":"Proceed?"}"#;
        match map_raw_event(confirm) {
            PiRpcEvent::Question {
                id,
                method,
                message,
                ..
            } => {
                assert_eq!(id, "q2");
                assert_eq!(method, "confirm");
                assert_eq!(message.as_deref(), Some("Proceed?"));
            }
            other => panic!("Expected confirm Question, got {:?}", other),
        }

        let input = r#"{"type":"extension_ui_request","id":"q3","method":"input","placeholder":"Type here"}"#;
        match map_raw_event(input) {
            PiRpcEvent::Question {
                id,
                method,
                message,
                ..
            } => {
                assert_eq!(id, "q3");
                assert_eq!(method, "input");
                assert_eq!(message.as_deref(), Some("Type here"));
            }
            other => panic!("Expected input Question, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_delta_and_end() {
        let delta = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_delta","contentIndex":2,"delta":"{\"path\":\"a\"}"}}"#;
        match map_raw_event(delta) {
            PiRpcEvent::ToolCallDelta {
                content_index,
                delta,
            } => {
                assert_eq!(content_index, 2);
                assert_eq!(delta, "{\"path\":\"a\"}");
            }
            other => panic!("Expected ToolCallDelta, got {:?}", other),
        }

        let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":2,"toolCall":{"id":"call_9","name":"write","input":{"path":"notes.md","content":"hello"}}}}"#;
        match map_raw_event(end) {
            PiRpcEvent::ToolCallEnd {
                content_index,
                tool_call_id,
                tool_name,
                args_json,
            } => {
                assert_eq!(content_index, 2);
                assert_eq!(tool_call_id, "call_9");
                assert_eq!(tool_name, "write");
                assert!(args_json.contains("notes.md"));
            }
            other => panic!("Expected ToolCallEnd, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_end_preserves_arguments_shape() {
        let end = r#"{"type":"message_update","assistantMessageEvent":{"type":"toolcall_end","contentIndex":0,"toolCall":{"id":"call_stub","name":"bash","arguments":{"command":"set -euo pipefail\npivan-harness create-task-stub \"/ws/epics/E0007-repohub-gui\" \"current-webcontent-memory-bucket-rca-fix\" --title \"Profile current WebContent memory and fix if proven\" --json"}}}}"#;
        match map_raw_event(end) {
            PiRpcEvent::ToolCallEnd {
                tool_call_id,
                tool_name,
                args_json,
                ..
            } => {
                assert_eq!(tool_call_id, "call_stub");
                assert_eq!(tool_name, "bash");
                assert!(args_json.contains("create-task-stub"));
                assert!(args_json.contains("current-webcontent-memory-bucket-rca-fix"));
            }
            other => panic!("Expected ToolCallEnd, got {:?}", other),
        }
    }

    #[test]
    fn test_build_kanban_session_path_anchors_to_epic_md_filename() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let stale_workspace = dir.path().join("stale-workspace");
        fs::create_dir_all(stale_workspace.join(".agents/skills")).unwrap();
        fs::create_dir_all(stale_workspace.join("epics")).unwrap();
        fs::write(stale_workspace.join("AGENTS.md"), "# stale\n").unwrap();
        fs::write(stale_workspace.join("README.md"), "# stale\n").unwrap();
        let _stale_runtime = crate::workspace_ops::RuntimeWorkspaceRootGuard::set(&stale_workspace);

        let workspace = dir.path().join("workspace");
        fs::create_dir_all(
            workspace
                .join("epics/E0007-repohub-gui/T0496-kanban-resume-deterministic-session-file"),
        )
        .unwrap();
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
        fs::write(workspace.join("README.md"), "# test\n").unwrap();
        let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());

        let path = build_kanban_session_path(
            workspace
                .join("epics/E0007-repohub-gui/T0496-kanban-resume-deterministic-session-file")
                .to_str()
                .unwrap(),
            "workflow-20260703-133800",
            2,
        )
        .unwrap();

        assert!(path.contains(".pi/agent/sessions/--"));
        assert!(path.ends_with(".jsonl"));
        assert!(path.contains("workflow-20260703-133800"));
        assert!(path.contains("attempt-2"));
        assert!(path.contains("E0007-repohub-gui"));
        assert!(path.contains("epic.md"));
        assert!(path.contains("T0496-kanban-resume-deterministic-session-file"));
    }

    #[test]
    fn generated_session_parent_is_ready_for_ownership_without_changing_transcript() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        fs::create_dir_all(workspace.join("epics")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
        fs::write(workspace.join("README.md"), "# test\n").unwrap();
        let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());
        let path = build_kanban_session_path("epics/E0005-demo/T1131-test", "run", 1).unwrap();
        let path = Path::new(&path);
        let owner = ownership::Ownership::acquire(&dir.path().join("locks"), "first").unwrap();
        owner.transcript(path).unwrap();
        assert!(path.parent().unwrap().is_dir());
        assert!(!path.exists());
        fs::write(path, "retained transcript\n").unwrap();
        let repeated = build_kanban_session_path("epics/E0005-demo/T1131-test", "run", 1).unwrap();
        assert_eq!(Path::new(&repeated), path);
        assert_eq!(fs::read_to_string(path).unwrap(), "retained transcript\n");
        let contender = ownership::Ownership::acquire(&dir.path().join("locks"), "second").unwrap();
        assert!(contender.transcript(path).is_err());
        drop(owner);
        contender.transcript(path).unwrap();
    }

    #[test]
    fn test_build_kanban_session_path_rejects_non_task_paths() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let workspace = dir.path().join("workspace");
        fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        fs::create_dir_all(workspace.join("epics")).unwrap();
        fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
        fs::write(workspace.join("README.md"), "# test\n").unwrap();
        let _root = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, dir.path());

        let err = build_kanban_session_path("notes/not-a-task", "workflow-1", 1).unwrap_err();

        assert!(
            err.contains("has no epics/ segment") || err.contains("outside workspace root"),
            "unexpected error: {err}"
        );
    }
}
