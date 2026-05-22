use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

use crate::workspace_ops::current_workspace_root;

// ── Public types ──

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcEventPayload {
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_use_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_error: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

/// A handle to a running pi RPC session. Stores stdin for command writing.
/// The stdout reader runs in a background event loop thread.
pub struct PiRpcSessionHandle {
    pub stdin: ChildStdin,
}

impl PiRpcSessionHandle {
    pub fn send_prompt(&mut self, message: &str) -> Result<(), String> {
        let payload = serde_json::json!({
            "type": "prompt",
            "message": message
        });
        self.send_raw(&serde_json::to_string(&payload).map_err(|e| e.to_string())?)
    }

    /// Send an arbitrary JSON string to pi's stdin.
    /// Translates known sidecar commands to RPC equivalents.
    pub fn send_raw(&mut self, json: &str) -> Result<(), String> {
        // Parse to determine command type
        let val: JsonValue = serde_json::from_str(json).map_err(|e| format!("Invalid JSON: {e}"))?;
        let cmd_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");

        match cmd_type {
            // Direct RPC equivalents — forward unchanged
            "prompt" | "abort" | "get_available_models" | "set_model"
            | "get_state" | "set_thinking_level" | "cycle_thinking_level"
            | "new_session" | "clone" | "compact" | "cycle_model"
            | "switch_session" | "get_commands" | "get_session_stats"
            | "get_fork_messages" | "fork" | "get_messages"
            | "set_steering_mode" | "set_follow_up_mode"
            | "set_auto_compaction" | "set_auto_retry" | "set_session_name"
            | "get_last_assistant_text" => self.write_stdin(json),

            // Renamed commands
            "resume_session" => {
                let session_path = val.get("sessionPath")
                    .and_then(|v| v.as_str()).unwrap_or("");
                let rpc_cmd = serde_json::json!({
                    "type": "switch_session",
                    "sessionPath": session_path
                });
                self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
            }
            "session_branch" => {
                let entry_id = val.get("entryId")
                    .and_then(|v| v.as_str()).unwrap_or("");
                let rpc_cmd = serde_json::json!({
                    "type": "fork",
                    "entryId": entry_id
                });
                self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
            }
            "get_session_tree" => {
                self.write_stdin("{\"type\":\"get_fork_messages\"}")
            }
            "session_info" => {
                self.write_stdin("{\"type\":\"get_session_stats\"}")
            }
            "reload" => {
                Err("reload is not available in RPC mode. Restart the pi tab to reload extensions.".to_string())
            }
            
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
                        self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
                    }
                    "compactionEnabled" => {
                        let enabled = value.as_bool().unwrap_or(true);
                        let rpc_cmd = serde_json::json!({
                            "type": "set_auto_compaction",
                            "enabled": enabled
                        });
                        self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
                    }
                    "retryEnabled" => {
                        let enabled = value.as_bool().unwrap_or(true);
                        let rpc_cmd = serde_json::json!({
                            "type": "set_auto_retry",
                            "enabled": enabled
                        });
                        self.write_stdin(&serde_json::to_string(&rpc_cmd).map_err(|e| e.to_string())?)
                    }
                    // File-based only: hideThinking, enableSkillCommands, autoResizeImages, blockImages
                    _ => {
                        Err(format!("set_setting({key}) handled at Tauri command level"))
                    }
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
        writeln!(self.stdin, "{json}")
            .map_err(|e| format!("Failed to write to pi stdin: {e}"))?;
        self.stdin.flush().map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }

    pub fn send_answer(&mut self, id: &str, value: &str) -> Result<(), String> {
        let payload = serde_json::json!({
            "type": "extension_ui_response",
            "id": id,
            "value": value
        });
        writeln!(self.stdin, "{}", serde_json::to_string(&payload).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Failed to write answer to pi stdin: {e}"))?;
        self.stdin.flush().map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }

    pub fn send_abort(&mut self) -> Result<(), String> {
        let payload = serde_json::json!({"type": "abort"});
        writeln!(self.stdin, "{}", serde_json::to_string(&payload).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Failed to write abort to pi stdin: {e}"))?;
        self.stdin.flush().map_err(|e| format!("Failed to flush pi stdin: {e}"))?;
        Ok(())
    }
}

// ── Global state ──

pub struct RpcGlobalState(pub Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>);

impl RpcGlobalState {
    pub fn new() -> Self {
        RpcGlobalState(Arc::new(Mutex::new(HashMap::new())))
    }
}

// ── Event mapping ──

#[derive(Debug)]
pub enum PiRpcEvent {
    TextDelta(String),
    ThinkingDelta(String),
    ThinkingEnd,
    MessageEnd,
    ToolUse { id: String, name: String, input: serde_json::Value },
    ToolResult { tool_use_id: String, content: String, is_error: bool },
    ToolCallStart { content_index: usize, tool_name: String, tool_call_id: String },
    ToolCallDelta { content_index: usize, delta: String },
    ToolCallEnd { content_index: usize, tool_call_id: String, tool_name: String, args_json: String },
    Question { id: String, method: String, title: Option<String>, options: Option<Vec<String>>, message: Option<String> },
    Done { output_text: Option<String> },
    Response { command: String, data: serde_json::Value, #[allow(dead_code)] success: bool },
    Error(String),
}

/// Map a raw JSONL line to a typed PiRpcEvent.
pub fn map_raw_event(raw: &str) -> PiRpcEvent {
    // Handle response type events (synchronous command responses)
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
        if val.get("type").and_then(|v| v.as_str()) == Some("response") {
            if let Some(command_name) = val.get("command").and_then(|v| v.as_str()) {
                return PiRpcEvent::Response {
                    command: command_name.to_string(),
                    data: val.get("data").cloned().unwrap_or(serde_json::Value::Null),
                    success: val.get("success").and_then(|v| v.as_bool()).unwrap_or(false),
                };
            }
        }
    }
    let val: serde_json::Value = match serde_json::from_str(raw.trim()) {
        Ok(v) => v,
        Err(_) => return PiRpcEvent::Error(format!("Failed to parse JSONL: {raw}")),
    };

    let raw_type = val["type"].as_str().unwrap_or("");

    match raw_type {
        // message_update — contains assistantMessageEvent with deltas
        "message_update" => {
            if let Some(assistant_event) = val.get("assistantMessageEvent") {
                let delta_type = assistant_event.get("type").and_then(|v| v.as_str()).unwrap_or("");
                match delta_type {
                    "text_delta" => {
                        let delta = assistant_event.get("delta").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if delta.is_empty() {
                            PiRpcEvent::Error("internal".into())
                        } else {
                            PiRpcEvent::TextDelta(delta)
                        }
                    }
                    "thinking_start" => PiRpcEvent::Error("internal".into()),
                    "thinking_delta" => {
                        let delta = assistant_event.get("delta").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if delta.is_empty() {
                            PiRpcEvent::Error("internal".into())
                        } else {
                            PiRpcEvent::ThinkingDelta(delta)
                        }
                    }
                    "thinking_end" => PiRpcEvent::ThinkingEnd,
                    // toolcall_start/delta/end are internal message-update events.
                    "toolcall_start" => {
                        // Try to get the tool id and name from the message content blocks
                        let mut tool_call_id = String::new();
                        let tool_name = val.get("message")
                            .and_then(|m| m.get("content"))
                            .and_then(|c| c.as_array())
                            .and_then(|blocks| {
                                blocks.iter().find_map(|b| {
                                    if b.get("type").and_then(|v| v.as_str()) == Some("tool_use") {
                                        // Extract both id and name
                                        tool_call_id = b.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                                        b.get("name").and_then(|v| v.as_str()).map(|s| s.to_string())
                                    } else {
                                        None
                                    }
                                })
                            })
                            .unwrap_or_default();
                        let content_index = assistant_event.get("contentIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        PiRpcEvent::ToolCallStart { content_index, tool_name, tool_call_id }
                    }
                    "toolcall_delta" => {
                        let content_index = assistant_event.get("contentIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        let delta = assistant_event.get("delta").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if delta.is_empty() {
                            PiRpcEvent::Error("internal".into())
                        } else {
                            PiRpcEvent::ToolCallDelta { content_index, delta }
                        }
                    }
                    "toolcall_end" => {
                        let content_index = assistant_event.get("contentIndex").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        if let Some(tool_call) = assistant_event.get("toolCall") {
                            let tool_call_id = tool_call.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            let tool_name = tool_call.get("name").and_then(|v| v.as_str()).unwrap_or("tool").to_string();
                            let args_json = tool_call.get("input")
                                .map(|v| v.to_string())
                                .unwrap_or_else(|| "{}".to_string());
                            PiRpcEvent::ToolCallEnd { content_index, tool_call_id, tool_name, args_json }
                        } else {
                            PiRpcEvent::Error("internal".into())
                        }
                    }
                    _ => PiRpcEvent::Error("internal".into()),
                }
            } else {
                PiRpcEvent::Error("internal".into())
            }
        }
        "tool_execution_start" => {
            let id = val["toolCallId"].as_str().unwrap_or("").to_string();
            let name = val["toolName"].as_str().unwrap_or("tool").to_string();
            let input = val["args"].clone();
            PiRpcEvent::ToolUse { id, name, input }
        }
        "tool_execution_end" => {
            let tool_use_id = val["toolCallId"].as_str().unwrap_or("").to_string();
            let content = val["result"].get("content")
                .and_then(|c| c.as_array())
                .and_then(|arr| arr.first())
                .and_then(|block| block.get("text"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let is_error = val["isError"].as_bool().unwrap_or(false);
            PiRpcEvent::ToolResult { tool_use_id, content, is_error }
        }
        "extension_ui_request" => {
            let method = val["method"].as_str().unwrap_or("notify").to_string();
            match method.as_str() {
                "select" => {
                    PiRpcEvent::Question {
                        id: val["id"].as_str().unwrap_or("").to_string(),
                        method,
                        title: val["title"].as_str().map(|s| s.to_string()),
                        options: val["options"]
                            .as_array()
                            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect()),
                        message: None,
                    }
                }
                "confirm" => {
                    PiRpcEvent::Question {
                        id: val["id"].as_str().unwrap_or("").to_string(),
                        method,
                        title: None,
                        options: None,
                        message: val["message"].as_str().map(|s| s.to_string()),
                    }
                }
                "input" | "editor" => {
                    PiRpcEvent::Question {
                        id: val["id"].as_str().unwrap_or("").to_string(),
                        method,
                        title: None,
                        options: None,
                        message: val["placeholder"].as_str().map(|s| s.to_string()),
                    }
                }
                // Fire-and-forget: setStatus, notify, setWidget — skip them
                _ => PiRpcEvent::Error("fire-and-forget".into()),
            }
        }
        "agent_end" => {
            let output_text = val.get("messages")
                .and_then(|m| m.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter(|msg| msg.get("role").and_then(|v| v.as_str()) == Some("assistant"))
                        .filter_map(|msg| {
                            msg.get("content").and_then(|c| c.as_array())
                                .map(|blocks| {
                                    blocks.iter()
                                        .filter(|b| b.get("type").and_then(|v| v.as_str()) == Some("text"))
                                        .filter_map(|b| b.get("text").and_then(|v| v.as_str()))
                                        .collect::<Vec<_>>()
                                        .join("")
                                })
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_default();
            PiRpcEvent::Done { output_text: Some(output_text) }
        }
        "error" | "extension_error" => {
            let msg = val.get("error")
                .and_then(|e| e.get("message"))
                .and_then(|v| v.as_str())
                .or_else(|| val.get("error").and_then(|v| v.as_str()))
                .unwrap_or("Unknown error")
                .to_string();
            PiRpcEvent::Error(msg)
        }
        "response" => {
            // Already handled above; this is a fallback for malformed responses
            PiRpcEvent::Error("internal".into())
        }
        "message_end" => PiRpcEvent::MessageEnd,
        // Other events (turn_start, turn_end, message_start, agent_start, compaction_*, auto_retry_*) — ignore
        _ => PiRpcEvent::Error("internal".into()),
    }
}

// ── Event emission helper ──

fn emit_status(app: &AppHandle, session_id: &str, status: &str) {
    let _ = app.emit("pi-rpc:status", PiRpcEventPayload {
        session_id: session_id.to_string(),
        status: Some(status.to_string()),
        ..Default::default()
    });
}

fn emit_event(app: &AppHandle, event: &str, payload: PiRpcEventPayload) {
    let _ = app.emit(event, payload);
}

// ── Spawn + event loop ──

/// Spawn a pi session via native pi --mode rpc.
pub fn spawn_rpc_session(
    session_id: &str,
    session_prompt: Option<&str>,
    app_handle: AppHandle,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
    numeric_id: u32,
) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;

    // Resolve pi binary: try PATH first, then known nvm location
    let pi_bin = which_pi()?;

    let mut command = Command::new(&pi_bin);
    command
        .args(["--mode", "rpc"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .current_dir(&workspace_root);

    // Set env vars so the pi extension bridge events carry the correct
    // session identity for the harness event gating system.
    command.env("RH_GUI_TERMINAL_SESSION_ID", numeric_id.to_string());
    if cfg!(debug_assertions) {
        command.env("REPOHUB_GUI_DEV", "1");
    }

    let child = command.spawn()
        .map_err(|e| format!("Failed to spawn pi --mode rpc: {e}"))?;

    run_event_loop(session_id, session_prompt, child, app_handle, state)?;
    Ok(())
}

// ── Gap-closure helpers (file-based operations) ──

fn pi_agent_dir() -> Result<std::path::PathBuf, String> {
    let home = std::env::var("HOME").unwrap_or_default();
    Ok(Path::new(&home).join(".pi/agent"))
}

pub fn read_settings_json() -> Result<String, String> {
    let settings_path = pi_agent_dir()?.join("settings.json");
    fs::read_to_string(&settings_path)
        .map_err(|e| format!("Failed to read settings.json: {e}"))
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

pub fn write_settings_key(key: &str, value: &JsonValue) -> Result<(), String> {
    let settings_path = pi_agent_dir()?.join("settings.json");
    let content = fs::read_to_string(&settings_path)
        .unwrap_or_else(|_| "{}".to_string());
    let mut settings: JsonValue = serde_json::from_str(&content)
        .unwrap_or(serde_json::json!({}));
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

pub fn parse_settings_response(raw: &str) -> JsonValue {
    let settings: JsonValue = serde_json::from_str(raw).unwrap_or(serde_json::json!({}));
    serde_json::json!({
        "settings": {
            "thinkingLevel": settings.get("defaultThinkingLevel").and_then(|v| v.as_str()).unwrap_or("medium"),
            "thinkingLevels": ["off", "minimal", "low", "medium", "high", "xhigh"],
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
    let default_label = path.file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();
    let mut label = default_label.clone();
    let mut created_ts = String::new();
    let mut last_ts = String::new();

    if let Ok(file) = fs::File::open(path) {
        use std::io::BufRead;
        let reader = std::io::BufReader::new(file);
        let mut latest_line_ts: Option<String> = None;
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&line) {
                let entry_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
                // Track the most recent timestamp from any entry
                if let Some(ts) = val.get("timestamp").and_then(|v| v.as_str()) {
                    if !ts.is_empty() {
                        latest_line_ts = Some(ts.to_string());
                    }
                }
                if entry_type == "session" {
                    if let Some(ts) = val.get("timestamp").and_then(|v| v.as_str()) {
                        created_ts = ts.to_string();
                    }
                    // For session line, update last_ts too
                    if let Some(ts) = &latest_line_ts {
                        if !ts.is_empty() {
                            last_ts = ts.clone();
                        }
                    }
                } else if entry_type == "message" {
                    if let Some(msg) = val.get("message") {
                        // Capture first user message as label
                        if label == default_label && msg.get("role").and_then(|v| v.as_str()) == Some("user") {
                            if let Some(content) = msg.get("content") {
                                let text = if let Some(s) = content.as_str() {
                                    s.to_string()
                                } else if let Some(arr) = content.as_array() {
                                    arr.iter()
                                        .filter_map(|b| b.get("text").and_then(|v| v.as_str()))
                                        .collect::<Vec<_>>()
                                        .join(" ")
                                } else {
                                    String::new()
                                };
                                if !text.is_empty() {
                                    let truncated: String = text.chars().take(120).collect();
                                    if text.len() > 120 { label = format!("{}…", truncated) }
                                    else { label = truncated; }
                                }
                            }
                        }
                    }
                }
                // Update last_ts from the most recent line seen so far
                if let Some(ts) = &latest_line_ts {
                    if !ts.is_empty() {
                        last_ts = ts.clone();
                    }
                }
            }
        }
    }
    // Fallback to created_ts if no activity timestamp found
    if last_ts.is_empty() {
        last_ts = created_ts.clone();
    }
    (label, created_ts, last_ts)
}

/// Recursively find all `.jsonl` files under `dir`, walking into subdirectories.
/// Returns up to 30 sessions sorted by last activity (most recent first).
fn collect_sessions(dir: &Path) -> Vec<JsonValue> {
    let mut sessions: Vec<(String, JsonValue)> = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                sessions.extend(collect_sessions(&path).into_iter().map(|v| {
                    // Re-parse sort key from the json value
                    let sort_key = v.get("sortKey").and_then(|s| s.as_str()).unwrap_or("").to_string();
                    (sort_key, v)
                }));
            } else if path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                if let Some(name) = path.file_stem().and_then(|n| n.to_str()) {
                    let (label, created_ts, last_ts) = read_session_meta(&path);
                    // Use last_ts as sort key (ISO format sorts lexicographically)
                    let sort_key = if !last_ts.is_empty() { last_ts.clone() } else { created_ts.clone() };
                    sessions.push((sort_key.clone(), serde_json::json!({
                        "id": name,
                        "path": path.to_string_lossy(),
                        "label": label,
                        "timestamp": last_ts,
                        "sortKey": sort_key,
                    })));
                }
            }
        }
    }
    // Sort descending (most recent first) by sortKey (ISO 8601 dates sort lexicographically)
    sessions.sort_by(|a, b| b.0.cmp(&a.0));
    // Take only the last 30 most recent
    let top: Vec<JsonValue> = sessions.into_iter().take(30).map(|(_, v)| v).collect();
    top
}

pub fn list_sessions_json() -> Result<String, String> {
    let sessions_dir = pi_agent_dir()?.join("sessions");
    if !sessions_dir.exists() {
        return Ok(serde_json::to_string(&serde_json::json!({ "sessions": [] }))
            .unwrap_or_default());
    }
    let sessions = collect_sessions(&sessions_dir);
    Ok(serde_json::to_string(&serde_json::json!({ "sessions": sessions }))
        .unwrap_or_else(|_| "{\"sessions\":[]}".to_string()))
}

/// Resolve the pi binary path. Checks PATH, then known nvm/global locations.
fn which_pi() -> Result<String, String> {
    // Try `which pi` first
    if let Ok(output) = std::process::Command::new("which").arg("pi").output() {
        if output.status.success() {
            let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !path.is_empty() {
                return Ok(path);
            }
        }
    }
    // Fall back to common locations
    let home = std::env::var("HOME").unwrap_or_default();
    // Try nvm versions directory — find the latest version
    let nvm_versions = std::path::Path::new(&home).join(".nvm/versions/node");
    if nvm_versions.exists() {
        if let Ok(entries) = std::fs::read_dir(&nvm_versions) {
            let mut paths: Vec<_> = entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .map(|e| e.path().join("bin/pi"))
                .filter(|p| p.exists())
                .collect();
            if !paths.is_empty() {
                // Sort descending — prefer latest version
                paths.sort_by(|a, b| b.cmp(a));
                return Ok(paths[0].to_string_lossy().to_string());
            }
        }
    }
    // Try other common paths
    let candidates = [
        format!("{home}/.local/bin/pi"),
        "/usr/local/bin/pi".to_string(),
    ];
    for candidate in &candidates {
        if std::path::Path::new(candidate).exists() {
            return Ok(candidate.clone());
        }
    }
    Err("pi binary not found in PATH or known locations".to_string())
}

/// Internal: run the stdout event loop for a spawned child process.
/// Shared by both sidecar and native RPC spawn paths.
fn run_event_loop(
    session_id: &str,
    session_prompt: Option<&str>,
    mut child: std::process::Child,
    app_handle: AppHandle,
    state: Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) -> Result<(), String> {
    let stdin = child.stdin.take().ok_or("Failed to capture pi stdin")?;
    let stdout = child.stdout.take().ok_or("Failed to capture pi stdout")?;

    // Store stdin handle in global state
    {
        let mut sessions = state.lock().map_err(|e| format!("Lock error: {e}"))?;
        sessions.insert(session_id.to_string(), PiRpcSessionHandle { stdin });
    }

    let sid = session_id.to_string();
    let app = app_handle.clone();
    let state_clone = state.clone();

    // Spawn background thread for event loop — owns the Child process
    std::thread::spawn(move || {
        emit_status(&app, &sid, "connecting");

        let mut reader = BufReader::new(stdout);
        let mut line = String::new();

        emit_status(&app, &sid, "connected");

        // Accumulate streaming tool call args (keyed by contentIndex)
        let mut tool_call_acc: HashMap<usize, (String, String, String)> = HashMap::new();

        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => {
                    // EOF — process exited
                    emit_status(&app, &sid, "disconnected");
                    if let Ok(mut sessions) = state_clone.lock() {
                        sessions.remove(&sid);
                    }
                    // Kill the child if still running
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                Ok(_) => {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }

                    let event = map_raw_event(trimmed);

                    // Skip internal/fire-and-forget events
                    match &event {
                        PiRpcEvent::Error(e) if e == "internal" || e == "fire-and-forget" => continue,
                        _ => {}
                    }

                    match &event {
                        PiRpcEvent::TextDelta(delta) => {
                            emit_event(&app, "pi-rpc:text", PiRpcEventPayload {
                                session_id: sid.clone(),
                                delta: Some(delta.clone()),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::ThinkingDelta(delta) => {
                            emit_event(&app, "pi-rpc:thinking", PiRpcEventPayload {
                                session_id: sid.clone(),
                                delta: Some(delta.clone()),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::ThinkingEnd => {
                            emit_event(&app, "pi-rpc:thinking-end", PiRpcEventPayload {
                                session_id: sid.clone(),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::MessageEnd => {
                            emit_event(&app, "pi-rpc:message-end", PiRpcEventPayload {
                                session_id: sid.clone(),
                                ..Default::default()
                            });
                        }

                        PiRpcEvent::ToolUse { id, name, input } => {
                            emit_event(&app, "pi-rpc:tool-use", PiRpcEventPayload {
                                session_id: sid.clone(),
                                id: Some(id.clone()),
                                name: Some(name.clone()),
                                input: Some(input.clone()),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::ToolResult { tool_use_id, content, is_error } => {
                            emit_event(&app, "pi-rpc:tool-result", PiRpcEventPayload {
                                session_id: sid.clone(),
                                tool_use_id: Some(tool_use_id.clone()),
                                content: Some(content.clone()),
                                is_error: Some(*is_error),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::Question { id, method, title, options, message } => {
                            emit_event(&app, "pi-rpc:question", PiRpcEventPayload {
                                session_id: sid.clone(),
                                id: Some(id.clone()),
                                method: Some(method.clone()),
                                title: title.clone(),
                                options: options.clone(),
                                message: message.clone(),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::Done { .. } => {
                            emit_event(&app, "pi-rpc:done", PiRpcEventPayload {
                                session_id: sid.clone(),
                                ..Default::default()
                            });
                            emit_status(&app, &sid, "idle");
                        }
                        PiRpcEvent::Response { command, data, .. } => {
                            // RPC gap: translate get_fork_messages → get_session_tree
                            if command == "get_fork_messages" {
                                let entries = data.get("messages")
                                    .and_then(|m| m.as_array())
                                    .map(|msgs| {
                                        msgs.iter().map(|msg| serde_json::json!({
                                            "id": msg.get("entryId").and_then(|v| v.as_str()).unwrap_or(""),
                                            "parentId": null,
                                            "type": "message",
                                            "role": msg.get("role").and_then(|v| v.as_str()).unwrap_or("unknown"),
                                            "text": msg.get("text").and_then(|v| v.as_str()).unwrap_or(""),
                                            "isCurrent": false,
                                            "isLeaf": true,
                                            "childCount": 0,
                                        })).collect::<Vec<_>>()
                                    })
                                    .unwrap_or_default();
                                emit_event(&app, "pi-rpc:response", PiRpcEventPayload {
                                    session_id: sid.clone(),
                                    command: Some("get_session_tree".to_string()),
                                    data: Some(serde_json::json!({"entries": entries})),
                                    ..Default::default()
                                });
                            } else if command == "get_session_stats" {
                                let tokens = data.get("tokens").cloned();
                                let cost = data.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0);
                                let context_usage = data.get("contextUsage").cloned();
                                let assistant_msgs = data.get("assistantMessages").cloned();
                                emit_event(&app, "pi-rpc:response", PiRpcEventPayload {
                                    session_id: sid.clone(),
                                    command: Some("get_session_stats".to_string()),
                                    data: Some(serde_json::json!({
                                        "tokens": tokens,
                                        "cost": cost,
                                        "contextUsage": context_usage,
                                        "assistantMessages": assistant_msgs,
                                    })),
                                    ..Default::default()
                                });
                            } else {
                                emit_event(&app, "pi-rpc:response", PiRpcEventPayload {
                                    session_id: sid.clone(),
                                    command: Some(command.clone()),
                                    data: Some(data.clone()),
                                    ..Default::default()
                                });
                            }
                        }
                        PiRpcEvent::ToolCallStart { content_index, tool_name, tool_call_id } => {
                            tool_call_acc.entry(*content_index).or_insert_with(|| (String::new(), tool_name.clone(), tool_call_id.clone()));
                        }
                        PiRpcEvent::ToolCallDelta { content_index, delta } => {
                            let entry = tool_call_acc.entry(*content_index).or_insert_with(|| (String::new(), String::new(), String::new()));
                            entry.0.push_str(delta);
                            // Emit incremental update so frontend shows streaming preview
                            // Use the stable tool_call_id from ToolCallStart when available
                            let stable_id = if !entry.2.is_empty() {
                                entry.2.clone()
                            } else {
                                format!("pending-{content_index}")
                            };
                            emit_event(&app, "pi-rpc:toolcall-update", PiRpcEventPayload {
                                session_id: sid.clone(),
                                id: Some(stable_id),
                                name: Some(String::new()),
                                input: Some(serde_json::Value::String(entry.0.clone())),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::ToolCallEnd { content_index, tool_call_id, tool_name, args_json } => {
                            // Use the accumulated delta JSON if we have it; fall back to args_json from toolcall_end
                            let (final_args, acc_tool_name) = if let Some((acc_json, name, _)) = tool_call_acc.remove(content_index) {
                                let args = if !acc_json.is_empty() { acc_json } else { args_json.clone() };
                                let name = if !name.is_empty() { name } else { tool_name.clone() };
                                (args, name)
                            } else {
                                (args_json.clone(), tool_name.clone())
                            };
                            emit_event(&app, "pi-rpc:toolcall-update", PiRpcEventPayload {
                                session_id: sid.clone(),
                                id: Some(tool_call_id.clone()),
                                name: Some(acc_tool_name),
                                input: Some(serde_json::Value::String(final_args)),
                                ..Default::default()
                            });
                        }
                        PiRpcEvent::Error(msg) => {
                            emit_event(&app, "pi-rpc:error", PiRpcEventPayload {
                                session_id: sid.clone(),
                                message: Some(msg.clone()),
                                ..Default::default()
                            });
                            emit_status(&app, &sid, "error");
                        }
                    }
                }
                Err(e) => {
                    emit_event(&app, "pi-rpc:error", PiRpcEventPayload {
                        session_id: sid.clone(),
                        message: Some(format!("Event loop error: {e}")),
                        ..Default::default()
                    });
                    emit_status(&app, &sid, "error");
                    if let Ok(mut sessions) = state_clone.lock() {
                        sessions.remove(&sid);
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
            }
        }
    });

    // If an initial prompt was provided, send it after a brief delay to let the
    // RPC session initialise.
    if let Some(prompt) = session_prompt {
        let sid = session_id.to_string();
        let prompt_owned = prompt.to_string();
        let state = state.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if let Ok(mut sessions) = state.lock() {
                if let Some(handle) = sessions.get_mut(&sid) {
                    let _ = handle.send_prompt(&prompt_owned);
                }
            }
        });
    }

    Ok(())
}

/// Scan .claude/commands/ for workspace slash commands (rh-* prefixed .md files).
/// Parses the first H1 heading as the command description.
pub fn scan_claude_commands(workspace_root: &Path) -> Vec<serde_json::Value> {
    let dir = workspace_root.join(".claude/commands");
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
                "source": "claude-command"
            }));
        }
    }
    cmds
}

// ── Tests ──

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_map_text_delta() {
        let raw = r#"{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Hello"}}"#;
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
            PiRpcEvent::ToolUse { id, name, input, .. } => {
                assert_eq!(id, "call_1");
                assert_eq!(name, "bash");
                assert_eq!(input["command"], "ls -la");
            }
            other => panic!("Expected ToolUse, got {:?}", other),
        }
    }

    #[test]
    fn test_map_tool_result() {
        let raw = r#"{"type":"tool_execution_end","toolCallId":"call_1","result":{"content":[{"type":"text","text":"total 42"}]},"isError":false}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolResult { tool_use_id, content, is_error } => {
                assert_eq!(tool_use_id, "call_1");
                assert_eq!(content, "total 42");
                assert!(!is_error);
            }
            other => panic!("Expected ToolResult, got {:?}", other),
        }
    }

    #[test]
    fn test_map_agent_end() {
        let raw = r#"{"type":"agent_end","messages":[{"role":"assistant","content":[{"type":"text","text":"Done"}]}]}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Done { output_text, .. } => {
                assert_eq!(output_text.unwrap(), "Done");
            }
            other => panic!("Expected Done, got {:?}", other),
        }
    }

    #[test]
    fn test_map_error() {
        let raw = r#"{"type":"error","error":{"message":"Something went wrong"}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Error(msg) => assert_eq!(msg, "Something went wrong"),
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_map_question_select() {
        let raw = r#"{"type":"extension_ui_request","id":"q1","method":"select","title":"Pick one","options":["A","B"]}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Question { id, method, options, .. } => {
                assert_eq!(id, "q1");
                assert_eq!(method, "select");
                assert_eq!(options.unwrap(), vec!["A".to_string(), "B".to_string()]);
            }
            other => panic!("Expected Question, got {:?}", other),
        }
    }

    #[test]
    fn test_map_internal_event_skipped() {
        let raw = r#"{"type":"agent_start"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Error(msg) => assert_eq!(msg, "internal"),
            other => panic!("Expected Error('internal'), got {:?}", other),
        }
    }

    #[test]
    fn test_map_message_end() {
        let raw = r#"{"type":"message_end"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::MessageEnd => {}, // now handled, not skipped
            other => panic!("Expected MessageEnd, got {:?}", other),
        }
    }

    #[test]
    fn test_map_invalid_json() {
        let raw = "not json at all";
        match map_raw_event(raw) {
            PiRpcEvent::Error(msg) => assert!(msg.starts_with("Failed to parse JSONL")),
            other => panic!("Expected Error, got {:?}", other),
        }
    }

    #[test]
    fn test_map_toolcall_start_extracts_id_and_name() {
        let raw = r#"{"type":"message_update","message":{"content":[{"type":"tool_use","id":"call_42","name":"bash"}]},"assistantMessageEvent":{"type":"toolcall_start","contentIndex":0}}"#;
        match map_raw_event(raw) {
            PiRpcEvent::ToolCallStart { content_index, tool_name, tool_call_id } => {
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
    fn test_map_fire_and_forget_extension_ui_request() {
        // setStatus, notify, setWidget are fire-and-forget — should produce Error("fire-and-forget")
        let raw = r#"{"type":"extension_ui_request","id":"q1","method":"setStatus","status":"ok"}"#;
        match map_raw_event(raw) {
            PiRpcEvent::Error(msg) => assert_eq!(msg, "fire-and-forget"),
            other => panic!("Expected Error('fire-and-forget'), got {:?}", other),
        }
    }
}
