use super::{
    current_workspace_root, installed_harness_python, shell_context::write_context_file,
    task_sessions::is_earlier_worker, task_watch, PiRpcSessionHandle, PiRpcShellContextInput,
    APP_SUPPORT_HOME_ERROR,
};
use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use pivan_domain::pi_live::task_watch::Role;
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
};

pub(crate) fn update_pi_rpc_shell_context(
    session_id: &str,
    context: Option<PiRpcShellContextInput>,
    state: &Arc<Mutex<HashMap<String, PiRpcSessionHandle>>>,
) -> Result<(), String> {
    let (path, owner, role, transcript) = {
        let sessions = state
            .lock()
            .map_err(|error| format!("Lock error: {error}"))?;
        let handle = sessions.get(session_id).ok_or("Session not found")?;
        (
            handle
                .shell_context_path
                .clone()
                .ok_or("Session has no shell context")?,
            handle.ownership.clone(),
            handle.watch_role(),
            handle.task_watch.transcript().map(str::to_owned),
        )
    };
    let requested = context
        .as_ref()
        .and_then(|context| context.task_path.as_deref());
    let replaced = requested
        .zip(transcript.as_deref())
        .is_some_and(|(task, transcript)| is_earlier_worker(task, transcript));
    if role == Role::Implementation {
        if let (Some(owner), Some(task)) = (owner, requested.filter(|_| !replaced)) {
            owner.task(Path::new(task))?;
        }
    }

    let workspace_root = current_workspace_root()?;
    let repositories_root = pivan_repositories_root().ok_or(APP_SUPPORT_HOME_ERROR)?;
    let worktree_root = pivan_worktrees_root().ok_or(APP_SUPPORT_HOME_ERROR)?;
    write_context_file(
        &path,
        &workspace_root,
        &repositories_root,
        &worktree_root,
        &context,
        installed_harness_python(),
    )?;
    let new_task = requested.filter(|_| !replaced).map(str::to_owned);
    let invalidate = {
        let mut sessions = state
            .lock()
            .map_err(|error| format!("Lock error: {error}"))?;
        let handle = sessions
            .get_mut(session_id)
            .ok_or("Session disappeared during context update")?;
        let invalidate = if handle.task_path != new_task {
            handle.successor_channel.clone()
        } else {
            None
        };
        handle.task_path = new_task;
        if let Err(error) = task_watch::bind_creator(handle) {
            eprintln!("[task session subscription] {error}");
        }
        if let Ok(mut recovery) = handle.recovery.lock() {
            recovery.update_grouping_context(context);
        }
        invalidate
    };
    if let Some(channel) = invalidate {
        crate::task_successor::settle(&channel, None, true)?;
    }
    Ok(())
}
