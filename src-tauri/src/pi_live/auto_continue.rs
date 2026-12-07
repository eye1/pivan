use super::{NativeLiveStream, PiRpcSessionHandle};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io::Read, os::unix::fs::OpenOptionsExt, path::PathBuf};
use tauri::{Emitter, Runtime};

#[path = "auto_continue_record.rs"]
mod recording;

const CONTINUE_INPUT: &str = "Continue from where you left off.";
const MAX_CAP: u8 = 10;

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    cap: u8,
    escalation_model: Option<Model>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Model {
    provider: String,
    id: String,
}

impl Model {
    fn current(value: &Value) -> Option<Self> {
        let model = Self {
            provider: value["provider"].as_str()?.into(),
            id: value["id"].as_str()?.into(),
        };
        model.valid().then_some(model)
    }

    fn valid(&self) -> bool {
        [&self.provider, &self.id]
            .iter()
            .all(|part| !part.is_empty() && part.len() <= 512 && !part.contains(char::is_control))
    }

    fn label(&self) -> String {
        format!("{}/{}", self.provider, self.id)
    }
}

impl Settings {
    fn validate(&self) -> Result<(), String> {
        if self.cap > MAX_CAP
            || self
                .escalation_model
                .as_ref()
                .is_some_and(|model| !model.valid())
        {
            Err("Invalid automatic continuation settings".into())
        } else {
            Ok(())
        }
    }

    fn enabled(&self) -> bool {
        self.cap > 0 || self.escalation_model.is_some()
    }
}

fn settings_path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .map(|path| path.join("kanban-auto-continue.json"))
        .ok_or("Kanban settings storage unavailable".into())
}

pub(crate) fn settings() -> Result<Settings, String> {
    let file = match std::fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(settings_path()?)
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Settings::default())
        }
        Err(error) => return Err(error.to_string()),
    };
    if !file
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("Kanban settings are not a regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(4097)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > 4096 {
        return Err("Kanban settings file is oversized".into());
    }
    let settings: Settings = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    settings.validate()?;
    Ok(settings)
}

pub(crate) fn save_settings(settings: Settings) -> Result<Settings, String> {
    settings.validate()?;
    let path = settings_path()?;
    std::fs::create_dir_all(
        path.parent()
            .ok_or("Kanban settings directory unavailable")?,
    )
    .map_err(|error| error.to_string())?;
    let bytes = serde_json::to_vec(&settings).map_err(|error| error.to_string())?;
    crate::atomic_file::replace(&path, &bytes).map_err(|error| error.to_string())?;
    Ok(settings)
}

#[derive(Default)]
pub(super) struct Continuation {
    pub(super) turn: Turn,
    count: u8,
    regular: u8,
    escalated: bool,
    stopped: bool,
    sequence: u64,
    own_prompt: Option<String>,
    pending: Option<Pending>,
}

struct Pending {
    id: String,
    task: String,
    history: String,
    settings: Settings,
    stage: Stage,
}

enum Stage {
    Probe,
    Escalation(Model),
}

fn idle_model(response: &Value, history: &str) -> Option<Model> {
    let data = &response["data"];
    if response["command"] != "get_state"
        || response["success"] != true
        || data["sessionFile"] != history
        || data["isStreaming"] != false
        || data["isCompacting"] != false
        || data["pendingMessageCount"].as_u64() != Some(0)
    {
        return None;
    }
    Model::current(&data["model"])
}

fn escalation_failure(response: &Value, model: &Model) -> Option<String> {
    (response["command"] != "set_model"
        || response["success"] != true
        || Model::current(&response["data"]).as_ref() != Some(model))
    .then(|| "Automatic continuation stopped: the escalation model is unavailable.".into())
}

#[derive(Debug, PartialEq, Eq)]
enum Decision {
    Continue,
    Escalate(Model),
    Stop,
}

impl Continuation {
    pub(super) fn operator_input(&mut self) {
        self.count = 0;
        self.regular = 0;
        self.escalated = false;
        self.stopped = false;
        self.pending = None;
    }

    pub(super) fn command(&mut self, value: &Value) -> bool {
        self.turn.command(value);
        let kind = value["type"].as_str().unwrap_or("");
        if matches!(kind, "steer" | "follow_up") {
            self.operator_input();
        }
        if !kind.starts_with("get_") && !matches!(kind, "session_info" | "list_sessions") {
            self.pending = None;
        }
        self.own_prompt
            .as_deref()
            .is_some_and(|id| value["id"] == id && kind == "prompt")
    }

