use super::{store, Binding, PiRpcSessionHandle};
use pivan_domain::pi_history::PiSessionDisplayType;
use std::{collections::HashMap, path::Path};

type Handles = HashMap<String, PiRpcSessionHandle>;

#[cfg(test)]
#[path = "creator_tests.rs"]
mod tests;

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
    let creator = handles.get(sid).ok_or("Creation session unavailable")?;
    let binding = creator
        .task_watch
        .binding()
        .filter(|binding| binding.workspace == workspace_key)
        .ok_or("Creator is not bound to this workspace")?;
    let assistant = assistant_id.and_then(|id| assignee(handles, workspace_key, creator, id));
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
            if let Some(assistant) = assistant {
                watches.assign_creator(&binding.transcript, &assistant.transcript, sid)?;
            }
            watches.record_creator_launch(
                &binding.transcript,
                autostart.then(|| chrono::Utc::now().timestamp_millis()),
            )
        })
    })?;
    Ok((assistant_id.is_some() && assistant.is_none()).then_some(UNAVAILABLE_ASSISTANT))
}
