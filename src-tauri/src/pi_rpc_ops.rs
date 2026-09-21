use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::pi_rpc_diff::{diff_payload_from_pi_tool_diff, file_edit_payload, PiRpcDiffPayload};
use crate::pi_runtime;

use crate::workspace_ops::current_workspace_root;

const MAX_RESUME_SESSIONS: usize = 30;
const MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES: usize = 50 * 1024 * 1024;
static TEMP_IMAGE_ATTACHMENT_COUNTER: AtomicU64 = AtomicU64::new(1);
use crate::harness_runtime::{INSTALLED_HARNESS_PYTHON, INSTALLED_HARNESS_RUNTIME};
const PIVAN_TOOL_BOUNDARY_GUARD_SOURCE: &str =
    include_str!("../../src/piExtensions/pivanToolBoundaryGuard.ts");

// ── Public types ──

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcEventPayload {
    pub(crate) session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cockpit_session_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) input: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) tool_use_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) is_error: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) aborted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) will_retry: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) is_context_overflow: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) success: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) response_id: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) event_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) partial_result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) steering_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) follow_up_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) attempt: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) max_attempts: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) delay_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) diff_payload: Option<PiRpcDiffPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcActivityHydrateRef {
    pub(crate) session_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) line_number: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) block_index: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) tool_use_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcShellContextInput {
    pub(crate) task_path: Option<String>,
    pub(crate) epic_id: Option<String>,
    pub(crate) epic_path: Option<String>,
    pub(crate) repo_name: Option<String>,
    pub(crate) repo_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcPromptImageInput {
    pub(crate) temp_path: String,
    pub(crate) mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcTempImageAttachment {
    pub(crate) id: String,
    pub(crate) name: Option<String>,
    pub(crate) mime_type: String,
    pub(crate) byte_size: u64,
    pub(crate) temp_path: String,
}

fn pi_rpc_temp_image_root() -> PathBuf {
    std::env::temp_dir().join("pivan-pi-rpc-image-attachments")
}

fn supported_prompt_image_mime_type(mime_type: &str) -> bool {
    matches!(
        mime_type.to_ascii_lowercase().as_str(),
        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    )
}

fn prompt_image_extension(mime_type: &str) -> &'static str {
    match mime_type.to_ascii_lowercase().as_str() {
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    }
}

fn decode_image_base64(data_base64: &str) -> Result<Vec<u8>, String> {
    let raw = data_base64
        .split_once(",")
        .filter(|(prefix, _)| prefix.contains(";base64"))
        .map(|(_, value)| value)
        .unwrap_or(data_base64);
    base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|error| format!("Invalid image attachment data: {error}"))
}

pub(crate) fn create_temp_image_attachment(
    name: Option<String>,
    mime_type: String,
    data_base64: String,
) -> Result<PiRpcTempImageAttachment, String> {
    if !supported_prompt_image_mime_type(&mime_type) {
        return Err(format!("Unsupported image attachment type: {mime_type}"));
    }
    let bytes = decode_image_base64(&data_base64)?;
    if bytes.is_empty() {
        return Err("Pasted image attachment is empty".to_string());
    }
    if bytes.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
        return Err(
            "Pasted image attachment exceeds the 50 MiB temporary storage limit".to_string(),
        );
    }

    let root = pi_rpc_temp_image_root();
    fs::create_dir_all(&root)
        .map_err(|error| format!("Failed to create Pi image attachment temp directory: {error}"))?;
    let sequence = TEMP_IMAGE_ATTACHMENT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let timestamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let id = format!("pi-image-{}-{timestamp}-{sequence}", std::process::id());
    let temp_path = root.join(format!("{}.{}", id, prompt_image_extension(&mime_type)));
    fs::write(&temp_path, &bytes)
        .map_err(|error| format!("Failed to write Pi image attachment temp file: {error}"))?;

    Ok(PiRpcTempImageAttachment {
        id,
        name: name.and_then(|value| {
            let trimmed = value.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }),
        mime_type,
        byte_size: bytes.len() as u64,
        temp_path: temp_path.to_string_lossy().to_string(),
    })
}

fn ensure_temp_image_path(path: &Path) -> Result<PathBuf, String> {
    let root = pi_rpc_temp_image_root();
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Pi image attachment temp directory is unavailable: {error}"))?;
    let canonical_path = path
        .canonicalize()
        .map_err(|error| format!("Pi image attachment temp file is unavailable: {error}"))?;
    if !canonical_path.starts_with(&canonical_root) {
        return Err(
            "Refusing to access image attachment outside the Pi temp directory".to_string(),
        );
    }
    Ok(canonical_path)
}

pub(crate) fn delete_temp_image_attachment(temp_path: &str) -> Result<bool, String> {
    let path = Path::new(temp_path);
    let canonical_path = match ensure_temp_image_path(path) {
        Ok(path) => path,
        Err(_error) if !path.exists() => return Ok(false),
        Err(error) => return Err(error),
    };
    match fs::remove_file(&canonical_path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!(
            "Failed to remove Pi image attachment temp file: {error}"
        )),
    }
}

fn prompt_images_from_temp_files(
    images: &[PiRpcPromptImageInput],
) -> Result<Vec<serde_json::Value>, String> {
    images
        .iter()
        .map(|image| {
            if !supported_prompt_image_mime_type(&image.mime_type) {
                return Err(format!(
                    "Unsupported image attachment type: {}",
                    image.mime_type
                ));
            }
            let path = ensure_temp_image_path(Path::new(&image.temp_path))?;
            let bytes = fs::read(&path).map_err(|error| {
                format!("Failed to read Pi image attachment temp file: {error}")
            })?;
            if bytes.len() > MAX_PI_RPC_IMAGE_ATTACHMENT_BYTES {
                return Err("Pi image attachment exceeds the 50 MiB send limit".to_string());
            }
            Ok(serde_json::json!({
                "type": "image",
                "data": base64::engine::general_purpose::STANDARD.encode(bytes),
                "mimeType": image.mime_type,
            }))
        })
        .collect()
}

/// A handle to a running pi RPC session. Stores stdin for command writing.
/// The stdout reader runs in a background event loop thread.
pub(crate) struct PiRpcSessionHandle {
    pub(crate) stdin: ChildStdin,
    pub(crate) child_pid: u32,
    pub(crate) shell_context_path: Option<PathBuf>,
    pub(crate) task_created_channel: Option<Arc<Mutex<crate::task_created::Channel>>>,
    pub(crate) resource_lease: Option<crate::task_resource_fence::AdmissionLease>,
    pub(crate) successor_channel: Option<PathBuf>,
    pub(crate) start_channel: Option<Arc<Mutex<crate::task_start::Channel>>>,
    pub(crate) task_path: Option<String>,
}

impl Drop for PiRpcSessionHandle {
    fn drop(&mut self) {
        if let Some(path) = &self.shell_context_path {
            let _ = fs::remove_file(path);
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
        let mut payload = serde_json::json!({
            "type": "prompt",
            "message": message
        });
        if !images.is_empty() {
            payload["images"] = serde_json::Value::Array(prompt_images_from_temp_files(images)?);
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
        if matches!(
            cmd_type,
            "abort"
                | "new_session"
                | "clone"
                | "switch_session"
                | "resume_session"
                | "fork"
                | "session_branch"
        ) {
            if let Some(channel) = &self.successor_channel {
                // Broken continuation evidence must never prevent Stop/session recovery.
                let _ = crate::task_successor::settle(channel, None, true);
            }
        }
        if matches!(
            cmd_type,
            "new_session"
                | "clone"
                | "switch_session"
                | "resume_session"
                | "fork"
                | "session_branch"
        ) {
            if let Some(channel) = &self.start_channel {
                channel.lock().map_err(|e| e.to_string())?.invalidate();
            }
            if let Some(channel) = &self.task_created_channel {
                channel.lock().map_err(|e| e.to_string())?.invalidate();
            }
        }

        match cmd_type {
            // Direct RPC equivalents — forward unchanged
            "prompt"
            | "abort"
            | "get_available_models"
            | "get_available_thinking_levels"
            | "set_model"
            | "get_state"
            | "set_thinking_level"
            | "cycle_thinking_level"
            | "new_session"
            | "clone"
            | "compact"
            | "cycle_model"
            | "switch_session"
            | "get_commands"
            | "get_session_stats"
            | "get_fork_messages"
            | "fork"
            | "get_messages"
            | "set_steering_mode"
            | "set_follow_up_mode"
            | "set_auto_compaction"
            | "set_auto_retry"
            | "set_session_name"
            | "get_last_assistant_text" => self.write_stdin(json),

            // Renamed commands
            "resume_session" => {
                let session_path = val
                    .get("sessionPath")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let rpc_cmd = serde_json::json!({
                    "type": "switch_session",
                    "sessionPath": session_path
                });
                self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
            }
            "session_branch" => {
                let entry_id = val.get("entryId").and_then(|v| v.as_str()).unwrap_or("");
                let rpc_cmd = serde_json::json!({
                    "type": "fork",
                    "entryId": entry_id
                });
                self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
            }
            "get_session_tree" => self.write_stdin("{\"type\":\"get_fork_messages\"}"),
            "session_info" => self.write_stdin("{\"type\":\"get_session_stats\"}"),
            "reload" => Err(
                "reload is not available in RPC mode. Restart the pi tab to reload extensions."
                    .to_string(),
            ),

            // set_setting: route thinkingLevel through RPC commands, rest handled at Tauri level
            "set_setting" => {
                let key = val.get("key").and_then(|v| v.as_str()).unwrap_or("");
                let value = val.get("value").cloned().unwrap_or(JsonValue::Null);
                match key {
                    "thinkingLevel" => {
                        let level = value.as_str().unwrap_or("medium");
                        let rpc_cmd = serde_json::json!({
                            "type": "set_thinking_level",
                            "level": level
                        });
                        self.write_stdin(
                            &serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?,
                        )
                    }
                    "compactionEnabled" => {
                        let enabled = value.as_bool().unwrap_or(true);
                        let rpc_cmd = serde_json::json!({
                            "type": "set_auto_compaction",
                            "enabled": enabled
                        });
                        self.write_stdin(
                            &serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?,
                        )
                    }
                    "retryEnabled" => {
                        let enabled = value.as_bool().unwrap_or(true);
                        let rpc_cmd = serde_json::json!({
                            "type": "set_auto_retry",
                            "enabled": enabled
                        });
                        self.write_stdin(
                            &serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?,
                        )
                    }
                    // File-based only: hideThinking, enableSkillCommands, autoResizeImages, blockImages
                    _ => Err(format!("set_setting({key}) handled at Tauri command level")),
                }
            }

            // File-based operations — handled by pi_rpc_send_raw Tauri command
            "get_settings" | "list_sessions" | "get_extensions" => {
                Err(format!("{cmd_type} handled at Tauri command level"))
            }

            _ => self.write_stdin(json),
        }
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

// ── Global state ──

pub(crate) struct RpcGlobalState(pub(crate) Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>);

impl RpcGlobalState {
    pub(crate) fn new() -> Self {
        RpcGlobalState(Arc::new(Mutex::new(HashMap::new())))
    }
}

// ── Event mapping ──

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PiRpcSkippedReason {
    Internal,
    FireAndForget,
}

#[derive(Debug)]
pub(crate) enum PiRpcEvent {
    TextDelta(String),
    ThinkingDelta(String),
    ThinkingEnd,
    MessageEnd {
        message: Option<serde_json::Value>,
    },
    AssistantBoundary {
        message: serde_json::Value,
        will_retry: bool,
    },
    ToolUse {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
        details: Option<serde_json::Value>,
    },
    ToolCallStart {
        content_index: usize,
        tool_name: String,
        tool_call_id: String,
    },
    ToolCallDelta {
        content_index: usize,
        delta: String,
    },
    ToolCallEnd {
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        args_json: String,
    },
    Question {
        id: String,
        method: String,
        title: Option<String>,
        options: Option<Vec<String>>,
        message: Option<String>,
    },
    AgentStart,
    AgentEnd {
        will_retry: bool,
    },
    AgentSettled,
    TurnStart,
    TurnEnd,
    QueueUpdate {
        steering_count: usize,
        follow_up_count: usize,
    },
    ToolExecutionUpdate {
        tool_use_id: String,
        name: String,
        input: serde_json::Value,
        partial_result: serde_json::Value,
    },
    Progress {
        event_type: String,
        message: String,
        attempt: Option<usize>,
        max_attempts: Option<usize>,
        delay_ms: Option<u64>,
        will_retry: Option<bool>,
    },
    Response {
        id: Option<serde_json::Value>,
        command: String,
        data: serde_json::Value,
        success: bool,
        error: Option<serde_json::Value>,
    },
    CompactionStart {
        reason: String,
    },
    CompactionEnd {
        reason: String,
        result: Option<serde_json::Value>,
        aborted: bool,
        will_retry: bool,
        error_message: Option<String>,
    },
    Error {
        message: String,
        is_context_overflow: bool,
    },
    Skipped(PiRpcSkippedReason),
}

fn text_mentions_context_overflow(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("context_length_exceeded")
        || lower.contains("context overflow")
        || lower.contains("context window")
        || lower.contains("exceeds the context")
        || lower.contains("input exceeds")
}

fn json_mentions_context_overflow(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::String(text) => text_mentions_context_overflow(text),
        serde_json::Value::Array(items) => items.iter().any(json_mentions_context_overflow),
        serde_json::Value::Object(map) => map.values().any(json_mentions_context_overflow),
        _ => false,
    }
}

/// Map a raw JSONL line to a typed PiRpcEvent.
pub(crate) fn map_raw_event(raw: &str) -> PiRpcEvent {
    let record = jsonl_record_without_delimiter(raw);
    if record.is_empty() {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    }
    let val: serde_json::Value = match serde_json::from_str(record) {
        Ok(value) => value,
        Err(_) if is_malformed_streaming_toolcall_delta(record) => {
            return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
        }
        Err(_) => return map_json_parse_error(raw),
    };

    if let Some(response) = map_response_event(&val) {
        return response;
    }

    match val["type"].as_str().unwrap_or("") {
        "agent_start" => PiRpcEvent::AgentStart,
        "agent_end" => {
            let will_retry = val["willRetry"].as_bool().unwrap_or(false);
            match val["messages"].as_array().and_then(|messages| {
                messages
                    .iter()
                    .rev()
                    .find(|message| message["role"] == "assistant")
            }) {
                Some(message) => PiRpcEvent::AssistantBoundary {
                    message: project_assistant_message(message),
                    will_retry,
                },
                None => PiRpcEvent::AgentEnd { will_retry },
            }
        }
        "agent_settled" => PiRpcEvent::AgentSettled,
        "turn_start" => PiRpcEvent::TurnStart,
        "turn_end" if val["message"]["role"] == "assistant" => map_message_end_event(&val),
        "turn_end" => PiRpcEvent::TurnEnd,
        "message_start" => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
        "message_update" => map_message_update_event(&val),
        "message_end" => map_message_end_event(&val),
        "bash_execution_update" => map_bash_execution_update_event(&val),
        "tool_execution_start" => map_tool_execution_start_event(&val),
        "tool_execution_update" => map_tool_execution_update_event(&val),
        "tool_execution_end" => map_tool_execution_end_event(&val),
        "queue_update" => map_queue_update_event(&val),
        "compaction_start" => map_compaction_start_event(&val),
        "compaction_end" => map_compaction_end_event(&val),
        "auto_retry_start"
        | "auto_retry_end"
        | "summarization_retry_scheduled"
        | "summarization_retry_attempt_start"
        | "summarization_retry_finished" => map_progress_event(&val),
        "extension_ui_request" => map_extension_ui_request_event(&val),
        "extension_error" => map_progress_event(&val),
        "error" => map_error_event(&val),
        "entry_appended" | "session_info_changed" | "thinking_level_changed" => {
            PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
        }
        "response" => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
        _ => {
            if let Some(message) = unknown_event_error_message_from_value(&val) {
                return PiRpcEvent::Progress {
                    event_type: "diagnostic".to_string(),
                    message: sanitize_diagnostic(&message),
                    attempt: None,
                    max_attempts: None,
                    delay_ms: None,
                    will_retry: None,
                };
            }
            PiRpcEvent::Progress {
                event_type: val["type"].as_str().unwrap_or("unknown").to_string(),
                message: "Unknown Pi RPC event ignored".to_string(),
                attempt: None,
                max_attempts: None,
                delay_ms: None,
                will_retry: None,
            }
        }
    }
}

fn jsonl_record_without_delimiter(raw: &str) -> &str {
    let without_lf = raw.strip_suffix('\n').unwrap_or(raw);
    without_lf.strip_suffix('\r').unwrap_or(without_lf)
}

fn map_json_parse_error(_raw: &str) -> PiRpcEvent {
    PiRpcEvent::Error {
        message: "Failed to parse JSONL record from Pi RPC".to_string(),
        is_context_overflow: false,
    }
}

fn is_malformed_streaming_toolcall_delta(raw: &str) -> bool {
    raw.contains("\"message_update\"") && raw.contains("\"toolcall_delta\"")
}

fn map_response_event(val: &serde_json::Value) -> Option<PiRpcEvent> {
    if val.get("type").and_then(|v| v.as_str()) != Some("response") {
        return None;
    }

    val.get("command")
        .and_then(|v| v.as_str())
        .map(|command| PiRpcEvent::Response {
            id: val.get("id").cloned(),
            command: command.to_string(),
            data: val.get("data").cloned().unwrap_or(serde_json::Value::Null),
            success: val
                .get("success")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            error: val.get("error").cloned(),
        })
}

fn map_message_update_event(val: &serde_json::Value) -> PiRpcEvent {
    let Some(assistant_event) = val.get("assistantMessageEvent") else {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    };

    match assistant_event
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("")
    {
        "text_delta" => map_text_delta_event(assistant_event),
        "thinking_start" => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
        "thinking_delta" => map_thinking_delta_event(assistant_event),
        "thinking_end" => PiRpcEvent::ThinkingEnd,
        "toolcall_start" => map_toolcall_start_event(val, assistant_event),
        "toolcall_delta" => map_toolcall_delta_event(assistant_event),
        "toolcall_end" => map_toolcall_end_event(assistant_event),
        _ => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
    }
}

fn map_text_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::TextDelta(delta)
    }
}

fn map_thinking_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::ThinkingDelta(delta)
    }
}

