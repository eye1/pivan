use super::{live_process::NativeLiveStream, PiRpcSessionHandle};
use pivan_domain::pi_live::auto_continue::{
    escalation_failure, idle_model, Decision, Pending, Settings, Stage, REQUEST_ID_PREFIX,
};
use serde_json::{json, Value};
use std::{io::Read, os::unix::fs::OpenOptionsExt, path::PathBuf};
use tauri::{Emitter, Runtime};

#[path = "auto_continue_record.rs"]
mod recording;

const CONTINUE_INPUT: &str = "Continue from where you left off.";

fn record_coordinator_skip<R: Runtime>(emitter: &super::EventLoopEmitter<R>, task: &str) {
    let mut message = recording::COORDINATOR_SKIP.to_owned();
    if let Err(error) =
        recording::Target::open(task).and_then(recording::Target::record_coordinator_skip)
    {
        eprintln!("[Kanban automatic continuation] recording delegated skip failed: {error}");
        message.push_str(" (task record could not be saved)");
    }
    super::events::emit_event(
        &emitter.app,
        "pi-rpc:progress",
        super::events::PiRpcEventPayload {
            session_id: emitter.sid.clone(),
            event_type: Some("kanban_auto_continue".into()),
            message: Some(message),
            ..Default::default()
        },
    );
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

fn task_authority(handle: &PiRpcSessionHandle, sid: &str, task: &str, history: &str) -> bool {
    !handle.notification.notification_turn
        && !handle.task_watch.injected_turn()
        && !handle.notification.busy
        && handle.ownership.is_some()
        && handle.task_path.as_deref() == Some(task)
        && handle.start_channel.as_ref().is_some_and(|channel| {
            channel
                .lock()
                .is_ok_and(|channel| channel.check_auto_continue(task, sid, history).is_ok())
        })
}

fn check_and_decide_continuation(
    handle: &mut PiRpcSessionHandle,
    live: &mut super::recovery::LiveRecovery,
    mut pending: Pending,
    value: &Value,
    sid: &str,
) -> Option<(
    pivan_domain::pi_live::auto_continue::Model,
    bool,
    Option<String>,
    u8,
    recording::Target,
)> {
    if !live.auto_continue_healthy()
        || !live.auto_continue.unobstructed()
        || settings().ok().as_ref() != Some(&pending.settings)
    {
        return None;
    }
    let Ok(record) = recording::Target::open(&pending.task) else {
        return None;
    };
    if !task_authority(handle, sid, &pending.task, &pending.history) {
        return None;
    }
    let cap = pending.settings.cap();
    let (model, escalated, reason) = match &pending.stage {
        Stage::Probe => {
            let model = idle_model(value, &pending.history)?;
            match live.auto_continue.decision(&pending.settings) {
                Decision::Continue => (model, false, None),
                Decision::Stop => {
                    let count = u16::from(live.auto_continue.count()) + 1;
                    (
                        model,
                        false,
                        Some(format!("Stopped {count} times without a recorded blocker.")),
                    )
                }
                Decision::Escalate(model) => {
                    pending.id = live.auto_continue.next_id();
                    let request = json!({"type":"set_model", "id":pending.id, "provider":model.provider(), "modelId":model.id()});
                    if handle.write_stdin(&request.to_string()).is_ok() {
                        pending.stage = Stage::Escalation(model);
                        live.auto_continue.set_pending(pending);
                        return None;
                    }
                    (
                        model,
                        true,
                        Some("Automatic continuation stopped: could not request the escalation model.".into()),
                    )
                }
            }
        }
        Stage::Escalation(model) => (model.clone(), true, escalation_failure(value, model)),
    };
    Some((model, escalated, reason, cap, record))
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
        let delegated = super::task_watch::coordinator::watches_worker(&handles, sid);
        let Some(handle) = handles.get_mut(sid) else {
            return;
        };
        let identity = handle.recovery.clone();
        let Ok(mut live) = identity.lock() else {
            return;
        };
        let ready = live.auto_continue.take_ready();
        if !ready || live.auto_continue.stopped() || !live.auto_continue_healthy() {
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
        if delegated {
            let task = task.clone();
            drop(live);
            drop(handles);
            record_coordinator_skip(&self.emitter, &task);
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
            live.auto_continue.set_pending(pending);
        }
    }

    pub(super) fn auto_continue_response(&mut self, value: &Value) {
        if value["type"] != "response"
            || !value["id"]
                .as_str()
                .is_some_and(|id| id.starts_with(REQUEST_ID_PREFIX))
            || !matches!(self.child.try_wait(), Ok(None))
        {
            return;
        }
        let Ok(mut handles) = self.state.lock() else {
            return;
        };
        let sid = &self.emitter.sid;
        let delegated = super::task_watch::coordinator::watches_worker(&handles, sid);
        let Some(handle) = handles.get_mut(sid) else {
            return;
        };
        let identity = handle.recovery.clone();
        let Ok(mut live) = identity.lock() else {
            return;
        };
        let Some(pending) = live.auto_continue.take_pending(&value["id"]) else {
            return;
        };
        if delegated && task_authority(handle, sid, &pending.task, &pending.history) {
            drop(live);
            drop(handles);
            record_coordinator_skip(&self.emitter, &pending.task);
            return;
        }
        let Some((model, escalated, reason, cap, record)) =
            check_and_decide_continuation(handle, &mut live, pending, value, sid)
        else {
            return;
        };
        let id = live.auto_continue.next_id();
        let mut reason = reason;
        if reason.is_none() {
            live.auto_continue.set_own_prompt(Some(id.clone()));
            drop(live);
            let sent = handle.send_prompt_with_id(CONTINUE_INPUT, &[], Some(&id), None);
            let Ok(latest) = identity.lock() else { return };
            live = latest;
            live.auto_continue.set_own_prompt(None);
            if sent.is_ok() {
                live.auto_continue.sent(escalated);
            } else {
                reason = Some("Automatic continuation stopped: could not send input to Pi.".into());
            }
        }
        live.auto_continue.set_stopped(reason.is_some());
        let count = live.auto_continue.count();
        let mut notice = reason.clone().unwrap_or_else(|| {
            if escalated {
                format!("Automatic continue {count} on the escalation model")
            } else {
                format!("Automatic continue {count}/{cap}")
            }
        });
        if let Err(error) = record.record(
            count,
            cap,
            &model,
            escalated || live.auto_continue.escalated() && reason.is_some(),
            reason.as_deref(),
        ) {
            live.auto_continue.set_stopped(true);
            eprintln!("[Kanban automatic continuation] recording failed: {error}");
            notice.push_str(" (task record could not be saved)");
        }
        drop(live);
        drop(handles);
        if self
            .emitter
            .app
            .emit(
                "pi-rpc:progress",
                json!({
                    "sessionId": sid, "eventType": "kanban_auto_continue", "message": notice
                }),
            )
            .is_err()
        {
            eprintln!("[pi-rpc] Could not emit continuation notice");
        }
    }
}

#[cfg(test)]
#[path = "auto_continue_tests.rs"]
mod tests;
