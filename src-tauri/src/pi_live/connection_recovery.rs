use super::{recovery, RpcGlobalState};
use crate::pi_protocol::assistant_connection_failure;
use pivan_domain::pi_live::connection_recovery::{Phase, Recovery};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, Runtime};

#[path = "connection_recovery/connectivity.rs"]
mod connectivity;
pub(super) use connectivity::model_host;

const AUTOMATIC_MESSAGE: &str = "Automatic connection recovery: The previous run was interrupted by a transient provider connection failure. Continue the already-authorized unfinished work in this same session, using its current history and model. Do not repeat completed tool actions or resend the original request. This automatic message is not operator input, new consent, a task Start, or approval of any gate. Respect current Stop/Pause, questions and task controls; if no authorized work remains, do not start new work.";
static CLOCK: OnceLock<Instant> = OnceLock::new();
static HANDLER: OnceLock<Box<dyn Fn(u32) + Send + Sync>> = OnceLock::new();
static ONLINE: AtomicBool = AtomicBool::new(true);
static EVENTS: Mutex<ConnectivityEvents> = Mutex::new(ConnectivityEvents {
    current: 0,
    restored: 0,
    offline: 0,
});

#[derive(Clone, Copy)]
struct ConnectivityEvents {
    current: u64,
    restored: u64,
    offline: u64,
}

fn connectivity_events() -> (ConnectivityEvents, bool) {
    let events = EVENTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (*events, ONLINE.load(Ordering::Acquire))
}
static NEXT_PROMPT: AtomicU64 = AtomicU64::new(1);
fn now() -> u64 {
    u64::try_from(CLOCK.get_or_init(Instant::now).elapsed().as_millis()).unwrap_or(u64::MAX)
}

#[derive(Default)]
pub(super) struct SessionRecovery {
    pub(super) policy: Recovery,
    pending: Option<String>,
    acknowledgment: Option<bool>,
    notice: Option<&'static str>,
    input_at: Option<u64>,
    last_failure_at: u64,
    signal_seen: u64,
    failure_event: Option<u64>,
    manual_fallback: bool,
}
impl SessionRecovery {
    pub(super) fn blocks_auto_continue(&self) -> bool {
        !ONLINE.load(Ordering::Acquire) || self.interrupted() || self.manual_fallback
    }

    pub(super) fn interrupted(&self) -> bool {
        self.policy.phase() != Phase::Active || self.pending.is_some()
    }

    pub(super) fn invalidate(&mut self) {
        self.policy.invalidate();
        self.pending = None;
        self.failure_event = None;
        self.manual_fallback = false;
        connectivity::changed();
    }

    fn exclude(&mut self) {
        self.invalidate();
    }

    pub(super) fn binding_observed(&self) {
        if self.policy.phase() == Phase::Waiting {
            connectivity::changed();
        }
    }