fn map_toolcall_start_event(
    val: &serde_json::Value,
    assistant_event: &serde_json::Value,
) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let (tool_call_id, tool_name) = message_tool_use_at_content_index(val, content_index)
        .map(|block| {
            (
                block
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                block
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            )
        })
        .unwrap_or_else(|| (String::new(), String::new()));

    PiRpcEvent::ToolCallStart {
        content_index,
        tool_name,
        tool_call_id,
    }
}

fn map_toolcall_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::ToolCallDelta {
            content_index,
            delta,
        }
    }
}

fn map_toolcall_end_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let Some(tool_call) = assistant_event.get("toolCall") else {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    };

    PiRpcEvent::ToolCallEnd {
        content_index,
        tool_call_id: tool_call
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        tool_name: tool_call
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("tool")
            .to_string(),
        args_json: tool_call_block_input(tool_call).to_string(),
    }
}

fn message_update_content_index(assistant_event: &serde_json::Value) -> usize {
    assistant_event
        .get("contentIndex")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize
}

fn message_tool_use_at_content_index(
    val: &serde_json::Value,
    content_index: usize,
) -> Option<&serde_json::Value> {
    // Match by assistantMessageEvent.contentIndex; taking the first tool_use can
    // associate streamed edit args with a previous read/bash call.
    val.get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_array())
        .and_then(|blocks| blocks.get(content_index))
        .filter(|block| block.get("type").and_then(|v| v.as_str()) == Some("tool_use"))
}

fn map_message_end_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::MessageEnd {
        message: val.get("message").map(project_assistant_message),
    }
}

fn map_tool_execution_start_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::ToolUse {
        id: val["toolCallId"].as_str().unwrap_or("").to_string(),
        name: val["toolName"].as_str().unwrap_or("tool").to_string(),
        input: val["args"].clone(),
    }
}

fn map_tool_execution_update_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::ToolExecutionUpdate {
        tool_use_id: val["toolCallId"].as_str().unwrap_or("").to_string(),
        name: val["toolName"].as_str().unwrap_or("tool").to_string(),
        input: val.get("args").cloned().unwrap_or(serde_json::Value::Null),
        partial_result: val
            .get("partialResult")
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    }
}

fn map_bash_execution_update_event(val: &serde_json::Value) -> PiRpcEvent {
    let id = val
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("bash")
        .to_string();
    PiRpcEvent::ToolExecutionUpdate {
        tool_use_id: id,
        name: "bash".to_string(),
        input: serde_json::json!({ "source": "bash_execution_update" }),
        partial_result: val
            .get("partialResult")
            .or_else(|| val.get("output"))
            .or_else(|| val.get("delta"))
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    }
}

fn map_tool_execution_end_event(val: &serde_json::Value) -> PiRpcEvent {
    let is_error = val["isError"].as_bool().unwrap_or(false);
    let content = message_content_text(&val["result"]["content"]);
    PiRpcEvent::ToolResult {
        tool_use_id: val["toolCallId"].as_str().unwrap_or("").to_string(),
        content: if is_error {
            tool_failure_detail(&content)
        } else {
            content
        },
        is_error,
        details: val
            .get("result")
            .and_then(|result| result.get("details"))
            .cloned(),
    }
}

fn map_queue_update_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::QueueUpdate {
        steering_count: val
            .get("steeringQueue")
            .or_else(|| val.get("steering"))
            .and_then(|v| v.as_array())
            .map(Vec::len)
            .or_else(|| {
                val.get("steeringCount")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize)
            })
            .unwrap_or(0),
        follow_up_count: val
            .get("followUpQueue")
            .or_else(|| val.get("followUps"))
            .and_then(|v| v.as_array())
            .map(Vec::len)
            .or_else(|| {
                val.get("followUpCount")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize)
            })
            .unwrap_or(0),
    }
}

fn map_progress_event(val: &serde_json::Value) -> PiRpcEvent {
    let event_type = if val["type"] == "auto_retry_end" && val["success"] == false {
        "auto_retry_failed".to_string()
    } else {
        val["type"].as_str().unwrap_or("progress").to_string()
    };
    let message = val
        .get("errorMessage")
        .or_else(|| val.get("finalError"))
        .or_else(|| val.get("message"))
        .and_then(|v| v.as_str())
        .or_else(|| val.get("reason").and_then(|v| v.as_str()))
        .or_else(|| {
            val.get("error").and_then(|error| {
                error
                    .get("message")
                    .and_then(|v| v.as_str())
                    .or_else(|| error.as_str())
            })
        })
        .unwrap_or(event_type.as_str())
        .to_string();
    PiRpcEvent::Progress {
        event_type,
        message: sanitize_diagnostic(&message),
        attempt: val
            .get("attempt")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize),
        max_attempts: val
            .get("maxAttempts")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize),
        delay_ms: val.get("delayMs").and_then(|v| v.as_u64()),
        will_retry: val.get("willRetry").and_then(|v| v.as_bool()),
    }
}

fn map_extension_ui_request_event(val: &serde_json::Value) -> PiRpcEvent {
    let method = val["method"].as_str().unwrap_or("notify").to_string();
    match method.as_str() {
        "select" => PiRpcEvent::Question {
            id: val["id"].as_str().unwrap_or("").to_string(),
            method,
            title: val["title"].as_str().map(|s| s.to_string()),
            options: val["options"].as_array().map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            }),
            message: None,
        },
        "confirm" => PiRpcEvent::Question {
            id: val["id"].as_str().unwrap_or("").to_string(),
            method,
            title: None,
            options: None,
            message: val["message"].as_str().map(|s| s.to_string()),
        },
        "input" | "editor" => PiRpcEvent::Question {
            id: val["id"].as_str().unwrap_or("").to_string(),
            method,
            title: None,
            options: None,
            message: val["placeholder"].as_str().map(|s| s.to_string()),
        },
        "notify" if val["notifyType"] == "error" => map_progress_event(val),
        _ => PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget),
    }
}

fn map_compaction_start_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::CompactionStart {
        reason: val
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("manual")
            .to_string(),
    }
}

fn map_compaction_end_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::CompactionEnd {
        reason: val
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("manual")
            .to_string(),
        result: val.get("result").cloned(),
        aborted: val
            .get("aborted")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        will_retry: val
            .get("willRetry")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        error_message: val
            .get("errorMessage")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    }
}

fn map_error_event(val: &serde_json::Value) -> PiRpcEvent {
    let error_value = val.get("error");
    let message = error_message_from_value(val);

    PiRpcEvent::Error {
        is_context_overflow: text_mentions_context_overflow(&message)
            || error_value.is_some_and(json_mentions_context_overflow),
        message,
    }
}

fn non_empty_string(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .map(ToString::to_string)
}

fn code_string_from_value(value: &serde_json::Value) -> Option<String> {
    if let Some(code) = value.as_i64() {
        return Some(code.to_string());
    }
    if let Some(code) = value.as_u64() {
        return Some(code.to_string());
    }
    non_empty_string(value)
}

fn provider_raw_detail_from_error_like(value: &serde_json::Value) -> Option<String> {
    value
        .get("metadata")
        .and_then(|metadata| metadata.get("raw"))
        .and_then(non_empty_string)
        .or_else(|| value.get("raw").and_then(non_empty_string))
}

fn text_mentions_provider_rate_limit_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("provider returned error")
        || lower.contains("rate-limited")
        || lower.contains("rate limited")
        || lower.contains("rate limit")
        || lower.contains("upstream_provider_shared_pool")
        || lower.contains("limit_source")
        || lower.contains("code 429")
        || lower.contains("status 429")
        || lower.contains("429:")
}

/// Only diagnostic text crosses this boundary, never arbitrary provider metadata.
fn sanitize_diagnostic(message: &str) -> String {
    let mut clean = String::new();
    let mut escape = false;
    for ch in message.chars().take(8192) {
        if ch == '\u{1b}' {
            escape = true;
            continue;
        }
        if escape {
            if ch.is_ascii_alphabetic() {
                escape = false;
            }
            continue;
        }
        if !ch.is_control() || ch == '\n' || ch == '\t' {
            clean.push(ch);
        }
    }
    let lower = clean.to_ascii_lowercase();
    // Fail closed on credential-bearing suffixes, including JSON/header samples.
    let secret_start = [
        "bearer ",
        "authorization",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "refresh_token",
        "token=",
        "token\":",
        "password=",
        "password\":",
        "password:",
        "secret=",
        "secret\":",
        "secret:",
        "sk-",
        "ghp_",
        "github_pat_",
    ]
    .iter()
    .filter_map(|marker| lower.find(marker))
    .chain(["token", "password", "secret"].iter().flat_map(|key| {
        lower.match_indices(key).filter_map(|(index, _)| {
            let suffix = lower[index + key.len()..].trim_start_matches([' ', '\t', '\"', '\'']);
            suffix.starts_with([':', '=']).then_some(index)
        })
    }))
    .min();
    if let Some(index) = secret_start {
        clean.truncate(index);
        clean.push_str("[redacted]");
    }
    let truncated: String = clean.chars().take(600).collect();
    if clean.chars().count() > 600 {
        format!("{truncated}…")
    } else {
        truncated
    }
}

fn truncate_error_detail(message: String) -> String {
    sanitize_diagnostic(&message)
}

fn assistant_failure(message: &JsonValue) -> Option<String> {
    (message["role"] == "assistant" && message["stopReason"] == "error")
        .then(|| error_message_from_value(message))
}

fn project_assistant_message(message: &JsonValue) -> JsonValue {
    if message["role"] != "assistant" {
        return message.clone();
    }
    let mut projected = serde_json::json!({
        "role": "assistant", "content": message["content"],
        "timestamp": message["timestamp"], "stopReason": message["stopReason"],
        "id": message["id"], "responseId": message["responseId"],
    });
    if let Some(error) = assistant_failure(message) {
        projected["errorMessage"] = error.into();
    }
    projected
}

