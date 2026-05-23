use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::env;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

use crate::workspace_ops::{current_workspace_root, ensure_workspace_path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalSessionInfo {
    pub(crate) id: u32,
    pub(crate) cwd: String,
    pub(crate) shell: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalOutputEvent {
    pub(crate) session_id: u32,
    pub(crate) data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TerminalExitEvent {
    pub(crate) session_id: u32,
}

struct TerminalSession {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Box<dyn Child + Send>,
}

#[derive(Default)]
pub(crate) struct TerminalState {
    next_id: AtomicU32,
    sessions: Mutex<HashMap<u32, TerminalSession>>,
    /// RPC session mapping: numeric pseudo-terminal ID → UUID string.
    /// The numeric ID is used by native Pi RPC events and by explicit
    /// rh-gui-emit lifecycle events from workspace scripts such as rh-lock.py.
    rpc_sessions: Mutex<HashMap<u32, String>>,
}

impl TerminalState {
    /// Register an RPC session with a new numeric pseudo-terminal ID.
    /// Returns the assigned numeric ID.
    pub(crate) fn register_rpc_session(&self, uuid: &str) -> u32 {
        let numeric_id = self
            .next_id
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            + 1;
        if let Ok(mut sessions) = self.rpc_sessions.lock() {
            sessions.insert(numeric_id, uuid.to_string());
        }
        numeric_id
    }

    /// Remove an RPC session by its UUID.
    pub(crate) fn remove_rpc_session(&self, uuid: &str) {
        if let Ok(mut sessions) = self.rpc_sessions.lock() {
            sessions.retain(|_, v| v != uuid);
        }
    }

    /// Check if a numeric RPC session ID is registered.
    pub(crate) fn has_rpc_session(&self, numeric_id: u32) -> bool {
        self.rpc_sessions
            .lock()
            .map(|sessions| sessions.contains_key(&numeric_id))
            .unwrap_or(false)
    }
}

pub(crate) fn create_terminal_session(
    cwd: Option<String>,
    app: AppHandle,
    state: State<TerminalState>,
) -> Result<TerminalSessionInfo, String> {
    let workspace_root = current_workspace_root()?;
    let cwd_path = match cwd {
        Some(path) => ensure_workspace_path(&workspace_root, &path)?,
        None => workspace_root,
    };

    let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
    let session_id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: 24,
            cols: 100,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|err| format!("Failed to create PTY: {err}"))?;

    let mut command = CommandBuilder::new(shell.clone());
    command.cwd(cwd_path.clone());
    command.env("TERM", "xterm-256color");
    command.env("RH_GUI_TERMINAL_SESSION_ID", session_id.to_string());
    if cfg!(debug_assertions) {
        command.env("REPOHUB_GUI_DEV", "1");
    }

    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|err| format!("Failed to spawn shell: {err}"))?;

    let writer = pair
        .master
        .take_writer()
        .map_err(|err| format!("Failed to open terminal writer: {err}"))?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|err| format!("Failed to open terminal reader: {err}"))?;

    let writer = Arc::new(Mutex::new(writer));
    let info = TerminalSessionInfo {
        id: session_id,
        cwd: cwd_path.display().to_string(),
        shell: shell.clone(),
    };

    std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        let mut pending_utf8 = Vec::new();
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => {
                    if !pending_utf8.is_empty() {
                        let data = String::from_utf8_lossy(&pending_utf8).to_string();
                        let _ =
                            app.emit("terminal-output", TerminalOutputEvent { session_id, data });
                        pending_utf8.clear();
                    }
                    let _ = app.emit("terminal-exit", TerminalExitEvent { session_id });
                    break;
                }
                Ok(count) => {
                    let (data, remainder) = decode_terminal_utf8(&pending_utf8, &buffer[..count]);
                    pending_utf8 = remainder;
                    if !data.is_empty() {
                        let _ =
                            app.emit("terminal-output", TerminalOutputEvent { session_id, data });
                    }
                }
                Err(_) => {
                    let _ = app.emit("terminal-exit", TerminalExitEvent { session_id });
                    break;
                }
            }
        }
    });

    let session = TerminalSession {
        master: pair.master,
        writer,
        child,
    };

    state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock terminal sessions".to_string())?
        .insert(session_id, session);

    Ok(info)
}

pub(crate) fn terminal_write(
    session_id: u32,
    data: String,
    state: State<TerminalState>,
) -> Result<(), String> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock terminal sessions".to_string())?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| format!("Unknown terminal session: {session_id}"))?;

    let mut writer = session
        .writer
        .lock()
        .map_err(|_| format!("Failed to lock terminal writer: {session_id}"))?;
    writer
        .write_all(data.as_bytes())
        .map_err(|err| format!("Failed to write to terminal {session_id}: {err}"))?;
    writer
        .flush()
        .map_err(|err| format!("Failed to flush terminal {session_id}: {err}"))
}

pub(crate) fn resize_terminal_session(
    session_id: u32,
    cols: u16,
    rows: u16,
    state: State<TerminalState>,
) -> Result<(), String> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock terminal sessions".to_string())?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| format!("Unknown terminal session: {session_id}"))?;

    session
        .master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|err| format!("Failed to resize terminal {session_id}: {err}"))
}

