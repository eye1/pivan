use super::{
    diagnostic, schedule, store, Binding, EventLoopEmitter, PiRpcSessionHandle, Queued, Sessions,
};
use pivan_domain::{pi_history::PiSessionDisplayType, pi_live::task_watch::care::Care};
use serde_json::Value;
use std::sync::{Arc, Mutex};
use std::{collections::HashMap, path::Path};
use tauri::{AppHandle, Runtime};

type Handles = HashMap<String, PiRpcSessionHandle>;

#[cfg(test)]
#[path = "creator_tests.rs"]
mod tests;

pub(crate) fn model_refused<R: Runtime>(
    app: AppHandle<R>,
    sessions: &Sessions,
    workspace: &Path,
    caller: &str,
    origin: &Arc<Mutex<crate::task_start::Channel>>,
    request: &str,
    reason: &str,
) -> Result<Value, String> {
    let mut handles = sessions.lock().map_err(|error| error.to_string())?;
    if handles.contains_key(&format!("guided-create-task-request-{request}")) {
        return Err("Creator closure is not confirmed; startup remains uncertain".into());
    }
    let mut channel = origin.lock().map_err(|error| error.to_string())?;
    let (result, new) = channel.creator_model_refused(workspace, request, reason)?;
    let message = result
        .get("message")
        .and_then(Value::as_str)
        .filter(|_| new);
    let current = handles.get_mut(caller).filter(|handle| {
        !channel.is_invalidated()
            && handle
                .task_watch
                .binding()
                .is_some_and(|binding| Path::new(&binding.workspace) == workspace)
            && handle
                .start_channel
                .as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, origin))
    });
    if let Some((handle, message)) = current.zip(message) {
        let queued = handle
            .task_watch
            .enqueue(Queued::Notice(message.to_owned()));
        drop(channel);
        drop(handles);
        let emitter = EventLoopEmitter::new(app, caller.to_owned(), 0);
        if queued {
            schedule(sessions, &emitter, caller);
        } else {
            diagnostic(&emitter, caller, message.to_owned());
        }
    }
    Ok(result)
}

const UNAVAILABLE_ASSISTANT: &str =
    "That epic assistant is no longer available. Duty will look after the task if it is on.";

fn assignee<'a>(
    handles: &'a Handles,
    workspace: &str,
    creator: &PiRpcSessionHandle,
    assistant_id: &str,
) -> Option<&'a Binding> {
    let epic = creator
        .recovery
        .lock()
        .ok()?
        .epic_for(workspace, PiSessionDisplayType::Creator)?;
    let assistant = handles.get(assistant_id)?;
    assistant.task_watch.assistant()?;
    let binding = assistant
        .task_watch
        .binding()
        .filter(|binding| binding.workspace == workspace)?;
    (assistant
        .recovery
        .lock()
        .ok()?
        .epic_for(workspace, PiSessionDisplayType::Epic)
        .as_deref()
        == Some(epic.as_str()))
    .then_some(binding)
}

pub(crate) fn configure(
    handles: &Handles,
    workspace: &Path,
    sid: &str,
    assistant_id: Option<&str>,
    autostart: bool,
) -> Result<Option<&'static str>, String> {
    let workspace_key = workspace.to_str().ok_or("Invalid creation workspace")?;
    let duty_on = crate::duty::on_since(workspace_key).is_some();
    if assistant_id.is_none() && !autostart && !duty_on {
        return Ok(None);
    }
    let creator = handles.get(sid).ok_or("Creation session unavailable")?;
    let binding = creator
        .task_watch
        .binding()
        .filter(|binding| binding.workspace == workspace_key)
        .ok_or("Creator is not bound to this workspace")?;
    let assistant = assistant_id.and_then(|id| assignee(handles, workspace_key, creator, id));
    let epic = creator
        .recovery
        .lock()
        .map_err(|error| error.to_string())?
        .epic_for(workspace_key, PiSessionDisplayType::Creator);
    let care = epic.filter(|_| assistant.is_some() || duty_on).map(|epic| {
        let watcher = assistant.map_or_else(
            || Care::duty_watcher(&epic),
            |assistant| assistant.transcript.clone(),
        );
        let care = Care {
            epic,
            planner_session_id: sid.to_owned(),
            assistant: assistant.map(|assistant| assistant.transcript.clone()),
            since_ms: chrono::Utc::now().timestamp_millis(),
        };
        (watcher, care)
    });
    let mut waiting_epic = None;
    let mut channel = creator
        .task_created_channel
        .as_ref()
        .ok_or("Publication channel unavailable")?
        .lock()
        .map_err(|error| error.to_string())?;
    channel.record_launch(workspace, |_, transcript| {
        if transcript.as_os_str() != binding.transcript.as_str() {
            return Err("The creator conversation changed before launch".into());
        }
        store::update(&binding.store, workspace_key, |watches| {
            if let Some((watcher, care)) = care.filter(|_| !watches.delegated(&binding.transcript))
            {
                waiting_epic = care.held_by_duty(&watcher).then(|| care.epic.clone());
                let request = uuid::Uuid::new_v4().simple().to_string();
                watches.look_after(&binding.transcript, &request, &watcher, care)?;
            }
            watches.record_creator_launch(
                &binding.transcript,
                autostart.then(|| chrono::Utc::now().timestamp_millis()),
            )
        })
    })?;
    if let Some(epic) = waiting_epic {
        crate::duty::trigger(crate::duty::Trigger::PlannerWaiting {
            workspace: workspace_key.to_owned(),
            epic,
        });
    }
    Ok((assistant_id.is_some() && assistant.is_none()).then_some(UNAVAILABLE_ASSISTANT))
}