fn compose_provider_error_message(
    base: &str,
    code: Option<&str>,
    raw_detail: Option<&str>,
) -> String {
    let mut message = base.trim().to_string();
    if let Some(code) = code.filter(|code| !code.trim().is_empty()) {
        if !message
            .to_ascii_lowercase()
            .contains(&code.to_ascii_lowercase())
        {
            message.push_str(&format!(" (code {code})"));
        }
    }
    if let Some(raw_detail) = raw_detail.filter(|raw| !raw.trim().is_empty()) {
        if raw_detail.trim() != base.trim() {
            message.push_str(": ");
            message.push_str(raw_detail.trim());
        }
    }
    truncate_error_detail(message)
}

fn message_from_error_like(value: &serde_json::Value) -> Option<String> {
    if let Some(message) = non_empty_string(value) {
        return Some(sanitize_diagnostic(&message));
    }
    let base_message = value
        .get("message")
        .and_then(non_empty_string)
        .or_else(|| value.get("errorMessage").and_then(non_empty_string));
    let code = value.get("code").and_then(code_string_from_value);
    let raw_detail = provider_raw_detail_from_error_like(value);
    let has_provider_signal = base_message
        .as_deref()
        .is_some_and(text_mentions_provider_rate_limit_error)
        || code.as_deref() == Some("429")
        || raw_detail
            .as_deref()
            .is_some_and(text_mentions_provider_rate_limit_error);

    if let Some(message) = base_message {
        if has_provider_signal {
            return Some(compose_provider_error_message(
                &message,
                code.as_deref(),
                raw_detail.as_deref(),
            ));
        }
        return Some(sanitize_diagnostic(&message));
    }

    if has_provider_signal || value.is_object() {
        let fallback = code
            .as_deref()
            .map(|code| format!("Provider error {code}"))
            .unwrap_or_else(|| "Provider error".to_string());
        return Some(compose_provider_error_message(
            &fallback,
            None,
            raw_detail.as_deref(),
        ));
    }

    None
}

fn error_message_candidate_from_value(val: &serde_json::Value) -> Option<String> {
    val.get("error")
        .and_then(message_from_error_like)
        .or_else(|| val.get("errorMessage").and_then(non_empty_string))
        .or_else(|| val.get("message").and_then(non_empty_string))
        .or_else(|| {
            let data = val.get("data")?;
            data.get("error")
                .and_then(message_from_error_like)
                .or_else(|| data.get("errorMessage").and_then(non_empty_string))
                .or_else(|| data.get("message").and_then(non_empty_string))
        })
}

fn unknown_event_error_message_from_value(val: &serde_json::Value) -> Option<String> {
    val.get("error")
        .and_then(message_from_error_like)
        .or_else(|| val.get("errorMessage").and_then(non_empty_string))
        .or_else(|| {
            let data = val.get("data")?;
            data.get("error")
                .and_then(message_from_error_like)
                .or_else(|| data.get("errorMessage").and_then(non_empty_string))
        })
        .or_else(|| {
            [val, &val["data"]]
                .iter()
                .any(|value| {
                    value
                        .get("error")
                        .is_some_and(|error| !error.is_null() && error != false)
                        || value.get("errorMessage").is_some()
                })
                .then(|| "Pi reported a failure without details".to_string())
        })
}

fn tool_failure_detail(content: &str) -> String {
    if content.trim().is_empty() {
        "Pi tool failed without details".to_string()
    } else {
        sanitize_diagnostic(content)
    }
}

fn error_message_from_value(val: &serde_json::Value) -> String {
    sanitize_diagnostic(
        &error_message_candidate_from_value(val)
            .unwrap_or_else(|| "Pi reported a failure without details".to_string()),
    )
}

fn terminal_error_message_from_stderr_line(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    (lower.starts_with("error:")
        || lower.starts_with("codex error:")
        || lower.contains(" codex error:")
        || lower.contains("websocket error")
        || lower.contains("invalid prompt")
        || lower.contains("usage policy")
        || lower.contains("usage limit")
        || lower.contains("servers are currently overloaded")
        || lower.contains("retry failed after")
        || lower.contains("insufficient balance")
        || lower.contains("insufficient_balance")
        || lower.contains("402 insufficient")
        || lower.contains("402: insufficient")
        || text_mentions_provider_rate_limit_error(trimmed))
    .then(|| sanitize_diagnostic(trimmed))
}

fn is_skipped_event(event: &PiRpcEvent) -> bool {
    matches!(
        event,
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
            | PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget)
    )
}

fn streaming_tool_call_update_id(tool_call_id: &str, content_index: usize) -> String {
    if tool_call_id.is_empty() {
        format!("streaming-toolcall-{content_index}")
    } else {
        tool_call_id.to_string()
    }
}

fn final_tool_call_args_and_name(
    accumulated: Option<ToolCallAccumulatorEntry>,
    tool_name: &str,
    args_json: &str,
) -> (String, String) {
    let accumulated = accumulated.unwrap_or_default();
    let acc_json = accumulated.args_json;
    let acc_name = accumulated.tool_name;
    let final_args_available = !args_json.is_empty() && args_json != "{}";
    let final_name_available = !tool_name.is_empty() && tool_name != "tool";

    let args = if final_args_available {
        args_json.to_string()
    } else {
        acc_json
    };
    let name = if final_name_available {
        tool_name.to_string()
    } else {
        acc_name
    };
    (args, name)
}

// ── Event emission helper ──

fn emit_status<R: Runtime>(app: &AppHandle<R>, session_id: &str, status: &str) {
    let _ = app.emit(
        "pi-rpc:status",
        PiRpcEventPayload {
            session_id: session_id.to_string(),
            status: Some(status.to_string()),
            ..Default::default()
        },
    );
}

fn emit_event<R: Runtime>(app: &AppHandle<R>, event: &str, payload: PiRpcEventPayload) {
    let _ = app.emit(event, payload);
}

#[derive(Debug, Clone)]
struct PendingFileEdit {
    tool_call_id: String,
    tool_name: String,
    path: PathBuf,
    before: Option<String>,
    input: serde_json::Value,
}

fn input_path(input: &serde_json::Value) -> Option<PathBuf> {
    let path = input
        .get("path")
        .or_else(|| input.get("file_path"))
        .and_then(|value| value.as_str())?;
    let path = PathBuf::from(path);
    if path.is_absolute() {
        Some(path)
    } else {
        current_workspace_root().ok().map(|root| root.join(path))
    }
}

fn pending_file_edit(
    tool_call_id: &str,
    tool_name: &str,
    input: &serde_json::Value,
) -> Option<PendingFileEdit> {
    if tool_name != "edit" && tool_name != "write" {
        return None;
    }
    let path = input_path(input)?;
    let before = fs::read_to_string(&path).ok();
    Some(PendingFileEdit {
        tool_call_id: tool_call_id.to_string(),
        tool_name: tool_name.to_string(),
        path,
        before,
        input: input.clone(),
    })
}

fn pending_file_edit_from_args_json(
    tool_call_id: &str,
    tool_name: &str,
    args_json: &str,
) -> Option<PendingFileEdit> {
    let input = serde_json::from_str::<serde_json::Value>(args_json).ok()?;
    pending_file_edit(tool_call_id, tool_name, &input)
}

fn finalized_edit_diff_payload(
    pending: PendingFileEdit,
    details: Option<&serde_json::Value>,
) -> Result<PiRpcDiffPayload, String> {
    if pending.tool_name == "edit" {
        let diff = details
            .and_then(|value| value.get("diff"))
            .and_then(|value| value.as_str())
            .ok_or_else(|| "Pi edit result did not include details.diff".to_string())?;
        return diff_payload_from_pi_tool_diff(
            &pending.tool_call_id,
            &pending.tool_name,
            &pending.path.to_string_lossy(),
            diff,
        );
    }
    finalize_pending_file_edit(pending)
}

fn finalize_pending_file_edit(pending: PendingFileEdit) -> Result<PiRpcDiffPayload, String> {
    let current_text = if pending.tool_name == "write" {
        None
    } else {
        fs::read_to_string(&pending.path).ok()
    };
    file_edit_payload(
        &pending.tool_call_id,
        &pending.tool_name,
        &pending.path.to_string_lossy(),
        pending.before.as_deref(),
        &pending.input,
        current_text,
    )
}

// ── Spawn + event loop ──

pub(crate) struct PiRpcStartup<'a> {
    pub(crate) session_file_path: Option<&'a str>,
    pub(crate) successor_request_id: Option<&'a str>,
    pub(crate) task_start_claim: Option<&'a crate::task_start_ops::StartClaim>,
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
        session_file_path,
        successor_request_id,
        task_start_claim,
    } = startup;
    let workspace_root = current_workspace_root()?;
    if successor_request_id.is_some() || task_start_claim.is_some() {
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

    // Keep admission through the entire process lifetime, including idle sessions
    // whose cwd does not mention any particular task resource.
    let resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    resource_lease.invalidate(
        &workspace_root,
        shell_context
            .as_ref()
            .and_then(|context| context.task_path.as_deref())
            .map(Path::new),
    )?;
    let resource_dir = pi_runtime::resource_dir_for_app(&app_handle);
    let pi_command = pi_runtime::resolve_pi_command(resource_dir.as_deref())?;

    let harness_runtime_root = std::env::var_os("PIVAN_HARNESS_RUNTIME_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(INSTALLED_HARNESS_RUNTIME));
    if !crate::task_identity::runtime_supports_ids(&harness_runtime_root) {
        return Err("Incompatible Pivan harness: install/rebuild the app and four-digit task-ID runtime together before starting a writer. For contributor verification select the matching PIVAN_HARNESS_RUNTIME_ROOT.".into());
    }
    let guard_config = app_handle
        .state::<crate::tool_boundary_guard::ToolBoundaryGuardState>()
        .config_path()?;
    let guard_path = materialize_pivan_tool_boundary_guard()?;
    let task_created_channel = if session_file_path.is_some()
        || crate::task_created::producer_supports_receipts(&harness_runtime_root)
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
        (Some(task), Some(session)) => crate::task_successor::provision(
            &workspace_root,
            task,
            session_id,
            session,
            &harness_runtime_root,
        )?,
        _ => None,
    };
    let start_channel = crate::task_start::Channel::provision(
        &pivan_app_support_root().join("task-start-channels"),
        &workspace_root,
        session_id,
        shell_context.as_ref().and_then(|c| c.task_path.as_deref()),
        session_file_path,
        &harness_runtime_root,
    )?;
    let retained_session_path = task_created_channel
        .as_ref()
        .map(|c| c.session_path.to_string_lossy().into_owned());
    let mut command_args: Vec<String> = Vec::new();
    if let Some(path) = retained_session_path
        .as_deref()
        .or(session_file_path)
        .filter(|path| !path.trim().is_empty())
    {
        command_args.push("--session".to_string());
        command_args.push(path.to_string());
    }
    command_args.extend(pi_rpc_command_args(&guard_path));

    let repositories_root = pivan_repositories_root();
    let worktree_root = pivan_worktree_root();
    let shell_context_path = materialize_pi_rpc_shell_context(
        session_id,
        numeric_id,
        &workspace_root,
        &repositories_root,
        &worktree_root,
        &shell_context,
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
        .env("PIVAN_WORKSPACE_ROOT", &workspace_root)
        .env("PIVAN_REPOSITORIES_ROOT", &repositories_root)
        .env("PIVAN_WORKTREE_ROOT", &worktree_root)
        .env("PIVAN_HARNESS_PYTHON", installed_harness_python())
        .env("BASH_ENV", &shell_context_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .current_dir(&workspace_root);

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
    let mut spawn = || {
        let mut child = command.spawn().map_err(format_pi_spawn_error)?;
        if let Err(error) = resource_lease.record_process_group(child.id()) {
            stop_child(&mut child);
            return Err(error);
        }
        Ok(child)
    };
    let child = if let Some(claim) = task_start_claim {
        let channel =
            crate::task_start_ops::channel(&RpcGlobalState(state.clone()), &claim.session_id)?;
        let result = channel.lock().map_err(|e| e.to_string())?.launch(
            &claim.request_id,
            shell_context
                .as_ref()
                .and_then(|c| c.task_path.as_deref())
                .ok_or("Missing task-start target")?,
            session_id,
            session_file_path.ok_or("Missing task-start session identity")?,
            spawn,
        );
        result?
    } else if let Some(request) = successor_request_id {
        crate::task_successor::launch(
            &workspace_root,
            request,
            shell_context
                .as_ref()
                .and_then(|context| context.task_path.as_deref())
                .ok_or("Missing successor task context")?,
            session_id,
            session_file_path.ok_or("Missing successor session identity")?,
            spawn,
        )?
    } else {
        spawn()?
    };

    run_event_loop(
        session_id,
        session_prompt,
        child,
        app_handle,
        state.clone(),
        numeric_id,
        Some(shell_context_path),
    )?;
    if let Some(handle) = state.lock().map_err(|e| e.to_string())?.get_mut(session_id) {
        handle.resource_lease = Some(resource_lease);
        handle.task_created_channel =
            task_created_channel.map(|channel| Arc::new(Mutex::new(channel)));
        handle.successor_channel = successor_channel;
        handle.start_channel = start_channel.map(|channel| Arc::new(Mutex::new(channel)));
        handle.task_path = shell_context
            .as_ref()
            .and_then(|context| context.task_path.clone());
    }
    Ok(())
}

fn pi_rpc_command_args(guard_path: &Path) -> Vec<String> {
    vec![
        "--mode".to_string(),
        "rpc".to_string(),
        "--no-extensions".to_string(),
        "--extension".to_string(),
        guard_path.to_string_lossy().to_string(),
    ]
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
    let guard_path = guard_dir.join("pivan-tool-boundary-guard.ts");
    match fs::read_to_string(&guard_path) {
        Ok(existing) if existing == PIVAN_TOOL_BOUNDARY_GUARD_SOURCE => return Ok(guard_path),
        _ => {}
    }
    fs::write(&guard_path, PIVAN_TOOL_BOUNDARY_GUARD_SOURCE).map_err(|error| {
        format!(
            "Failed to write Pivan Pi tool boundary guard {}: {error}",
            guard_path.display()
        )
    })?;
    Ok(guard_path)
}

fn pivan_app_support_root() -> PathBuf {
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
    let path = {
        let sessions = state
            .lock()
            .map_err(|error| format!("Lock error: {error}"))?;
        sessions
            .get(session_id)
            .and_then(|handle| handle.shell_context_path.clone())
            .ok_or_else(|| format!("Session {session_id} not found or has no shell context"))?
    };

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
            || crate::task_identity::task_parts(name).is_none()
        {
            return Err(crate::task_identity::MIGRATION_GUIDANCE.into());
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
    fs::write(path, content).map_err(|error| {
        format!(
            "Failed to write Pi RPC shell context {}: {error}",
            path.display()
        )
    })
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

    lines.push(String::new());
    lines.join("\n")
}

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
        "  if __pivan_source_context_exports=$(\"$__pivan_context_python\" - \"$PIVAN_TASK_PATH\" <<'PY'".to_string(),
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
    alias_roots = [str(scratch)]
    if legacy_exception(task_path):
        alias_roots.append(os.path.join(task_path, "tmp"))
    for repository in repositories:
        if not isinstance(repository, dict):
            continue
        name = clean(repository.get("name"))
        feature_branch = clean(repository.get("featureBranch"))
        if not name or not feature_branch:
            continue
        base_branch = clean(repository.get("baseBranch"))
        worktree = None
        for alias_root in alias_roots:
            per_repo_alias = os.path.join(alias_root, "source-worktrees", source_alias_segment(name))
            single_alias = os.path.join(alias_root, "source-worktree")
            if usable_dir(per_repo_alias):
                worktree = per_repo_alias
            elif len(repositories) == 1 and usable_dir(single_alias):
                worktree = single_alias
            if worktree:
                break
        if not worktree:
            continue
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
    if len(repositories) == 1 and len(eligible) == 1:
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

fn pi_agent_dir() -> Result<std::path::PathBuf, String> {
    let home = std::env::var("HOME").unwrap_or_default();
    Ok(Path::new(&home).join(".pi/agent"))
}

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
    let session_path = default_session_dir_for_cwd(&workspace_root)?.join(format!("{stem}.jsonl"));
    Ok(session_path.to_string_lossy().to_string())
}

pub(crate) fn read_settings_json() -> Result<String, String> {
    let settings_path = pi_agent_dir()?.join("settings.json");
    fs::read_to_string(&settings_path).map_err(|e| format!("Failed to read settings.json: {e}"))
}

/// Map frontend setting key names to settings.json key names.
fn frontend_to_settings_key(key: &str) -> &str {
    match key {
        "thinkingLevel" => "defaultThinkingLevel",
        "hideThinking" => "hideThinkingBlock",
        "autoResizeImages" => "imageAutoResize",
        _ => key, // compactionEnabled, retryEnabled, enableSkillCommands, blockImages — same name
    }
}

pub(crate) fn write_settings_key(key: &str, value: &JsonValue) -> Result<(), String> {
    let settings_path = pi_agent_dir()?.join("settings.json");
    let content = fs::read_to_string(&settings_path).unwrap_or_else(|_| "{}".to_string());
    let mut settings: JsonValue = serde_json::from_str(&content).unwrap_or(serde_json::json!({}));
    if let Some(obj) = settings.as_object_mut() {
        let mapped_key = frontend_to_settings_key(key);
        obj.insert(mapped_key.to_string(), value.clone());
    }
    let pretty = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&settings_path, &pretty)
        .map_err(|e| format!("Failed to write settings.json: {e}"))?;
    Ok(())
}

pub(crate) fn parse_settings_response(raw: &str) -> JsonValue {
    let settings: JsonValue = serde_json::from_str(raw).unwrap_or(serde_json::json!({}));
    serde_json::json!({
        "settings": {
            "thinkingLevel": settings.get("defaultThinkingLevel").and_then(|v| v.as_str()).unwrap_or("medium"),
            "compactionEnabled": settings.get("compactionEnabled").and_then(|v| v.as_bool()).unwrap_or(true),
            "retryEnabled": settings.get("retryEnabled").and_then(|v| v.as_bool()).unwrap_or(true),
            "hideThinking": settings.get("hideThinkingBlock").and_then(|v| v.as_bool()).unwrap_or(false),
            "enableSkillCommands": settings.get("enableSkillCommands").and_then(|v| v.as_bool()).unwrap_or(true),
            "autoResizeImages": settings.get("imageAutoResize").and_then(|v| v.as_bool()).unwrap_or(true),
            "blockImages": settings.get("blockImages").and_then(|v| v.as_bool()).unwrap_or(false),
        }
    })
}

/// Extract a human-readable label, session-start timestamp, and last-activity
/// timestamp from a pi session `.jsonl` file.
/// The label is the first user message (truncated to 120 chars).
/// `last_ts` comes from the last line's timestamp (most recent activity).
fn read_session_meta(path: &Path) -> (String, String, String) {
    let mut meta = SessionMeta::new(path);

    if let Ok(file) = fs::File::open(path) {
        use std::io::BufRead;
        let reader = std::io::BufReader::new(file);
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&line) {
                apply_session_meta_entry(&mut meta, &val);
            }
        }
    }
    meta.finish()
}

