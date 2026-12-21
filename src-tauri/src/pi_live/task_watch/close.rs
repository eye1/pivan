use super::{
    channel::{creator_target, task_target, write_json},
    delivery::{self, Queued},
    diagnostic, owns_conversation, store, task_reference, Binding, EventLoopEmitter, InputHold,
    PiRpcSessionHandle, Role, Sessions,
};
use crate::task_created::notification::identity;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};
use tauri::{Emitter, Runtime};

const WAIT: Duration = Duration::from_secs(10);
type Handles = HashMap<String, PiRpcSessionHandle>;

pub(super) struct Target {
    pub(super) task: Option<String>,
    pub(super) creator_request_id: Option<String>,
    pub(super) role: Option<Role>,
}

pub(super) struct Pending {
    id: String,
    caller: String,
    binding: Binding,
    target_binding: Binding,
    grant: String,
    target: Target,
    deadline: Instant,
    result: mpsc::Sender<Value>,
}

#[derive(Debug)]
pub(super) struct Offer {
    sid: String,
    id: String,
    deadline: Instant,
    result: mpsc::Receiver<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Reply {
    request_id: String,
    composer_has_input: bool,
}

fn grant(handle: &PiRpcSessionHandle) -> Option<String> {
    handle
        .task_watch
        .coordinator
        .as_ref()?
        .grant()
        .map(|grant| grant.grant_id)
}

impl Target {
    fn resolve<'a>(
        &self,
        handles: &'a Handles,
        caller: &PiRpcSessionHandle,
        binding: &Binding,
    ) -> Result<&'a str, String> {
        match (&self.task, &self.creator_request_id, self.role) {
            (Some(task), None, role) => {
                let workspace = Path::new(&binding.workspace);
                let task = task_reference(workspace, task, true)?;
                let task_path = workspace.join(&task);
                let task_path = task_path.to_str().ok_or("Invalid target task path")?;
                let history = if role == Some(Role::Planning) {
                    None
                } else {
                    crate::task_start::recorded_worker_link(task_path)
                        .and_then(|(_, history)| history)
                };
                let sid = task_target(handles, binding, &task, role, true, history.as_deref())
                    .map_err(|reason| {
                        if reason.starts_with("No live session") {
                            "No live session for that task and role".into()
                        } else if reason.contains("before messaging") {
                            "More than one live session has that role".into()
                        } else {
                            reason
                        }
                    })?;
                crate::task_start::check_worker_controls(task_path)?;
                Ok(sid)
            }
            (None, Some(request), None) => {
                creator_target(handles, Some(caller), binding, request, None)
            }
            _ => Err("Supply a task and optional role, or a creator request ID".into()),
        }
    }
}

pub(super) fn prepare(
    handles: &mut Handles,
    caller_sid: &str,
    binding: &Binding,
    target: Target,
) -> Result<Offer, String> {
    let caller = handles
        .get(caller_sid)
        .ok_or("Calling session is no longer live")?;
    let grant = grant(caller).ok_or("Act as operator is off")?;
    let sid = target.resolve(handles, caller, binding)?.to_owned();
    if sid == caller_sid {
        return Err("The calling conversation is not a helper target".into());
    }
    worker_controls(caller)?;
    let handle = handles
        .get_mut(&sid)
        .ok_or("Target session no longer live")?;
    worker_controls(handle)?;
    if handle.task_watch.pending_close.is_some() {
        return Err("A close request is already pending for this session".into());
    }
    check_idle(handle)?;
    let target_binding = handle
        .task_watch
        .binding()
        .ok_or("Cannot confirm the target conversation")?
        .clone();
    let (send, receive) = mpsc::channel();
    let deadline = Instant::now() + WAIT;
    let id = uuid::Uuid::new_v4().simple().to_string();
    handle.task_watch.pending_close = Some(Pending {
        id: id.clone(),
        caller: caller_sid.into(),
        binding: binding.clone(),
        target_binding,
        grant,
        target,
        deadline,
        result: send,
    });
    Ok(Offer {
        sid,
        id,
        deadline,
        result: receive,
    })
}

fn worker_controls(handle: &PiRpcSessionHandle) -> Result<(), String> {
    if let Some(task) = handle.task_path.as_deref() {
        crate::task_start::check_worker_controls(task)?;
    }
    Ok(())
}

fn check_idle(handle: &PiRpcSessionHandle) -> Result<(), String> {
    let (question, tool, compacting, running) = handle
        .recovery
        .lock()
        .map_err(|_| "Cannot confirm the target is idle")?
        .close_activity();
    let watch = &handle.task_watch;
    let reason = if question || handle.notification.question {
        "Session has a pending question"
    } else if tool {
        "Session is running a tool"
    } else if compacting {
        "Session is compacting"
    } else if watch.input_hold != InputHold::None
        || watch
            .queued
            .iter()
            .any(|entry| matches!(entry, Queued::Message { .. }))
    {
        "Session has queued or unsent input"
    } else if delivery::blocked(handle) || !watch.queued.is_empty() {
        "Session has an undelivered watch delivery"
    } else if running || handle.notification.busy {
        "Session is mid-turn"
    } else {
        let binding = watch
            .binding()
            .ok_or("Cannot confirm the target conversation")?;
        let undelivered = store::read(&binding.store, &binding.workspace, |w| {
            !store::available(w, &binding.workspace, &binding.transcript).is_empty()
        })?;
        if !undelivered {
            return Ok(());
        }
        "Session has an undelivered watch delivery"
    };
    Err(reason.into())
}