pub(crate) fn close_terminal_session(
    session_id: u32,
    state: State<TerminalState>,
) -> Result<(), String> {
    let mut sessions = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock terminal sessions".to_string())?;
    let mut session = sessions
        .remove(&session_id)
        .ok_or_else(|| format!("Unknown terminal session: {session_id}"))?;

    session
        .child
        .kill()
        .map_err(|err| format!("Failed to close terminal {session_id}: {err}"))
}

pub(crate) fn is_allowed_harness_event(
    state: &State<TerminalState>,
    gui_terminal_session_id: Option<&str>,
) -> bool {
    let Some(gui_terminal_session_id) = gui_terminal_session_id else {
        return false;
    };

    let Ok(session_id) = gui_terminal_session_id.parse::<u32>() else {
        return false;
    };

    // Check RPC sessions (registered via spawn_rpc_session)
    if state.has_rpc_session(session_id) {
        return true;
    }

    let Ok(sessions) = state.sessions.lock() else {
        return false;
    };

    sessions.contains_key(&session_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    // -----------------------------------------------------------------------
    // decode_terminal_utf8 — pure UTF-8 streaming decoder
    // -----------------------------------------------------------------------

    #[test]
    fn test_decode_simple_ascii() {
        let (data, remainder) = decode_terminal_utf8(b"", b"hello");
        assert_eq!(data, "hello");
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_decode_emoji() {
        let (data, remainder) = decode_terminal_utf8(b"", "✅ Done".as_bytes());
        assert_eq!(data, "✅ Done");
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_decode_split_multibyte() {
        // "✅" is E2 9C 85 in UTF-8. Split after first byte.
        let emoji_bytes: &[u8] = &[0xE2, 0x9C, 0x85];
        let (data, pending) = decode_terminal_utf8(b"", &emoji_bytes[..1]);
        assert_eq!(data, "");
        assert_eq!(pending, vec![0xE2]);
        // Now feed the remaining bytes
        let (data2, remainder2) = decode_terminal_utf8(&pending, &emoji_bytes[1..]);
        assert_eq!(data2, "✅");
        assert!(remainder2.is_empty());
    }

    #[test]
    fn test_decode_pending_accumulation() {
        let (data, pending) = decode_terminal_utf8(b"abc", b"def");
        // Combined "abcdef" is valid ASCII
        assert_eq!(data, "abcdef");
        assert!(pending.is_empty());
    }

    #[test]
    fn test_decode_mixed_ascii_utf8() {
        let (data, remainder) = decode_terminal_utf8(b"", "pi ⚡ fast".as_bytes());
        assert_eq!(data, "pi ⚡ fast");
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_decode_newline() {
        let (data, remainder) = decode_terminal_utf8(b"", b"line1\nline2\r\n");
        assert_eq!(data, "line1\nline2\r\n");
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_decode_empty_chunk() {
        let (data, remainder) = decode_terminal_utf8(b"", b"");
        assert_eq!(data, "");
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_decode_pending_with_empty_chunk() {
        let (data, pending) = decode_terminal_utf8(b"ab", b"cd");
        assert_eq!(data, "abcd");
        assert!(pending.is_empty());
    }

    #[test]
    fn test_decode_invalid_utf8_is_lossy_and_clears_remainder() {
        let (data, remainder) = decode_terminal_utf8(b"ok ", &[0xF0, 0x28, 0x8C, 0x28]);
        assert!(data.starts_with("ok "));
        assert!(data.contains('�'));
        assert!(remainder.is_empty());
    }

    #[test]
    fn test_rpc_session_registration_and_removal() {
        let state = TerminalState::default();

        let first = state.register_rpc_session("uuid-1");
        let second = state.register_rpc_session("uuid-2");

        assert_eq!(first, 1);
        assert_eq!(second, 2);
        assert!(state.has_rpc_session(first));
        assert!(state.has_rpc_session(second));

        state.remove_rpc_session("uuid-1");
        assert!(!state.has_rpc_session(first));
        assert!(state.has_rpc_session(second));

        state.remove_rpc_session("missing");
        assert!(state.has_rpc_session(second));
    }
}

fn decode_terminal_utf8(pending: &[u8], chunk: &[u8]) -> (String, Vec<u8>) {
    let mut combined = Vec::with_capacity(pending.len() + chunk.len());
    combined.extend_from_slice(pending);
    combined.extend_from_slice(chunk);

    match std::str::from_utf8(&combined) {
        Ok(valid) => (valid.to_string(), Vec::new()),
        Err(err) => {
            let valid_up_to = err.valid_up_to();
            let valid = String::from_utf8_lossy(&combined[..valid_up_to]).to_string();

            match err.error_len() {
                Some(_error_len) => {
                    let lossily_decoded = String::from_utf8_lossy(&combined).to_string();
                    (lossily_decoded, Vec::new())
                }
                None => (valid, combined[valid_up_to..].to_vec()),
            }
        }
    }
}