struct SessionMeta {
    default_label: String,
    label: String,
    created_ts: String,
    last_ts: String,
}

impl SessionMeta {
    fn new(path: &Path) -> Self {
        let default_label = path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();
        Self {
            label: default_label.clone(),
            default_label,
            created_ts: String::new(),
            last_ts: String::new(),
        }
    }

    fn finish(mut self) -> (String, String, String) {
        if self.last_ts.is_empty() {
            self.last_ts = self.created_ts.clone();
        }
        (self.label, self.created_ts, self.last_ts)
    }
}

fn apply_session_meta_entry(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        if !ts.is_empty() {
            meta.last_ts = ts.to_string();
        }
    }

    match entry.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "session_info" => apply_session_info_meta(meta, entry),
        "session" => apply_session_start_meta(meta, entry),
        "message" => apply_session_message_meta(meta, entry),
        _ => {}
    }
}

fn apply_session_info_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(name) = entry.get("name").and_then(|v| v.as_str()) {
        if !name.trim().is_empty() {
            meta.label = name.to_string();
        }
    }
}

fn apply_session_start_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        meta.created_ts = ts.to_string();
    }
}

fn apply_session_message_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    let Some(msg) = entry.get("message") else {
        return;
    };
    if meta.label != meta.default_label || msg.get("role").and_then(|v| v.as_str()) != Some("user")
    {
        return;
    }
    let Some(content) = msg.get("content") else {
        return;
    };
    let text = message_content_label_text(content);
    if !text.is_empty() {
        meta.label = truncate_session_label(&text);
    }
}

fn message_content_label_text(content: &JsonValue) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

fn truncate_session_label(text: &str) -> String {
    let truncated: String = text.chars().take(120).collect();
    if text.len() > 120 {
        format!("{}…", truncated)
    } else {
        truncated
    }
}

struct SessionFileCandidate {
    path: PathBuf,
    modified: SystemTime,
}

/// Recursively collect session file paths without opening their JSONL contents.
/// Filesystem modification time tracks Pi's append-only session activity and lets
/// the picker bound expensive metadata parsing before reading large transcripts.
fn collect_session_file_candidates(dir: &Path, candidates: &mut Vec<SessionFileCandidate>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_session_file_candidates(&path, candidates);
        } else if path.extension().and_then(|extension| extension.to_str()) == Some("jsonl") {
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            candidates.push(SessionFileCandidate { path, modified });
        }
    }
}

fn collect_sessions_with_meta_reader<F>(
    dir: &Path,
    limit: usize,
    mut read_meta: F,
) -> Vec<JsonValue>
where
    F: FnMut(&Path) -> (String, String, String),
{
    let mut candidates = Vec::new();
    collect_session_file_candidates(dir, &mut candidates);
    candidates.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| b.path.cmp(&a.path))
    });

    let mut sessions: Vec<(String, String, JsonValue)> = candidates
        .into_iter()
        .take(limit)
        .filter_map(|candidate| {
            let name = candidate.path.file_stem()?.to_str()?;
            let (label, created_ts, last_ts) = read_meta(&candidate.path);
            let sort_key = if !last_ts.is_empty() {
                last_ts.clone()
            } else {
                created_ts
            };
            let path = candidate.path.to_string_lossy().to_string();
            Some((
                sort_key.clone(),
                path.clone(),
                serde_json::json!({
                    "id": name,
                    "path": path,
                    "label": label,
                    "timestamp": last_ts,
                    "sortKey": sort_key,
                }),
            ))
        })
        .collect();

    // Preserve authoritative JSON timestamp ordering inside the bounded candidate set.
    sessions.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    sessions
        .into_iter()
        .map(|(_, _, session)| session)
        .collect()
}

/// Recursively find recent `.jsonl` files under `dir` and parse metadata only
/// for the bounded picker candidate set.
fn collect_sessions(dir: &Path) -> Vec<JsonValue> {
    collect_sessions_with_meta_reader(dir, MAX_RESUME_SESSIONS, read_session_meta)
}

pub(crate) fn list_sessions_json() -> Result<String, String> {
    let sessions_dir = pi_agent_dir()?.join("sessions");
    if !sessions_dir.exists() {
        return Ok(
            serde_json::to_string(&serde_json::json!({ "sessions": [] })).unwrap_or_default(),
        );
    }
    let sessions = collect_sessions(&sessions_dir);
    Ok(
        serde_json::to_string(&serde_json::json!({ "sessions": sessions }))
            .unwrap_or_else(|_| "{\"sessions\":[]}".to_string()),
    )
}

pub(crate) fn find_session_path_by_name(name: &str) -> Result<Option<String>, String> {
    let target = name.trim();
    if target.is_empty() {
        return Ok(None);
    }
    let sessions_dir = pi_agent_dir()?.join("sessions");
    if !sessions_dir.exists() {
        return Ok(None);
    }
    let sessions = collect_sessions(&sessions_dir);
    for session in sessions {
        let label = session
            .get("label")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if label == target {
            return Ok(session
                .get("path")
                .and_then(|value| value.as_str())
                .map(|path| path.to_string()));
        }
    }
    Ok(None)
}

fn existing_session_file_path(path: &str) -> Result<Option<String>, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let candidate = Path::new(trimmed);
    if !candidate.try_exists().map_err(|e| {
        format!(
            "Failed to check AI session path {}: {e}",
            candidate.display()
        )
    })? {
        return Ok(None);
    }
    let metadata = candidate.metadata().map_err(|e| {
        format!(
            "Failed to read AI session path {}: {e}",
            candidate.display()
        )
    })?;
    if !metadata.is_file() {
        return Ok(None);
    }
    Ok(Some(candidate.to_string_lossy().to_string()))
}

pub(crate) fn resolve_session_path(session_path: Option<&str>) -> Result<Option<String>, String> {
    if let Some(path) = session_path {
        return existing_session_file_path(path);
    }
    Ok(None)
}

fn message_content_text(content: &JsonValue) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| text_like_value(block, &["text", "content", "output"]))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

fn text_like_value(value: &JsonValue, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| match value.get(*key) {
        Some(JsonValue::String(text)) => Some(text.to_string()),
        Some(other) if other.is_number() || other.is_boolean() => Some(other.to_string()),
        _ => None,
    })
}

fn block_text(block: &JsonValue, key: &str) -> String {
    let aliases: &[&str] = match key {
        "text" => &["text", "content"],
        "thinking" => &["thinking", "text", "content"],
        _ => &[key],
    };
    text_like_value(block, aliases).unwrap_or_default()
}

fn session_activity_ts(message: &JsonValue, fallback: usize) -> u64 {
    message
        .get("timestamp")
        .and_then(|v| v.as_u64())
        .unwrap_or(fallback as u64)
}

/// Load a compact GUI activity history from a durable pi session `.jsonl` file.
///
/// This is intentionally presentation-oriented: the session file remains the
/// durable source of truth, while Redux receives only bounded activity entries.
pub(crate) fn load_session_activity(
    path: &Path,
    max_entries: usize,
    stop_message_id: Option<&str>,
) -> Result<JsonValue, String> {
    let file = fs::File::open(path)
        .map_err(|e| format!("Failed to open session history {}: {e}", path.display()))?;
    let reader = BufReader::new(file);
    let mut entries: Vec<JsonValue> = Vec::new();
    let mut tool_calls: HashMap<String, (String, JsonValue)> = HashMap::new();

    for (line_index, line) in reader.lines().enumerate() {
        let Some(val) = parse_session_activity_line(line) else {
            continue;
        };
        let should_stop = session_activity_should_stop(&val, stop_message_id);
        append_session_activity_entries(&mut entries, &mut tool_calls, &val, path, line_index + 1);
        if should_stop {
            break;
        }
    }

    Ok(serde_json::json!({
        "sessionPath": path.to_string_lossy(),
        "entries": bounded_session_activity_entries(entries, max_entries),
    }))
}

/// Load one original activity entry from a durable pi session `.jsonl` file.
/// The command scans only until the referenced line/message and returns a
/// single GUI entry, leaving full-history retention out of live Redux state.
pub(crate) fn hydrate_session_activity_entry(
    hydrate_ref: &PiRpcActivityHydrateRef,
    original_type: &str,
) -> Result<JsonValue, String> {
    let path = Path::new(&hydrate_ref.session_path);
    let file = fs::File::open(path)
        .map_err(|e| format!("Failed to open session history {}: {e}", path.display()))?;
    let reader = BufReader::new(file);
    let mut tool_calls: HashMap<String, (String, JsonValue)> = HashMap::new();

    for (line_index, line) in reader.lines().enumerate() {
        let line_number = line_index + 1;
        let Some(val) = parse_session_activity_line(line) else {
            continue;
        };

        if session_activity_hydrate_ref_matches(&val, hydrate_ref, line_number) {
            let mut entries = Vec::new();
            let mut scoped_tool_calls = tool_calls.clone();
            append_session_activity_entries(
                &mut entries,
                &mut scoped_tool_calls,
                &val,
                path,
                line_number,
            );
            if let Some(entry) = entries
                .into_iter()
                .find(|entry| hydrated_entry_matches(entry, hydrate_ref, original_type))
            {
                return Ok(serde_json::json!({
                    "sessionPath": path.to_string_lossy(),
                    "entry": entry,
                }));
            }
            return Err(format!(
                "Referenced session entry no longer contains a supported {original_type} block"
            ));
        }

        index_session_activity_tool_calls(&mut tool_calls, &val);
    }

    Err("Referenced session entry was not found in the session history file".to_string())
}

