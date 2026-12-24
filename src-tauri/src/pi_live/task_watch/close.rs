use super::{
    channel::{creator_target, on_task, task_target, write_json},
    delivery, diagnostic, duty, owns_conversation, store, task_reference, Binding,
    EventLoopEmitter, InputHold, PiRpcSessionHandle, Role, Sessions,
};
use crate::task_created::notification::identity;
use pivan_domain::duty::runs::RunItem;
use pivan_domain::pi_live::task_watch::delivery::Queued;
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
    closer: Closer,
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

enum Closer {
    Helper {
        grant: String,
        target: Target,
    },
    Itself {
        leave: Vec<String>,
        failed: Vec<RunItem>,
    },
}

fn grant(handle: &PiRpcSessionHandle) -> Option<String> {
    handle.task_watch.authority().map(|grant| grant.grant_id)
}

impl Target {
    fn resolve_duty<'a>(
        &self,
        handles: &'a Handles,
        caller: &PiRpcSessionHandle,
        duty: &duty::DutySession,
        binding: &Binding,
    ) -> Result<&'a str, String> {
        let workspace = Path::new(&binding.workspace);
        let (sid, current_item) = match (&self.task, &self.creator_request_id, self.role) {
            (Some(task), None, role) => {
                let task = task_reference(workspace, task, true)?;
                let task_path = workspace.join(&task);
                let task_path = task_path.to_str().ok_or("Invalid target task path")?;
                let history = crate::task_start::recorded_worker_link(task_path)
                    .and_then(|(_, history)| history);
                let sid = on_task(handles, binding, &task, role, history.as_deref(), |_| true)?;
                let item = duty.since().and_then(|since| {
                    let item = crate::duty::work::item(workspace, &task, since)?;
                    duty::unwatched(handles, &binding.store, &binding.workspace, vec![item]).pop()
                });
                crate::task_start::check_worker_controls(task_path)?;
                (sid, item.is_some())
            }
            (None, Some(request), None) => (
                creator_target(handles, Some(caller), binding, request, None)?,
                false,
            ),
            _ => return Err("Supply a task and optional role, or a creator request ID".into()),
        };
        let role = handles
            .get(sid)
            .ok_or("Target session no longer live")?
            .watch_role();
        if !pivan_domain::duty::may_close(role, duty.started(sid), current_item) {
            return Err(
                "A duty session closes only its reviewers and creators, and the original worker of an open item"
                    .into(),
            );
        }
        Ok(sid)
    }

    fn resolve<'a>(
        &self,
        handles: &'a Handles,
        caller: &PiRpcSessionHandle,
        binding: &Binding,
    ) -> Result<&'a str, String> {
        if let Some(duty) = caller.task_watch.duty.as_deref() {
            return self.resolve_duty(handles, caller, duty, binding);
        }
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
                let sid = task_target(handles, binding, &task, role, history.as_deref()).map_err(
                    |reason| {
                        if reason.starts_with("No live session") {
                            "No live session for that task and role".into()
                        } else if reason.contains("before messaging") {
                            "More than one live session has that role".into()
                        } else {
                            reason
                        }
                    },
                )?;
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
    let grant = grant(caller).ok_or("Coordinator mode is off")?;
    let sid = target.resolve(handles, caller, binding)?.to_owned();
    if sid == caller_sid {
        return Err("The calling conversation is not a helper target".into());
    }
    worker_controls(caller)?;
    let handle = handles.get(&sid).ok_or("Target session no longer live")?;
    worker_controls(handle)?;
    check_idle(handle)?;
    offer(
        handles,
        caller_sid,
        sid,
        binding,
        Closer::Helper { grant, target },
    )
}

pub(super) fn prepare_leave(
    handles: &mut Handles,
    sid: &str,
    binding: &Binding,
    leave: Vec<String>,
    failed: Vec<RunItem>,
) -> Result<Offer, String> {
    duty::check_leave(handles, sid, &leave, &failed)?;
    let handle = handles
        .get(sid)
        .ok_or("Calling session is no longer live")?;
    check_quiet(handle)?;
    offer(
        handles,
        sid,
        sid.into(),
        binding,
        Closer::Itself { leave, failed },
    )
}

fn offer(
    handles: &mut Handles,
    caller_sid: &str,
    sid: String,
    binding: &Binding,
    closer: Closer,
) -> Result<Offer, String> {
    let handle = handles
        .get_mut(&sid)
        .ok_or("Target session no longer live")?;
    if handle.task_watch.pending_close.is_some() {
        return Err("A close request is already pending for this session".into());
    }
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
        closer,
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
    let obstruction = handle
        .recovery
        .lock()
        .map_err(|error| format!("Cannot confirm the target is idle: {error}"))?
        .selection_obstruction();
    check_quiet(handle)?;
    match obstruction {
        Some(reason) => Err(reason.into()),
        None if handle.notification.busy => Err("Session is mid-turn".into()),
        None => Ok(()),
    }
}

fn check_quiet(handle: &PiRpcSessionHandle) -> Result<(), String> {
    let watch = &handle.task_watch;
    let reason = if handle.notification.question {
        "Session has a pending question"
    } else if watch.input_hold != InputHold::None
        || watch
            .queued
            .iter()
            .any(|entry| matches!(entry, Queued::Message { .. }))
    {
        "Session has queued or unsent input"
    } else if delivery::blocked(handle) || !watch.queued.is_empty() {
        "Session has an undelivered watch delivery"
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
    let Some(pending) = handle
        .task_watch
        .pending_close
        .take_if(|pending| pending.id == reply.request_id)
    else {
        return false;
    };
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
        if super::super::current_workspace_root()?.as_os_str()
            != Path::new(&pending.binding.workspace).as_os_str()
        {
            return Err("The calling conversation's workspace is no longer active".into());
        }
        let target = handles.get(sid).ok_or("Target session no longer live")?;
        if !owns_conversation(target, &pending.target_binding) {
            return Err("Target conversation changed".into());
        }
        match &pending.closer {
            Closer::Itself { leave, failed } => {
                duty::check_leave(handles, sid, leave, failed)?;
                check_quiet(target)
            }
            Closer::Helper {
                grant: expected,
                target: chosen,
            } => {
                if grant(caller).as_ref() != Some(expected) {
                    return Err("Coordinator mode grant changed".into());
                }
                if chosen.resolve(handles, caller, &pending.binding)? != sid {
                    return Err("Target session changed".into());
                }
                worker_controls(caller)?;
                worker_controls(target)?;
                check_idle(target)
            }
        }
    };
    match check() {
        Ok(()) => {
            if let Some(target) = handles.get_mut(sid) {
                target.task_watch.pending_close = Some(pending);
                true
            } else {
                false
            }
        }
        Err(reason) => {
            drop(pending.result.send(refused(Some(sid), &reason)));
            false
        }
    }
}

pub(crate) fn confirm_removed(mut handle: PiRpcSessionHandle, sid: &str) {
    let pending = handle.task_watch.pending_close.take();
    let itself = pending
        .as_ref()
        .is_some_and(|pending| matches!(pending.closer, Closer::Itself { .. }));
    let left = handle
        .task_watch
        .duty
        .as_deref()
        .filter(|_| itself)
        .map(|duty| crate::duty::Trigger::SessionLeft {
            workspace: duty.workspace().into(),
            epic: duty.epic().into(),
            told: duty.told(),
            told_runs: duty.told_runs(),
        });
    drop(handle);
    if let Some(left) = left {
        crate::duty::trigger(left);
    }
    if let Some(pending) = pending {
        drop(pending.result.send(closed(sid)));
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
