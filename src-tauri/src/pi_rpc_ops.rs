use crate::app_paths::{pivan_app_support_dir, pivan_repositories_root, pivan_worktrees_root};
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
const PIVAN_TOOL_PROMPT_WORDING_FILE: &str = "pivanToolPromptWording.ts";
const PIVAN_TOOL_PROMPT_WORDING_SOURCE: &str =
    include_str!("../../src/piExtensions/pivanToolPromptWording.ts");
const QUESTIONNAIRE_CLARIFICATION: &str =
    include_str!("../harness-prompts/questionnaire-clarification.md");
const BOUNDARY_ASSETS: &[(&str, &str)] = &[
    (
        "toolBoundaryRoots.ts",
        include_str!("../../src/piExtensions/toolBoundaryRoots.ts"),
    ),
    (
        "toolBoundaryProtected.ts",
        include_str!("../../src/piExtensions/toolBoundaryProtected.ts"),
    ),
    (
        "toolBoundaryBaseline.ts",
        include_str!("../../src/piExtensions/toolBoundaryBaseline.ts"),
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
        "toolBoundaryPolicy.ts",
        include_str!("../../src/piExtensions/toolBoundaryPolicy.ts"),
    ),
    (
        "bashReadInference.ts",
        include_str!("../../src/piExtensions/bashReadInference.ts"),
    ),
    (
        "bashReadEstimate.ts",
        include_str!("../../src/piExtensions/bashReadEstimate.ts"),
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
        self.send_prompt_with_id(message, images, None, None)
    }

    pub(crate) fn send_prompt_with_id(
        &mut self,
        message: &str,
        images: &[PiRpcPromptImageInput],
        request_id: Option<&str>,
        streaming_behavior: Option<&str>,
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
        // Only a run in progress needs this; an idle prompt keeps its exact wire shape.
        if let Some(behavior) = streaming_behavior {
            payload["streamingBehavior"] = serde_json::Value::String(behavior.to_string());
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
        if let Some(channel) = &self.successor_channel {
            // Missing/corrupt handoff evidence is fail-closed for launch, not for cancellation.
            let _ = crate::task_successor::settle(channel, None, true);
        }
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
        let encoded = commands::encode(self.json, &self.value)?;
        // Invalidate stale recovery and register correlation before a fast child can reply.
        // Never hold recovery across pipe IO: large writes may wait for stdout to drain.
        if let Ok(mut recovery) = self.handle.recovery.lock() {
            recovery.command(&self.value);
        }
        self.handle.write_stdin(&encoded)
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
        &pivan_app_support_dir()
            .ok_or("Cannot resolve home directory for Pivan app support")?
            .join("pi-worker-ownership"),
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
        materialize_pivan_tool_prompt_wording(&guard_path.with_file_name(PIVAN_TOOL_PROMPT_WORDING_FILE))?;
        let skill_package = crate::bundled_skills::materialize(&pivan_app_support_dir().ok_or("Cannot resolve home directory for Pivan app support")?)?;
        let task_created_channel = if !self.startup.notification_only
            && (session_file_path.is_some()
                || crate::task_created::producer_supports_receipts(&harness_runtime_root))
        {
            crate::task_created::Channel::provision(
                &pivan_app_support_dir().ok_or("Cannot resolve home directory for Pivan app support")?.join("task-created-receipts"),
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
                &pivan_app_support_dir().ok_or("Cannot resolve home directory for Pivan app support")?.join("task-start-channels"),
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

        let repositories_root = pivan_repositories_root().ok_or("Cannot resolve home directory for Pivan app support")?;
        let worktree_root = pivan_worktrees_root().ok_or("Cannot resolve home directory for Pivan app support")?;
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
        "--extension".to_string(),
        guard_path
            .with_file_name(PIVAN_TOOL_PROMPT_WORDING_FILE)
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

fn materialize_pivan_tool_prompt_wording(path: &Path) -> Result<(), String> {
    if fs::read_to_string(path).ok().as_deref() != Some(PIVAN_TOOL_PROMPT_WORDING_SOURCE) {
        crate::atomic_file::replace(path, PIVAN_TOOL_PROMPT_WORDING_SOURCE.as_bytes()).map_err(
            |error| format!("Failed to materialize Pi tool prompt wording extension: {error}"),
        )?;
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
    let guard_dir = pivan_app_support_dir()
        .ok_or("Cannot resolve home directory for Pivan app support")?
        .join("pi-extensions");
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

fn materialize_pi_rpc_shell_context(
    session_id: &str,
    numeric_id: u32,
    workspace_root: &Path,
    repositories_root: &Path,
    worktree_root: &Path,
    context: &Option<PiRpcShellContextInput>,
) -> Result<PathBuf, String> {
    let context_dir = pivan_app_support_dir()
        .ok_or("Cannot resolve home directory for Pivan app support")?
        .join("pi-rpc-shell-contexts");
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
    let repositories_root =
        pivan_repositories_root().ok_or("Cannot resolve home directory for Pivan app support")?;
    let worktree_root =
        pivan_worktrees_root().ok_or("Cannot resolve home directory for Pivan app support")?;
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
                    #[cfg(debug_assertions)]
                    if value["type"] == "pivan_connection_recovery_fixture_hint" {
                        let code = value["code"]
                            .as_u64()
                            .and_then(|code| u32::try_from(code).ok())
                            .ok_or("Invalid fixture connection hint")?;
                        connection_recovery::fixture_hint(
                            &self.emitter.app,
                            code,
                            &current_workspace_root()?,
                        )?;
                        return Ok(StreamItem::Skip);
                    }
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
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::handle_stdout_line;