fn session_activity_hydrate_ref_matches(
    val: &JsonValue,
    hydrate_ref: &PiRpcActivityHydrateRef,
    line_number: usize,
) -> bool {
    if hydrate_ref
        .line_number
        .is_some_and(|target| target == line_number)
    {
        return true;
    }
    hydrate_ref
        .message_id
        .as_deref()
        .is_some_and(|id| val.get("id").and_then(|v| v.as_str()) == Some(id))
}

fn hydrated_entry_matches(
    entry: &JsonValue,
    hydrate_ref: &PiRpcActivityHydrateRef,
    original_type: &str,
) -> bool {
    if entry.get("type").and_then(|v| v.as_str()) != Some(original_type) {
        return false;
    }
    if let Some(tool_use_id) = hydrate_ref.tool_use_id.as_deref() {
        let entry_tool_id = entry
            .get("id")
            .or_else(|| entry.get("toolUseId"))
            .and_then(|v| v.as_str());
        if entry_tool_id != Some(tool_use_id) {
            return false;
        }
    }
    if let Some(block_index) = hydrate_ref.block_index {
        return entry
            .get("hydrateRef")
            .and_then(|value| value.get("blockIndex"))
            .and_then(|value| value.as_u64())
            == Some(block_index as u64);
    }
    true
}

fn index_session_activity_tool_calls(
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
) {
    let Some(message) = val.get("message") else {
        return;
    };
    if message.get("role").and_then(|v| v.as_str()) != Some("assistant") {
        return;
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    for block in blocks {
        if !is_tool_call_block(block) {
            continue;
        }
        let id = tool_call_block_id(block);
        if id.is_empty() {
            continue;
        }
        let name = tool_call_block_name(block);
        let input = tool_call_block_input(block);
        tool_calls.insert(id.to_string(), (name.to_string(), input));
    }
}

fn parse_session_activity_line(line: std::io::Result<String>) -> Option<JsonValue> {
    let raw = line.ok()?;
    let val: JsonValue = serde_json::from_str(&raw).ok()?;
    matches!(
        val.get("type").and_then(|v| v.as_str()),
        Some("message" | "error" | "extension_error")
    )
    .then_some(val)
}

fn session_activity_should_stop(val: &JsonValue, stop_message_id: Option<&str>) -> bool {
    let message_id = val.get("id").and_then(|v| v.as_str()).unwrap_or("");
    stop_message_id.is_some_and(|stop_id| stop_id == message_id)
}

fn append_session_activity_entries(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    session_path: &Path,
    line_number: usize,
) {
    let message = val.get("message").unwrap_or(&JsonValue::Null);
    let ts = session_activity_ts(message, line_number);
    if matches!(
        val.get("type").and_then(|v| v.as_str()),
        Some("error" | "extension_error")
    ) {
        append_session_error_activity(entries, val, ts);
        return;
    }

    match message.get("role").and_then(|v| v.as_str()).unwrap_or("") {
        "user" => append_user_activity(entries, message, ts),
        "assistant" => append_assistant_activity(
            entries,
            tool_calls,
            val,
            message,
            session_path,
            line_number,
            ts,
        ),
        "toolResult" | "tool_result" => append_tool_result_activity(
            entries,
            tool_calls,
            val,
            message,
            session_path,
            line_number,
            ts,
        ),
        _ => {}
    }
}

fn append_user_activity(entries: &mut Vec<JsonValue>, message: &JsonValue, ts: u64) {
    let text = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    if !text.is_empty() {
        entries.push(serde_json::json!({
            "type": "user-input",
            "text": text,
            "ts": ts,
        }));
    }
}

fn append_session_error_activity(entries: &mut Vec<JsonValue>, val: &JsonValue, ts: u64) {
    let message = error_message_from_value(val);
    if message.trim().is_empty() {
        return;
    }
    entries.push(serde_json::json!({
        "type": "status",
        "status": format!("error: {message}"),
        "ts": ts,
    }));
}

struct SessionActivityLineContext<'a> {
    val: &'a JsonValue,
    session_path: &'a Path,
    line_number: usize,
    ts: u64,
}

fn append_assistant_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    message: &JsonValue,
    session_path: &Path,
    line_number: usize,
    ts: u64,
) {
    if let Some(error) = assistant_failure(message) {
        entries.push(
            serde_json::json!({ "type": "status", "status": format!("error: {error}"), "ts": ts }),
        );
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    let context = SessionActivityLineContext {
        val,
        session_path,
        line_number,
        ts,
    };
    for (block_index, block) in blocks.iter().enumerate() {
        append_assistant_activity_block(entries, tool_calls, block, block_index, &context);
    }
}

fn append_assistant_activity_block(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    match block.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "thinking" => append_assistant_text_block(
            entries,
            "thinking",
            "thinking",
            block,
            block_index,
            context,
        ),
        "text" => append_assistant_text_block(entries, "text", "text", block, block_index, context),
        raw_type if is_tool_call_type(raw_type) => {
            append_tool_call_activity(entries, tool_calls, block, block_index, context)
        }
        _ => {}
    }
}

fn session_activity_hydrate_ref(
    session_path: &Path,
    line_number: usize,
    message_id: Option<&str>,
    block_index: Option<usize>,
    tool_use_id: Option<&str>,
) -> JsonValue {
    serde_json::to_value(PiRpcActivityHydrateRef {
        session_path: session_path.to_string_lossy().to_string(),
        line_number: Some(line_number),
        message_id: message_id.map(|id| id.to_string()),
        block_index,
        tool_use_id: tool_use_id.map(|id| id.to_string()),
    })
    .unwrap_or(JsonValue::Null)
}

fn append_assistant_text_block(
    entries: &mut Vec<JsonValue>,
    entry_type: &str,
    block_key: &str,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let delta = block_text(block, block_key);
    if delta.is_empty() {
        return;
    }
    let mut entry = serde_json::json!({
        "type": entry_type,
        "delta": delta,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            None,
        ),
    });
    if entry_type == "thinking" {
        entry["complete"] = serde_json::json!(true);
    }
    entries.push(entry);
}

fn is_tool_call_type(raw_type: &str) -> bool {
    matches!(raw_type, "toolCall" | "tool_use" | "tool-call")
}

fn is_tool_call_block(block: &JsonValue) -> bool {
    block
        .get("type")
        .and_then(|v| v.as_str())
        .is_some_and(is_tool_call_type)
}

fn tool_call_block_id(block: &JsonValue) -> &str {
    block
        .get("id")
        .or_else(|| block.get("toolCallId"))
        .or_else(|| block.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

fn tool_call_block_name(block: &JsonValue) -> &str {
    block
        .get("name")
        .or_else(|| block.get("toolName"))
        .or_else(|| block.get("tool_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("tool")
}

fn tool_call_block_input(block: &JsonValue) -> JsonValue {
    block
        .get("arguments")
        .or_else(|| block.get("input"))
        .cloned()
        .unwrap_or(JsonValue::Null)
}

fn append_tool_call_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let id = tool_call_block_id(block);
    let name = tool_call_block_name(block);
    let input = tool_call_block_input(block);
    if !id.is_empty() {
        tool_calls.insert(id.to_string(), (name.to_string(), input.clone()));
    }
    entries.push(serde_json::json!({
        "type": "tool-use",
        "id": id,
        "name": name,
        "input": input,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            Some(id),
        ),
    }));
}

fn append_tool_result_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    message: &JsonValue,
    session_path: &Path,
    line_number: usize,
    ts: u64,
) {
    let content = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    let content = if message["isError"] == true {
        tool_failure_detail(&content)
    } else {
        content
    };
    let tool_call_id = message
        .get("toolCallId")
        .or_else(|| message.get("toolUseId"))
        .or_else(|| message.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let stored_tool = tool_calls.get(tool_call_id);
    let tool_name = session_activity_tool_name(message, stored_tool);
    let file_path = stored_tool.and_then(|(_, input)| input_path(input));
    let diff_payload =
        session_activity_diff_payload(message, stored_tool, &file_path, tool_call_id, tool_name);

    let mut entry = serde_json::json!({
        "type": "tool-result",
        "toolUseId": tool_call_id,
        "toolName": tool_name,
        "content": content,
        "isError": message.get("isError").and_then(|v| v.as_bool()).unwrap_or(false),
        "ts": ts,
        "hydrateRef": session_activity_hydrate_ref(
            session_path,
            line_number,
            val.get("id").and_then(|v| v.as_str()),
            None,
            Some(tool_call_id),
        ),
    });
    if let Some(path) = file_path {
        entry["filePath"] = serde_json::json!(path.to_string_lossy());
    }
    if let Some(payload) = diff_payload {
        entry["diffPayload"] = serde_json::to_value(payload).unwrap_or(JsonValue::Null);
    }
    entries.push(entry);
}

fn session_activity_tool_name<'a>(
    message: &'a JsonValue,
    stored_tool: Option<&'a (String, JsonValue)>,
) -> &'a str {
    message
        .get("toolName")
        .or_else(|| message.get("tool_name"))
        .or_else(|| message.get("name"))
        .and_then(|v| v.as_str())
        .or_else(|| stored_tool.map(|(name, _)| name.as_str()))
        .unwrap_or("tool")
}

fn session_activity_diff_payload(
    message: &JsonValue,
    stored_tool: Option<&(String, JsonValue)>,
    file_path: &Option<PathBuf>,
    tool_call_id: &str,
    tool_name: &str,
) -> Option<PiRpcDiffPayload> {
    let diff = message
        .get("details")
        .and_then(|details| details.get("diff"))
        .and_then(|value| value.as_str())?;
    stored_tool?;
    let path = file_path.as_ref()?;
    diff_payload_from_pi_tool_diff(tool_call_id, tool_name, &path.to_string_lossy(), diff).ok()
}

fn bounded_session_activity_entries(entries: Vec<JsonValue>, max_entries: usize) -> Vec<JsonValue> {
    let start = entries.len().saturating_sub(max_entries);
    entries.into_iter().skip(start).collect::<Vec<_>>()
}

fn parse_available_models_response(raw: &str) -> Result<JsonValue, String> {
    let value: JsonValue = serde_json::from_str(raw.trim())
        .map_err(|err| format!("failed to parse Pi RPC models response: {err}"))?;
    if value.get("success").and_then(|v| v.as_bool()) == Some(false) {
        return Err(value
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Pi RPC returned success=false")
            .to_string());
    }
    let models = value
        .get("data")
        .and_then(|data| data.get("models"))
        .cloned()
        .ok_or_else(|| "Pi RPC response did not include data.models".to_string())?;
    Ok(serde_json::json!({ "models": models }))
}

pub(crate) fn get_available_models_snapshot(
    resource_dir: Option<&Path>,
) -> Result<JsonValue, String> {
    let pi_command = pi_runtime::resolve_pi_command(resource_dir)?;
    let args = [
        "--mode",
        "rpc",
        "--offline",
        "--no-context-files",
        "--no-extensions",
        "--no-skills",
        "--no-prompt-templates",
        "--no-themes",
        "--no-session",
    ];
    let mut full_args = pi_command.args_prefix.clone();
    full_args.extend(args.iter().map(|arg| (*arg).to_string()));
    let mut child = Command::new(&pi_command.program)
        .args(&full_args)
        .env("PI_OFFLINE", "1")
        .env("PATH", crate::exec_env::augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| {
            format!(
                "failed to start Pi model probe using {} runtime: {err}",
                pi_command.source
            )
        })?;

    if let Some(stdin) = child.stdin.as_mut() {
        if let Err(err) = stdin.write_all(b"{\"type\":\"get_available_models\"}\n") {
            let _ = child.kill();
            return Err(format!("failed to write Pi RPC model probe: {err}"));
        }
    }

    let stdout = match child.stdout.take() {
        Some(stdout) => stdout,
        None => {
            let _ = child.kill();
            return Err("failed to capture Pi RPC model probe stdout".to_string());
        }
    };
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let result = reader
            .read_line(&mut line)
            .map(|_| line)
            .map_err(|err| err.to_string());
        let _ = tx.send(result);
    });

    let line = match rx.recv_timeout(Duration::from_secs(7)) {
        Ok(Ok(line)) => line,
        Ok(Err(err)) => {
            let _ = child.kill();
            return Err(format!("failed to read Pi RPC model probe response: {err}"));
        }
        Err(_) => {
            let _ = child.kill();
            return Err("Pi RPC model probe timed out".to_string());
        }
    };
    let _ = child.kill();
    let _ = child.wait();
    parse_available_models_response(&line)
}

/// Internal: run the stdout event loop for a spawned child process.
/// Shared by both sidecar and native RPC spawn paths.
fn run_event_loop<R: Runtime>(
    session_id: &str,
    session_prompt: Option<&str>,
    mut child: std::process::Child,
    app_handle: AppHandle<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
    shell_context_path: Option<PathBuf>,
) -> Result<(), String> {
    let stdin = child.stdin.take().ok_or("Failed to capture pi stdin")?;
    let stdout = child.stdout.take().ok_or("Failed to capture pi stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to capture pi stderr")?;

    let child_pid = child.id();
    if let Err(error) =
        register_session_handle(session_id, &state, stdin, child_pid, shell_context_path)
    {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }

    let sid = session_id.to_string();
    let emitter = EventLoopEmitter::new(app_handle, sid.clone(), numeric_id);
    let state_clone = state.clone();
    let stderr_emitter = emitter.clone();
    let initial_prompt_emitter = emitter.clone();

    std::thread::spawn(move || {
        run_stderr_event_loop(BufReader::new(stderr), stderr_emitter);
    });

    std::thread::spawn(move || {
        run_stdout_event_loop(&mut child, BufReader::new(stdout), emitter, state_clone);
    });

    if let Some(prompt) = session_prompt {
        spawn_initial_prompt_sender(session_id, prompt, state, initial_prompt_emitter);
    }

    Ok(())
}

