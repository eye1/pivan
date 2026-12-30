use super::{Binding, EventLoopEmitter, Sessions};
use crate::{
    pi_rpc_ops::{update_pi_rpc_shell_context, PiRpcShellContextInput},
    pi_session_grouping::{self, SavedGrouping},
};
use pivan_domain::pi_history::PiSessionDisplayType;
use serde_json::{json, Value};
use std::path::Path;
use tauri::{Emitter, Runtime};

const RETRY: &str = "The epic is unaffected and running the command again is safe.";

pub(super) fn attach<R: Runtime>(
    state: &Sessions,
    emitter: &EventLoopEmitter<R>,
    binding: &Binding,
    epic_id: &str,
) -> Result<Value, String> {
    publish_pending_grouping(state, &emitter.sid)?;
    let saved =
        read_saved(binding)?.ok_or_else(|| format!("This session is not saved yet. {RETRY}"))?;
    if !saved
        .display_type
        .is_some_and(PiSessionDisplayType::is_assistant)
    {
        return Err("Only an epic assistant session can attach to an epic".into());
    }
    if let Some(current) = saved.epic_id.filter(|current| current != epic_id) {
        return Err(format!(
            "This session is already the assistant of {current}; it cannot move to another epic"
        ));
    }
    let folder = pi_session_grouping::epic_folder(Path::new(&binding.workspace), epic_id)
        .ok_or_else(|| format!("No epic {epic_id} in this workspace"))?;
    let epic_path = folder
        .to_str()
        .ok_or("The epic folder name is not valid UTF-8")?;
    update_pi_rpc_shell_context(
        &emitter.sid,
        Some(PiRpcShellContextInput {
            epic_id: Some(epic_id.to_owned()),
            epic_path: Some(epic_path.to_owned()),
            ..Default::default()
        }),
        state,
    )?;
    if read_saved(binding)?
        .and_then(|saved| saved.epic_id)
        .as_deref()
        != Some(epic_id)
    {
        return Err(format!(
            "The app could not save this session's epic. {RETRY}"
        ));
    }
    emitter
        .app
        .emit(
            "pi-rpc:session-epic",
            json!({"sessionId": emitter.sid, "epicId": epic_id}),
        )
        .map_err(|_e| format!("The open tab could not be updated. {RETRY}"))?;
    Ok(json!({"status":"ok", "epicId":epic_id, "epicPath":epic_path}))
}

fn publish_pending_grouping(state: &Sessions, sid: &str) -> Result<(), String> {
    let recovery = state
        .lock()
        .map_err(|error| format!("Task session registry unavailable: {error}"))?
        .get(sid)
        .ok_or("The calling conversation is no longer live; no action taken")?
        .recovery
        .clone();
    recovery
        .lock()
        .map_err(|error| format!("Session state unavailable: {error}"))?
        .publish_grouping();
    Ok(())
}

fn read_saved(binding: &Binding) -> Result<Option<SavedGrouping>, String> {
    pi_session_grouping::saved_grouping(
        Path::new(&binding.transcript),
        Path::new(&binding.workspace),
    )
    .map_err(|error| format!("{error}. {RETRY}"))
}

#[cfg(test)]
#[path = "session_epic/tests.rs"]
mod tests;