    fn next_id(&mut self) -> String {
        self.sequence = self.sequence.wrapping_add(1);
        format!("pivan-auto-continue-{}", self.sequence)
    }

    fn decision(&self, settings: &Settings) -> Decision {
        if self.regular < settings.cap {
            Decision::Continue
        } else if let Some(model) = settings
            .escalation_model
            .as_ref()
            .filter(|_| !self.escalated)
        {
            Decision::Escalate(model.clone())
        } else {
            Decision::Stop
        }
    }

    fn sent(&mut self, escalated: bool) {
        self.count += 1;
        self.escalated |= escalated;
        self.regular += u8::from(!escalated);
    }
}

fn task_authority(handle: &PiRpcSessionHandle, sid: &str, task: &str, history: &str) -> bool {
    !handle.notification.notification_turn
        && !handle.notification.busy
        && handle.ownership.is_some()
        && handle.task_path.as_deref() == Some(task)
        && handle.start_channel.as_ref().is_some_and(|channel| {
            channel
                .lock()
                .is_ok_and(|channel| channel.check_auto_continue(task, sid, history).is_ok())
        })
}

impl<R: Runtime, B: Read, C: FnMut() -> u64> NativeLiveStream<'_, R, B, C> {
    pub(super) fn begin_auto_continue(&mut self) {
        if !matches!(self.child.try_wait(), Ok(None)) {
            return;
        }
        let Ok(mut handles) = self.state.lock() else {
            return;
        };
        let sid = &self.emitter.sid;
        let Some(handle) = handles.get_mut(sid) else {
            return;
        };
        let identity = handle.recovery.clone();
        let Ok(mut live) = identity.lock() else {
            return;
        };
        let ready = live.auto_continue.turn.take_ready();
        if !ready || live.auto_continue.stopped || !live.auto_continue_healthy() {
            return;
        }
        let Some((task, history)) = handle
            .task_path
            .as_ref()
            .zip(handle.notification.history.as_ref())
        else {
            return;
        };
        let Ok(settings) = settings() else { return };
        if !settings.enabled() || !task_authority(handle, sid, task, history) {
            return;
        }
        let id = live.auto_continue.next_id();
        let pending = Pending {
            id: id.clone(),
            task: task.clone(),
            history: history.clone(),
            settings,
            stage: Stage::Probe,
        };
        if handle
            .write_stdin(&json!({"type":"get_state", "id":id}).to_string())
            .is_ok()
        {
            live.auto_continue.pending = Some(pending);
        }
    }

    pub(super) fn auto_continue_response(&mut self, value: &Value) {
        if value["type"] != "response"
            || !value["id"]
                .as_str()
                .is_some_and(|id| id.starts_with("pivan-auto-continue-"))
            || !matches!(self.child.try_wait(), Ok(None))
        {
            return;
        }
        let Ok(mut handles) = self.state.lock() else {
            return;
        };
        let sid = &self.emitter.sid;
        let Some(handle) = handles.get_mut(sid) else {
            return;
        };
        let identity = handle.recovery.clone();
        let Ok(mut live) = identity.lock() else {
            return;
        };
        if !live
            .auto_continue
            .pending
            .as_ref()
            .is_some_and(|pending| value["id"] == pending.id)
        {
            return;
        }
        let Some(mut pending) = live.auto_continue.pending.take() else {
            return;
        };
        if !live.auto_continue_healthy()
            || !live.auto_continue.turn.unobstructed()
            || settings().ok().as_ref() != Some(&pending.settings)
        {
            return;
        }
        let Ok(record) = recording::Target::open(&pending.task) else {
            return;
        };
        if !task_authority(handle, sid, &pending.task, &pending.history) {
            return;
        }
        let (model, escalated, reason) = match &pending.stage {
            Stage::Probe => {
                let Some(model) = idle_model(value, &pending.history) else {
                    return;
                };
                match live.auto_continue.decision(&pending.settings) {
                    Decision::Continue => (model, false, None),
                    Decision::Stop => {
                        let count = u16::from(live.auto_continue.count) + 1;
                        (
                            model,
                            false,
                            Some(format!("Stopped {count} times without a recorded blocker.")),
                        )
                    }
                    Decision::Escalate(model) => {
                        pending.id = live.auto_continue.next_id();
                        let request = json!({"type":"set_model", "id":pending.id, "provider":model.provider, "modelId":model.id});
                        if handle.write_stdin(&request.to_string()).is_ok() {
                            pending.stage = Stage::Escalation(model);
                            live.auto_continue.pending = Some(pending);
                            return;
                        }
                        (model, true, Some("Automatic continuation stopped: could not request the escalation model.".into()))
                    }
                }
            }
            Stage::Escalation(model) => (model.clone(), true, escalation_failure(value, model)),
        };
        let id = live.auto_continue.next_id();
        let mut reason = reason;
        if reason.is_none() {
            live.auto_continue.own_prompt = Some(id.clone());
            drop(live);
            let sent = handle.send_prompt_with_id(CONTINUE_INPUT, &[], Some(&id), None);
            let Ok(latest) = identity.lock() else { return };
            live = latest;
            live.auto_continue.own_prompt = None;
            if sent.is_ok() {
                live.auto_continue.sent(escalated);
            } else {
                reason = Some("Automatic continuation stopped: could not send input to Pi.".into());
            }
        }
        live.auto_continue.stopped = reason.is_some();
        let count = live.auto_continue.count;
        let mut notice = reason.clone().unwrap_or_else(|| {
            if escalated {
                format!("Automatic continue {count} on the escalation model")
            } else {
                format!("Automatic continue {count}/{}", pending.settings.cap)
            }
        });
        if let Err(error) = record.record(
            count,
            pending.settings.cap,
            &model,
            escalated || live.auto_continue.escalated && reason.is_some(),
            reason.as_deref(),
        ) {
            live.auto_continue.stopped = true;
            eprintln!("[Kanban automatic continuation] recording failed: {error}");
            notice.push_str(" (task record could not be saved)");
        }
        drop(live);
        drop(handles);
        let _ = self.emitter.app.emit(
            "pi-rpc:progress",
            json!({
                "sessionId": sid, "eventType": "kanban_auto_continue", "message": notice
            }),
        );
    }
}