const TOOL_CALL_STREAM_EMIT_MIN_BYTES: usize = 256;

#[derive(Default)]
struct ToolCallAccumulatorEntry {
    args_json: String,
    tool_name: String,
    tool_call_id: String,
    last_emitted_len: Option<usize>,
}

impl ToolCallAccumulatorEntry {
    fn append_delta(&mut self, delta: &str) -> bool {
        self.args_json.push_str(delta);
        let current_len = self.args_json.len();
        let should_emit = self.last_emitted_len.is_none_or(|last_len| {
            current_len.saturating_sub(last_len) >= TOOL_CALL_STREAM_EMIT_MIN_BYTES
        });
        if should_emit {
            self.last_emitted_len = Some(current_len);
        }
        should_emit
    }
}

type ToolCallAccumulator = HashMap<usize, ToolCallAccumulatorEntry>;
type PendingFileEditMap = HashMap<String, PendingFileEdit>;

struct EventLoopEmitter<R: Runtime> {
    app: AppHandle<R>,
    sid: String,
    numeric_id: u32,
}

impl<R: Runtime> Clone for EventLoopEmitter<R> {
    fn clone(&self) -> Self {
        Self {
            app: self.app.clone(),
            sid: self.sid.clone(),
            numeric_id: self.numeric_id,
        }
    }
}

impl<R: Runtime> EventLoopEmitter<R> {
    fn new(app: AppHandle<R>, sid: String, numeric_id: u32) -> Self {
        Self {
            app,
            sid,
            numeric_id,
        }
    }

    fn session_payload(&self) -> PiRpcEventPayload {
        PiRpcEventPayload {
            session_id: self.sid.clone(),
            ..Default::default()
        }
    }

    fn emit_status(&self, status: &str) {
        emit_status(&self.app, &self.sid, status);
    }

    fn emit(&self, event: &str, payload: PiRpcEventPayload) {
        emit_event(&self.app, event, payload);
    }

    fn handle_event(
        &self,
        event: PiRpcEvent,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        match event {
            PiRpcEvent::TextDelta(delta) => self.emit_text_delta(delta),
            PiRpcEvent::ThinkingDelta(delta) => self.emit_thinking_delta(delta),
            PiRpcEvent::ThinkingEnd => self.emit("pi-rpc:thinking-end", self.session_payload()),
            PiRpcEvent::MessageEnd { message } => self.emit(
                "pi-rpc:message-end",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    data: message,
                    ..Default::default()
                },
            ),
            PiRpcEvent::AssistantBoundary {
                message,
                will_retry,
            } => {
                self.emit(
                    "pi-rpc:message-end",
                    PiRpcEventPayload {
                        session_id: self.sid.clone(),
                        data: Some(message),
                        ..Default::default()
                    },
                );
                self.handle_agent_end(will_retry);
            }
            PiRpcEvent::ToolUse { id, name, input } => {
                self.handle_tool_use(id, name, input, pending_file_edits);
            }
            PiRpcEvent::ToolResult {
                tool_use_id,
                content,
                is_error,
                details,
            } => {
                self.handle_tool_result(tool_use_id, content, is_error, details, pending_file_edits)
            }
            PiRpcEvent::Question {
                id,
                method,
                title,
                options,
                message,
            } => self.emit_question(id, method, title, options, message),
            PiRpcEvent::AgentStart | PiRpcEvent::TurnStart => self.handle_agent_start(),
            PiRpcEvent::AgentEnd { will_retry } => self.handle_agent_end(will_retry),
            PiRpcEvent::AgentSettled => self.handle_done(),
            PiRpcEvent::TurnEnd => self.handle_progress(
                "turn_end".to_string(),
                "Turn ended; awaiting Pi settlement".to_string(),
                None,
                None,
                None,
                None,
            ),
            PiRpcEvent::QueueUpdate {
                steering_count,
                follow_up_count,
            } => self.handle_queue_update(steering_count, follow_up_count),
            PiRpcEvent::ToolExecutionUpdate {
                tool_use_id,
                name,
                input,
                partial_result,
            } => self.handle_tool_execution_update(tool_use_id, name, input, partial_result),
            PiRpcEvent::Progress {
                event_type,
                message,
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
            } => self.handle_progress(
                event_type,
                message,
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
            ),
            PiRpcEvent::Response {
                id,
                command,
                data,
                success,
                error,
            } => self.emit_response(id, command, data, success, error),
            PiRpcEvent::CompactionStart { reason } => self.handle_compaction_start(reason),
            PiRpcEvent::CompactionEnd {
                reason,
                result,
                aborted,
                will_retry,
                error_message,
            } => self.handle_compaction_end(reason, result, aborted, will_retry, error_message),
            PiRpcEvent::ToolCallStart {
                content_index,
                tool_name,
                tool_call_id,
            } => {
                tool_call_acc
                    .entry(content_index)
                    .or_insert_with(|| ToolCallAccumulatorEntry {
                        tool_name,
                        tool_call_id,
                        ..Default::default()
                    });
            }
            PiRpcEvent::ToolCallDelta {
                content_index,
                delta,
            } => self.handle_tool_call_delta(content_index, delta, tool_call_acc),
            PiRpcEvent::ToolCallEnd {
                content_index,
                tool_call_id,
                tool_name,
                args_json,
            } => self.handle_tool_call_end(
                content_index,
                tool_call_id,
                tool_name,
                args_json,
                tool_call_acc,
                pending_file_edits,
            ),
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => self.handle_error(message, is_context_overflow),
            PiRpcEvent::Skipped(_) => {}
        }
    }

    fn emit_text_delta(&self, delta: String) {
        self.emit(
            "pi-rpc:text",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                delta: Some(delta),
                ..Default::default()
            },
        );
    }

    fn emit_thinking_delta(&self, delta: String) {
        self.emit(
            "pi-rpc:thinking",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                delta: Some(delta),
                ..Default::default()
            },
        );
    }

    fn handle_tool_use(
        &self,
        id: String,
        name: String,
        input: serde_json::Value,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        if let Some(pending) = pending_file_edit(&id, &name, &input) {
            self.emit(
                "pi-rpc:file-editing",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    cockpit_session_id: Some(self.numeric_id),
                    tool_use_id: Some(id.clone()),
                    name: Some(name.clone()),
                    file_path: Some(pending.path.to_string_lossy().to_string()),
                    ..Default::default()
                },
            );
            pending_file_edits.entry(id.clone()).or_insert(pending);
        }

        self.emit(
            "pi-rpc:tool-use",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                cockpit_session_id: Some(self.numeric_id),
                id: Some(id),
                name: Some(name),
                input: Some(input),
                ..Default::default()
            },
        );
    }

    fn handle_tool_result(
        &self,
        tool_use_id: String,
        content: String,
        is_error: bool,
        details: Option<serde_json::Value>,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        let mut diff_payload_for_tool_result = None;
        if let Some(pending) = pending_file_edits.remove(&tool_use_id) {
            if !is_error {
                let file_path = pending.path.to_string_lossy().to_string();
                if let Ok(diff_payload) = finalized_edit_diff_payload(pending, details.as_ref()) {
                    diff_payload_for_tool_result = Some(diff_payload.clone());
                    self.emit(
                        "pi-rpc:file-edited",
                        PiRpcEventPayload {
                            session_id: self.sid.clone(),
                            cockpit_session_id: Some(self.numeric_id),
                            tool_use_id: Some(tool_use_id.clone()),
                            name: Some(diff_payload.tool_name.clone()),
                            file_path: Some(file_path),
                            diff_payload: Some(diff_payload),
                            ..Default::default()
                        },
                    );
                }
            }
        }

        self.emit(
            "pi-rpc:tool-result",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                cockpit_session_id: Some(self.numeric_id),
                tool_use_id: Some(tool_use_id),
                content: Some(content),
                is_error: Some(is_error),
                diff_payload: diff_payload_for_tool_result,
                ..Default::default()
            },
        );
    }

    fn emit_question(
        &self,
        id: String,
        method: String,
        title: Option<String>,
        options: Option<Vec<String>>,
        message: Option<String>,
    ) {
        self.emit(
            "pi-rpc:question",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(id),
                method: Some(method),
                title,
                options,
                message,
                ..Default::default()
            },
        );
    }

    fn handle_agent_start(&self) {
        self.emit("pi-rpc:agent-start", self.session_payload());
        self.emit_status("running");
    }

    fn handle_agent_end(&self, will_retry: bool) {
        self.emit(
            "pi-rpc:agent-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                will_retry: Some(will_retry),
                ..Default::default()
            },
        );
    }

    fn handle_done(&self) {
        self.emit("pi-rpc:done", self.session_payload());
        self.emit_status("idle");
    }

    fn handle_queue_update(&self, steering_count: usize, follow_up_count: usize) {
        self.emit(
            "pi-rpc:queue-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                steering_count: Some(steering_count),
                follow_up_count: Some(follow_up_count),
                ..Default::default()
            },
        );
    }

    fn handle_tool_execution_update(
        &self,
        tool_use_id: String,
        name: String,
        input: serde_json::Value,
        partial_result: serde_json::Value,
    ) {
        self.emit(
            "pi-rpc:tool-output-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                tool_use_id: Some(tool_use_id),
                name: Some(name),
                input: Some(input),
                partial_result: Some(partial_result),
                ..Default::default()
            },
        );
    }

    fn handle_progress(
        &self,
        event_type: String,
        message: String,
        attempt: Option<usize>,
        max_attempts: Option<usize>,
        delay_ms: Option<u64>,
        will_retry: Option<bool>,
    ) {
        self.emit(
            "pi-rpc:progress",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                event_type: Some(event_type),
                message: Some(message),
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
                ..Default::default()
            },
        );
    }

    fn emit_response(
        &self,
        id: Option<serde_json::Value>,
        command: String,
        data: serde_json::Value,
        success: bool,
        error: Option<serde_json::Value>,
    ) {
        if !success {
            self.emit(
                "pi-rpc:response",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    command: Some(command),
                    success: Some(false),
                    response_id: id,
                    error: Some(
                        error_message_from_value(
                            &serde_json::json!({"error": error, "data": data}),
                        )
                        .into(),
                    ),
                    ..Default::default()
                },
            );
            return;
        }
        match command.as_str() {
            "get_fork_messages" => self.emit_session_tree_response(data),
            "get_session_stats" => self.emit_session_stats_response(data),
            _ => self.emit(
                "pi-rpc:response",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    command: Some(command),
                    data: Some(data),
                    success: Some(success),
                    response_id: id,
                    error,
                    ..Default::default()
                },
            ),
        }
    }

    fn emit_session_tree_response(&self, data: serde_json::Value) {
        let entries = data
            .get("messages")
            .and_then(|messages| messages.as_array())
            .map(|messages| {
                messages
                    .iter()
                    .map(|message| {
                        serde_json::json!({
                            "id": message.get("entryId").and_then(|v| v.as_str()).unwrap_or(""),
                            "parentId": null,
                            "type": "message",
                            "role": message.get("role").and_then(|v| v.as_str()).unwrap_or("unknown"),
                            "text": message.get("text").and_then(|v| v.as_str()).unwrap_or(""),
                            "isCurrent": false,
                            "isLeaf": true,
                            "childCount": 0,
                        })
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        self.emit(
            "pi-rpc:response",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                command: Some("get_session_tree".to_string()),
                data: Some(serde_json::json!({ "entries": entries })),
                ..Default::default()
            },
        );
    }

    fn emit_session_stats_response(&self, data: serde_json::Value) {
        let tokens = data.get("tokens").cloned();
        let cost = data
            .get("cost")
            .and_then(|value| value.as_f64())
            .unwrap_or(0.0);
        let context_usage = data.get("contextUsage").cloned();
        let assistant_msgs = data.get("assistantMessages").cloned();

        self.emit(
            "pi-rpc:response",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                command: Some("get_session_stats".to_string()),
                data: Some(serde_json::json!({
                    "tokens": tokens,
                    "cost": cost,
                    "contextUsage": context_usage,
                    "assistantMessages": assistant_msgs,
                })),
                ..Default::default()
            },
        );
    }

    fn handle_tool_call_delta(
        &self,
        content_index: usize,
        delta: String,
        tool_call_acc: &mut ToolCallAccumulator,
    ) {
        let entry = tool_call_acc.entry(content_index).or_default();
        if !entry.append_delta(&delta) {
            return;
        }

        self.emit(
            "pi-rpc:toolcall-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(streaming_tool_call_update_id(
                    &entry.tool_call_id,
                    content_index,
                )),
                name: Some(entry.tool_name.clone()),
                input: Some(serde_json::Value::String(entry.args_json.clone())),
                ..Default::default()
            },
        );
    }

    fn handle_tool_call_end(
        &self,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        args_json: String,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        let (final_args, final_tool_name) = final_tool_call_args_and_name(
            tool_call_acc.remove(&content_index),
            &tool_name,
            &args_json,
        );
        if !tool_call_id.is_empty() {
            if let Some(pending) =
                pending_file_edit_from_args_json(&tool_call_id, &final_tool_name, &final_args)
            {
                pending_file_edits
                    .entry(tool_call_id.clone())
                    .or_insert(pending);
            }
        }

        self.emit(
            "pi-rpc:toolcall-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(tool_call_id),
                name: Some(final_tool_name),
                input: Some(serde_json::Value::String(final_args)),
                ..Default::default()
            },
        );
    }

    fn handle_compaction_start(&self, reason: String) {
        self.emit(
            "pi-rpc:compaction-start",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                reason: Some(reason),
                ..Default::default()
            },
        );
    }

    fn handle_compaction_end(
        &self,
        reason: String,
        result: Option<serde_json::Value>,
        aborted: bool,
        will_retry: bool,
        error_message: Option<String>,
    ) {
        self.emit(
            "pi-rpc:compaction-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                reason: Some(reason),
                result,
                aborted: Some(aborted),
                will_retry: Some(will_retry),
                error_message: error_message.map(|message| sanitize_diagnostic(&message)),
                ..Default::default()
            },
        );
    }

    fn handle_error(&self, message: String, is_context_overflow: bool) {
        self.emit(
            "pi-rpc:error",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                message: Some(sanitize_diagnostic(&message)),
                is_context_overflow: Some(is_context_overflow),
                ..Default::default()
            },
        );
        self.emit_status("error");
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
            stdin,
            child_pid,
            shell_context_path,
            task_created_channel: None,
            resource_lease: None,
            successor_channel: None,
            start_channel: None,
            task_path: None,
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
    stdout: impl BufRead,
    emitter: EventLoopEmitter<R>,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) {
    emitter.emit_status("connecting");
    emitter.emit_status("connected");

    let mut reader = stdout;
    let mut line = String::new();
    let mut tool_call_acc: ToolCallAccumulator = HashMap::new();
    let mut pending_file_edits: PendingFileEditMap = HashMap::new();

    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => {
                let registered = state
                    .lock()
                    .map(|sessions| sessions.contains_key(&emitter.sid))
                    .unwrap_or(false);
                if registered {
                    let exit = child.try_wait().ok().flatten();
                    if !exit.is_some_and(|status| status.success()) {
                        emitter.handle_error(
                            exit.map(|status| format!("Pi RPC process exited: {status}"))
                                .unwrap_or_else(|| "Pi RPC output closed unexpectedly".to_string()),
                            false,
                        );
                    }
                }
                emitter.emit_status("disconnected");
                remove_session_handle(&state, &emitter.sid);
                stop_child(child);
                break;
            }
            Ok(_) => {
                if let Some(cancelled) =
                    handle_stdout_line(&line, &emitter, &mut tool_call_acc, &mut pending_file_edits)
                {
                    let start_channel = state.lock().ok().and_then(|sessions| {
                        sessions
                            .get(&emitter.sid)
                            .and_then(|h| h.start_channel.clone())
                    });
                    if let Some(channel) = start_channel {
                        if channel
                            .lock()
                            .map_err(|e| e.to_string())
                            .and_then(|mut c| c.settle(cancelled))
                            .is_err()
                        {
                            emitter.handle_error("Automatic chain completion could not be verified; inspect retained evidence before manual recovery".into(), false);
                        }
                    }
                    let channel = state.lock().ok().and_then(|sessions| {
                        sessions
                            .get(&emitter.sid)
                            .and_then(|handle| handle.successor_channel.clone())
                    });
                    if let Some(channel) = channel {
                        if crate::task_successor::settle(&channel, Some(&emitter.sid), cancelled)
                            .is_err()
                        {
                            emitter.handle_error("Successor release could not be verified; inspect retained handoff evidence before manual recovery".into(), false);
                        }
                    }
                }
            }
            Err(error) => {
                emitter.handle_error(format!("Event loop error: {error}"), false);
                remove_session_handle(&state, &emitter.sid);
                stop_child(child);
                break;
            }
        }
    }
}

