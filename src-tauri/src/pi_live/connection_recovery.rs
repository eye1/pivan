//! Native wake/network hints and same-handle continuation. No subprocess launch.
use super::{recovery, RpcGlobalState};
use pivan_domain::pi_live::connection_recovery::{transient_connection_error, Recovery};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, OnceLock,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const AUTOMATIC_MESSAGE: &str = "Automatic connection recovery: The previous run was interrupted by a transient provider connection failure. Continue the already-authorized unfinished work in this same session, using its current history and model. Do not repeat completed tool actions or resend the original request. This automatic message is not operator input, new consent, a task Start, or approval of any gate. Respect current Stop/Pause, questions and task controls; if no authorized work remains, do not start new work.";
static CLOCK: OnceLock<Instant> = OnceLock::new();
static HANDLER: OnceLock<Box<dyn Fn(u32) + Send + Sync>> = OnceLock::new();
static ONLINE: AtomicBool = AtomicBool::new(true);
static SWEEPING: AtomicBool = AtomicBool::new(false);
static NEW_WINDOW: AtomicBool = AtomicBool::new(false);
fn now() -> u64 {
    CLOCK.get_or_init(Instant::now).elapsed().as_millis() as u64
}

#[derive(Default)]
pub(super) struct SessionRecovery {
    pub(super) policy: Recovery,
    pending: Option<String>,
    acknowledgment: Option<bool>,
    notice: Option<&'static str>,
    input_at: Option<u64>,
    last_failure_at: u64,
}
impl SessionRecovery {
    pub(super) fn command(&mut self, value: &Value) {
        if self.pending.as_deref().is_some_and(|id| value["id"] == id) {
            return;
        }
        match value["type"].as_str().unwrap_or("") {
            "prompt" | "steer" | "follow_up" | "extension_ui_response" => {
                self.policy.input();
                self.input_at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .and_then(|duration| u64::try_from(duration.as_millis()).ok());
                self.pending = None;
                self.acknowledgment = None;
                self.notice = None;
            }
            kind if kind.starts_with("get_")
                || matches!(kind, "session_info" | "list_sessions") => {}
            _ => {
                self.policy.invalidate();
                self.pending = None;
            }
        }
    }
    pub(super) fn observe(&mut self, value: &Value) {
        match value["type"].as_str().unwrap_or("") {
            "response"
                if value["command"] == "prompt"
                    && self.pending.as_deref().is_some_and(|id| value["id"] == id) =>
            {
                self.acknowledgment = value["success"].as_bool();
            }
            "message_end" | "turn_end" if value["message"]["role"] == "assistant" => {
                self.assistant(&value["message"])
            }
            "agent_end" => {
                if let Some(messages) = value["messages"].as_array() {
                    if let Some(message) = messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                    {
                        self.assistant(message);
                    }
                }
            }
            "agent_settled" => self.policy.settle(value["aborted"] == true),
            "extension_ui_request"
                if matches!(
                    value["method"].as_str(),
                    Some("select" | "confirm" | "input" | "editor")
                ) =>
            {
                self.policy.exclude()
            }
            "ui_prompt_start" | "error" => self.policy.exclude(),
            "queue_update"
                if [
                    "steering",
                    "followUp",
                    "steeringQueue",
                    "followUpQueue",
                    "followUps",
                ]
                .iter()
                .any(|key| {
                    value[*key]
                        .as_array()
                        .is_some_and(|items| !items.is_empty())
                }) || ["steeringCount", "followUpCount"]
                    .iter()
                    .any(|key| value[*key].as_u64().is_some_and(|count| count > 0)) =>
            {
                self.policy.progress()
            }
            "agent_start"
            | "turn_start"
            | "message_start"
            | "message_update"
            | "tool_execution_start"
            | "auto_retry_start"
            | "compaction_start"
            | "summarization_retry_scheduled" => self.policy.progress(),
            _ => {}
        }
    }
    fn assistant(&mut self, message: &Value) {
        if message["stopReason"] == "error" {
            // The existing text questionnaire surface may already be waiting even
            // when Pi reports no extension UI request. Conservatively preserve it.
            if message["content"].as_array().is_some_and(|blocks| {
                blocks.iter().any(|block| {
                    block["text"]
                        .as_str()
                        .is_some_and(|text| text.contains("pivan-questionnaire"))
                })
            }) {
                self.policy.exclude();
                return;
            }
            // A prior-run envelope cannot authorize newer input. Missing/uncertain
            // timestamps fail closed; duplicate message/turn/agent envelopes are no-ops.
            let Some(at) = message["timestamp"].as_u64() else {
                self.policy.invalidate();
                return;
            };
            if !self.input_at.is_some_and(|input| at > input) || at <= self.last_failure_at {
                return;
            }
            self.last_failure_at = at;
            self.policy.failure(
                message["errorMessage"]
                    .as_str()
                    .is_some_and(transient_connection_error),
            );
        } else {
            self.policy.progress();
        }
    }
}