#[derive(Default)]
pub(super) struct Turn {
    active: bool,
    assistant_error: bool,
    questionnaire: bool,
    ui_prompt: bool,
    aborted: bool,
    ready: bool,
}

impl Turn {
    pub(super) fn command(&mut self, value: &Value) {
        match value["type"].as_str() {
            Some("prompt" | "steer" | "follow_up") => {
                self.ready = false;
            }
            Some("abort") => {
                self.aborted = true;
                self.ready = false;
            }
            Some("compact" | "bash" | "set_model" | "cycle_model" | "extension_ui_response") => {
                self.ready = false;
            }
            _ => {}
        }
    }

    pub(super) fn observe(&mut self, value: &Value, healthy: bool) {
        match value["type"].as_str() {
            Some("agent_start") if !self.active => {
                *self = Self {
                    active: true,
                    ..Self::default()
                };
            }
            Some("message_end" | "turn_end") => self.message(&value["message"]),
            Some("agent_end") => {
                if let Some(message) = value["messages"].as_array().and_then(|messages| {
                    messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                }) {
                    self.message(message);
                }
            }
            Some("ui_prompt_start") => self.ui_prompt = true,
            Some("ui_prompt_end") => self.ui_prompt = false,
            Some("error") => {
                self.aborted = true;
                self.ready = false;
            }
            Some("agent_settled") => {
                self.aborted |= !matches!(value.get("aborted"), None | Some(Value::Bool(false)));
                self.ready = self.active && self.unobstructed() && healthy;
                self.active = false;
            }
            _ => {}
        }
    }

    fn message(&mut self, message: &Value) {
        if message["role"] != "assistant" {
            return;
        }
        self.assistant_error = matches!(message["stopReason"].as_str(), Some("error" | "aborted"));
        self.questionnaire |= message["content"].as_array().is_some_and(|blocks| {
            blocks.iter().any(|block| {
                block["text"]
                    .as_str()
                    .is_some_and(|text| text.contains("pivan-questionnaire"))
            })
        });
    }

    fn unobstructed(&self) -> bool {
        !self.aborted && !self.assistant_error && !self.questionnaire && !self.ui_prompt
    }

    pub(super) fn take_ready(&mut self) -> bool {
        std::mem::take(&mut self.ready)
    }
}

#[cfg(test)]
#[path = "auto_continue_tests.rs"]
mod tests;