fn handle_stdout_line<R: Runtime>(
    line: &str,
    emitter: &EventLoopEmitter<R>,
    tool_call_acc: &mut ToolCallAccumulator,
    pending_file_edits: &mut PendingFileEditMap,
) -> Option<bool> {
    let record = jsonl_record_without_delimiter(line);
    if record.is_empty() {
        return None;
    }

    let event = map_raw_event(line);
    if is_skipped_event(&event) {
        return None;
    }
    let boundary = match &event {
        PiRpcEvent::AgentSettled => Some(false),
        PiRpcEvent::Error { .. } => Some(true),
        _ => None,
    };
    emitter.handle_event(event, tool_call_acc, pending_file_edits);
    boundary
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

/// Scan .agents/commands/ for workspace slash commands (rh-* prefixed .md files).
/// Parses the first H1 heading as the command description.
pub(crate) fn scan_agent_commands(workspace_root: &Path) -> Vec<serde_json::Value> {
    let dir = workspace_root.join(".agents/commands");
    if !dir.exists() {
        return vec![];
    }
    let mut cmds = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let name = path
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            if name.is_empty() {
                continue;
            }
            // Parse first H1 line as description
            let description = if let Ok(content) = fs::read_to_string(&path) {
                content
                    .lines()
                    .find(|l| l.starts_with("# "))
                    .map(|l| l[2..].trim().to_string())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            cmds.push(serde_json::json!({
                "name": name,
                "description": description,
                "source": "agent-command"
            }));
        }
    }
    cmds
}