fn notice<R: Runtime>(
    app: &AppHandle<R>,
    sid: &str,
    live: &mut SessionRecovery,
    message: &'static str,
) {
    if live.notice == Some(message) {
        return;
    }
    live.notice = Some(message);
    let _ = app.emit(
        "pi-rpc:progress",
        json!({"sessionId":sid, "eventType":"connection_recovery", "message":message}),
    );
}
const FALLBACK: &str = "Could not resume automatically. Use the session's normal message or Resume action when ready; no work was replayed.";

fn sweep_session<R: Runtime>(app: &AppHandle<R>, sid: &str) {
    let state = app.state::<RpcGlobalState>();
    let reserved = (|| {
        let handles = state.0.lock().ok()?;
        let handle = handles.get(sid)?;
        let mut live = handle.recovery.lock().ok()?;
        let stamp = now();
        if live.connection.policy.exhausted(stamp) {
            notice(app, sid, &mut live.connection, FALLBACK);
            return None;
        }
        if !live.connection.policy.eligible(stamp) {
            return None;
        }
        if !ONLINE.load(Ordering::Acquire) {
            notice(app, sid, &mut live.connection, "Waiting for connection");
            return None;
        }
        let Some(history) = live.connection_history() else {
            notice(app, sid, &mut live.connection, FALLBACK);
            live.connection.policy.invalidate();
            return None;
        };
        let workspace = live.workspace.clone()?;
        let generation = live.connection.policy.reserve_read(stamp)?;
        notice(app, sid, &mut live.connection, "Recovering connection…");
        Some((handle.recovery.clone(), generation, history, workspace))
    })();
    let Some((identity, generation, history, workspace)) = reserved else {
        return;
    };
    // Correlated native/Pi cut; never block while holding the registry mutex.
    let inactive = recovery::connection_inactive(&state, sid, &workspace, &identity, &history);
    match inactive {
        Ok(true) => {}
        result => {
            if let Ok(mut live) = identity.lock() {
                if !live.connection.policy.is_current(generation) {
                    return;
                }
                if result.is_ok() {
                    live.connection.policy.progress(); // Existing Pi work always takes precedence.
                } else if live.connection.policy.exhausted(now()) {
                    notice(app, sid, &mut live.connection, FALLBACK);
                    live.connection.policy.invalidate();
                } else {
                    notice(
                        app,
                        sid,
                        &mut live.connection,
                        "Could not confirm the connection; checking again briefly",
                    );
                }
            }
            return;
        }
    }
    let id = format!("pivan-connection-{}-{generation}", now());
    let sent = (|| -> Result<(), String> {
        let mut handles = state.0.lock().map_err(|e| e.to_string())?;
        let handle = handles.get_mut(sid).ok_or("Session closed")?;
        if !Arc::ptr_eq(&identity, &handle.recovery) || handle.ownership.is_none() {
            return Err("Live ownership unavailable".into());
        }
        if let Some(task) = &handle.task_path {
            handle
                .start_channel
                .as_ref()
                .ok_or("Task authority unavailable")?
                .lock()
                .map_err(|e| e.to_string())?
                .check_connection_recovery(task, sid)?;
        }
        {
            let mut live = identity.lock().map_err(|e| e.to_string())?;
            if live.connection_history().as_deref() != Some(&history)
                || !ONLINE.load(Ordering::Acquire)
                || !live.connection.policy.consume(generation, now())
            {
                return Err("Recovery superseded".into());
            }
            live.connection.pending = Some(id.clone());
            live.connection.acknowledgment = None;
        }
        // Consume before IO. A failed/partial write is uncertain, never permission to resend.
        handle.send_prompt_with_id(AUTOMATIC_MESSAGE, &[], Some(&id), None)
    })();
    let attempted = identity
        .lock()
        .ok()
        .is_some_and(|live| live.connection.pending.as_deref() == Some(&id));
    if attempted {
        // A state read also drains any earlier prompt response on the same JSONL stream.
        let reconciled =
            recovery::connection_inactive(&state, sid, &workspace, &identity, &history);
        if let Ok(mut live) = identity.lock() {
            if live.connection.pending.as_deref() != Some(&id) {
                return;
            }
            let message = match live.connection.acknowledgment {
                    Some(true) if live.connection.policy.exhausted(now()) => FALLBACK,
                    Some(true) => "Automatic connection recovery accepted by Pi",
                    Some(false) => "Pi refused automatic recovery. Send a message when ready; no automatic resend will occur.",
                    None => if reconciled.is_ok() {
                        "Automatic recovery acceptance is uncertain. Check the session before sending input; no automatic resend will occur."
                    } else {
                        "Automatic recovery could not be confirmed. Check the session before sending input; no automatic resend will occur."
                    },
                };
            notice(app, sid, &mut live.connection, message);
        }
    } else if sent.is_err() {
        if let Ok(mut live) = identity.lock() {
            if live.connection.policy.is_current(generation) {
                notice(app, sid, &mut live.connection, FALLBACK);
                live.connection.policy.invalidate();
            }
        }
    }
}