impl Offer {
    pub(super) fn dispatch<R: Runtime>(
        self,
        state: &Sessions,
        emitter: &EventLoopEmitter<R>,
        outcome: PathBuf,
    ) {
        let expected = outcome.parent().and_then(|dir| identity(dir).ok());
        let emitted = expected.is_some()
            && emitter
                .app
                .emit(
                    "pi-rpc:close-requested",
                    json!({
                        "sessionId": self.sid, "requestId": self.id,
                    }),
                )
                .is_ok();
        let state = Arc::downgrade(state);
        let emitter = emitter.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result = if emitted {
                self.result
                    .recv_timeout(self.deadline.saturating_duration_since(Instant::now()))
                    .ok()
            } else {
                None
            };
            let result = result.unwrap_or_else(|| self.unconfirmed(&state));
            if expected.is_none() || outcome.parent().and_then(|dir| identity(dir).ok()) != expected
            {
                diagnostic(
                    &emitter,
                    &emitter.sid,
                    "Close outcome inbox changed; inspect the target tab.".into(),
                );
            } else if let Err(error) = write_json(&outcome, &result) {
                diagnostic(&emitter, &emitter.sid, error);
            }
        });
    }

    fn unconfirmed(&self, state: &std::sync::Weak<std::sync::Mutex<Handles>>) -> Value {
        if let Some(state) = state.upgrade() {
            if let Ok(mut handles) = state.lock() {
                match handles.get_mut(&self.sid) {
                    None => return closed(&self.sid),
                    Some(handle)
                        if handle
                            .task_watch
                            .pending_close
                            .as_ref()
                            .is_some_and(|p| p.id == self.id) =>
                    {
                        handle.task_watch.pending_close.take();
                    }
                    Some(_) => {}
                }
            }
        }
        json!({"status":"unknown", "sessionId":self.sid, "reason":"Close could not be confirmed; inspect the tab before trying again"})
    }
}

pub(crate) fn permits(handles: &mut Handles, sid: &str, reply: &Reply) -> bool {
    let Some(handle) = handles.get_mut(sid) else {
        return false;
    };
    if !handle
        .task_watch
        .pending_close
        .as_ref()
        .is_some_and(|pending| pending.id == reply.request_id)
    {
        return false;
    }
    let pending = handle
        .task_watch
        .pending_close
        .take()
        .expect("matching pending close");
    if Instant::now() >= pending.deadline {
        return false;
    }
    let check = || {
        if reply.composer_has_input {
            return Err("Composer has unsent input".into());
        }
        let caller = handles
            .get(&pending.caller)
            .filter(|handle| owns_conversation(handle, &pending.binding))
            .ok_or("Calling session is no longer live")?;
        if grant(caller).as_ref() != Some(&pending.grant) {
            return Err("Act as operator grant changed".into());
        }
        if super::super::current_workspace_root()?.as_os_str()
            != Path::new(&pending.binding.workspace).as_os_str()
        {
            return Err("The calling conversation's workspace is no longer active".into());
        }
        if pending.target.resolve(handles, caller, &pending.binding)? != sid {
            return Err("Target session changed".into());
        }
        worker_controls(caller)?;
        let target = &handles[sid];
        if !owns_conversation(target, &pending.target_binding) {
            return Err("Target conversation changed".into());
        }
        worker_controls(target)?;
        check_idle(target)
    };
    match check() {
        Ok(()) => {
            handles
                .get_mut(sid)
                .expect("known close target")
                .task_watch
                .pending_close = Some(pending);
            true
        }
        Err(reason) => {
            let _ = pending.result.send(refused(Some(sid), &reason));
            false
        }
    }
}

pub(crate) fn confirm_removed(mut handle: PiRpcSessionHandle, sid: &str) {
    let pending = handle.task_watch.pending_close.take();
    drop(handle);
    if let Some(pending) = pending {
        let _ = pending.result.send(closed(sid));
    }
}

fn closed(sid: &str) -> Value {
    json!({"status":"closed", "sessionId":sid})
}

pub(super) fn refused(sid: Option<&str>, reason: &str) -> Value {
    match sid {
        Some(sid) => json!({"status":"refused", "sessionId":sid, "reason":reason}),
        None => json!({"status":"refused", "reason":reason}),
    }
}

#[cfg(test)]
#[path = "close/tests.rs"]
mod tests;