// ── Tests ──

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{env_guard, HomeGuard};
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
                stdin,
                child_pid: child.id(),
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                task_path: None,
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
            pi_rpc_command_args(guard_path),
            vec![
                "--mode".to_string(),
                "rpc".to_string(),
                "--no-extensions".to_string(),
                "--extension".to_string(),
                "/pivan/guard.ts".to_string(),
            ]
        );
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
        assert!(content.contains("\"$__pivan_context_python\" - \"$PIVAN_TASK_PATH\""));
        assert!(!content.contains("bad\npath"));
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
                "Library/Application Support/com.pivan.app/pi-extensions/pivan-tool-boundary-guard.ts"
            )
        );
        assert_eq!(
            fs::read_to_string(guard_path).unwrap(),
            PIVAN_TOOL_BOUNDARY_GUARD_SOURCE
        );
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
            PiRpcEvent::AgentSettled => {}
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
        emitter.handle_tool_result("call".into(), "ok".into(), false, None, &mut pending);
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
    fn test_load_session_activity_preserves_tool_result_diff_payload() {
        let dir = tempdir().unwrap();
        let edited_path = dir.path().join("src.rs");
        let session_path = dir.path().join("session.jsonl");
        let assistant = serde_json::json!({
            "type": "message",
            "id": "assistant-1",
            "message": {
                "role": "assistant",
                "timestamp": 1000,
                "content": [{
                    "type": "toolCall",
                    "id": "call_1",
                    "name": "edit",
                    "arguments": {"path": edited_path, "oldText": "old", "newText": "new"}
                }]
            }
        });
        let result = serde_json::json!({
            "type": "message",
            "id": "result-1",
            "message": {
                "role": "toolResult",
                "timestamp": 1001,
                "toolCallId": "call_1",
                "toolName": "edit",
                "content": [{"type": "text", "text": "ok"}],
                "details": {"diff": " 9 before\n-10 old\n+10 new\n 11 after"}
            }
        });
        fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

        let loaded = load_session_activity(&session_path, 20, None).unwrap();
        let entries = loaded["entries"].as_array().unwrap();
        let tool_result = entries
            .iter()
            .find(|entry| entry["type"] == "tool-result")
            .unwrap();

        assert_eq!(
            tool_result["filePath"].as_str().unwrap(),
            edited_path.to_string_lossy()
        );
        assert_eq!(
            tool_result["diffPayload"]["source"],
            "pi-rpc-tool-result-diff"
        );
        assert_eq!(tool_result["diffPayload"]["before"], "before\nold\nafter");
        assert_eq!(tool_result["diffPayload"]["after"], "before\nnew\nafter");
        assert_eq!(tool_result["diffPayload"]["hunks"][0]["beforeStartLine"], 9);
        assert_eq!(tool_result["diffPayload"]["hunks"][0]["afterStartLine"], 9);
        assert_eq!(tool_result["hydrateRef"]["lineNumber"], 2);
        assert_eq!(tool_result["hydrateRef"]["messageId"], "result-1");
        assert_eq!(tool_result["hydrateRef"]["toolUseId"], "call_1");
    }

    #[test]
    fn test_load_session_activity_preserves_resume_text_and_tool_calls() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("what-this-repo.jsonl");
        let user = serde_json::json!({
            "type": "message",
            "id": "user-1",
            "message": {
                "role": "user",
                "timestamp": 1000,
                "content": [{"type": "text", "text": "what this repo?"}]
            }
        });
        let assistant_tools = serde_json::json!({
            "type": "message",
            "id": "assistant-tools",
            "message": {
                "role": "assistant",
                "timestamp": 1001,
                "content": [
                    {
                        "type": "thinking",
                        "thinking": "**Evaluating repository details**\n\nI need to figure out which repository we're talking about. The user’s request is a bit vague."
                    },
                    {"type": "toolCall", "id": "call_skill", "name": "read", "arguments": {"path": ".agents/skills/rh-task/SKILL.md"}},
                    {"type": "toolCall", "id": "call_readme", "name": "read", "arguments": {"path": "README.md", "limit": 120}}
                ]
            }
        });
        let skill_result = serde_json::json!({
            "type": "message",
            "id": "skill-result",
            "message": {
                "role": "toolResult",
                "timestamp": 1002,
                "toolCallId": "call_skill",
                "toolName": "read",
                "content": [{"type": "text", "text": "skill body"}]
            }
        });
        let readme_result = serde_json::json!({
            "type": "message",
            "id": "readme-result",
            "message": {
                "role": "toolResult",
                "timestamp": 1003,
                "toolCallId": "call_readme",
                "toolName": "read",
                "content": [{"type": "text", "text": "repo README body"}]
            }
        });
        let assistant_answer = serde_json::json!({
            "type": "message",
            "id": "assistant-answer",
            "message": {
                "role": "assistant",
                "timestamp": 1004,
                "content": [
                    {
                        "type": "thinking",
                        "thinking": "**Clarifying the repo description**\n\nI need to provide a concise answer that mentions details from the README."
                    },
                    {
                        "type": "text",
                        "text": "This repo is **`pivan-workspace`**: an AI-operated engineering workspace / task hub.\n\n- `epics/` — larger bodies of work\n- `.agents/skills/` — operational workflows"
                    }
                ]
            }
        });
        fs::write(
            &session_path,
            format!(
                "{}\n{}\n{}\n{}\n{}\n",
                user, assistant_tools, skill_result, readme_result, assistant_answer
            ),
        )
        .unwrap();

        let loaded = load_session_activity(&session_path, 20, None).unwrap();
        let entries = loaded["entries"].as_array().unwrap();

        assert_eq!(entries[0]["type"], "user-input");
        assert_eq!(entries[0]["text"], "what this repo?");
        assert_eq!(entries[1]["type"], "thinking");
        assert!(entries[1]["delta"]
            .as_str()
            .unwrap()
            .contains("I need to figure out which repository"));
        assert_eq!(entries[2]["type"], "tool-use");
        assert_eq!(entries[2]["name"], "read");
        assert_eq!(
            entries[2]["input"]["path"],
            ".agents/skills/rh-task/SKILL.md"
        );
        assert_eq!(entries[3]["type"], "tool-use");
        assert_eq!(entries[4]["type"], "tool-result");
        assert_eq!(entries[4]["toolUseId"], "call_skill");
        assert_eq!(entries[6]["type"], "thinking");
        assert!(entries[7]["delta"]
            .as_str()
            .unwrap()
            .contains("This repo is"));
        assert!(entries[7]["delta"].as_str().unwrap().contains("`epics/`"));
    }

    #[test]
    fn test_load_session_activity_includes_top_level_provider_error() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("provider-error.jsonl");
        let user = serde_json::json!({
            "type": "message",
            "id": "user-1",
            "message": {
                "role": "user",
                "timestamp": 1000,
                "content": [{"type": "text", "text": "continue"}]
            }
        });
        let error = serde_json::json!({
            "type": "error",
            "error": {"message": "Error: 402 Insufficient Balance"}
        });
        fs::write(&session_path, format!("{}\n{}\n", user, error)).unwrap();

        let loaded = load_session_activity(&session_path, 20, None).unwrap();
        let entries = loaded["entries"].as_array().unwrap();

        assert_eq!(entries[0]["type"], "user-input");
        assert_eq!(entries[1]["type"], "status");
        assert_eq!(
            entries[1]["status"],
            "error: Error: 402 Insufficient Balance"
        );
    }

    #[test]
    fn test_load_session_activity_includes_provider_rate_limit_error_detail() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("provider-rate-limit-error.jsonl");
        let user = serde_json::json!({
            "type": "message",
            "id": "user-1",
            "message": {
                "role": "user",
                "timestamp": 1000,
                "content": [{"type": "text", "text": "continue"}]
            }
        });
        let error = serde_json::json!({
            "type": "error",
            "error": {
                "message": "Provider returned error",
                "code": 429,
                "metadata": {
                    "raw": "stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.",
                    "provider_name": "Stealth",
                    "limit_source": "upstream_provider_shared_pool"
                }
            }
        });
        fs::write(&session_path, format!("{}\n{}\n", user, error)).unwrap();

        let loaded = load_session_activity(&session_path, 20, None).unwrap();
        let entries = loaded["entries"].as_array().unwrap();

        assert_eq!(entries[0]["type"], "user-input");
        assert_eq!(entries[1]["type"], "status");
        assert_eq!(
            entries[1]["status"],
            "error: Provider returned error (code 429): stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly."
        );
    }

    #[test]
    fn test_load_session_activity_accepts_snake_case_tool_use_blocks() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("snake-tool-use.jsonl");
        let assistant = serde_json::json!({
            "type": "message",
            "id": "assistant-1",
            "message": {
                "role": "assistant",
                "timestamp": 1000,
                "content": [
                    {"type": "thinking", "content": "checking tool"},
                    {
                        "type": "tool_use",
                        "id": "call_snake",
                        "tool_name": "read",
                        "input": {"path": "README.md"}
                    }
                ]
            }
        });
        let result = serde_json::json!({
            "type": "message",
            "id": "result-1",
            "message": {
                "role": "tool_result",
                "timestamp": 1001,
                "tool_use_id": "call_snake",
                "content": [{"type": "text", "content": "read body"}]
            }
        });
        fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

        let loaded = load_session_activity(&session_path, 20, None).unwrap();
        let entries = loaded["entries"].as_array().unwrap();

        assert_eq!(entries[0]["type"], "thinking");
        assert_eq!(entries[0]["delta"], "checking tool");
        assert_eq!(entries[1]["type"], "tool-use");
        assert_eq!(entries[1]["id"], "call_snake");
        assert_eq!(entries[1]["name"], "read");
        assert_eq!(entries[1]["input"]["path"], "README.md");
        assert_eq!(entries[2]["type"], "tool-result");
        assert_eq!(entries[2]["toolUseId"], "call_snake");
        assert_eq!(entries[2]["toolName"], "read");
        assert_eq!(entries[2]["content"], "read body");
    }

    #[test]
    fn test_hydrate_session_activity_entry_returns_target_assistant_block() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("session.jsonl");
        let assistant = serde_json::json!({
            "type": "message",
            "id": "assistant-1",
            "message": {
                "role": "assistant",
                "timestamp": 1000,
                "content": [
                    {"type": "thinking", "thinking": "private chain"},
                    {"type": "text", "text": "visible answer"}
                ]
            }
        });
        fs::write(&session_path, format!("{}\n", assistant)).unwrap();

        let hydrated = hydrate_session_activity_entry(
            &PiRpcActivityHydrateRef {
                session_path: session_path.to_string_lossy().to_string(),
                line_number: Some(1),
                message_id: Some("assistant-1".to_string()),
                block_index: Some(1),
                tool_use_id: None,
            },
            "text",
        )
        .unwrap();

        assert_eq!(hydrated["entry"]["type"], "text");
        assert_eq!(hydrated["entry"]["delta"], "visible answer");
        assert_eq!(hydrated["entry"]["hydrateRef"]["blockIndex"], 1);
    }

    #[test]
    fn test_hydrate_session_activity_entry_returns_tool_result_with_prior_tool_metadata() {
        let dir = tempdir().unwrap();
        let edited_path = dir.path().join("src.rs");
        let session_path = dir.path().join("session.jsonl");
        let assistant = serde_json::json!({
            "type": "message",
            "id": "assistant-1",
            "message": {
                "role": "assistant",
                "timestamp": 1000,
                "content": [{
                    "type": "toolCall",
                    "id": "call_1",
                    "name": "edit",
                    "arguments": {"path": edited_path, "oldText": "old", "newText": "new"}
                }]
            }
        });
        let result = serde_json::json!({
            "type": "message",
            "id": "result-1",
            "message": {
                "role": "toolResult",
                "timestamp": 1001,
                "toolCallId": "call_1",
                "content": [{"type": "text", "text": "ok"}],
                "details": {"diff": "-10 old\n+10 new"}
            }
        });
        fs::write(&session_path, format!("{}\n{}\n", assistant, result)).unwrap();

        let hydrated = hydrate_session_activity_entry(
            &PiRpcActivityHydrateRef {
                session_path: session_path.to_string_lossy().to_string(),
                line_number: Some(2),
                message_id: Some("result-1".to_string()),
                block_index: None,
                tool_use_id: Some("call_1".to_string()),
            },
            "tool-result",
        )
        .unwrap();

        assert_eq!(hydrated["entry"]["type"], "tool-result");
        assert_eq!(hydrated["entry"]["toolName"], "edit");
        assert_eq!(
            hydrated["entry"]["filePath"].as_str().unwrap(),
            edited_path.to_string_lossy()
        );
        assert_eq!(
            hydrated["entry"]["diffPayload"]["source"],
            "pi-rpc-tool-result-diff"
        );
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
            r#"{"type":"set_setting","key":"thinkingLevel","value":"high"}"#,
        )
        .unwrap();
        let json: JsonValue = serde_json::from_str(output.trim()).unwrap();
        assert_eq!(json["type"], "set_thinking_level");
        assert_eq!(json["level"], "high");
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
        assert_eq!(json["message"], "");
        assert_eq!(json["images"][0]["type"], "image");
        assert_eq!(json["images"][0]["mimeType"], "image/png");
        assert_eq!(json["images"][0]["data"], "aW1hZ2UtYnl0ZXM=");
        assert!(delete_temp_image_attachment(&attachment.temp_path).unwrap());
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
                stdin,
                child_pid: child.id(),
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                task_path: None,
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
    fn test_frontend_to_settings_key_maps_aliases() {
        assert_eq!(
            frontend_to_settings_key("thinkingLevel"),
            "defaultThinkingLevel"
        );
        assert_eq!(
            frontend_to_settings_key("hideThinking"),
            "hideThinkingBlock"
        );
        assert_eq!(
            frontend_to_settings_key("autoResizeImages"),
            "imageAutoResize"
        );
        assert_eq!(frontend_to_settings_key("blockImages"), "blockImages");
    }

    #[test]
    fn test_read_settings_json_reads_agent_file() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let agent_dir = dir.path().join(".pi/agent");
        fs::create_dir_all(&agent_dir).unwrap();
        fs::write(agent_dir.join("settings.json"), "{\"retryEnabled\":false}").unwrap();

        let raw = read_settings_json().unwrap();

        assert_eq!(raw, "{\"retryEnabled\":false}");
    }

    #[test]
    fn test_read_settings_json_errors_when_missing() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());

        let err = read_settings_json().unwrap_err();

        assert!(err.contains("Failed to read settings.json"));
    }

    #[test]
    fn test_parse_settings_response_defaults() {
        let parsed = parse_settings_response("{}");
        let settings = &parsed["settings"];

        assert_eq!(settings["thinkingLevel"], "medium");
        assert_eq!(settings["compactionEnabled"], true);
        assert_eq!(settings["retryEnabled"], true);
        assert_eq!(settings["hideThinking"], false);
        assert_eq!(settings["enableSkillCommands"], true);
        assert_eq!(settings["autoResizeImages"], true);
        assert_eq!(settings["blockImages"], false);
        assert!(settings.get("thinkingLevels").is_none());
    }

    #[test]
    fn test_parse_settings_response_maps_values() {
        let parsed = parse_settings_response(
            r#"{"defaultThinkingLevel":"high","compactionEnabled":false,"retryEnabled":false,"hideThinkingBlock":true,"enableSkillCommands":false,"imageAutoResize":false,"blockImages":true}"#,
        );
        let settings = &parsed["settings"];

        assert_eq!(settings["thinkingLevel"], "high");
        assert_eq!(settings["compactionEnabled"], false);
        assert_eq!(settings["retryEnabled"], false);
        assert_eq!(settings["hideThinking"], true);
        assert_eq!(settings["enableSkillCommands"], false);
        assert_eq!(settings["autoResizeImages"], false);
        assert_eq!(settings["blockImages"], true);
    }

    #[test]
    fn test_parse_settings_response_invalid_json_falls_back_to_defaults() {
        let parsed = parse_settings_response("not json");
        assert_eq!(parsed["settings"]["thinkingLevel"], "medium");
        assert_eq!(parsed["settings"]["retryEnabled"], true);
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

    #[test]
    fn test_write_settings_key_creates_and_updates_mapped_file() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let agent_dir = dir.path().join(".pi/agent");
        fs::create_dir_all(&agent_dir).unwrap();

        write_settings_key("thinkingLevel", &serde_json::json!("xhigh")).unwrap();
        write_settings_key("blockImages", &serde_json::json!(true)).unwrap();

        let written = fs::read_to_string(agent_dir.join("settings.json")).unwrap();
        let json: JsonValue = serde_json::from_str(&written).unwrap();
        assert_eq!(json["defaultThinkingLevel"], "xhigh");
        assert_eq!(json["blockImages"], true);
    }

    #[test]
    fn test_read_session_meta_uses_first_user_message_and_last_timestamp() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("session-1.jsonl");
        let long_text = "a".repeat(130);
        let lines = [
            r#"{"type":"session","timestamp":"2026-05-23T06:00:00Z"}"#.to_string(),
            r#"{"type":"message","timestamp":"2026-05-23T06:01:00Z","message":{"role":"assistant","content":"ignored"}}"#.to_string(),
            format!(
                "{{\"type\":\"message\",\"timestamp\":\"2026-05-23T06:02:00Z\",\"message\":{{\"role\":\"user\",\"content\":[{{\"text\":\"{}\"}}]}}}}",
                long_text
            ),
            r#"{"type":"tool_execution_end","timestamp":"2026-05-23T06:03:00Z"}"#.to_string(),
        ];
        fs::write(&session_path, lines.join("\n")).unwrap();

        let (label, created_ts, last_ts) = read_session_meta(&session_path);

        assert_eq!(created_ts, "2026-05-23T06:00:00Z");
        assert_eq!(last_ts, "2026-05-23T06:03:00Z");
        assert_eq!(label.chars().count(), 121);
        assert!(label.ends_with('…'));
    }

    #[test]
    fn test_read_session_meta_falls_back_to_filename_and_created_timestamp() {
        let dir = tempdir().unwrap();
        let session_path = dir.path().join("fallback.jsonl");
        fs::write(
            &session_path,
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n{\"type\":\"message\",\"message\":{\"role\":\"assistant\",\"content\":\"ignored\"}}\n",
        )
        .unwrap();

        let (label, created_ts, last_ts) = read_session_meta(&session_path);

        assert_eq!(label, "fallback");
        assert_eq!(created_ts, "2026-05-23T06:00:00Z");
        assert_eq!(last_ts, "2026-05-23T06:00:00Z");
    }

    #[test]
    fn test_collect_sessions_recurses_sorts_and_limits_to_30() {
        let dir = tempdir().unwrap();
        let nested = dir.path().join("nested");
        fs::create_dir_all(&nested).unwrap();

        for i in 0..32 {
            let file_path = if i % 2 == 0 {
                dir.path().join(format!("s{:02}.jsonl", i))
            } else {
                nested.join(format!("s{:02}.jsonl", i))
            };
            fs::write(
                &file_path,
                format!(
                    "{{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:{:02}:00Z\"}}\n",
                    i
                ),
            )
            .unwrap();
        }

        let mut metadata_reads = 0;
        let sessions = collect_sessions_with_meta_reader(dir.path(), MAX_RESUME_SESSIONS, |path| {
            metadata_reads += 1;
            read_session_meta(path)
        });

        assert_eq!(metadata_reads, MAX_RESUME_SESSIONS);
        assert_eq!(sessions.len(), MAX_RESUME_SESSIONS);
        for window in sessions.windows(2) {
            let left = window[0]["sortKey"].as_str().unwrap_or_default();
            let right = window[1]["sortKey"].as_str().unwrap_or_default();
            assert!(left >= right);
        }
    }

    #[test]
    fn test_list_sessions_json_returns_empty_when_directory_missing() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());

        let raw = list_sessions_json().unwrap();
        let json: JsonValue = serde_json::from_str(&raw).unwrap();
        assert_eq!(json["sessions"], serde_json::json!([]));
    }

    #[test]
    fn test_resolve_session_path_prefers_existing_recorded_path() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let recorded = dir.path().join("recorded.jsonl");
        fs::write(
            &recorded,
            r#"{"type":"session","timestamp":"2026-05-23T06:00:00Z"}
"#,
        )
        .unwrap();

        let resolved = resolve_session_path(Some(recorded.to_str().unwrap()))
            .unwrap()
            .unwrap();

        assert_eq!(resolved, recorded.to_string_lossy());
    }

    #[test]
    fn test_resolve_session_path_does_not_fall_back_to_session_name() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
        fs::create_dir_all(&sessions_dir).unwrap();
        fs::write(
            sessions_dir.join("workflow-1.jsonl"),
            r#"{"type":"message","timestamp":"2026-05-23T06:00:00Z","message":{"role":"user","content":"T0469 workflow-1"}}
"#,
        )
        .unwrap();

        let resolved = resolve_session_path(None).unwrap();

        assert_eq!(resolved, None);
    }

    #[test]
    fn test_resolve_session_path_returns_none_when_recorded_file_is_missing() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());

        let resolved = resolve_session_path(Some("/other-machine/workflow-1.jsonl")).unwrap();

        assert_eq!(resolved, None);
    }

    #[test]
    fn test_list_sessions_json_returns_sorted_sessions() {
        let _env_guard = env_guard();
        let dir = tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
        fs::create_dir_all(&sessions_dir).unwrap();

        fs::write(
            sessions_dir.join("old.jsonl"),
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n",
        )
        .unwrap();
        fs::write(
            sessions_dir.join("new.jsonl"),
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:05:00Z\"}\n",
        )
        .unwrap();

        let raw = list_sessions_json().unwrap();
        let json: JsonValue = serde_json::from_str(&raw).unwrap();
        let sessions = json["sessions"].as_array().unwrap();

        assert_eq!(sessions.len(), 2);
        assert_eq!(sessions[0]["id"], "new");
        assert_eq!(sessions[1]["id"], "old");
    }

    #[test]
    fn test_scan_agent_commands_reads_h1_and_skips_non_markdown() {
        let dir = tempdir().unwrap();
        let commands_dir = dir.path().join(".agents/commands");
        fs::create_dir_all(&commands_dir).unwrap();
        fs::write(commands_dir.join("rh-task.md"), "# Task runner\n\nbody").unwrap();
        fs::write(commands_dir.join("rh-empty.md"), "no heading").unwrap();
        fs::write(commands_dir.join("notes.txt"), "# ignore").unwrap();

        let commands = scan_agent_commands(dir.path());

        assert_eq!(commands.len(), 2);
        assert!(commands.iter().any(|command| {
            command["name"] == "rh-task"
                && command["description"] == "Task runner"
                && command["source"] == "agent-command"
        }));
        assert!(commands
            .iter()
            .any(|command| { command["name"] == "rh-empty" && command["description"] == "" }));
    }

    #[test]
    fn test_scan_agent_commands_ignores_legacy_claude_commands() {
        let dir = tempdir().unwrap();
        let commands_dir = dir.path().join(".claude/commands");
        fs::create_dir_all(&commands_dir).unwrap();
        fs::write(commands_dir.join("rh-task.md"), "# Legacy task runner\n").unwrap();

        let commands = scan_agent_commands(dir.path());

        assert!(commands.is_empty());
    }
}