fn hint<R: Runtime>(app: &AppHandle<R>, code: u32) {
    if code == 2 {
        ONLINE.store(false, Ordering::Release);
        return;
    }
    if code == 1 {
        ONLINE.store(true, Ordering::Release);
    }
    if code > 2 {
        return;
    }
    if let Ok(handles) = app.state::<RpcGlobalState>().0.lock() {
        for handle in handles.values() {
            if let Ok(mut live) = handle.recovery.lock() {
                if live.connection.policy.hint(now()) {
                    NEW_WINDOW.store(true, Ordering::Release);
                }
            }
        }
    }
    start_sweep(app);
}

fn start_sweep<R: Runtime>(app: &AppHandle<R>) {
    if SWEEPING.swap(true, Ordering::AcqRel) {
        return;
    }
    NEW_WINDOW.store(false, Ordering::Release);
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        for seconds in [0, 5, 15, 30, 60, 120] {
            std::thread::sleep(Duration::from_secs(seconds).saturating_sub(started.elapsed()));
            let sessions = app
                .state::<RpcGlobalState>()
                .0
                .lock()
                .map(|handles| handles.keys().cloned().collect::<Vec<_>>())
                .unwrap_or_default();
            for sid in sessions {
                sweep_session(&app, &sid);
            }
        }
        SWEEPING.store(false, Ordering::Release);
        // Only a genuinely new interruption window can require another finite sweep.
        // Duplicate hints cannot replenish a run's deadline or keep this worker alive.
        if NEW_WINDOW.swap(false, Ordering::AcqRel) {
            start_sweep(&app);
        }
    });
}

#[cfg(debug_assertions)]
pub(super) fn fixture_hint<R: Runtime>(
    app: &AppHandle<R>,
    code: u32,
    workspace: &std::path::Path,
) -> Result<(), String> {
    if code > 2
        || std::env::var("PIVAN_PI_RPC_SOURCE").as_deref() != Ok("system")
        || std::fs::read_to_string(workspace.join("AGENTS.md"))
            .ok()
            .as_deref()
            != Some("# Disposable Pi error smoke workspace\n")
    {
        return Err("Connection hints require the disposable raw-protocol fixture".into());
    }
    #[cfg(target_os = "macos")]
    if code == 0 {
        return app
            .run_on_main_thread(|| {
                extern "C" {
                    fn pivan_connection_fixture_wake();
                }
                // Exercise the real notification observer, never host sleep.
                unsafe { pivan_connection_fixture_wake() };
            })
            .map_err(|error| error.to_string());
    }
    hint(app, code);
    Ok(())
}

pub(crate) fn start<R: Runtime>(app: AppHandle<R>) {
    if HANDLER.set(Box::new(move |code| hint(&app, code))).is_ok() {
        observe_platform();
    }
}

fn observe_platform() {
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn pivan_connection_observe(callback: extern "C" fn(u32));
        }
        extern "C" fn callback(code: u32) {
            if let Some(handler) = HANDLER.get() {
                handler(code);
            }
        }
        // App setup is on the main thread; callbacks are thin availability hints only.
        unsafe { pivan_connection_observe(callback) };
    }
}

#[cfg(test)]
#[path = "connection_recovery/tests.rs"]
mod tests;