    pub(super) fn command(&mut self, value: &Value) {
        if self
            .pending
            .as_deref()
            .is_some_and(|id| value.get("id").and_then(Value::as_str) == Some(id))
        {
            return;
        }
        match value.get("type").and_then(Value::as_str).unwrap_or("") {
            "prompt" | "steer" | "follow_up" | "extension_ui_response" => {
                self.policy.input();
                self.input_at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .and_then(|duration| u64::try_from(duration.as_millis()).ok());
                self.pending = None;
                self.acknowledgment = None;
                self.failure_event = None;
                self.manual_fallback = false;
                connectivity::changed();
            }
            kind if kind.starts_with("get_")
                || matches!(kind, "session_info" | "list_sessions") => {}
            _ => self.invalidate(),
        }
    }
    pub(super) fn observe(&mut self, value: &Value) {
        let before = self.policy.phase();
        match value.get("type").and_then(Value::as_str).unwrap_or("") {
            "response"
                if value.get("command").and_then(Value::as_str) == Some("prompt")
                    && self
                        .pending
                        .as_deref()
                        .is_some_and(|id| value.get("id").and_then(Value::as_str) == Some(id)) =>
            {
                self.acknowledgment =
                    value
                        .get("success")
                        .and_then(Value::as_bool)
                        .map(|success| {
                            success
                                && value.pointer("/data/disposition").and_then(Value::as_str)
                                    != Some("handled")
                        });
            }
            "message_end" | "turn_end"
                if value.pointer("/message/role").and_then(Value::as_str) == Some("assistant") =>
            {
                self.assistant(value.get("message").unwrap_or(&Value::Null))
            }
            "agent_end" => {
                if let Some(messages) = value.get("messages").and_then(Value::as_array) {
                    if let Some(message) = messages.iter().rev().find(|message| {
                        message.get("role").and_then(Value::as_str) == Some("assistant")
                    }) {
                        self.assistant(message);
                    }
                }
            }
            "agent_settled" => self.policy.settle(
                value.get("aborted").and_then(Value::as_bool) == Some(true),
                now(),
            ),
            "extension_ui_request"
                if matches!(
                    value.get("method").and_then(Value::as_str),
                    Some("select" | "confirm" | "input" | "editor")
                ) =>
            {
                self.exclude()
            }
            "ui_prompt_start" | "error" => self.exclude(),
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
                self.exclude()
            }
            "message_update"
                if matches!(
                    value
                        .pointer("/assistantMessageEvent/type")
                        .and_then(Value::as_str),
                    Some("text_delta" | "thinking_delta" | "toolcall_start" | "toolcall_delta")
                ) =>
            {
                self.progress()
            }
            "tool_execution_start" => self.progress(),
            "agent_start"
            | "turn_start"
            | "message_start"
            | "auto_retry_start"
            | "compaction_start"
            | "summarization_retry_scheduled" => self.policy.activity(),
            _ => {}
        }
        let after = self.policy.phase();
        if before != after {
            if after == Phase::Waiting {
                self.signal_seen = self
                    .failure_event
                    .take()
                    .unwrap_or_else(|| connectivity_events().0.current);
            }
            connectivity::changed();
        }
    }
    fn assistant(&mut self, message: &Value) {
        if message.get("stopReason").and_then(Value::as_str) == Some("error") {
            if message
                .get("content")
                .and_then(Value::as_array)
                .is_some_and(|blocks| {
                    blocks.iter().any(|block| {
                        block
                            .get("text")
                            .and_then(Value::as_str)
                            .is_some_and(|text| text.contains("pivan-questionnaire"))
                    })
                })
            {
                self.exclude();
                return;
            }
            let Some(at) = message.get("timestamp").and_then(Value::as_u64) else {
                self.invalidate();
                return;
            };
            if !self.input_at.is_some_and(|input| at > input) || at <= self.last_failure_at {
                return;
            }
            self.last_failure_at = at;
            let transient = assistant_connection_failure(message);
            if transient {
                self.failure_event
                    .get_or_insert_with(|| connectivity_events().0.current);
            } else {
                self.failure_event = None;
            }
            self.policy.failure(transient);
        } else {
            self.progress();
        }
    }

    fn progress(&mut self) {
        self.failure_event = None;
        self.policy.progress();
    }
}

fn notice<R: Runtime>(
    app: &AppHandle<R>,
    sid: &str,
    live: &mut SessionRecovery,
    state: &'static str,
    message: Option<&'static str>,
) {
    if live.notice == Some(state) || (live.notice.is_none() && state == "cleared") {
        return;
    }
    live.notice = Some(state);
    if app.emit(
        "pi-rpc:progress",
        json!({"sessionId":sid, "eventType":"connection_recovery", "reason":state, "message":message}),
    ).is_err() {
        eprintln!("[pi-rpc] Could not emit connection recovery status");
    }
}
pub(super) const FALLBACK: &str =
    "Could not resume automatically. Check the session before sending a message or using Resume.";

pub(super) fn publish_state<R: Runtime>(
    app: &AppHandle<R>,
    sid: &str,
    connection: &mut SessionRecovery,
) {
    let (state, message) = if connection.manual_fallback {
        ("fallback", Some(FALLBACK))
    } else {
        match connection.policy.phase() {
            Phase::Active => ("cleared", None),
            Phase::Resuming if ONLINE.load(Ordering::Acquire) => ("resuming", None),
            Phase::Waiting | Phase::Checking | Phase::Resuming => ("waiting", None),
        }
    };
    notice(app, sid, connection, state, message);
}

fn fallback(connection: &mut SessionRecovery) {
    connection.invalidate();
    connection.manual_fallback = true;
}

struct Check {
    session: String,
    identity: recovery::Shared,
    generation: u64,
    history: String,
    workspace: String,
}

fn ready_check<R: Runtime>(
    app: &AppHandle<R>,
    sid: &str,
    identity: &recovery::Shared,
    stamp: u64,
) -> Option<Check> {
    let mut live = identity.lock().ok()?;
    let online = ONLINE.load(Ordering::Acquire);
    if !online {
        live.connection.policy.offline();
    }
    publish_state(app, sid, &mut live.connection);
    if live.connection.pending.is_some() {
        return None;
    }
    let generation = live.connection.policy.reserve_read(stamp, online)?;
    match (live.connection_history(), live.workspace.clone()) {
        (Some(history), Some(workspace)) => Some(Check {
            session: sid.into(),
            identity: identity.clone(),
            generation,
            history,
            workspace,
        }),
        _ => {
            fallback(&mut live.connection);
            publish_state(app, sid, &mut live.connection);
            None
        }
    }
}

fn sweep_session<R: Runtime>(app: &AppHandle<R>, check: Check) {
    let Check {
        session: sid,
        identity,
        generation,
        history,
        workspace,
    } = check;
    let state = app.state::<RpcGlobalState>();
    let read = || recovery::connection_inactive(&state, &sid, &workspace, &identity, &history);
    match read() {
        Ok(true) => {}
        result => {
            if let Ok(mut live) = identity.lock() {
                let connection = &mut live.connection;
                if connection.policy.checking(generation) {
                    match result.as_ref().map_err(String::as_str) {
                        Ok(false) => connection.invalidate(),
                        Err(
                            "Live attachment already has a correlated read in flight"
                            | "Live attachment was superseded",
                        ) => connection.policy.defer(now()),
                        _ => fallback(connection),
                    }
                    publish_state(app, &sid, connection);
                }
            }
            connectivity::changed();
            return;
        }
    }
    let id = format!(
        "pivan-connection-{}",
        NEXT_PROMPT.fetch_add(1, Ordering::Relaxed)
    );
    let sent = (|| -> Result<(), String> {
        let mut handles = state.0.lock().map_err(|e| e.to_string())?;
        let handle = handles.get_mut(&sid).ok_or("Session closed")?;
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
                .check_connection_recovery(task, &sid)?;
        }
        {
            let mut live = identity.lock().map_err(|e| e.to_string())?;
            let online = ONLINE.load(Ordering::Acquire);
            if !online {
                live.connection.policy.offline();
            }
            if live.connection_history().as_deref() != Some(&history)
                || !live.connection.policy.consume(generation, online)
            {
                return Err("Recovery superseded".into());
            }
            live.connection.pending = Some(id.clone());
            live.connection.acknowledgment = None;
            publish_state(app, &sid, &mut live.connection);
        }
        handle.send_prompt_with_id(AUTOMATIC_MESSAGE, &[], Some(&id), None)
    })();
    let attempted = identity
        .lock()
        .ok()
        .is_some_and(|live| live.connection.pending.as_deref() == Some(&id));
    if attempted {
        let _acknowledgment_read = read();
        if let Ok(mut live) = identity.lock() {
            let connection = &mut live.connection;
            if connection.pending.as_deref() == Some(&id) {
                connection.pending = None;
                if connection.acknowledgment != Some(true)
                    && connection.policy.phase() != Phase::Active
                {
                    fallback(connection);
                }
                publish_state(app, &sid, connection);
            }
        }
    } else if sent.is_err() {
        if let Ok(mut live) = identity.lock() {
            if live.connection.policy.checking(generation) {
                fallback(&mut live.connection);
                publish_state(app, &sid, &mut live.connection);
            }
        }
    }
    connectivity::changed();
}

fn hint(code: u32) {
    let Ok(mut events) = EVENTS.lock() else {
        return;
    };
    let next = events.current + 1;
    match code {
        1 if !ONLINE.swap(true, Ordering::AcqRel) => events.restored = next,
        0 | 1 => {}
        2 => {
            ONLINE.store(false, Ordering::Release);
            events.offline = next;
        }
        _ => return,
    }
    events.current = next;
    connectivity::changed();
}

#[cfg(debug_assertions)]
fn fixture_workspace_is_marked(workspace: &std::path::Path) -> bool {
    std::fs::read_to_string(workspace.join("AGENTS.md"))
        .ok()
        .as_deref()
        == Some("# Disposable Pi error smoke workspace\n")
}

#[cfg(debug_assertions)]
pub(super) fn fixture_hint<R: Runtime>(
    app: &AppHandle<R>,
    code: u32,
    workspace: &std::path::Path,
) -> Result<(), String> {
    if code > 2
        || std::env::var("PIVAN_PI_RPC_SOURCE").as_deref() != Ok("system")
        || !fixture_workspace_is_marked(workspace)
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
                unsafe { pivan_connection_fixture_wake() };
            })
            .map_err(|error| error.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    hint(code);
    Ok(())
}

pub(crate) fn start<R: Runtime>(app: AppHandle<R>) {
    if HANDLER.set(Box::new(hint)).is_ok() {
        connectivity::start(app);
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
        unsafe { pivan_connection_observe(callback) };
    }
}

#[cfg(test)]
#[path = "connection_recovery/tests.rs"]
mod tests;
